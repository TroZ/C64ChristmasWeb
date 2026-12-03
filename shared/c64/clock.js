/*
 * clock.js - the demo's virtual clock and program runner.
 *
 * The original paces everything with the 6502 itself: delay loops, the
 * cost of redrawing the screen, and BASIC's empty FOR...NEXT loops. The
 * ported routines are generator functions that `yield` the number of CPU
 * cycles the original code would have taken. The clock turns cycles into
 * seconds the way an NTSC C64 does: 1.0227 MHz, minus the cycles the VIC-II
 * steals for bad lines and sprites, minus the KERNAL's 60 Hz interrupt.
 *
 * The runner steps the program until its virtual time catches up with the
 * target time (real time in the browser, or as fast as possible in tests).
 */
(function (X) {
  'use strict';

  const CPU_HZ = 1022727;                  // NTSC C64 (14.31818 MHz / 14)
  const FRAME_CYCLES = 263 * 65;           // one NTSC frame
  const FRAME_HZ = CPU_HZ / FRAME_CYCLES;  // 59.83 Hz
  const IRQ_CYCLES = 250;                  // KERNAL IRQ (jiffy clock, keyboard scan) per frame

  const clock = {
    CPU_HZ, FRAME_CYCLES, FRAME_HZ, IRQ_CYCLES,
    cycles: 0,      // CPU cycles spent by the program
    time: 0,        // seconds since the program started

    reset() { this.cycles = 0; this.time = 0; },

    /** Spend `cycles` CPU cycles of program work. */
    spend(cycles) {
      this.cycles += cycles;
      const perFrame = X.vic.cpuCyclesPerFrame() - IRQ_CYCLES;
      this.time += cycles / (perFrame * FRAME_HZ);
    },
  };

  /**
   * Runs a generator-based program. The program yields cycle counts;
   * every yield is a point where the picture may be shown.
   */
  class Runner {
    constructor(gen) { this.gen = gen; this.done = false; }

    /** Run until the virtual clock reaches `t` seconds (or the program ends). */
    advance(t) {
      while (!this.done && clock.time < t) {
        const r = this.gen.next();
        if (r.done) { this.done = true; break; }
        if (r.value) clock.spend(r.value);
      }
    }
  }

  X.clock = clock;
  X.Runner = Runner;
})(globalThis.XMAS = globalThis.XMAS || {});
