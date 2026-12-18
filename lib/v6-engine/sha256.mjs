/**
 * Pure-JS synchronous & WebCrypto-accelerated FIPS 180-4 SHA-256 implementation.
 * Zero Node.js imports so V6 hashing, bank digests, and deterministic seeds run identically in browsers and Workers.
 */
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

const W = new Uint32Array(64);
const encoder = new TextEncoder();

export function sha256BytesHex(bytes) {
  const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const len = input.length;
  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  const bitLenLo = (len * 8) >>> 0;
  const paddedLen = ((len + 9 + 63) >> 6) << 6;
  const padded = new Uint8Array(paddedLen);
  padded.set(input, 0);
  padded[len] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let t = 0; t < 16; t++) {
      const i = offset + (t << 2);
      W[t] = (padded[i] << 24) | (padded[i + 1] << 16) | (padded[i + 2] << 8) | padded[i + 3];
    }
    for (let t = 16; t < 64; t++) {
      const s0w = W[t - 15];
      const s1w = W[t - 2];
      const s0 = ((s0w >>> 7) | (s0w << 25)) ^ ((s0w >>> 18) | (s0w << 14)) ^ (s0w >>> 3);
      const s1 = ((s1w >>> 17) | (s1w << 15)) ^ ((s1w >>> 19) | (s1w << 13)) ^ (s1w >>> 10);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) | 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let t = 0; t < 64; t++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[t] + W[t]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) | 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) | 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) | 0;
    }

    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
    h5 = (h5 + f) | 0;
    h6 = (h6 + g) | 0;
    h7 = (h7 + h) | 0;
  }

  const words = [h0, h1, h2, h3, h4, h5, h6, h7];
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += (words[i] >>> 0).toString(16).padStart(8, '0');
  }
  return out;
}

export function sha256Utf8Hex(text) {
  return sha256BytesHex(encoder.encode(String(text)));
}

export async function sha256HexAsync(bytesOrText) {
  const bytes =
    typeof bytesOrText === 'string'
      ? encoder.encode(bytesOrText)
      : bytesOrText instanceof Uint8Array
        ? bytesOrText
        : new Uint8Array(bytesOrText);
  if (typeof globalThis.crypto?.subtle?.digest === 'function') {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    const view = new Uint8Array(digest);
    let out = '';
    for (let i = 0; i < view.length; i++) {
      out += view[i].toString(16).padStart(2, '0');
    }
    return out;
  }
  return sha256BytesHex(bytes);
}

/**
 * Incremental FIPS 180-4 SHA-256 hasher using a fixed 4 KB scratch UTF-8 buffer.
 * Avoids multi-hundred-megabyte canonical string & Uint8Array allocations on mobile Safari.
 */
export class Sha256Stream {
  constructor() {
    this.h0 = 0x6a09e667;
    this.h1 = 0xbb67ae85;
    this.h2 = 0x3c6ef372;
    this.h3 = 0xa54ff53a;
    this.h4 = 0x510e527f;
    this.h5 = 0x9b05688c;
    this.h6 = 0x1f83d9ab;
    this.h7 = 0x5be0cd19;
    this.block = new Uint8Array(64);
    this.blockLen = 0;
    this.totalBytes = 0;
    this.strBuf = new Uint8Array(4096);
  }

  reset() {
    this.h0 = 0x6a09e667;
    this.h1 = 0xbb67ae85;
    this.h2 = 0x3c6ef372;
    this.h3 = 0xa54ff53a;
    this.h4 = 0x510e527f;
    this.h5 = 0x9b05688c;
    this.h6 = 0x1f83d9ab;
    this.h7 = 0x5be0cd19;
    this.blockLen = 0;
    this.totalBytes = 0;
  }

  _compress(chunk, offset) {
    for (let t = 0; t < 16; t++) {
      const i = offset + (t << 2);
      W[t] = (chunk[i] << 24) | (chunk[i + 1] << 16) | (chunk[i + 2] << 8) | chunk[i + 3];
    }
    for (let t = 16; t < 64; t++) {
      const s0w = W[t - 15];
      const s1w = W[t - 2];
      const s0 = ((s0w >>> 7) | (s0w << 25)) ^ ((s0w >>> 18) | (s0w << 14)) ^ (s0w >>> 3);
      const s1 = ((s1w >>> 17) | (s1w << 15)) ^ ((s1w >>> 19) | (s1w << 13)) ^ (s1w >>> 10);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) | 0;
    }

    let a = this.h0;
    let b = this.h1;
    let c = this.h2;
    let d = this.h3;
    let e = this.h4;
    let f = this.h5;
    let g = this.h6;
    let h = this.h7;

