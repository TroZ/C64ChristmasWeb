// The port against the original: both programs run side by side (the original
// in the 6502 harness) and their state is compared at every checkpoint: scene
// start, scene ready, every note, and every step of the intro's snow engine.
import assert from 'node:assert/strict';
import { collect, diffSnap } from '../compare.js';

const { orig, port } = collect();

Deno.test('the port reaches the same checkpoints in the same order', () => {
  assert.equal(port.length, orig.length);
  assert.ok(orig.length > 1000, `only ${orig.length} checkpoints`);
  for (let i = 0; i < orig.length; i++) {
    assert.equal(`${port[i].kind}/${port[i].scene}`, `${orig[i].kind}/${orig[i].scene}`, `checkpoint #${i}`);
  }
});

Deno.test('screen, colours, sprites, VIC and SID registers match at every checkpoint', () => {
  for (let i = 0; i < orig.length; i++) {
    const d = diffSnap(orig[i].s, port[i].s);
    assert.deepEqual(d, [], `#${i} ${orig[i].kind} ${orig[i].scene}`);
  }
});

Deno.test('timing stays within 300 ms of the original for the whole run', () => {
  for (let i = 0; i < orig.length; i++) {
    const dt = port[i].t - orig[i].t;
    assert.ok(Math.abs(dt) < 0.3, `#${i} ${orig[i].kind} ${orig[i].scene}: ${(dt * 1000).toFixed(0)} ms`);
  }
});

Deno.test('each carol stays in step with the original note by note (within 40 ms of its start offset)', () => {
  let start = null, scene = '';
  for (let i = 0; i < orig.length; i++) {
    if (orig[i].kind !== 'note') continue;
    if (orig[i].scene !== scene) { scene = orig[i].scene; start = port[i].t - orig[i].t; }
    const drift = port[i].t - orig[i].t - start;
    assert.ok(Math.abs(drift) < 0.04, `#${i} ${scene}: drift ${(drift * 1000).toFixed(0)} ms`);
  }
});

Deno.test('one pass of the program lasts about four and a half minutes', () => {
  const end = port.at(-1);
  assert.equal(end.kind, 'done');
  assert.ok(end.t > 260 && end.t < 280, `${end.t.toFixed(1)} s`);
});
