// Runs the ORIGINAL demo (6502 code from the disk image) with the BASIC driver
// replayed in JS, using the same BASIC cost table as the port, and reports
// checkpoints so tests can compare it with the port.
import { C64, NTSC } from './c64.js';

const GATE = 22632, S1 = GATE + 16, S2 = GATE + 6 * 16 + 14, MARK = GATE + 3;

export const SONGS = [
  // [scene name, SYS address, J, K, song pointer]
  ['Good Christian Men Rejoice', 51976, 94, 20, 0x0cff],
  ['Jingle Bells', 52832, 88, 25, 0x50d3],
  ['Silent Night', 52288, 120, 30, 0x48ca],
  ['Rudolph the Red-Nosed Reindeer', 38912, 35, 80, 0x4157],
  ['Angels We Have Heard on High', 52062, 129, 15, 0x377f],
  ['Frosty the Snowman', 52496, 62, 40, 0x1763],
  ['The Commodore 64', 38144, 112, 15, 0x87d0],
];

/** Seconds of real time for the cycles spent so far (same model as the port's clock). */
export function seconds(m) { return m.cpu.cycles / NTSC.hz; }

/**
 * @param {object} BASIC cost table (XMAS.BASIC_COST from the port)
 * @param {(kind:string, name:string, m:C64)=>boolean|void} onCheckpoint return true to stop
 * @param {{onFrame?: (m:C64)=>void}} opts
 */
export function runOriginal(BASIC, onCheckpoint, opts = {}) {
  const m = new C64();
  const forNext = (n) => m.idle(BASIC.FOR + BASIC.NEXT * Math.max(1, n));
  let stop = false;
  let scene = '';
  const cp = (kind, name) => { scene = name; if (onCheckpoint(kind, name, m)) stop = true; };
  // 'step': each return from the intro's step engine (RTS at $CA03)
  const stepBase = m.step.bind(m);
  m.step = () => { if (m.cpu.pc === 0xca03) cp('step', scene); stepBase(); };
  if (opts.onFrame) {
    let lastFrame = -1;
    const step0 = m.step.bind(m), idle0 = m.idle.bind(m);
    const check = () => { const f = Math.floor(m.cpu.cycles / NTSC.frame); if (f !== lastFrame) { lastFrame = f; opts.onFrame(m, f); } };
    m.step = () => { step0(); check(); };
    m.idle = (c) => { let left = c; while (left > 0) { const k = Math.min(left, 1000); idle0(k); left -= k; check(); } };
  }
  // line 19
  m.vic[0x20] = 0; m.vic[0x21] = 0;
  m.idle(4 * BASIC.PRINT);
  // line 20
  m.sid[0x18] = 0; m.sidLog.push([m.cpu.cycles, 0x18, 0]); m.idle(BASIC.POKE);
  cp('scene', 'Seasons Greetings');
  m.idle(BASIC.SYS_NUM); m.sys(50784);
  for (const [name, addr, J, K, A] of SONGS) {
    if (stop) return m;
    cp('scene', name);
    m.idle(BASIC.SYS_NUM); m.sys(addr);
    cp('ready', name);
    // GOSUB 800
    m.idle(BASIC.GOSUB);
    for (const r of [4, 11, 18]) { m.write(0xd400 + r, 0); m.idle(BASIC.POKE); }
    m.write(0xd418, 10); m.idle(BASIC.POKE);
    forNext(501);
    m.ram[GATE + 13] = A & 255; m.ram[GATE + 14] = A >> 8;
    m.idle(2 * BASIC.POKE);
    m.ram[GATE] = m.ram[GATE + 1] = m.ram[GATE + 2] = 0;
    m.idle(BASIC.GOSUB + 3 * BASIC.POKE);
    do {
      m.idle(BASIC.SYS_VAR); m.sys(S1);
      cp('note', name);
      if (stop) return m;
      forNext(J);
      m.idle(BASIC.IF);
      if (K > 0) {
        m.idle(BASIC.SYS_VAR); m.sys(S2);
        forNext(K);
        m.idle(BASIC.SYS_NUM); m.sys(51973);
      }
      m.idle(BASIC.LOOP_TEST);
    } while (m.ram[MARK] === 0);
    forNext(J * 2 + 1);
    m.idle(BASIC.GOSUB);
  }
  cp('scene', 'end');
  m.idle(BASIC.SYS_NUM); m.sys(52118);
  cp('done', 'end');
  return m;
}

/** Snapshot of what is visible/audible: screen, colours, VIC and SID registers. */
export function snapshotOriginal(m) {
  return {
    screen: m.ram.slice(0x400, 0x400 + 1000),
    color: m.color.slice(0, 1000),
    ptrs: m.ram.slice(0x7f8, 0x800),
    vic: maskVic(m.vic.slice(0, 0x2f)),
    sid: m.sid.slice(0, 25),
  };
}

/** $D011 bit 7 is the raster compare high bit: invisible, and the original sets it at random. */
export function maskVic(v) { v[0x11] &= 0x7f; return v; }
