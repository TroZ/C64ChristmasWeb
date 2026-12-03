/*
 * sid-core.js - a sample-level software model of the 6581 SID sound chip.
 *
 * Self-contained so it can run inside an AudioWorklet (its source is turned
 * into a Blob module by sid.js) or on the main thread as a fallback.
 *
 * Modelled: 3 voices with 24-bit phase accumulators, triangle / sawtooth /
 * pulse / noise (23-bit LFSR) and combined waveforms (as AND), ring
 * modulation, hard sync, test bit, the ADSR envelope generator with its real
 * rate-counter periods and exponential decay, the multimode filter (as a
 * state-variable filter with an approximate 6581 cutoff curve), voice 3 off
 * and master volume. Each output sample is the average of OVERSAMPLE
 * sub-samples to cut aliasing.
 */
(function (root) {
  'use strict';

  function SidCore(sampleRate, clockHz) {
    const OVERSAMPLE = 4;
    const CLOCK = clockHz || 1022727;                  // NTSC C64
    const cyclesPerSub = CLOCK / (sampleRate * OVERSAMPLE);
    const subRate = sampleRate * OVERSAMPLE;

    // Envelope rate counter periods (cycles per step) for rate values 0-15.
    const RATE = [9, 32, 63, 95, 149, 220, 267, 313, 392, 977, 1954, 3126, 3907, 11720, 19532, 31251];
    const expPeriod = (env) => (env >= 0x5d ? 1 : env >= 0x36 ? 2 : env >= 0x1a ? 4 : env >= 0x0e ? 8 : env >= 0x06 ? 16 : 30);

    // Approximate 6581 cutoff curve: 11-bit register value -> Hz.
    const FC_POINTS = [[0, 220], [128, 240], [256, 290], [384, 360], [512, 460], [640, 640], [768, 1000],
      [1024, 2500], [1280, 4500], [1536, 6500], [1792, 9000], [2047, 12000]];
    function cutoffHz(fc) {
      for (let i = 1; i < FC_POINTS.length; i++) {
        const [x1, y1] = FC_POINTS[i];
        if (fc <= x1) {
          const [x0, y0] = FC_POINTS[i - 1];
          return y0 + ((fc - x0) * (y1 - y0)) / (x1 - x0);
        }
      }
      return 12000;
    }

    const regs = new Uint8Array(32);
    const voices = [0, 1, 2].map(() => ({
      acc: 0, freq: 0, pw: 0, ctrl: 0,
      lfsr: 0x7ffff8, noiseOut: 0,
      env: 0, state: 'release', rateCounter: 0, expCounter: 0,
      attack: 0, decay: 0, sustain: 0, release: 0,
      msbRising: false,
    }));
    let fc = 0, res = 0, filt = 0, mode = 0, vol = 0;
    let low = 0, band = 0;
    let fCoef = 0, qCoef = 1;

    function updateFilter() {
      const hz = Math.min(cutoffHz(fc), subRate / 6);
      fCoef = 2 * Math.sin((Math.PI * hz) / subRate);
      qCoef = 1 / (0.707 + (res / 15) * 1.5);   // resonance 0-15 -> Q ~0.7-2.2
    }
    updateFilter();

    function write(reg, val) {
      reg &= 31; val &= 255;
      regs[reg] = val;
      if (reg < 21) {
        const v = voices[(reg / 7) | 0], r = reg % 7;
        if (r === 0) v.freq = (v.freq & 0xff00) | val;
        else if (r === 1) v.freq = (v.freq & 0xff) | (val << 8);
        else if (r === 2) v.pw = (v.pw & 0xf00) | val;
        else if (r === 3) v.pw = (v.pw & 0xff) | ((val & 15) << 8);
        else if (r === 4) {
          const gateWas = v.ctrl & 1;
          v.ctrl = val;
          if (val & 8) { v.acc = 0; v.lfsr = 0x7ffff8; }   // test bit resets the oscillator
          if (!gateWas && (val & 1)) v.state = 'attack';
          else if (gateWas && !(val & 1)) v.state = 'release';
        } else if (r === 5) { v.attack = val >> 4; v.decay = val & 15; }
        else if (r === 6) { v.sustain = val >> 4; v.release = val & 15; }
      } else if (reg === 21) { fc = (fc & 0x7f8) | (val & 7); updateFilter(); }
      else if (reg === 22) { fc = (fc & 7) | (val << 3); updateFilter(); }
      else if (reg === 23) { res = val >> 4; filt = val & 15; updateFilter(); }
      else if (reg === 24) { mode = val & 0xf0; vol = val & 15; }
    }

    function clockEnvelope(v, cycles) {
      v.rateCounter += cycles;
      for (;;) {
        const rate = v.state === 'attack' ? v.attack : v.state === 'decay' ? v.decay : v.release;
        const period = RATE[rate];
        if (v.rateCounter < period) return;
        v.rateCounter -= period;
        if (v.state === 'attack') {
          v.expCounter = 0;
          if (++v.env >= 0xff) { v.env = 0xff; v.state = 'decay'; }
        } else {
          if (++v.expCounter < expPeriod(v.env)) continue;
          v.expCounter = 0;
          if (v.state === 'decay') {
            if (v.env > v.sustain * 0x11) v.env--;
          } else if (v.env > 0) v.env--;
        }
      }
    }

    function clockNoise(v, edges) {
      for (let i = 0; i < edges && i < 64; i++) {
        const bit = ((v.lfsr >> 22) ^ (v.lfsr >> 17)) & 1;
        v.lfsr = ((v.lfsr << 1) | bit) & 0x7fffff;
      }
      const l = v.lfsr;
      v.noiseOut = (((l >> 20) & 1) << 11) | (((l >> 18) & 1) << 10) | (((l >> 14) & 1) << 9) | (((l >> 11) & 1) << 8) |
        (((l >> 9) & 1) << 7) | (((l >> 5) & 1) << 6) | (((l >> 2) & 1) << 5) | ((l & 1) << 4);
    }

    function waveform(v, ringSrc) {
      const c = v.ctrl;
      if (!(c & 0xf0)) return 0;
      let out = 0xfff;
      if (c & 0x10) {   // triangle (ring modulation flips it with the source MSB)
        let msb = v.acc & 0x800000;
        if (c & 4) msb ^= ringSrc.acc & 0x800000;
        out &= ((msb ? ~v.acc : v.acc) >> 11) & 0xfff;
      }
      if (c & 0x20) out &= v.acc >> 12;
      if (c & 0x40) out &= (c & 8) || (v.acc >> 12) >= v.pw ? 0xfff : 0;
      if (c & 0x80) out &= v.noiseOut;
      return out;
    }

    function subSample() {
      // oscillators
      for (let i = 0; i < 3; i++) {
        const v = voices[i];
        if (v.ctrl & 8) { v.msbRising = false; continue; }
        const prev = v.acc;
        const next = prev + v.freq * cyclesPerSub;
        const edges = Math.floor(next / 0x100000) - Math.floor(prev / 0x100000);   // bit 19 rising edges
        v.acc = next % 0x1000000;
        // MSB rising edge = the accumulator passed $800000 (mod $1000000)
        v.msbRising = Math.floor((next + 0x800000) / 0x1000000) > Math.floor((prev + 0x800000) / 0x1000000);
        if (edges > 0) clockNoise(v, edges);
      }
      for (let i = 0; i < 3; i++) {     // hard sync from the previous voice
        const v = voices[i], src = voices[(i + 2) % 3];
        if ((v.ctrl & 2) && src.msbRising) v.acc = 0;
      }
      let filtered = 0, direct = 0;
      for (let i = 0; i < 3; i++) {
        const v = voices[i];
        clockEnvelope(v, cyclesPerSub);
        const s = ((waveform(v, voices[(i + 2) % 3]) - 0x800) * v.env) / 255;
        if (filt & (1 << i)) filtered += s;
        else if (!(i === 2 && (mode & 0x80))) direct += s;
      }
      // state-variable filter
      const high = filtered - low - qCoef * band;
      band += fCoef * high;
      low += fCoef * band;
      let f = 0;
      if (mode & 0x10) f += low;
      if (mode & 0x20) f += band;
      if (mode & 0x40) f += high;
      return ((direct + f) * vol) / 15;
    }

    /** Render n samples into out (Float32Array) starting at offset. */
    function render(out, offset, n) {
      for (let k = 0; k < n; k++) {
        let s = 0;
        for (let j = 0; j < OVERSAMPLE; j++) s += subSample();
        out[offset + k] = (s / OVERSAMPLE) / 6144;   // 3 voices x 2048 full scale
      }
    }

    return { write, render, regs };
  }

  root.SidCore = SidCore;
})(typeof globalThis !== 'undefined' ? globalThis : this);