    for (let t = 0; t < 64; t++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[t] + W[t]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) | 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) | 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) | 0;
    }

    this.h0 = (this.h0 + a) | 0;
    this.h1 = (this.h1 + b) | 0;
    this.h2 = (this.h2 + c) | 0;
    this.h3 = (this.h3 + d) | 0;
    this.h4 = (this.h4 + e) | 0;
    this.h5 = (this.h5 + f) | 0;
    this.h6 = (this.h6 + g) | 0;
    this.h7 = (this.h7 + h) | 0;
  }

  updateBytes(bytes, len = bytes.length) {
    let offset = 0;
    this.totalBytes += len;
    if (this.blockLen > 0) {
      const take = Math.min(64 - this.blockLen, len);
      this.block.set(bytes.subarray(0, take), this.blockLen);
      this.blockLen += take;
      offset += take;
      if (this.blockLen === 64) {
        this._compress(this.block, 0);
        this.blockLen = 0;
      }
    }
    while (offset + 64 <= len) {
      this._compress(bytes, offset);
      offset += 64;
    }
    if (offset < len) {
      this.block.set(bytes.subarray(offset, len), 0);
      this.blockLen = len - offset;
    }
  }

  updateAscii(str) {
    const n = str.length;
    if (n <= this.strBuf.length) {
      for (let i = 0; i < n; i++) {
        this.strBuf[i] = str.charCodeAt(i);
      }
      this.updateBytes(this.strBuf, n);
      return;
    }
    this.updateUtf8(str);
  }

  updateUtf8(str) {
    const s = String(str);
    const n = s.length;
    if (n === 0) return;
    // Fast-path for short/medium ASCII strings (covers ~95% of JSON keys, IDs, numbers, and syntax)
    if (n <= this.strBuf.length) {
      let ascii = true;
      for (let i = 0; i < n; i++) {
        const code = s.charCodeAt(i);
        if (code >= 0x80) {
          ascii = false;
          break;
        }
        this.strBuf[i] = code;
      }
      if (ascii) {
        this.updateBytes(this.strBuf, n);
        return;
      }
    }
    let remaining = s;
    while (remaining.length > 0) {
      const res = encoder.encodeInto(remaining, this.strBuf);
      if (res.written > 0) {
        this.updateBytes(this.strBuf, res.written);
      }
      if (res.read >= remaining.length) break;
      if (res.read === 0) {
        // Fallback for strings > strBuf chunk on surrogate boundary
        const full = encoder.encode(remaining);
        this.updateBytes(full, full.length);
        break;
      }
      remaining = remaining.slice(res.read);
    }
  }

  digestHex() {
    const bitLenHi = Math.floor((this.totalBytes * 8) / 0x100000000);
    const bitLenLo = (this.totalBytes * 8) >>> 0;
    this.block[this.blockLen++] = 0x80;
    if (this.blockLen > 56) {
      this.block.fill(0, this.blockLen, 64);
      this._compress(this.block, 0);
      this.blockLen = 0;
    }
    this.block.fill(0, this.blockLen, 56);
    const view = new DataView(this.block.buffer, this.block.byteOffset, 64);
    view.setUint32(56, bitLenHi, false);
    view.setUint32(60, bitLenLo, false);
    this._compress(this.block, 0);

    const words = [this.h0, this.h1, this.h2, this.h3, this.h4, this.h5, this.h6, this.h7];
    let out = '';
    for (let i = 0; i < 8; i++) {
      out += (words[i] >>> 0).toString(16).padStart(8, '0');
    }
    return out;
  }
}

const SIMPLE_KEY_RE = /^[\x20\x21\x23-\x5b\x5d-\x7e]*$/;

function streamCanonicalNode(stream, x) {
  if (x === null) {
    stream.updateAscii('null');
    return;
  }
  const t = typeof x;
  if (t === 'boolean') {
    stream.updateAscii(x ? 'true' : 'false');
    return;
  }
  if (t === 'number') {
    stream.updateAscii(Number.isFinite(x) ? String(x) : 'null');
    return;
  }
  if (t === 'string') {
    if (SIMPLE_KEY_RE.test(x)) {
      stream.updateAscii('"');
      stream.updateAscii(x);
      stream.updateAscii('"');
    } else {
      stream.updateUtf8(JSON.stringify(x));
    }
    return;
  }
  if (Array.isArray(x)) {
    stream.updateAscii('[');
    for (let i = 0; i < x.length; i++) {
      if (i > 0) stream.updateAscii(',');
      streamCanonicalNode(stream, x[i]);
    }
    stream.updateAscii(']');
    return;
  }
  if (t === 'object') {
    stream.updateAscii('{');
    const keys = Object.keys(x);
    if (keys.length > 1) keys.sort();
    let wrote = false;
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = x[k];
      if (v === undefined) continue;
      if (wrote) stream.updateAscii(',');
      wrote = true;
      if (SIMPLE_KEY_RE.test(k)) {
        stream.updateAscii('"');
        stream.updateAscii(k);
        stream.updateAscii('":');
      } else {
        stream.updateUtf8(JSON.stringify(k));
        stream.updateAscii(':');
      }
      streamCanonicalNode(stream, v);
    }
    stream.updateAscii('}');
    return;
  }
  stream.updateUtf8(String(JSON.stringify(x)));
}

const sharedStream = new Sha256Stream();
let sharedStreamBusy = false;

export function sha256CanonicalHex(x) {
  if (sharedStreamBusy) {
    const stream = new Sha256Stream();
    streamCanonicalNode(stream, x);
    return stream.digestHex();
  }
  sharedStreamBusy = true;
  try {
    sharedStream.reset();
    streamCanonicalNode(sharedStream, x);
    return sharedStream.digestHex();
  } finally {
    sharedStreamBusy = false;
  }
}

