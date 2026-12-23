// Browser stand-in for the three node:crypto functions Spot uses. SHA-256 is synchronous, as in Node.
const primes = (n) => { const out = []; for (let i = 2; out.length < n; i++) if (out.every((p) => i % p)) out.push(i); return out; };
const frac = (x) => ((x - Math.floor(x)) * 2 ** 32) | 0;
const P = primes(64);
const K = P.map((p) => frac(Math.cbrt(p)));
const H0 = P.slice(0, 8).map((p) => frac(Math.sqrt(p)));
const rot = (x, n) => (x >>> n) | (x << (32 - n));

export function sha256(text) {
  const src = new TextEncoder().encode(text);
  const len = (((src.length + 8) >> 6) + 1) << 6;
  const buf = new Uint8Array(len);
  buf.set(src);
  buf[src.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(len - 8, Math.floor((src.length * 8) / 2 ** 32));
  view.setUint32(len - 4, (src.length * 8) >>> 0);
  const h = H0.slice();
  const w = new Int32Array(64);
  for (let o = 0; o < len; o += 64) {
    for (let i = 0; i < 64; i++) {
      if (i < 16) { w[i] = view.getInt32(o + i * 4); continue; }
      const a = w[i - 15], b = w[i - 2];
      w[i] = (w[i - 16] + (rot(a, 7) ^ rot(a, 18) ^ (a >>> 3)) + w[i - 7] + (rot(b, 17) ^ rot(b, 19) ^ (b >>> 10))) | 0;
    }
    let [a, b, c, d, e, f, g, q] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (q + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      q = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, q].forEach((v, i) => { h[i] = (h[i] + v) | 0; });
  }
  return h.map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
}
export function createHash(name) {
  if (name !== 'sha256') throw new Error(`unsupported hash ${name}`);
  let text = '';
  return { update(s) { text += s; return this; }, digest: () => sha256(text) };
}
export const randomUUID = () => globalThis.crypto.randomUUID();
export function randomBytes(n) {
  const b = globalThis.crypto.getRandomValues(new Uint8Array(n));
  return { toString: () => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('') };
}
