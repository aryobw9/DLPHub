// Zero-dependency pure-JS RFC 8032 Ed25519 + RFC 6234 SHA-512.
// Works identically over plain HTTP (no crypto.subtle requirement) and in Node 24 tests.
(function (global) {
  'use strict';

  const MASK64 = 0xffffffffffffffffn;
  const SHA512_K = [
    0x428a2f98d728ae22n, 0x7137449123ef65cdn, 0xb5c0fbcfec4d3b2fn, 0xe9b5dba58189dbbcn,
    0x3956c25bf348b538n, 0x59f111f1b605d019n, 0x923f82a4af194f9bn, 0xab1c5ed5da6d8118n,
    0xd807aa98a3030242n, 0x12835b0145706fben, 0x243185be4ee4b28cn, 0x550c7dc3d5ffb4e2n,
    0x72be5d74f27b896fn, 0x80deb1fe3b1696b1n, 0x9bdc06a725c71235n, 0xc19bf174cf692694n,
    0xe49b69c19ef14ad2n, 0xefbe4786384f25e3n, 0x0fc19dc68b8cd5b5n, 0x240ca1cc77ac9c65n,
    0x2de92c6f592b0275n, 0x4a7484aa6ea6e483n, 0x5cb0a9dcbd41fbd4n, 0x76f988da831153b5n,
    0x983e5152ee66dfabn, 0xa831c66d2db43210n, 0xb00327c898fb213fn, 0xbf597fc7beef0ee4n,
    0xc6e00bf33da88fc2n, 0xd5a79147930aa725n, 0x06ca6351e003826fn, 0x142929670a0e6e70n,
    0x27b70a8546d22ffcn, 0x2e1b21385c26c926n, 0x4d2c6dfc5ac42aedn, 0x53380d139d95b3dfn,
    0x650a73548baf63den, 0x766a0abb3c77b2a8n, 0x81c2c92e47edaee6n, 0x92722c851482353bn,
    0xa2bfe8a14cf10364n, 0xa81a664bbc423001n, 0xc24b8b70d0f89791n, 0xc76c51a30654be30n,
    0xd192e819d6ef5218n, 0xd69906245565a910n, 0xf40e35855771202an, 0x106aa07032bbd1b8n,
    0x19a4c116b8d2d0c8n, 0x1e376c085141ab53n, 0x2748774cdf8eeb99n, 0x34b0bcb5e19b48a8n,
    0x391c0cb3c5c95a63n, 0x4ed8aa4ae3418acbn, 0x5b9cca4f7763e373n, 0x682e6ff3d6b2b8a3n,
    0x748f82ee5defb2fcn, 0x78a5636f43172f60n, 0x84c87814a1f0ab72n, 0x8cc702081a6439ecn,
    0x90befffa23631e28n, 0xa4506cebde82bde9n, 0xbef9a3f7b2c67915n, 0xc67178f2e372532bn,
    0xca273eceea26619cn, 0xd186b8c721c0c207n, 0xeada7dd6cde0eb1en, 0xf57d4f7fee6ed178n,
    0x06f067aa72176fban, 0x0a637dc5a2c898a6n, 0x113f9804bef90daen, 0x1b710b35131c471bn,
    0x28db77f523047d84n, 0x32caab7b40c72493n, 0x3c9ebe0a15c9bebcn, 0x431d67c49c100d4cn,
    0x4cc5d4becb3e42b6n, 0x597f299cfc657e2an, 0x5fcb6fab3ad6faecn, 0x6c44198c4a475817n,
  ];
  const SHA512_IV = [
    0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n,
    0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n,
  ];

  function rotr64(x, n) {
    return ((x >> n) | (x << (64n - n))) & MASK64;
  }

  function sha512(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    const len = bytes.length;
    const totalLen = Math.ceil((len + 17) / 128) * 128;
    const padded = new Uint8Array(totalLen);
    padded.set(bytes, 0);
    padded[len] = 0x80;
    const bitLen = BigInt(len) * 8n;
    const view = new DataView(padded.buffer);
    view.setBigUint64(totalLen - 16, bitLen >> 64n, false);
    view.setBigUint64(totalLen - 8, bitLen & MASK64, false);

    let [h0, h1, h2, h3, h4, h5, h6, h7] = SHA512_IV;
    const w = new Array(80);
    for (let off = 0; off < totalLen; off += 128) {
      for (let i = 0; i < 16; i++) {
        w[i] = view.getBigUint64(off + i * 8, false);
      }
      for (let i = 16; i < 80; i++) {
        const s0 = rotr64(w[i - 15], 1n) ^ rotr64(w[i - 15], 8n) ^ (w[i - 15] >> 7n);
        const s1 = rotr64(w[i - 2], 19n) ^ rotr64(w[i - 2], 61n) ^ (w[i - 2] >> 6n);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) & MASK64;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 80; i++) {
        const S1 = rotr64(e, 14n) ^ rotr64(e, 18n) ^ rotr64(e, 41n);
        const ch = (e & f) ^ ((~e & MASK64) & g);
        const temp1 = (h + S1 + ch + SHA512_K[i] + w[i]) & MASK64;
        const S0 = rotr64(a, 28n) ^ rotr64(a, 34n) ^ rotr64(a, 39n);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) & MASK64;
        h = g; g = f; f = e; e = (d + temp1) & MASK64;
        d = c; c = b; b = a; a = (temp1 + temp2) & MASK64;
      }
      h0 = (h0 + a) & MASK64; h1 = (h1 + b) & MASK64;
      h2 = (h2 + c) & MASK64; h3 = (h3 + d) & MASK64;
      h4 = (h4 + e) & MASK64; h5 = (h5 + f) & MASK64;
      h6 = (h6 + g) & MASK64; h7 = (h7 + h) & MASK64;
    }

    const out = new Uint8Array(64);
    const outView = new DataView(out.buffer);
    [h0, h1, h2, h3, h4, h5, h6, h7].forEach((val, idx) => {
      outView.setBigUint64(idx * 8, val, false);
    });
    return out;
  }

  // SHA-256 only needed for deriving UID/fingerprint in Web mode if desired
  const P = (1n << 255n) - 19n;
  const L = (1n << 252n) + 27742317777372353535851937790883648493n;

  function mod(a, m) {
    const r = a % m;
    return r >= 0n ? r : r + m;
  }

  function modPow(base, exp, m) {
    let res = 1n;
    let b = mod(base, m);
    let e = exp;
    while (e > 0n) {
      if (e & 1n) res = (res * b) % m;
      b = (b * b) % m;
      e >>= 1n;
    }
    return res;
  }

  function modInv(a, m) {
    return modPow(a, m - 2n, m);
  }

  const D = mod(-121665n * modInv(121666n, P), P);
  const D2 = mod(2n * D, P);
  const SQRT_M1 = modPow(2n, (P - 1n) / 4n, P);
  const BY = mod(4n * modInv(5n, P), P);
  const BX = (() => {
    const y2 = mod(BY * BY, P);
    const u = mod(y2 - 1n, P);
    const v = mod(D * y2 + 1n, P);
    const uv3 = mod(u * modPow(v, 3n, P), P);
    let x = mod(u * modPow(v, 3n, P) * modPow(mod(u * modPow(v, 7n, P), P), (P - 5n) / 8n, P), P);
    if (mod(v * x * x, P) !== u) x = mod(x * SQRT_M1, P);
    if (mod(v * x * x, P) !== u) throw new Error('Ed25519 base point init failed');
    if ((x & 1n) !== 0n) x = P - x;
    void uv3;
    return x;
  })();

  const ZERO = [0n, 1n, 1n, 0n];
  const BASE = [BX, BY, 1n, mod(BX * BY, P)];

  // Complete extended Twisted Edwards addition (a = -1): add-2008-hwcd-3
  function pointAdd(p1, p2) {
    const [X1, Y1, Z1, T1] = p1;
    const [X2, Y2, Z2, T2] = p2;
    const A = mod((Y1 - X1) * (Y2 - X2), P);
    const B = mod((Y1 + X1) * (Y2 + X2), P);
    const C = mod(D2 * T1 * T2, P);
    const Dp = mod(2n * Z1 * Z2, P);
    const E = mod(B - A, P);
    const F = mod(Dp - C, P);
    const G = mod(Dp + C, P);
    const H = mod(B + A, P);
    return [mod(E * F, P), mod(G * H, P), mod(F * G, P), mod(E * H, P)];
  }

  function scalarMul(point, scalar) {
    let acc = ZERO;
    let add = point;
    let k = scalar;
    while (k > 0n) {
      if (k & 1n) acc = pointAdd(acc, add);
      add = pointAdd(add, add);
      k >>= 1n;
    }
    return acc;
  }

  function bytesToBigIntLE(bytes) {
    let res = 0n;
    for (let i = bytes.length - 1; i >= 0; i--) {
      res = (res << 8n) | BigInt(bytes[i]);
    }
    return res;
  }

  function bigIntToBytesLE(n, len) {
    const out = new Uint8Array(len);
    let v = n;
    for (let i = 0; i < len; i++) {
      out[i] = Number(v & 0xffn);
      v >>= 8n;
    }
    return out;
  }

  function encodePoint(pt) {
    const zi = modInv(pt[2], P);
    const x = mod(pt[0] * zi, P);
    const y = mod(pt[1] * zi, P);
    const out = bigIntToBytesLE(y, 32);
    out[31] |= Number((x & 1n) << 7n);
    return out;
  }

  function concatBytes(...arrays) {
    let total = 0;
    for (const a of arrays) total += a.length;
    const out = new Uint8Array(total);
    let off = 0;
    for (const a of arrays) {
      out.set(a, off);
      off += a.length;
    }
    return out;
  }

  function clampScalar(bytes32) {
    const out = new Uint8Array(bytes32);
    out[0] &= 248;
    out[31] &= 127;
    out[31] |= 64;
    return out;
  }

  function bytesToB64(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (typeof Buffer !== 'undefined' && typeof btoa !== 'function') {
      return Buffer.from(u8).toString('base64');
    }
    let bin = '';
    for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
    return btoa(bin);
  }

  function b64ToBytes(b64) {
    const clean = String(b64 || '').trim();
    if (typeof Buffer !== 'undefined' && typeof atob !== 'function') {
      return new Uint8Array(Buffer.from(clean, 'base64'));
    }
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function bytesToHex(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += bytes[i].toString(16).padStart(2, '0');
    return s;
  }

  function toMessageBytes(message) {
    if (message instanceof Uint8Array) return message;
    if (typeof message === 'string') return new TextEncoder().encode(message);
    return new Uint8Array(message);
  }

  function publicKeyFromSeed(seedInput) {
    const seed = seedInput instanceof Uint8Array ? seedInput : b64ToBytes(seedInput);
    if (seed.length !== 32) throw new Error('Ed25519 seed must be 32 bytes');
    const h = sha512(seed);
    const s = bytesToBigIntLE(clampScalar(h.subarray(0, 32)));
    return encodePoint(scalarMul(BASE, s));
  }

  function sign(seedInput, message) {
    const seed = seedInput instanceof Uint8Array ? seedInput : b64ToBytes(seedInput);
    if (seed.length !== 32) throw new Error('Ed25519 seed must be 32 bytes');
    const msg = toMessageBytes(message);
    const h = sha512(seed);
    const s = bytesToBigIntLE(clampScalar(h.subarray(0, 32)));
    const prefix = h.subarray(32, 64);
    const A = encodePoint(scalarMul(BASE, s));
    const r = mod(bytesToBigIntLE(sha512(concatBytes(prefix, msg))), L);
    const R = encodePoint(scalarMul(BASE, r));
    const k = mod(bytesToBigIntLE(sha512(concatBytes(R, A, msg))), L);
    const S = mod(r + k * s, L);
    return concatBytes(R, bigIntToBytesLE(S, 32));
  }

  function generateKeypair() {
    const seed = new Uint8Array(32);
    if (global.crypto && typeof global.crypto.getRandomValues === 'function') {
      global.crypto.getRandomValues(seed);
    } else {
      throw new Error('CSPRNG unavailable');
    }
    const pub = publicKeyFromSeed(seed);
    return {
      seed,
      publicKey: pub,
      seedB64: bytesToB64(seed),
      publicKeyB64: bytesToB64(pub),
      seedHex: bytesToHex(seed),
    };
  }

  global.DLP_ED25519 = {
    generateKeypair,
    publicKeyFromSeed,
    sign,
    bytesToB64,
    b64ToBytes,
    bytesToHex,
  };
})(typeof window !== 'undefined' ? window : globalThis);
