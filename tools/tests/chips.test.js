// The virtual chips on their own: SID sound core, VIC-II renderer and the clock.
import assert from 'node:assert/strict';
import { load, ENGINE } from './lib/load.js';

const RATE = 48000;

function sid() {
  const X = load(ENGINE);
  return globalThis.SidCore(RATE, X.clock.CPU_HZ);
}
function renderSeconds(core, s) {
  const out = new Float32Array(Math.round(RATE * s));
  core.render(out, 0, out.length);
  return out;
}
const rms = (a) => Math.sqrt(a.reduce((t, x) => t + x * x, 0) / a.length);

Deno.test('SID: a gated triangle note sounds at the programmed pitch, then releases to silence', () => {
  const core = sid();
  const reg = 7493;                         // 456.8 Hz on an NTSC C64
  core.write(0x00, reg & 255); core.write(0x01, reg >> 8);
  core.write(0x05, 0x00); core.write(0x06, 0xf0);   // instant attack, full sustain, fastest release
  core.write(0x18, 0x0f);
  core.write(0x04, 0x11);                   // triangle + gate
  renderSeconds(core, 0.05);
  const tone = renderSeconds(core, 1);
  assert.ok(rms(tone) > 0.05, `too quiet: ${rms(tone)}`);
  const mean = tone.reduce((a, b) => a + b, 0) / tone.length;
  let rises = 0;
  for (let i = 1; i < tone.length; i++) if (tone[i - 1] < mean && tone[i] >= mean) rises++;
  const hz = (reg * 1022727) / 2 ** 24;
  assert.ok(Math.abs(rises - hz) < 3, `measured ${rises} Hz, expected ${hz.toFixed(1)} Hz`);

  core.write(0x04, 0x10);                   // gate off
  renderSeconds(core, 0.1);
  assert.ok(rms(renderSeconds(core, 0.1)) < 0.002, 'still sounding after release');
});

Deno.test('SID: master volume 0 is silent and a low-pass filter darkens noise', () => {
  const core = sid();
  core.write(0x0e, 0xff); core.write(0x0f, 0xff);
  core.write(0x13, 0x00); core.write(0x14, 0xf0);
  core.write(0x12, 0x81);                   // voice 3 noise + gate
  core.write(0x18, 0x00);
  assert.ok(rms(renderSeconds(core, 0.1)) < 1e-4);

  core.write(0x18, 0x0f);
  const open = renderSeconds(core, 0.2);
  core.write(0x15, 0x00); core.write(0x16, 0x10);   // low cutoff
  core.write(0x17, 0x04);                   // route voice 3 through the filter
  core.write(0x18, 0x1f);                   // low-pass, volume 15
  renderSeconds(core, 0.05);
  const filtered = renderSeconds(core, 0.2);
  // High-frequency content: mean absolute sample-to-sample difference.
  const hf = (a) => a.reduce((t, x, i) => (i ? t + Math.abs(x - a[i - 1]) : 0), 0) / a.length;
  assert.ok(hf(filtered) < hf(open) / 4, `open ${hf(open)}, filtered ${hf(filtered)}`);
});

Deno.test('VIC: border, background and a character render with the right colours and shape', () => {
  const X = load(ENGINE);
  const { vic } = X;
  vic.reset();
  vic.charRom = X.assets.chargen;
  vic.regs[0x20] = 14; vic.regs[0x21] = 6;
  vic.regs[0x11] = 0x1b; vic.regs[0x16] = 0x08;
  vic.screen[0] = 1; vic.color[0] = 1;      // white "A" in the top-left cell
  const img = { data: new Uint8ClampedArray(vic.FRAME_W * vic.FRAME_H * 4) };
  vic.render(img);
  const px = (x, y) => [...img.data.subarray((y * vic.FRAME_W + x) * 4, (y * vic.FRAME_W + x) * 4 + 3)];
  assert.deepEqual(px(0, 0), vic.PALETTE[14]);
  assert.deepEqual(px(vic.DISP_X + 100, vic.DISP_Y + 100), vic.PALETTE[6]);
  const rows = [0x18, 0x3c, 0x66, 0x7e, 0x66, 0x66, 0x66, 0x00];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const on = (rows[y] >> (7 - x)) & 1;
    assert.deepEqual(px(vic.DISP_X + x, vic.DISP_Y + y), vic.PALETTE[on ? 1 : 6], `glyph pixel ${x},${y}`);
  }
});

Deno.test('clock: a second of plain CPU work on a blank screen takes a little over a second', () => {
  const X = load(ENGINE);
  X.vic.reset();
  X.vic.regs[0x11] = 0x0b;                  // display off: no bad lines
  X.clock.reset();
  X.clock.spend(X.clock.CPU_HZ);
  // Only the KERNAL interrupt (250 of 17095 cycles a frame) is taken away.
  assert.ok(Math.abs(X.clock.time - 17095 / (17095 - 250)) < 0.002, `${X.clock.time}`);

  X.vic.regs[0x11] = 0x1b;                  // display on: 25 bad lines of 40 stolen cycles
  X.clock.reset();
  X.clock.spend(X.clock.CPU_HZ);
  assert.ok(X.clock.time > 1.07 && X.clock.time < 1.09, `${X.clock.time}`);
});
