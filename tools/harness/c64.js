// Test harness: a minimal NTSC C64 that runs the demo's original machine code.
// Not used by the web page; tests compare the JavaScript port against it.
import { CPU } from './cpu6502.js';
import { loadImage } from './d64.js';

export const NTSC = { lines: 263, cpl: 65, frame: 263 * 65, irq: 17045, hz: 1022727 };

// KERNAL routines the demo calls are emulated in JS; their cycle costs are estimates
// shared with the port (classic/js/demo.js).
const COST = { CHROUT: 250, PLOT: 150, CLEAR: 18000, IRQ: 250 };

export class C64 {
  constructor() {
    this.ram = loadImage();
    this.color = new Uint8Array(1024);
    this.vic = new Uint8Array(64);
    this.vic[0x11] = 0x1b; this.vic[0x16] = 0xc8; this.vic[0x18] = 0x15;
    this.vic[0x20] = 14; this.vic[0x21] = 6;
    this.ram.fill(32, 0x400, 0x400 + 1000);
    this.color.fill(14);
    this.sid = new Uint8Array(32);
    this.sidLog = [];       // [cycle, reg, val]
    this.exec = new Uint8Array(65536);
    this.cpu = new CPU(this);
    this.nextIrq = NTSC.irq;
    this.stolenLine = 0;
    this.cursor = { row: 0, col: 0 };
    this.ram[0x0286] = 1;
    this.lfsr = 0x7ffff8;   // same stand-in for SID voice 3 noise as the port
    // KERNAL stubs in a separate "ROM" for $E000-$FFFF (writes go to the RAM below).
    this.rom = new Uint8Array(0x2000);
    const put = (a, bytes) => this.rom.set(bytes, a - 0xe000);
    put(0xff48, [0x48, 0x8a, 0x48, 0x98, 0x48, 0x6c, 0x14, 0x03]);  // IRQ entry
    put(0xea31, [0xe6, 0xa2, 0x4c, 0x81, 0xea]);                     // INC jiffy, JMP exit
    put(0xea81, [0x68, 0xa8, 0x68, 0xaa, 0x68, 0x40]);               // restore, RTI
    put(0xfffe, [0x48, 0xff]);
    this.ram[0x314] = 0x31; this.ram[0x315] = 0xea;
  }
  get raster() { return Math.floor((this.cpu.cycles % NTSC.frame) / NTSC.cpl); }
  rnd() {
    for (let i = 0; i < 8; i++) { const b = ((this.lfsr >> 22) ^ (this.lfsr >> 17)) & 1; this.lfsr = ((this.lfsr << 1) | b) & 0x7fffff; }
    return this.lfsr & 0xff;
  }
  read(a) {
    if (a === 0) return 0x2f;          // 6510 data direction register
    if (a === 1) return 0x37;
    if (a >= 0xd000 && a < 0xe000) {
      if (a < 0xd400) {
        const r = a & 0x3f;
        if (r === 0x12) return this.raster & 0xff;
        if (r === 0x11) return (this.vic[0x11] & 0x7f) | ((this.raster & 0x100) >> 1);
        if (r >= 0x2f) return 0xff;
        return this.vic[r];
      }
      if (a < 0xd800) return (a & 0x1f) === 0x1b ? this.rnd() : 0;
      if (a < 0xdc00) return this.color[a & 0x3ff] | 0xf0;
      return 0xff;
    }
    if (a >= 0xe000) return this.rom[a - 0xe000];
    return this.ram[a];
  }
  write(a, v) {
    if (a === 0 || a === 1) return;
    if (a >= 0xd000 && a < 0xe000) {
      if (a < 0xd400) { this.vic[a & 0x3f] = v; return; }
      if (a < 0xd800) { const r = a & 0x1f; this.sid[r] = v; this.sidLog.push([this.cpu.cycles, r, v]); return; }
      if (a < 0xdc00) { this.color[a & 0x3ff] = v & 15; return; }
      return;
    }
    this.ram[a] = v;
  }
  // VIC DMA: steal cycles for bad lines and sprite fetches, line by line.
  steal() {
    const c = this.cpu;
    const line = Math.floor(c.cycles / NTSC.cpl);
    while (this.stolenLine < line) {
      const r = this.stolenLine % NTSC.lines;
      this.stolenLine++;
      let s = 0;
      if ((this.vic[0x11] & 0x10) && r >= 0x30 && r <= 0xf7 && ((r & 7) === (this.vic[0x11] & 7)) && r >= 51 - 3 && r < 51 + 200) s += 40;
      const en = this.vic[0x15];
      if (en) {
        for (let i = 0; i < 8; i++) if (en & (1 << i)) {
          const y = this.vic[1 + i * 2], h = (this.vic[0x17] & (1 << i)) ? 42 : 21;
          if (((r - y - 1 + 256) & 255) < h) s += 2;
        }
      }
      c.cycles += s;
    }
  }
  irqDue() {
    const c = this.cpu;
    if (c.cycles >= this.nextIrq && !(c.p & 4)) {
      c.irq(); this.nextIrq += NTSC.irq; c.cycles += COST.IRQ - 40; return true;
    }
    return false;
  }
  step() {
    const c = this.cpu;
    this.irqDue();
    const pc = c.pc;
    if (pc === 0xffd2) { this.chrout(c.a); this.rts(COST.CHROUT); return; }
    if (pc === 0xfff0) { this.plot(); this.rts(COST.PLOT); return; }
    if (pc >= 0xe000 && !this.rom[pc - 0xe000]) throw new Error('jump into ROM $' + pc.toString(16));
    this.exec[pc] = 1;
    c.step();
    this.steal();
  }
  rts(cycles) { const c = this.cpu; c.pc = ((c.pop() | (c.pop() << 8)) + 1) & 0xffff; c.cycles += cycles; this.steal(); }
  /** Run a subroutine until it returns (like SYS). */
  sys(addr) {
    const c = this.cpu, ret = 0xfff8;
    c.push((ret - 1) >> 8); c.push((ret - 1) & 0xff);
    c.pc = addr;
    let n = 0;
    while (c.pc !== ret) {
      this.step();
      if (++n > 5e8) throw new Error('runaway sys $' + addr.toString(16));
    }
  }
  /** Spend cycles in BASIC (interrupts still happen, VIC still steals). */
  idle(cycles) {
    const c = this.cpu;
    let left = cycles;
    while (left > 0) {
      const chunk = Math.min(left, 65);
      c.cycles += chunk; left -= chunk;
      if (c.cycles >= this.nextIrq) { this.nextIrq += NTSC.irq; c.cycles += COST.IRQ; }
      this.steal();
    }
  }
  // --- KERNAL screen editor subset ---
  chrout(ch) {
    const cur = this.cursor;
    const colors = { 0x90: 0, 0x05: 1, 0x1c: 2, 0x9f: 3, 0x9c: 4, 0x1e: 5, 0x1f: 6, 0x9e: 7, 0x81: 8, 0x95: 9, 0x96: 10, 0x97: 11, 0x98: 12, 0x99: 13, 0x9a: 14, 0x9b: 15 };
    if (ch in colors) { this.ram[0x286] = colors[ch]; return; }
    if (ch === 0x93) {
      for (let i = 0; i < 1000; i++) { this.ram[0x400 + i] = 32; this.color[i] = this.ram[0x286]; }
      cur.row = cur.col = 0; this.cpu.cycles += COST.CLEAR - COST.CHROUT; return;
    }
    let sc = -1;
    if (ch >= 0x20 && ch < 0x40) sc = ch;
    else if (ch >= 0x40 && ch < 0x60) sc = ch - 0x40;
    if (sc < 0) return;  // other control codes are not used by the demo
    const p = cur.row * 40 + cur.col;
    if (p >= 0 && p < 1000) { this.ram[0x400 + p] = sc; this.color[p] = this.ram[0x286]; }
    cur.col++;
  }
  plot() {
    const c = this.cpu;
    if (c.p & 1) { c.x = this.cursor.row; c.y = this.cursor.col; }
    else { this.cursor.row = c.x; this.cursor.col = c.y; }
  }
}
