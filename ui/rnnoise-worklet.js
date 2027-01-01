// Real-time RNNoise WASM Neural Noise Suppression AudioWorkletProcessor ('dlp-rnnoise-ns').
// Runs 100% locally on CPU (self-hosted WASM, zero CDN, zero GPU, zero network).
// Bridges WebAudio quanta <-> RNNoise 480-sample (10 ms @ 48 kHz) frames using
// pre-allocated ring buffers with zero heap allocations inside process().

const FRAME_SIZE = 480;
const DELAY_SAMPLES = FRAME_SIZE * 2; // Empirical RNNoise algorithmic delay: 960 samples (20 ms @ 48 kHz)
const RING_SIZE = 4096; // Power of 2 > DELAY_SAMPLES + multi-quantum headroom
const RING_MASK = RING_SIZE - 1;
const MAX_IN_COUNT = RING_SIZE - DELAY_SAMPLES;
const HEAVY_VAD_HANGOVER_FRAMES = 8; // 80 ms hangover to protect unvoiced consonants (s/f/t/k)

class DlpRnnoiseProcessor extends AudioWorkletProcessor {
  constructor() {
    super();

    this.ready = false;
    this.destroyed = false;
    this._initSeq = 0;
    this.unsupportedRate = typeof sampleRate === 'number' && Math.abs(sampleRate - 48000) > 1;
    this.mix = 0.85;
    this.heavyMode = false;
    this.telemetry = false;
    this.vadOnly = false;

    // WASM handles
    this.mem = null;
    this.exports = null;
    this.state = 0;
    this.ptr = 0;
    this.f32 = null;

    // Pre-allocated ring buffers (no allocations inside process())
    this.inRing = new Float32Array(RING_SIZE);
    this.inWrite = 0;
    this.inRead = 0;
    this.inCount = 0;

    this.outRing = new Float32Array(RING_SIZE);
    this.outWrite = 0;
    this.outRead = 0;
    this.outCount = 0;

    // Pre-delay dry ring by DELAY_SAMPLES (960 samples / 20 ms) so dry/wet mix
    // aligns exactly with RNNoise's empirical algorithmic delay (zero comb filtering).
    this.dryRing = new Float32Array(RING_SIZE);
    this.dryWrite = DELAY_SAMPLES;
    this.dryRead = 0;

    // Smooth crossfade from dry bypass into ring-buffered wet output once ready
    this.wetFade = 0.0;
    this.wetFadeActive = false;
    this.wetFadeStep = 1.0 / FRAME_SIZE; // ~10 ms (480 samples)

    // Low-VAD soft gate state for Heavy mode (with 80 ms hangover)
    this.vadGain = 1.0;
    this.lastVad = 1.0;
    this.vadHangover = 0;
    this.nrDbSmooth = 0.0;
    this.frameCount = 0;
    this.telemetryInterval = 36; // ~10 Hz @ 48 kHz / 128 samples
    this.vadInterval = 24;       // ~15.6 Hz @ 48 kHz / 128 samples
    this.statsMsg = {
      type: 'dsp_stats',
      reductionDb: 0.0,
      vadProb: 1.0,
      speechProb: 1.0,
      transientActive: false,
    };

    if (this.unsupportedRate) {
      this.port.postMessage({
        type: 'rnnoise_error',
        reason: 'unsupported_sample_rate',
        sampleRate,
        message: `RNNoise requires 48000 Hz AudioContext (got ${sampleRate} Hz).`,
      });
    }

    this.port.onmessage = (ev) => {
      const msg = ev && ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'init_wasm' && msg.wasmBytes) {
        if (!this.unsupportedRate && !this.destroyed) {
          this._initWasm(msg.wasmBytes);
        }
      } else if (msg.type === 'params') {
        if (typeof msg.mix === 'number' && Number.isFinite(msg.mix)) {
          this.mix = Math.max(0, Math.min(1, msg.mix));
        }
        if (typeof msg.heavyMode === 'boolean') {
          this.heavyMode = msg.heavyMode;
        }
        if (typeof msg.telemetry === 'boolean') {
          this.telemetry = msg.telemetry;
        }
        if (typeof msg.vadOnly === 'boolean') {
          this.vadOnly = msg.vadOnly;
        }
      } else if (msg.type === 'destroy') {
        this.destroyed = true;
        this._destroyWasm();
      }
    };
  }

  _resetRings() {
    this.inRing.fill(0);
    this.inWrite = 0;
    this.inRead = 0;
    this.inCount = 0;

    this.outRing.fill(0);
    this.outWrite = 0;
    this.outRead = 0;
    this.outCount = 0;

    this.dryRing.fill(0);
    this.dryWrite = DELAY_SAMPLES;
    this.dryRead = 0;

    this.wetFade = 0.0;
    this.wetFadeActive = false;
    this.vadGain = 1.0;
    this.lastVad = 1.0;
    this.vadHangover = 0;
    this.nrDbSmooth = 0.0;
    this.frameCount = 0;
  }

  async _initWasm(wasmBytes) {
    const seq = ++this._initSeq;
    try {
      this._destroyWasm();
      let mem = null;
      const imports = {
        a: {
          a: (requested) => {
            if (!mem) return 0;
            try {
              const pages = Math.ceil((requested - mem.buffer.byteLength) / 65536);
              if (pages > 0) mem.grow(pages);
              if (this.ptr) {
                this.f32 = new Float32Array(mem.buffer, this.ptr, FRAME_SIZE);
              }
              return 1;
            } catch {
              return 0;
            }
          },
          b: (dest, src, num) => {
            if (!mem) return;
            new Uint8Array(mem.buffer).copyWithin(dest, src, src + num);
          },
        },
      };
      const { instance } = await WebAssembly.instantiate(wasmBytes, imports);
      if (this.destroyed || seq !== this._initSeq) {
        return;
      }
      const ex = instance.exports;
      mem = ex.c;
      if (ex.d) ex.d(); // __wasm_call_ctors
      const state = ex.h(0); // rnnoise_create(NULL)
      const ptr = ex.e(FRAME_SIZE * 4); // malloc(480 * sizeof(float))
      if (this.destroyed || seq !== this._initSeq) {
        try {
          if (ptr && ex.f) ex.f(ptr);
          if (state && ex.i) ex.i(state);
        } catch {}
        return;
      }
      if (!state || !ptr) throw new Error('RNNoise allocation failed');

      this._resetRings();
      this.mem = mem;
      this.exports = ex;
      this.state = state;
      this.ptr = ptr;
      this.f32 = new Float32Array(mem.buffer, ptr, FRAME_SIZE);
      this.ready = true;
      this.port.postMessage({ type: 'rnnoise_ready' });
    } catch (err) {
      this.ready = false;
      this.port.postMessage({
        type: 'rnnoise_error',
        message: String((err && err.message) || err),
      });
    }
  }

  _destroyWasm() {
    this.ready = false;
    this.wetFade = 0.0;
    this.wetFadeActive = false;
    try {
      if (this.exports && this.ptr) this.exports.f(this.ptr); // free
      if (this.exports && this.state) this.exports.i(this.state); // rnnoise_destroy
    } catch {}
    this.ptr = 0;
    this.state = 0;
    this.f32 = null;
    this.exports = null;
    this.mem = null;
  }

  process(inputs, outputs) {
    if (this.destroyed) return false;
    const outChannels = outputs[0];
    if (!outChannels || outChannels.length === 0) return true;
    const out0 = outChannels[0];
    const input = inputs[0] && inputs[0][0];
    if (!input || input.length === 0) {
      for (let c = 0; c < outChannels.length; c++) outChannels[c].fill(0);
      return true;
    }

    if (this.unsupportedRate || !this.ready || !this.exports || !this.mem || !this.ptr) {
      for (let c = 0; c < outChannels.length; c++) outChannels[c].set(input);
      return true;
    }

    const n = input.length;
    const inRing = this.inRing;
    const dryRing = this.dryRing;
    const outRing = this.outRing;

    // Guard against oversized quanta or ring overflow by dropping oldest samples cleanly
    // while keeping dryRing aligned exactly DELAY_SAMPLES behind inRing.
    let startIdx = 0;
    if (n > MAX_IN_COUNT) {
      startIdx = n - MAX_IN_COUNT;
    }
    const writeLen = n - startIdx;
    if (this.inCount + writeLen > MAX_IN_COUNT) {
      const drop = (this.inCount + writeLen) - MAX_IN_COUNT;
      this.inRead = (this.inRead + drop) & RING_MASK;
      this.dryRead = (this.dryRead + drop) & RING_MASK;
      this.inCount -= drop;
    }

    for (let i = startIdx; i < n; i++) {
      const s = Number.isFinite(input[i]) ? input[i] : 0.0;
      inRing[this.inWrite] = s;
      dryRing[this.dryWrite] = s;
      this.inWrite = (this.inWrite + 1) & RING_MASK;
      this.dryWrite = (this.dryWrite + 1) & RING_MASK;
    }
    this.inCount += writeLen;

    while (this.inCount >= FRAME_SIZE) {
      // Re-read and validate Float32Array view inside loop in case mem.grow() detached buffer
      let f32 = this.f32;
      if (!f32 || f32.buffer !== this.mem.buffer) {
        f32 = this.f32 = new Float32Array(this.mem.buffer, this.ptr, FRAME_SIZE);
      }

      for (let i = 0; i < FRAME_SIZE; i++) {
        const s = inRing[this.inRead];
        this.inRead = (this.inRead + 1) & RING_MASK;
        f32[i] = s * 32768.0;
      }
      this.inCount -= FRAME_SIZE;

      const vad = this.exports.j(this.state, this.ptr, this.ptr);
      this.lastVad = Number.isFinite(vad) ? Math.max(0, Math.min(1, vad)) : 1.0;

      // Re-validate view after WASM call in case rnnoise_process_frame grew memory
      if (this.f32.buffer !== this.mem.buffer) {
        this.f32 = new Float32Array(this.mem.buffer, this.ptr, FRAME_SIZE);
      }
      const outView = this.f32;

      // 8-frame (80 ms) hangover keeps Heavy mode from chopping unvoiced consonants (s/f/t/k)
      if (this.lastVad >= 0.45) {
        this.vadHangover = HEAVY_VAD_HANGOVER_FRAMES;
      } else if (this.vadHangover > 0) {
        this.vadHangover--;
      }
      const effectiveVad = this.vadHangover > 0 ? Math.max(this.lastVad, 0.55) : this.lastVad;
      const targetVadGain = this.heavyMode
        ? (effectiveVad < 0.25 ? 0.12 : (effectiveVad < 0.5 ? 0.55 : 1.0))
        : 1.0;
      const mix = this.mix >= 0.99 ? 1.0 : this.mix;
      const dryMix = 1.0 - mix;

      // Ensure outRing has room for FRAME_SIZE output samples
      if (this.outCount + FRAME_SIZE > RING_SIZE) {
        const dropOut = (this.outCount + FRAME_SIZE) - RING_SIZE;
        this.outRead = (this.outRead + dropOut) & RING_MASK;
        this.outCount -= dropOut;
      }

      // Accumulate inPow from the time-aligned dry sample so reductionDb is accurate
      let inPow = 0.0;
      let outPow = 0.0;
      for (let i = 0; i < FRAME_SIZE; i++) {
        this.vadGain += (targetVadGain - this.vadGain) * (targetVadGain > this.vadGain ? 0.04 : 0.008);
        const rawWet = outView[i] / 32768.0;
        const wet = Number.isFinite(rawWet) ? rawWet * this.vadGain : 0.0;
        const dry = dryRing[this.dryRead];
        this.dryRead = (this.dryRead + 1) & RING_MASK;
        inPow += dry * dry;
        let y = wet * mix + dry * dryMix;
        if (!Number.isFinite(y)) y = 0.0;
        outRing[this.outWrite] = y;
        this.outWrite = (this.outWrite + 1) & RING_MASK;
        outPow += y * y;
      }
      this.outCount += FRAME_SIZE;

      if (inPow > 1e-8) {
        const drop = Math.max(0, Math.min(36, -10 * Math.log10(Math.max(1e-10, outPow) / inPow)));
        this.nrDbSmooth += (drop - this.nrDbSmooth) * 0.25;
      }
    }

    // Smooth ~10 ms (480-sample) crossfade from dry bypass into ring-buffered wet output
    if (!this.wetFadeActive) {
      if (this.outCount >= n) {
        this.wetFadeActive = true;
      } else {
        for (let i = 0; i < n; i++) {
          const s = input[i];
          out0[i] = Number.isFinite(s) ? s : 0.0;
        }
        for (let c = 1; c < outChannels.length; c++) {
          outChannels[c].set(out0);
        }
        this._maybeEmitStats();
        return true;
      }
    }

    const fadeStep = this.wetFadeStep;
    let fade = this.wetFade;
    for (let i = 0; i < n; i++) {
      const dryIn = Number.isFinite(input[i]) ? input[i] : 0.0;
      let wetOut = 0.0;
      if (this.outCount > 0) {
        const y = outRing[this.outRead];
        this.outRead = (this.outRead + 1) & RING_MASK;
        this.outCount--;
        wetOut = Number.isFinite(y) ? y : 0.0;
      }
      if (fade < 1.0) {
        fade = Math.min(1.0, fade + fadeStep);
        out0[i] = wetOut * fade + dryIn * (1.0 - fade);
      } else {
        out0[i] = wetOut;
      }
    }
    this.wetFade = fade;

    for (let c = 1; c < outChannels.length; c++) {
      outChannels[c].set(out0);
    }

    this._maybeEmitStats();
    return true;
  }

  _maybeEmitStats() {
    if (!this.telemetry && !this.vadOnly) {
      this.frameCount = 0;
      return;
    }
    this.frameCount++;
    const interval = this.vadOnly ? this.vadInterval : this.telemetryInterval;
    if (this.frameCount >= interval) {
      this.frameCount = 0;
      const msg = this.statsMsg;
      const vadProb = Math.round(this.lastVad * 100) / 100;
      msg.reductionDb = Math.round(this.nrDbSmooth * 10) / 10;
      msg.vadProb = vadProb;
      msg.speechProb = vadProb;
      msg.transientActive = false;
      this.port.postMessage(msg);
    }
  }
}

registerProcessor('dlp-rnnoise-ns', DlpRnnoiseProcessor);
