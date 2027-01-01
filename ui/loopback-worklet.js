// Static AudioWorkletProcessor ('dlp-loopback-src') for WASAPI screen-share system audio.
// Node config: numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2].
// Receives interleaved 48 kHz stereo Float32Array PCM chunks via port.onmessage (or { type: 'dispose' }).
// Automatically resamples from 48 kHz to the active AudioContext sampleRate via linear
// interpolation when mismatched (e.g. 44.1 kHz OS outputs) with zero allocations inside process().

const SOURCE_SR = 48000;
const RING_CAP = 16384;      // Power of 2: 8192 stereo pairs (~170 ms @ 48 kHz)
const RING_MASK = RING_CAP - 1;
const MAX_RING_LEN = 5760;   // 2880 stereo pairs (~60 ms @ 48 kHz drift cap)

class DlpLoopbackSrc extends AudioWorkletProcessor {
  constructor() {
    super();

    this.disposed = false;

    // Pre-allocated interleaved stereo ring buffer [L0, R0, L1, R1, ...]
    this.buf = new Float32Array(RING_CAP);
    this.r = 0;
    this.w = 0;
    this.len = 0; // Always even (number of floats stored)

    // Sample-rate conversion state
    const outSr = (typeof sampleRate === 'number' && Number.isFinite(sampleRate) && sampleRate >= 8000)
      ? sampleRate
      : SOURCE_SR;
    this.passthrough = Math.abs(outSr - SOURCE_SR) <= 1;
    this.step = SOURCE_SR / outSr;
    this.frac = 0.0;
    this.prevL = 0.0;
    this.prevR = 0.0;
    this.curL = 0.0;
    this.curR = 0.0;
    this.hasCur = false;

    this.port.onmessage = (ev) => {
      const msg = ev && ev.data;
      if (!msg) return;
      if (msg instanceof Float32Array) {
        this._push(msg);
      } else if (typeof msg === 'object' && msg.type === 'dispose') {
        this.disposed = true;
      }
    };
  }

  _push(chunk) {
    // Keep strictly interleaved stereo pairs (even length)
    let n = chunk.length & ~1;
    if (n === 0) return;

    let srcOffset = 0;
    if (n > MAX_RING_LEN) {
      srcOffset = n - MAX_RING_LEN;
      n = MAX_RING_LEN;
    }

    // Drift cap: drop oldest stereo pairs cleanly before writing
    const excess = (this.len + n) - MAX_RING_LEN;
    if (excess > 0) {
      const drop = Math.min(this.len, (excess + 1) & ~1);
      this.r = (this.r + drop) & RING_MASK;
      this.len -= drop;
    }

    const buf = this.buf;
    let w = this.w;
    for (let i = srcOffset; i < srcOffset + n; i++) {
      const s = chunk[i];
      buf[w] = Number.isFinite(s) ? s : 0.0;
      w = (w + 1) & RING_MASK;
    }
    this.w = w;
    this.len += n;
  }

  process(_inputs, outputs) {
    if (this.disposed) return false;
    const out = outputs[0];
    if (!out || out.length === 0) return true;

    const outL = out[0];
    const outR = out.length > 1 ? out[1] : null;
    const frames = outL.length;
    const buf = this.buf;

    if (this.passthrough) {
      // Exact 1:1 48 kHz passthrough (zero resampling overhead)
      let r = this.r;
      let len = this.len;
      for (let i = 0; i < frames; i++) {
        if (len >= 2) {
          const l = buf[r];
          const rv = buf[(r + 1) & RING_MASK];
          r = (r + 2) & RING_MASK;
          len -= 2;
          outL[i] = l;
          if (outR) outR[i] = rv;
        } else {
          outL[i] = 0.0;
          if (outR) outR[i] = 0.0;
        }
      }
      this.r = r;
      this.len = len;
      return true;
    }

    // Linear-interpolation resampler preserving fractional phase & previous stereo pair across quanta
    let r = this.r;
    let len = this.len;
    let frac = this.frac;
    const step = this.step;
    let prevL = this.prevL;
    let prevR = this.prevR;
    let curL = this.curL;
    let curR = this.curR;
    let hasCur = this.hasCur;

    for (let i = 0; i < frames; i++) {
      if (!hasCur) {
        if (len >= 2) {
          curL = buf[r];
          curR = buf[(r + 1) & RING_MASK];
          r = (r + 2) & RING_MASK;
          len -= 2;
          hasCur = true;
          frac = 0.0;
        } else {
          outL[i] = 0.0;
          if (outR) outR[i] = 0.0;
          prevL = 0.0;
          prevR = 0.0;
          curL = 0.0;
          curR = 0.0;
          continue;
        }
      }

      const l = prevL + (curL - prevL) * frac;
      const rv = prevR + (curR - prevR) * frac;
      outL[i] = Number.isFinite(l) ? l : 0.0;
      if (outR) outR[i] = Number.isFinite(rv) ? rv : 0.0;

      frac += step;
      while (frac >= 1.0) {
        frac -= 1.0;
        prevL = curL;
        prevR = curR;
        if (len >= 2) {
          curL = buf[r];
          curR = buf[(r + 1) & RING_MASK];
          r = (r + 2) & RING_MASK;
          len -= 2;
        } else {
          curL = 0.0;
          curR = 0.0;
          hasCur = false;
          frac = 0.0;
          break;
        }
      }
    }

    this.r = r;
    this.len = len;
    this.frac = frac;
    this.prevL = prevL;
    this.prevR = prevR;
    this.curL = curL;
    this.curR = curR;
    this.hasCur = hasCur;
    return true;
  }
}

registerProcessor('dlp-loopback-src', DlpLoopbackSrc);
