// Real-time RNNoise WASM Neural Noise Suppression AudioWorkletProcessor ('dlp-rnnoise-ns').
// Runs 100% locally on CPU (self-hosted WASM, zero CDN, zero GPU, zero network).
// Bridges WebAudio quanta <-> RNNoise 480-sample (10 ms @ 48 kHz) frames using
// pre-allocated ring buffers with zero heap allocations inside process().

const FRAME_SIZE = 480;
const RING_SIZE = 2048; // Power of 2 > 4 * 480
const RING_MASK = RING_SIZE - 1;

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

    // Pre-delay dry ring by FRAME_SIZE (480 samples) so dry/wet mix aligns with RNNoise latency.
    this.dryRing = new Float32Array(RING_SIZE);
    this.dryWrite = FRAME_SIZE;
    this.dryRead = 0;

    // Low-VAD soft gate state for Heavy mode
    this.vadGain = 1.0;
    this.lastVad = 1.0;
    this.nrDbSmooth = 0.0;
    this.frameCount = 0;
    this.telemetryInterval = 36; // ~10 Hz @ 48 kHz / 128 samples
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
      } else if (msg.type === 'destroy') {
        this.destroyed = true;
        this._destroyWasm();
      }
    };
  }

  async _initWasm(wasmBytes) {
    const seq = ++this._initSeq;
    try {
      this._destroyWasm();
      let mem = null;
      const imports = {
        a: {
          a: (requested) => {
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

    if (this.unsupportedRate || !this.ready || !this.exports || !this.f32) {
      for (let c = 0; c < outChannels.length; c++) outChannels[c].set(input);
      return true;
    }

    const n = input.length;
    const f32 = this.f32;
    const inRing = this.inRing;
    const dryRing = this.dryRing;
    const outRing = this.outRing;

    for (let i = 0; i < n; i++) {
      const s = Number.isFinite(input[i]) ? input[i] : 0.0;
      inRing[this.inWrite] = s;
      dryRing[this.dryWrite] = s;
      this.inWrite = (this.inWrite + 1) & RING_MASK;
      this.dryWrite = (this.dryWrite + 1) & RING_MASK;
    }
    this.inCount += n;

    while (this.inCount >= FRAME_SIZE) {
      let inPow = 0.0;
      for (let i = 0; i < FRAME_SIZE; i++) {
        const s = inRing[this.inRead];
        this.inRead = (this.inRead + 1) & RING_MASK;
        f32[i] = s * 32768.0;
        inPow += s * s;
      }
      this.inCount -= FRAME_SIZE;

      const vad = this.exports.j(this.state, this.ptr, this.ptr);
      this.lastVad = Number.isFinite(vad) ? Math.max(0, Math.min(1, vad)) : 1.0;

      const outView = (this.mem && this.f32.buffer !== this.mem.buffer)
        ? (this.f32 = new Float32Array(this.mem.buffer, this.ptr, FRAME_SIZE))
        : this.f32;

      const targetVadGain = this.heavyMode
        ? (this.lastVad < 0.25 ? 0.12 : (this.lastVad < 0.5 ? 0.55 : 1.0))
        : 1.0;
      const mix = this.mix >= 0.99 ? 1.0 : this.mix;
      const dryMix = 1.0 - mix;

      let outPow = 0.0;
      for (let i = 0; i < FRAME_SIZE; i++) {
        this.vadGain += (targetVadGain - this.vadGain) * (targetVadGain > this.vadGain ? 0.04 : 0.008);
        const rawWet = outView[i] / 32768.0;
        const wet = Number.isFinite(rawWet) ? rawWet * this.vadGain : 0.0;
        const dry = dryRing[this.dryRead];
        this.dryRead = (this.dryRead + 1) & RING_MASK;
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

    for (let i = 0; i < n; i++) {
      if (this.outCount > 0) {
        const y = outRing[this.outRead];
        this.outRead = (this.outRead + 1) & RING_MASK;
        this.outCount--;
        out0[i] = Number.isFinite(y) ? y : 0.0;
      } else {
        out0[i] = 0.0;
      }
    }
    for (let c = 1; c < outChannels.length; c++) {
      outChannels[c].set(out0);
    }

    this.frameCount++;
    if (this.telemetry && this.frameCount >= this.telemetryInterval) {
      this.frameCount = 0;
      const msg = this.statsMsg;
      msg.reductionDb = Math.round(this.nrDbSmooth * 10) / 10;
      msg.vadProb = Math.round(this.lastVad * 100) / 100;
      msg.speechProb = msg.vadProb;
      this.port.postMessage(msg);
    }

    return true;
  }
}

registerProcessor('dlp-rnnoise-ns', DlpRnnoiseProcessor);
