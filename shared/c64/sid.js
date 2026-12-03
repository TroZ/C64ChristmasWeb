/*
 * sid.js - the SID chip for the page: register writes from the demo are
 * time-stamped with the demo's virtual clock and played by SidCore
 * (sid-core.js) in an AudioWorklet, sample-accurately.
 *
 * Falls back to a ScriptProcessorNode where AudioWorklet is unavailable.
 * Without audio (tests, or before init) writes still update sid.regs and
 * call sid.onWrite, so the program can be checked headlessly.
 */
(function (X) {
  'use strict';

  const LATENCY = 0.06;     // seconds of audio scheduled ahead of the picture

  const sid = {
    regs: new Uint8Array(32),
    ctx: null,
    node: null,
    muted: false,
    onWrite: null,          // (reg, val, demoTime) hook for tests
    offset: 0,              // audio time = demo time + offset
  };

  const PROCESSOR = `
    ${(globalThis.SidCore || function () {}).toString()}
    class SidProcessor extends AudioWorkletProcessor {
      constructor(opts) {
        super();
        this.core = SidCore(sampleRate, opts.processorOptions.clock);
        this.queue = [];
        this.gain = 1;
        this.port.onmessage = (e) => {
          const m = e.data;
          if (m.writes) for (const w of m.writes) this.queue.push(w);
          if (m.gain !== undefined) this.gain = m.gain;
          if (m.reset) this.queue.length = 0;
        };
      }
      process(inputs, outputs) {
        const out = outputs[0][0];
        const n = out.length;
        let i = 0;
        const q = this.queue;
        while (i < n) {
          const now = currentFrame + i;
          while (q.length && q[0][0] <= now) { const w = q.shift(); this.core.write(w[1], w[2]); }
          const until = q.length ? Math.min(n, Math.max(i + 1, q[0][0] - currentFrame)) : n;
          this.core.render(out, i, until - i);
          i = until;
        }
        if (this.gain !== 1) for (let k = 0; k < n; k++) out[k] *= this.gain;
        for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
        return true;
      }
    }
    registerProcessor('sid-processor', SidProcessor);
  `;

  let pending = [];
  let fallback = null;   // main-thread core for ScriptProcessor

  /** Must be called from a user gesture (browser autoplay rules). */
  sid.init = async function () {
    if (sid.ctx) return sid.ctx.resume();
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) return;
    const ctx = (sid.ctx = new AC());
    const clock = X.clock ? X.clock.CPU_HZ : 1022727;
    try {
      const url = URL.createObjectURL(new Blob([PROCESSOR], { type: 'application/javascript' }));
      await ctx.audioWorklet.addModule(url);
      sid.node = new AudioWorkletNode(ctx, 'sid-processor', { outputChannelCount: [2], processorOptions: { clock } });
    } catch (e) {
      console.warn('AudioWorklet unavailable, using ScriptProcessor:', e);
      fallback = { core: globalThis.SidCore(ctx.sampleRate, clock), queue: [] };
      const sp = ctx.createScriptProcessor(2048, 0, 2);
      sp.onaudioprocess = (ev) => {
        const out = ev.outputBuffer.getChannelData(0);
        const start = Math.round(ev.playbackTime * ctx.sampleRate);
        const q = fallback.queue;
        let i = 0;
        while (i < out.length) {
          while (q.length && q[0][0] <= start + i) { const w = q.shift(); fallback.core.write(w[1], w[2]); }
          const until = q.length ? Math.min(out.length, Math.max(i + 1, q[0][0] - start)) : out.length;
          fallback.core.render(out, i, until - i);
          i = until;
        }
        if (sid.muted) out.fill(0);
        ev.outputBuffer.getChannelData(1).set(out);
      };
      sid.node = sp;
    }
    sid.node.connect(ctx.destination);
    // Replay the current register state so a late init still sounds right.
    for (let r = 0; r < 25; r++) pending.push([0, r, sid.regs[r]]);
    await ctx.resume();
  };

  /** Line the demo's clock up with the audio clock (call at start and after a stall). */
  sid.sync = function (demoTime) {
    if (sid.ctx) sid.offset = sid.ctx.currentTime + LATENCY - demoTime;
  };

  /** Write a SID register at demo time t (seconds). */
  sid.write = function (reg, val, t) {
    sid.regs[reg] = val;
    if (sid.onWrite) sid.onWrite(reg, val, t);
    if (!sid.ctx) return;
    const frame = Math.max(0, Math.round((t + sid.offset) * sid.ctx.sampleRate));
    pending.push([frame, reg, val]);
  };

  /** Send queued writes to the audio thread (called once per animation frame). */
  sid.flush = function () {
    if (!sid.node || !pending.length) return;
    if (fallback) { for (const w of pending) fallback.queue.push(w); }
    else sid.node.port.postMessage({ writes: pending });
    pending = [];
  };

  sid.setMuted = function (m) {
    sid.muted = m;
    if (sid.node && !fallback) sid.node.port.postMessage({ gain: m ? 0 : 1 });
  };

  X.sid = sid;
})(globalThis.XMAS = globalThis.XMAS || {});
