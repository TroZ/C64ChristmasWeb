// Reads the original 1541 disk image and builds the C64 memory image the demo runs from.
const SECTORS = [0, ...Array(17).fill(21), ...Array(7).fill(19), ...Array(6).fill(18), ...Array(5).fill(17)];
const offset = (t, s) => (SECTORS.slice(1, t).reduce((a, b) => a + b, 0) + s) * 256;

export const DISK = new URL('../../orig/Seasons Greetings [Commodore].d64', import.meta.url);

/** @returns {{name:string, data:Uint8Array}[]} PRG files in directory order */
export function readDisk(bytes = Deno.readFileSync(DISK)) {
  const files = [];
  let [t, s] = [18, 1];
  while (t) {
    const dir = bytes.subarray(offset(t, s), offset(t, s) + 256);
    for (let i = 0; i < 8; i++) {
      const e = dir.subarray(i * 32, i * 32 + 32);
      if (!e[2]) continue;
      const name = String.fromCharCode(...e.subarray(5, 21)).replace(/\xa0+$/, '');
      const parts = [];
      let [ft, fs] = [e[3], e[4]];
      while (ft) {
        const sec = bytes.subarray(offset(ft, fs), offset(ft, fs) + 256);
        parts.push(sec[0] ? sec.subarray(2) : sec.subarray(2, sec[1] + 1));
        [ft, fs] = [sec[0], sec[1]];
      }
      const data = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
      let o = 0;
      for (const p of parts) { data.set(p, o); o += p.length; }
      files.push({ name, data });
    }
    [t, s] = [dir[0], dir[1]];
  }
  return files;
}

/** 64 KB memory image after LOAD "COMMODORE DEMO", "PART2",8,1 and "PART3",8,1. */
export function loadImage() {
  const mem = new Uint8Array(65536);
  for (const f of readDisk()) {
    const la = f.data[0] | (f.data[1] << 8);
    mem.set(f.data.subarray(2), la);
  }
  return mem;
}
