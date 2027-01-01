// Real-time Audio-Thread VAD, Clipping & Dual-Output Gate Processor ('dlp-vad-gate').
// Node config: numberOfInputs: 1, numberOfOutputs: 2, outputChannelCount: [1, 1].
//   Output 0: room feed (gated by roomGain)
//   Output 1: whisper feed (gated by whisperGain)
// Runs completely on the audio render thread so it is immune to Chromium's 1,000 ms
// background timer throttle while playing fullscreen games. Zero allocations inside process().

const VAD_HANGOVER_MS = 220;
const PEAK_HOLD_MS = 700;
const EMIT_INTERVAL_MS = 50;
const CLIP_THRESHOLD = 0.96;
const HYBRID_VAD_THRESHOLD = 0.42;

class DlpVadGateProcessor extends AudioWorkletProcessor {
  constructor() {
    super();

    this.disposed = false;

    const sr = (typeof sampleRate === 'number' && Number.isFinite(sampleRate) && sampleRate >= 8000)
      ? sampleRate
      : 48000;
    this.sr = sr;

    // Config state (partial updates supported via { type: 'config', ... })
    this.captureMode = 'vad'; // 'vad' | 'ptt' | 'continuous'
    this.vadMode = 'classic'; // 'classic' | 'hybrid'
    this.thresholdDb = -42;
    this.muted = false;
    this.micLocked = false;
    this.whispering = false;
    this.pttPressed = false;
    this.pttReleaseDelayEnabled = false;
    this.pttReleaseDelayMs = 100;
    this.pttWithVad = false;
    this.inVoice = false;
    this.testing = false;
    this.meterActive = false;
    this.vadProb = 1.0;

    // Exact sample-clock timebase
    this.samplesProcessed = 0;
    this.lastVoiceAboveMs = -1e9;
    this.pttHoldUntilMs = -1e9;

    // Meter & clipping ballistics (matches voice-engine.js PPM response)
    this.smoothDb = -60.0;
    this.peakHoldDb = -60.0;
    this.peakHoldUntilMs = 0.0;
    this.lastEmitMs = -1e9;
    this.lastSpeaking = false;
    this.lastClipped = false;

    // Per-sample exponential gain smoothing
    this.roomGain = 0.0;
    this.whisperGain = 0.0;
    this.roomOpenCoeff = 1.0 - Math.exp(-1.0 / (sr * 0.012));    // ~12 ms open
    this.roomCloseCoeff = 1.0 - Math.exp(-1.0 / (sr * 0.008));   // ~8 ms close
    this.whisperOpenCoeff = 1.0 - Math.exp(-1.0 / (sr * 0.010)); // ~10 ms open
    this.whisperCloseCoeff = 1.0 - Math.exp(-1.0 / (sr * 0.008));// ~8 ms close

    // Reusable outbound message object (zero allocation inside process())
    this.stateMsg = {
      type: 'gate_state',
      speaking: false,
      db: -60.0,
      peakDb: -60.0,
      clipped: false,
    };

    this.port.onmessage = (ev) => {
      const msg = ev && ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'dispose') {
        this.disposed = true;
        return;
      }
      if (msg.type !== 'config') return;

      if (typeof msg.captureMode === 'string') {
        this.captureMode = msg.captureMode;
      }
      if (typeof msg.vadMode === 'string') {
        this.vadMode = msg.vadMode;
      }
      if (typeof msg.thresholdDb === 'number' && Number.isFinite(msg.thresholdDb)) {
        this.thresholdDb = msg.thresholdDb;
      }
      if (typeof msg.muted === 'boolean') {
        this.muted = msg.muted;
      }
      if (typeof msg.micLocked === 'boolean') {
        this.micLocked = msg.micLocked;
      }
      if (typeof msg.whispering === 'boolean') {
        this.whispering = msg.whispering;
      }
      if (typeof msg.pttReleaseDelayEnabled === 'boolean') {
        this.pttReleaseDelayEnabled = msg.pttReleaseDelayEnabled;
        if (!this.pttReleaseDelayEnabled) this.pttHoldUntilMs = -1e9;
      }
      if (typeof msg.pttReleaseDelayMs === 'number' && Number.isFinite(msg.pttReleaseDelayMs)) {
        this.pttReleaseDelayMs = Math.max(0, Math.min(5000, msg.pttReleaseDelayMs));
        if (this.pttReleaseDelayMs <= 0) this.pttHoldUntilMs = -1e9;
      }
      if (typeof msg.pttWithVad === 'boolean') {
        this.pttWithVad = msg.pttWithVad;
      }
      if (typeof msg.pttPressed === 'boolean') {
        const wasPressed = this.pttPressed;
        this.pttPressed = msg.pttPressed;
        if (wasPressed && !this.pttPressed && this.pttReleaseDelayEnabled && this.pttReleaseDelayMs > 0) {
          const nowMs = (this.samplesProcessed / this.sr) * 1000.0;
          this.pttHoldUntilMs = nowMs + this.pttReleaseDelayMs;
        }
      }
      if (typeof msg.inVoice === 'boolean') {
        this.inVoice = msg.inVoice;
      }
      if (typeof msg.testing === 'boolean') {
        this.testing = msg.testing;
      }
      if (typeof msg.meterActive === 'boolean') {
        this.meterActive = msg.meterActive;
      }
      if (typeof msg.vadProb === 'number' && Number.isFinite(msg.vadProb)) {
        this.vadProb = Math.max(0.0, Math.min(1.0, msg.vadProb));
      }
    };
  }

  process(inputs, outputs) {
    if (this.disposed) return false;

    const roomOut = outputs[0] && outputs[0][0];
    const whisperOut = outputs[1] && outputs[1][0];
    const inCh = inputs[0] && inputs[0][0];
    const n = (inCh && inCh.length) || (roomOut && roomOut.length) || (whisperOut && whisperOut.length) || 128;

    this.samplesProcessed += n;
    const nowMs = (this.samplesProcessed / this.sr) * 1000.0;

    if (!inCh || inCh.length === 0) {
      if (roomOut) roomOut.fill(0);
      if (whisperOut) whisperOut.fill(0);
      return true;
    }

    // 1. Measure quantum RMS dB & clipping
    let sumSq = 0.0;
    let clippedNow = false;
    for (let i = 0; i < n; i++) {
      const s = Number.isFinite(inCh[i]) ? inCh[i] : 0.0;
      sumSq += s * s;
      if (s >= CLIP_THRESHOLD || s <= -CLIP_THRESHOLD) {
        clippedNow = true;
      }
    }
    const rms = Math.sqrt(sumSq / n);
    const rawDb = rms > 1e-6 ? 20.0 * Math.log10(rms) : -100.0;
    const db = Math.max(-100.0, Math.min(0.0, rawDb));

    // 2. Classic PPM ballistics (fast attack, smooth release) & 700 ms peak hold
    if (db >= this.smoothDb) {
      this.smoothDb += (db - this.smoothDb) * 0.68;
    } else {
      const qMs = (n / this.sr) * 1000.0;
      const relCoeff = 1.0 - Math.exp(-qMs / 22.0); // matches ~0.16 per ~4 ms frame
      this.smoothDb += (db - this.smoothDb) * relCoeff;
    }
    if (db >= this.peakHoldDb) {
      this.peakHoldDb = db;
      this.peakHoldUntilMs = nowMs + PEAK_HOLD_MS;
    } else if (nowMs >= this.peakHoldUntilMs) {
      const qMs = (n / this.sr) * 1000.0;
      const decayDb = 0.9 * (qMs / 16.0);
      this.peakHoldDb = Math.max(this.smoothDb, this.peakHoldDb - decayDb);
    }

    // 3. Evaluate VAD + captureMode gate (honoring captureMode during testing && !inVoice)
    const hybridOk = (this.vadMode !== 'hybrid') || (this.vadProb >= HYBRID_VAD_THRESHOLD);
    const isAbove = this.smoothDb >= this.thresholdDb && hybridOk;
    if (isAbove) {
      this.lastVoiceAboveMs = nowMs;
    }
    const vadActive = isAbove || ((nowMs - this.lastVoiceAboveMs) < VAD_HANGOVER_MS);

    let captureActive = false;
    if (this.captureMode === 'continuous') {
      captureActive = true;
    } else if (this.captureMode === 'ptt') {
      const pttHoldActive = this.pttPressed || (
        this.pttReleaseDelayEnabled &&
        this.pttReleaseDelayMs > 0 &&
        nowMs < this.pttHoldUntilMs
      );
      captureActive = this.pttWithVad ? (pttHoldActive && vadActive) : pttHoldActive;
    } else {
      captureActive = vadActive;
    }

    const locked = this.micLocked && !this.testing;
    const whisperOpen = !locked && this.whispering;
    let shouldSpeak = false;
    if (!this.muted && !locked && (this.inVoice || this.testing)) {
      if (this.whispering) {
        shouldSpeak = false;
      } else {
        shouldSpeak = captureActive;
      }
    }

    // 4. Per-sample click-free exponential gain smoothing to room (out 0) & whisper (out 1)
    const roomTarget = (locked || whisperOpen || !shouldSpeak) ? 0.0 : 1.0;
    const whisperTarget = whisperOpen ? 1.0 : 0.0;
    const rCoeff = roomTarget > this.roomGain ? this.roomOpenCoeff : this.roomCloseCoeff;
    const wCoeff = whisperTarget > this.whisperGain ? this.whisperOpenCoeff : this.whisperCloseCoeff;

    let rg = this.roomGain;
    let wg = this.whisperGain;
    for (let i = 0; i < n; i++) {
      const s = Number.isFinite(inCh[i]) ? inCh[i] : 0.0;
      rg += rCoeff * (roomTarget - rg);
      wg += wCoeff * (whisperTarget - wg);
      if (roomOut) roomOut[i] = s * rg;
      if (whisperOut) whisperOut[i] = s * wg;
    }
    if (Math.abs(roomTarget - rg) < 1e-5) rg = roomTarget;
    if (Math.abs(whisperTarget - wg) < 1e-5) wg = whisperTarget;
    this.roomGain = rg;
    this.whisperGain = wg;

    // 5. Emit gate_state immediately on speaking/clipped transitions, and every ~50 ms while metering/testing
    const speakingChanged = shouldSpeak !== this.lastSpeaking;
    const clippedChanged = clippedNow !== this.lastClipped;
    const meterDue = (this.meterActive || this.testing) && ((nowMs - this.lastEmitMs) >= EMIT_INTERVAL_MS);

    if (speakingChanged || clippedChanged || meterDue) {
      this.lastSpeaking = shouldSpeak;
      this.lastClipped = clippedNow;
      if (meterDue) this.lastEmitMs = nowMs;
      const msg = this.stateMsg;
      msg.speaking = shouldSpeak;
      msg.db = Math.round(this.smoothDb * 10) / 10;
      msg.peakDb = Math.round(this.peakHoldDb * 10) / 10;
      msg.clipped = clippedNow;
      this.port.postMessage(msg);
    }

    return true;
  }
}

registerProcessor('dlp-vad-gate', DlpVadGateProcessor);
