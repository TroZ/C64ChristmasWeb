// The embedded data: shared/data/assets.js must be exactly what tools/extract.js
// produces from the disk image, and must hold what the port expects.
import assert from 'node:assert/strict';
import { generated } from '../extract.js';
import { load, ROOT } from './lib/load.js';

Deno.test('assets.js is up to date with the disk image (run tools/extract.js if not)', () => {
  const current = Deno.readTextFileSync(new URL('shared/data/assets.js', ROOT)).replace(/\r\n/g, '\n');
  assert.ok(current === generated, 'shared/data/assets.js differs from what tools/extract.js generates');
});

Deno.test('character ROM: 256 glyphs, "A" in the right place, reversed half inverted', () => {
  const { chargen } = load().assets;
  assert.equal(chargen.length, 2048);
  assert.deepEqual([...chargen.subarray(8, 16)], [0x18, 0x3c, 0x66, 0x7e, 0x66, 0x66, 0x66, 0x00]);  // screen code 1 = A
  // The real ROM has one quirk: row 5 of the reversed "@" is $99, not $9D.
  const odd = [];
  for (let i = 0; i < 1024; i++) if (chargen[i + 1024] !== (chargen[i] ^ 0xff)) odd.push(i);
  assert.deepEqual(odd, [5]);
});

Deno.test('six full-screen pictures with colours 0-15', () => {
  const { screens } = load().assets;
  assert.deepEqual(Object.keys(screens).sort(), ['candle', 'city', 'snowman', 'tree', 'village', 'window']);
  for (const [name, s] of Object.entries(screens)) {
    assert.equal(s.chars.length, 1000, name);
    assert.equal(s.colors.length, 1000, name);
    assert.ok(s.colors.every((c) => c < 16), name);
    assert.ok(new Set(s.chars).size > 5, `${name} looks empty`);
  }
});

Deno.test('songs are complete SID register streams ending in $7F', () => {
  const { songs } = load().assets;
  assert.equal(Object.keys(songs).length, 7);
  for (const [name, s] of Object.entries(songs)) {
    let p = 0, notes = 0;
    while (s[p] !== 0x7f) {
      assert.ok(s[p] <= 0x18 || s[p] === 0x40, `${name}: bad command $${s[p].toString(16)} at ${p}`);
      if (s[p] === 0x40) notes++;
      p += 2;
    }
    assert.equal(p, s.length - 1, `${name}: data after the end marker`);
    assert.ok(notes > 10, `${name}: only ${notes} notes`);
  }
});

Deno.test('every sprite block is 64 bytes', () => {
  const { sprites } = load().assets;
  assert.ok(Object.keys(sprites).length > 50);
  for (const [p, d] of Object.entries(sprites)) assert.equal(d.length, 64, `block ${p}`);
});
