// Minimal PNG writer/reader (RGBA, no dependencies) for tools and tests.
import { deflateSync, inflateSync } from 'node:zlib';

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const b = new Uint8Array(12 + data.length), dv = new DataView(b.buffer);
  dv.setUint32(0, data.length);
  b.set(new TextEncoder().encode(type), 4);
  b.set(data, 8);
  dv.setUint32(8 + data.length, crc32(b.subarray(4, 8 + data.length)));
  return b;
}

export function writePng(path, rgba, w, h) {
  const raw = new Uint8Array(h * (1 + w * 4));
  for (let y = 0; y < h; y++) raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (1 + w * 4) + 1);
  const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 6;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())];
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  Deno.writeFileSync(path, out);
}

/** Reads PNGs written by writePng (8-bit RGBA, no interlace, filter 0 only). */
export function readPng(path) {
  const b = Deno.readFileSync(path), dv = new DataView(b.buffer, b.byteOffset);
  let p = 8, w = 0, h = 0;
  const idat = [];
  while (p < b.length) {
    const len = dv.getUint32(p), type = new TextDecoder().decode(b.subarray(p + 4, p + 8));
    if (type === 'IHDR') { w = dv.getUint32(p + 8); h = dv.getUint32(p + 12); }
    if (type === 'IDAT') idat.push(b.subarray(p + 8, p + 8 + len));
    p += 12 + len;
  }
  const z = new Uint8Array(idat.reduce((a, x) => a + x.length, 0));
  let o = 0;
  for (const x of idat) { z.set(x, o); o += x.length; }
  const raw = inflateSync(z);
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) data.set(raw.subarray(y * (1 + w * 4) + 1, (y + 1) * (1 + w * 4)), y * w * 4);
  return { width: w, height: h, data };
}
