// Renders frames of the port (and optionally the original) to PNG contact sheets.
//
//   deno run --allow-read --allow-write tools/render.js [--every 2] [--from 0] [--to 300] [--orig]
//
// Writes tools/output/port-NNN.png (and orig-NNN.png): 4x4 frames per sheet.
import { runPort, load } from './tests/lib/load.js';
import { runOriginal } from './harness/original.js';
import { writePng } from './tests/lib/png.js';

const arg = (k, d) => (Deno.args.includes(k) ? +Deno.args[Deno.args.indexOf(k) + 1] : d);
const EVERY = arg('--every', 2), FROM = arg('--from', 0), TO = arg('--to', 280);
const OUT = new URL('./output/', import.meta.url);
Deno.mkdirSync(OUT, { recursive: true });

function sheets(prefix, frames, W, H) {
  const PER = 16;
  const list = [];
  for (let s = 0; s * PER < frames.length; s++) {
    const items = frames.slice(s * PER, s * PER + PER);
    const big = new Uint8ClampedArray(W * 4 * H * 4 * 4);
    for (let i = 3; i < big.length; i += 4) big[i] = 255;
    items.forEach((it, i) => {
      const ox = (i % 4) * W, oy = Math.floor(i / 4) * H;
      for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
        const s4 = (y * W + x) * 4, d4 = ((oy + y) * W * 4 + ox + x) * 4;
        for (let k = 0; k < 4; k++) big[d4 + k] = it.rgba[s4 + k];
      }
    });
    const name = `${prefix}-${String(s).padStart(3, '0')}.png`;
    writePng(new URL(name, OUT), big, W * 4, H * 4);
    list.push(`${name}: ${items[0].t.toFixed(1)}s - ${items.at(-1).t.toFixed(1)}s`);
  }
  return list;
}

// Port
const frames = [];
let next = FROM;
runPort(() => false, {
  seconds: TO,
  onFrame: (X, f) => {
    const t = f / X.clock.FRAME_HZ;
    if (t >= next) {
      const img = { data: new Uint8ClampedArray(X.vic.FRAME_W * X.vic.FRAME_H * 4) };
      X.vic.render(img);
      frames.push({ t, rgba: img.data });
      next += EVERY;
    }
  },
});
const X = globalThis.XMAS;
console.log(sheets('port', frames, X.vic.FRAME_W, X.vic.FRAME_H).join('\n'));

// Original, drawn with the same renderer
if (Deno.args.includes('--orig')) {
  const R = load();     // fresh namespace for its vic
  const of = [];
  let nx = FROM;
  try {
    runOriginal(R.BASIC_COST, () => false, {
      onFrame: (m, f) => {
        const t = f / R.clock.FRAME_HZ;
        if (t > TO) throw new Error('stop');
        if (t >= nx) {
          R.vic.regs.set(m.vic.subarray(0, 64));
          R.vic.screen.set(m.ram.subarray(0x400, 0x800));
          R.vic.color.set(m.color);
          R.vic.spriteData = (p) => m.ram.subarray(p * 64, p * 64 + 64);
          const img = { data: new Uint8ClampedArray(R.vic.FRAME_W * R.vic.FRAME_H * 4) };
          R.vic.render(img);
          of.push({ t, rgba: img.data });
          nx += EVERY;
        }
      },
    });
  } catch (e) { if (e.message !== 'stop') throw e; }
  console.log(sheets('orig', of, R.vic.FRAME_W, R.vic.FRAME_H).join('\n'));
}
