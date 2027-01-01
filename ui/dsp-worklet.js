// CPU-only 4-band adaptive spectral noise suppressor + 2-stage mechanical keyboard/click
// suppressor AudioWorkletProcessor ('dlp-spectral-ns').
// Zero FFT latency, zero network, zero CDN, zero GPU, zero heap allocations inside process().
// Processes 128-sample frames with sample-rate-aware cascaded complementary crossovers,
// per-band Wiener soft-masking, protected speech formant SPP + hangover, and surgical
// impulsive transient suppression with throttled ~10 Hz telemetry postback.

class DlpSpectralNsProcessor extends AudioWorkletProcessor {
  constructor() {
    super();

    // Independent live parameters
    this.nsEnabled = true;
    this.nsStrength = 0.7;
    this.typingAttenuation = true;
    this.typingStrength = 0.85;
    this.postNeuralMode = false;
    this.telemetry = false;
    this.vadOnly = false;

    const sr = (typeof sampleRate === 'number' && Number.isFinite(sampleRate) && sampleRate >= 8000)
      ? sampleRate
      : 48000;
    this.sr = sr;

    // Frame size baseline for time constants (standard WebAudio quantum = 128 samples)
    const frameDur = 128 / sr;

    // Cascaded 2-stage 1-pole complementary crossover coefficients.
    // Scaling cutoff by 1/0.6436 places the combined -3 dB point accurately at fc
    // with 12 dB/oct rolloff, exact unity reconstruction (b0+b1+b2+b3 === x), zero ringing,
    // and guaranteed unconditional stability (alpha strictly in (0, 1)) at 44.1 / 48 kHz.
    const calcAlpha = (fcHz) => {
      const fAdj = Math.min(sr * 0.42, fcHz / 0.6436);
      const a = 1.0 - Math.exp((-2.0 * Math.PI * fAdj) / sr);
      return Number.isFinite(a) ? Math.max(0.001, Math.min(0.95, a)) : 0.1;
    };

    this.alpha120 = calcAlpha(120);   // Band 0 (<120 Hz) vs rest
    this.alpha450 = calcAlpha(450);   // Band 1 (120-450 Hz) vs rest
    this.alpha3200 = calcAlpha(3200); // Band 2 (450-3200 Hz) vs Band 3 (>3200 Hz)

    // Filter state (2 cascaded 1-poles per split = 6 floats total, zero NaN risk)
    this.lp3200a = 0.0;
    this.lp3200b = 0.0;
    this.lp450a = 0.0;
    this.lp450b = 0.0;
    this.lp120a = 0.0;
    this.lp120b = 0.0;
    this.prevSample = 0.0;

    // Per-sample smoothing coefficients
    this.nsAtk = 1.0 - Math.exp(-1.0 / (sr * 0.0015));        // ~1.5 ms open
    this.nsRelOther = 1.0 - Math.exp(-1.0 / (sr * 0.018));    // ~18 ms close (Bands 0/1/3)
    this.nsRelSpeech = 1.0 - Math.exp(-1.0 / (sr * 0.028));   // ~28 ms close (Band 2 formants)
    this.bypassAlpha = 1.0 - Math.exp(-1.0 / (sr * 0.015));   // ~15 ms smooth bypass crossfade

    // 2-stage click suppressor ultra-fast attack (~0.25 ms) / smooth release (~14 ms)
    this.clickAtk = 1.0 - Math.exp(-1.0 / (sr * 0.00025));
    this.clickRel = 1.0 - Math.exp(-1.0 / (sr * 0.014));

    // Trailing ~30 ms voice formant EMA coefficient (per 128-sample frame)
    this.voiceEmaAlpha = 1.0 - Math.exp(-frameDur / 0.030);

    // Pre-allocated typed buffers (zero heap allocation inside process())
    this.buf0 = new Float32Array(128);
    this.buf1 = new Float32Array(128);
    this.buf2 = new Float32Array(128);
    this.buf3 = new Float32Array(128);

    // Adaptive minimum-statistics noise floor (linear RMS per band)
    // Lower initial floor prevents attenuating quiet mics on immediate speech after joining
    this.noiseFloor = new Float64Array([0.001, 0.0012, 0.0012, 0.001]);
    this.bandGain = new Float64Array([1.0, 1.0, 1.0, 1.0]);
    this.targetGain = new Float64Array([1.0, 1.0, 1.0, 1.0]);
    this.bandRms = new Float64Array(4);
    this.warmupFrames = 0;
    this.steadyHighFrames = 0;
    this.bypassMix = 1.0; // 1.0 = wet processed, 0.0 = transparent dry (crossfaded)

    // Speech presence & hangover state (22 frames ~= 58 ms @ 48 kHz / 128 samples)
    this.spp = 0.0;
    this.hangoverFrames = 0;
    this.hangoverLimit = Math.max(12, Math.round(0.058 / frameDur));

    // Transient / click suppressor state
    this.trailingVoiceRms = 0.004;
    this.impulseFrames = 0;
    this.clickTarget = 0.0;
    this.clickEnv = 0.0;
    this.transientActiveNow = false;
    this.transientLatch = false;

    // Telemetry throttle (~36 frames ~= 10 Hz, vadOnly ~24 frames ~= 15 Hz @ 48 kHz / 128 samples)
    this.telemetryInterval = Math.max(10, Math.round(0.096 / frameDur));
    this.vadInterval = Math.max(8, Math.round(0.064 / frameDur));
    this.frameCount = 0;
    this.lastReductionDb = 0.0;
    this.statsMsg = {
      type: 'dsp_stats',
      noiseFloorDb: -58.0,
      reductionDb: 0.0,
      transientActive: false,
      speechProb: 0.0,
      vadProb: 0.0,
    };

    this.port.onmessage = (event) => {
      const data = event && event.data;
      if (!data || typeof data !== 'object') return;

      // New independent parameters
      if (typeof data.nsEnabled === 'boolean') {
        this.nsEnabled = data.nsEnabled;
      } else if (typeof data.enabled === 'boolean') {
        // Legacy back-compat
        this.nsEnabled = data.enabled;
      }

      if (typeof data.nsStrength === 'number' && Number.isFinite(data.nsStrength)) {
        this.nsStrength = Math.max(0.0, Math.min(1.0, data.nsStrength));
      } else if (typeof data.strength === 'number' && Number.isFinite(data.strength)) {
        // Legacy back-compat
        this.nsStrength = Math.max(0.0, Math.min(1.0, data.strength));
      }

      if (typeof data.typingAttenuation === 'boolean') {
        this.typingAttenuation = data.typingAttenuation;
      }
      if (typeof data.typingStrength === 'number' && Number.isFinite(data.typingStrength)) {
        this.typingStrength = Math.max(0.0, Math.min(1.0, data.typingStrength));
      }
      if (typeof data.postNeuralMode === 'boolean') {
        this.postNeuralMode = data.postNeuralMode;
      }
      if (typeof data.telemetry === 'boolean') {
        this.telemetry = data.telemetry;
      }
      if (typeof data.vadOnly === 'boolean') {
        this.vadOnly = data.vadOnly;
      }
    };
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const inCh = input && input[0];
    if (!inCh || inCh.length === 0) {
      for (let c = 0; c < output.length; c++) {
        output[c].fill(0);
      }
      return true;
    }

    const n = inCh.length;
    const out0 = output[0];

    const nsOn = this.nsEnabled && this.nsStrength > 0.0001;
    const clickOn = this.typingAttenuation && this.typingStrength > 0.0001;
    const needTelemetry = this.telemetry || this.vadOnly;

    // Smooth bypass crossfade when both processors are disabled (prevents step clicks)
    const activeWant = (nsOn || clickOn) ? 1.0 : 0.0;
    if (activeWant === 0.0 && !needTelemetry && this.bypassMix < 0.001 && this.clickEnv < 0.001) {
      this.bypassMix = 0.0;
      out0.set(inCh);
      for (let c = 1; c < output.length; c++) {
        output[c].set(inCh);
      }
      this.prevSample = Number.isFinite(inCh[n - 1]) ? inCh[n - 1] : 0.0;
      return true;
    }

    // Grow scratch buffers only if render quantum exceeds standard 128 samples
    if (n > this.buf0.length) {
      this.buf0 = new Float32Array(n);
      this.buf1 = new Float32Array(n);
      this.buf2 = new Float32Array(n);
      this.buf3 = new Float32Array(n);
    }
    const count = n;
    const b0Arr = this.buf0;
    const b1Arr = this.buf1;
    const b2Arr = this.buf2;
    const b3Arr = this.buf3;

    const a120 = this.alpha120;
    const a450 = this.alpha450;
    const a3200 = this.alpha3200;

    let l3a = this.lp3200a;
    let l3b = this.lp3200b;
    let l4a = this.lp450a;
    let l4b = this.lp450b;
    let l1a = this.lp120a;
    let l1b = this.lp120b;
    let prev = this.prevSample;

    let sumSqAll = 0.0;
    let sq0 = 0.0;
    let sq1 = 0.0;
    let sq2 = 0.0;
    let sq3 = 0.0;
    let maxSlew = 0.0;
    let b3Peak = 0.0;

    // Single pass: 4-band complementary split + energy & slew measurement
    for (let i = 0; i < count; i++) {
      let x = inCh[i];
      if (!Number.isFinite(x)) x = 0.0;

      sumSqAll += x * x;
      const slew = Math.abs(x - prev);
      if (slew > maxSlew) maxSlew = slew;
      prev = x;

      // Split >3200 Hz (Band 3: sibilance, hiss, clicks)
      l3a += a3200 * (x - l3a);
      l3b += a3200 * (l3a - l3b);
      const b3 = x - l3b;

      // Split 450-3200 Hz (Band 2: protected speech formants)
      l4a += a450 * (l3b - l4a);
      l4b += a450 * (l4a - l4b);
      const b2 = l3b - l4b;

      // Split 120-450 Hz (Band 1: voice fundamental / warmth)
      l1a += a120 * (l4b - l1a);
      l1b += a120 * (l1a - l1b);
      const b1 = l4b - l1b;

      // Remainder <120 Hz (Band 0: desk rumble, fan hum, plosive thump)
      const b0 = l1b;

      b0Arr[i] = b0;
      b1Arr[i] = b1;
      b2Arr[i] = b2;
      b3Arr[i] = b3;

      sq0 += b0 * b0;
      sq1 += b1 * b1;
      sq2 += b2 * b2;
      sq3 += b3 * b3;

      const absB3 = b3 < 0 ? -b3 : b3;
      if (absB3 > b3Peak) b3Peak = absB3;
    }

    // Flush denormals to zero on all 6 IIR filter states to avoid subnormal CPU spikes
    const flush = (v) => (!Number.isFinite(v) || Math.abs(v) < 1e-15) ? 0.0 : v;
    this.lp3200a = flush(l3a);
    this.lp3200b = flush(l3b);
    this.lp450a = flush(l4a);
    this.lp450b = flush(l4b);
    this.lp120a = flush(l1a);
    this.lp120b = flush(l1b);
    this.prevSample = flush(prev);

    const invN = 1.0 / count;
    const frameRms = Math.sqrt(sumSqAll * invN);
    const rms0 = Math.sqrt(sq0 * invN);
    const rms1 = Math.sqrt(sq1 * invN);
    const rms2 = Math.sqrt(sq2 * invN);
    const rms3 = Math.sqrt(sq3 * invN);

    this.bandRms[0] = rms0;
    this.bandRms[1] = rms1;
    this.bandRms[2] = rms2;
    this.bandRms[3] = rms3;

    const nf = this.noiseFloor;

    // -------------------------------------------------------------------------
    // Stage 1: Mechanical Keyboard & Mouse Click Impulse Detector
    // -------------------------------------------------------------------------
    const voiceBase = this.trailingVoiceRms + 0.002;
    const slewRatio = maxSlew / (frameRms + 0.0015);
    const b3Crest = b3Peak / (rms3 + 0.001);
    // In postNeuralMode (chained after RNNoise/DeepFilterNet3), clamp the effective Band-3
    // noise floor so ultra-low denoised floors do not trigger sibilant (s/t/k) false positives.
    const nf3Eff = this.postNeuralMode ? Math.max(nf[3], 0.003) : nf[3];
    const b3Spike = rms3 / (voiceBase * 0.85 + nf3Eff * 1.6);
    const b0Thump = rms0 / (voiceBase * 1.1 + nf[0] * 2.0);
    const formantHarmonic = rms2 / (nf[2] + 0.0005);

    const isSharpImpulse =
      frameRms > nf3Eff * 1.7 &&
      this.impulseFrames < 5 && (
        // High-frequency mechanical switch click (works even mid-sentence)
        (slewRatio > 1.75 && b3Crest > 2.55 && b3Spike > 1.02) ||
        // Strong click energy dominating protected formant band
        (b3Spike > 2.0 && rms3 > rms2 * 0.72 && slewRatio > 1.35) ||
        // Very sharp broadband pop / mouse click with weak harmonic continuity
        (slewRatio > 2.85 && rms2 < voiceBase * 1.35 && frameRms > 0.005) ||
        // Desk thump (Band 0) + keycap click (Band 3) coincidence
        (b0Thump > 2.15 && b3Spike > 0.90 && slewRatio > 1.40)
      );

    if (isSharpImpulse) {
      this.impulseFrames += 1;
      this.transientActiveNow = true;
      if (clickOn) this.transientLatch = true;
    } else {
      if (this.impulseFrames > 0) this.impulseFrames -= 1;
      this.transientActiveNow = false;
    }

    // Update trailing ~30 ms voice formant energy only on non-transient frames
    const voiceBandRms = Math.sqrt((sq1 + sq2) * invN);
    if (!isSharpImpulse) {
      this.trailingVoiceRms += this.voiceEmaAlpha * (voiceBandRms - this.trailingVoiceRms);
      if (this.trailingVoiceRms < 0.00025) this.trailingVoiceRms = 0.00025;
    }

    // -------------------------------------------------------------------------
    // Protected Speech Presence Probability (SPP) driven by Band 2 (450-3200 Hz)
    // -------------------------------------------------------------------------
    const sppRaw = (formantHarmonic - 1.55) / 2.25;
    let sppTarget = sppRaw <= 0.0 ? 0.0 : (sppRaw >= 1.0 ? 1.0 : sppRaw * sppRaw * (3.0 - 2.0 * sppRaw));
    if (isSharpImpulse && formantHarmonic < 4.5) {
      sppTarget *= 0.25;
    }
    this.spp += (sppTarget > this.spp ? 0.35 : 0.14) * (sppTarget - this.spp);
    if (this.spp < 0.0) this.spp = 0.0;
    else if (this.spp > 1.0) this.spp = 1.0;

    if (this.spp > 0.45 && !isSharpImpulse) {
      this.hangoverFrames = this.hangoverLimit;
    } else if (this.hangoverFrames > 0) {
      this.hangoverFrames -= 1;
    }

    // -------------------------------------------------------------------------
    // Adaptive Minimum-Statistics Noise Floor Tracking (per band)
    // Fast drop always; faster initial lock-in for steady fan/hum, then slow rise
    // ONLY when speech is absent & non-transient.
    // -------------------------------------------------------------------------
    const allowFloorRise = this.spp < 0.25 && this.hangoverFrames === 0 && !isSharpImpulse;
    if (allowFloorRise) {
      if (this.warmupFrames < 60) this.warmupFrames += 1;
      if (this.steadyHighFrames < 1000) this.steadyHighFrames += 1;
    } else {
      this.steadyHighFrames = 0;
    }
    // Recover from sustained elevated ambient noise (>3x floor for ~2s) without locking up.
    const sustainedNoise = this.steadyHighFrames > 700;
    const riseRate = this.warmupFrames < 60 ? 0.05 : (sustainedNoise ? 0.025 : 0.006);
    const riseKeep = 1.0 - riseRate;
    for (let b = 0; b < 4; b++) {
      const r = this.bandRms[b];
      let f = nf[b];
      if (r < f) {
        f = Math.max(0.00025, f * 0.88 + r * 0.12);
      } else if (allowFloorRise && (r < f * 3.0 || sustainedNoise)) {
        f = Math.min(0.15, f * riseKeep + r * riseRate);
      }
      nf[b] = Number.isFinite(f) ? Math.max(0.00025, f) : 0.001;
    }

    // -------------------------------------------------------------------------
    // Per-Band Wiener Soft-Masking (when nsEnabled && nsStrength > 0)
    // Strength mapping: 0.0 -> 0 dB, 0.5 -> -12 dB, 1.0 -> -26 dB max reduction.
    // -------------------------------------------------------------------------
    const tg = this.targetGain;
    if (nsOn) {
      const s = this.nsStrength;
      const maxRedDb = 22.0 * s + 4.0 * s * s; // 0.0 -> 0 dB, 0.5 -> 12 dB, 1.0 -> 26 dB
      const overSub = 0.9 + s * 0.9;

      const floor0 = Math.pow(10.0, -maxRedDb / 20.0);
      const floor1 = Math.pow(10.0, -(maxRedDb * 0.85) / 20.0);
      const floor2 = Math.pow(10.0, -(maxRedDb * 0.72) / 20.0);
      const floor3 = Math.pow(10.0, -maxRedDb / 20.0);

      for (let b = 0; b < 4; b++) {
        const r = this.bandRms[b];
        const f = Math.max(nf[b], 0.00025);
        const snrPow = (r * r) / (f * f);
        const fl = b === 0 ? floor0 : (b === 1 ? floor1 : (b === 2 ? floor2 : floor3));
        let g = snrPow > 1e-6 ? (snrPow - overSub) / snrPow : fl;
        if (g < fl) g = fl;
        else if (g > 1.0) g = 1.0;

        // Protect Band 2 speech formants & word tails during hangover / high SPP
        if (b === 2 && !isSharpImpulse) {
          if (this.spp > 0.35) {
            const lift = 0.45 + 0.55 * this.spp;
            if (g < lift) g = lift;
          } else if (this.hangoverFrames > 0) {
            const hangRatio = this.hangoverFrames / this.hangoverLimit;
            const hangFloor = fl + (0.72 - fl) * hangRatio;
            if (g < hangFloor) g = hangFloor;
          }
        } else if (b === 1 && !isSharpImpulse && this.spp > 0.5) {
          // Gently protect vocal warmth/fundamental during voiced speech
          const warmLift = 0.35 + 0.50 * this.spp;
          if (g < warmLift) g = warmLift;
        }

        tg[b] = Number.isFinite(g) ? g : 1.0;
      }
    } else {
      tg[0] = 1.0;
      tg[1] = 1.0;
      tg[2] = 1.0;
      tg[3] = 1.0;
    }

    // -------------------------------------------------------------------------
    // Stage 2: Surgical Keyboard/Click Attenuation Targets
    // Band 3: -18 dB, Band 0: -12 dB (desk thump), Broadband: -9 dB (scaled by typingStrength)
    // -------------------------------------------------------------------------
    this.clickTarget = (clickOn && isSharpImpulse) ? 1.0 : 0.0;
    const ts = this.typingStrength;
    const cMin0 = Math.pow(10.0, -(12.0 * ts) / 20.0); // Band 0 desk thump
    const cMinBB = Math.pow(10.0, -(9.0 * ts) / 20.0); // Broadband notch (Bands 1 & 2)
    const cMin3 = Math.pow(10.0, -(18.0 * ts) / 20.0); // Band 3 click spike

    const d0 = 1.0 - cMin0;
    const dBB = 1.0 - cMinBB;
    const d3 = 1.0 - cMin3;

    // -------------------------------------------------------------------------
    // Per-sample smooth gain interpolation & 4-band reconstruction
    // -------------------------------------------------------------------------
    let g0 = this.bandGain[0];
    let g1 = this.bandGain[1];
    let g2 = this.bandGain[2];
    let g3 = this.bandGain[3];
    const t0 = tg[0];
    const t1 = tg[1];
    const t2 = tg[2];
    const t3 = tg[3];

    const atk = this.nsAtk;
    const relO = this.nsRelOther;
    const relS = this.nsRelSpeech;

    let cEnv = this.clickEnv;
    const cTarget = this.clickTarget;
    const cCoeff = cTarget > cEnv ? this.clickAtk : this.clickRel;

    let bMix = this.bypassMix;
    const bAlpha = this.bypassAlpha;
    for (let i = 0; i < count; i++) {
      g0 += (t0 > g0 ? atk : relO) * (t0 - g0);
      g1 += (t1 > g1 ? atk : relO) * (t1 - g1);
      g2 += (t2 > g2 ? atk : relS) * (t2 - g2);
      g3 += (t3 > g3 ? atk : relO) * (t3 - g3);

      cEnv += cCoeff * (cTarget - cEnv);

      const cg0 = 1.0 - cEnv * d0;
      const cgBB = 1.0 - cEnv * dBB;
      const cg3 = 1.0 - cEnv * d3;

      const wet = b0Arr[i] * g0 * cg0
                + b1Arr[i] * g1 * cgBB
                + b2Arr[i] * g2 * cgBB
                + b3Arr[i] * g3 * cg3;

      // Exponential ~15 ms smoothing prevents audible step clicks on bypass toggle
      bMix += bAlpha * (activeWant - bMix);
      const dry = Number.isFinite(inCh[i]) ? inCh[i] : 0.0;
      let y = wet * bMix + dry * (1.0 - bMix);
      if (!Number.isFinite(y)) y = 0.0;
      out0[i] = y;
    }
    if (Math.abs(activeWant - bMix) < 1e-5) bMix = activeWant;
    this.bypassMix = Number.isFinite(bMix) ? bMix : activeWant;

    this.bandGain[0] = Number.isFinite(g0) ? g0 : 1.0;
    this.bandGain[1] = Number.isFinite(g1) ? g1 : 1.0;
    this.bandGain[2] = Number.isFinite(g2) ? g2 : 1.0;
    this.bandGain[3] = Number.isFinite(g3) ? g3 : 1.0;
    this.clickEnv = Number.isFinite(cEnv) ? cEnv : 0.0;

    // Duplicate mono output to any additional output channels
    for (let c = 1; c < output.length; c++) {
      output[c].set(out0);
    }

    // -------------------------------------------------------------------------
    // Real-Time DSP Telemetry Postback (~10 Hz when enabled)
    // -------------------------------------------------------------------------
    if (needTelemetry) {
      // Weighted instantaneous reduction in dB (0..26+ dB magnitude)
      const effG = Math.max(
        0.01,
        Math.min(
          1.0,
          (this.bandGain[0] * 0.15 + this.bandGain[1] * 0.25 + this.bandGain[2] * 0.35 + this.bandGain[3] * 0.25) *
          (1.0 - this.clickEnv * (0.35 * dBB + 0.35 * d3 + 0.30 * d0))
        )
      );
      const curRedDb = Math.max(0.0, -20.0 * Math.log10(effG));
      if (curRedDb > this.lastReductionDb) {
        this.lastReductionDb = curRedDb;
      } else {
        this.lastReductionDb = this.lastReductionDb * 0.85 + curRedDb * 0.15;
      }

      this.frameCount += 1;
      const emitInterval = this.vadOnly ? this.vadInterval : this.telemetryInterval;
      if (this.frameCount >= emitInterval) {
        this.frameCount = 0;
        const sp = Math.round(this.spp * 100) / 100;
        const msg = this.statsMsg;
        if (this.telemetry) {
          const avgNf = Math.max(0.0001, (nf[0] + nf[1] + nf[2] + nf[3]) * 0.25);
          const nfDb = Math.max(-80.0, Math.min(0.0, 20.0 * Math.log10(avgNf)));
          msg.noiseFloorDb = Math.round(nfDb * 10) / 10;
          msg.reductionDb = Math.round(this.lastReductionDb * 10) / 10;
          msg.transientActive = this.transientLatch || this.clickEnv > 0.25;
        }
        msg.speechProb = sp;
        msg.vadProb = sp;
        this.transientLatch = false;

        this.port.postMessage(msg);
      }
    } else {
      this.frameCount = 0;
      this.transientLatch = false;
    }

    return true;
  }
}

registerProcessor('dlp-spectral-ns', DlpSpectralNsProcessor);
