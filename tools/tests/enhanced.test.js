// The Enhanced version's program flow and playlist handling (headless: a fake
// music player stands in for the page's <audio> element).
import assert from 'node:assert/strict';
import { load, ENGINE } from './lib/load.js';

const ENHANCED = [...ENGINE, 'enhanced/js/music.js', 'enhanced/js/logos.js', 'enhanced/js/demo.js'];

/** Run the Enhanced program, recording scene starts; music is a fake player or null. */
function run(fakeMusic, seconds, onStep) {
  const X = load(ENHANCED);
  X.music = fakeMusic;
  X.demo.init();
  X.clock.reset();
  const scenes = [];
  X.onScene = (name) => { scenes.push({ name, t: X.clock.time }); X.sceneNow = name; };
  const gen = X.demo.program();
  while (X.clock.time < seconds) {
    const r = gen.next();
    if (r.done) break;
    if (r.value) X.clock.spend(r.value);
    if (onStep) onStep(X);
  }
  return { X, scenes };
}

/** A fake player whose songs each last `len` seconds of demo time. */
function fakePlayer(len, count = 3) {
  const m = {
    X: null, plays: [], index: -1, playlist: Array.from({ length: count }, (_, i) => `song${i}.mp3`),
    skipRequested: false, startedAt: 0, done: true,
    hasSongs: () => true,
    playNext() {
      m.skipRequested = false;
      m.index = m.index + 1 < m.playlist.length ? m.index + 1 : 0;
      m.plays.push({ song: m.playlist[m.index], t: m.X.clock.time });
      m.startedAt = m.X.clock.time; m.done = false;
    },
    songDone() { if (!m.done && m.X.clock.time - m.startedAt >= len) m.done = true; return m.done; },
    skip() { m.skipRequested = true; m.done = true; },
  };
  return m;
}

const SCENE_ORDER = ['Seasons Greetings', 'Good Christian Men Rejoice', 'Jingle Bells', 'Silent Night',
  'Rudolph the Red-Nosed Reindeer', 'Angels We Have Heard on High', 'Frosty the Snowman', 'end'];

Deno.test('without a song list: the original carols, in order, without the sales pitch, then it loops', () => {
  const { scenes } = run(null, 600);
  const names = scenes.map((s) => s.name);
  assert.deepEqual(names.slice(0, 9), [...SCENE_ORDER, 'Seasons Greetings']);
  assert.ok(!names.includes('The Commodore 64'));
});

Deno.test('the original carols keep their classic timing when there is no song list', () => {
  const { scenes } = run(null, 300);
  const at = (n) => scenes.find((s) => s.name === n).t;
  // Classic: Jingle Bells starts about 77 s in and Frosty about 210 s in (see tools/compare.js)
  const d = at('Frosty the Snowman') - at('Jingle Bells');
  assert.ok(d > 100 && d < 160, `${d.toFixed(1)} s`);
});

Deno.test('with songs: every scene but the intro starts the next song and lasts until it ends', () => {
  const m = fakePlayer(30, 4);
  const { X, scenes } = run(m, 400, (X) => { m.X = X; });
  // intro (no song), then six scenes with a song each, wrapping round the 4-song playlist
  assert.deepEqual(m.plays.slice(0, 6).map((p) => p.song), ['song0.mp3', 'song1.mp3', 'song2.mp3', 'song3.mp3', 'song0.mp3', 'song1.mp3']);
  const songScenes = scenes.filter((s) => s.name !== 'Seasons Greetings' && s.name !== 'end').slice(0, 6);
  assert.deepEqual(songScenes.map((s) => s.name), SCENE_ORDER.slice(1, 7));
  for (let i = 0; i < 5; i++) {
    const len = songScenes[i + 1].t - songScenes[i].t;
    // the song is 30 s; the scene notices within one note's pause
    assert.ok(len >= 30 && len < 31.5, `${songScenes[i].name}: ${len.toFixed(2)} s`);
  }
  assert.equal(X.sid.regs[0x18] & 15, 0, 'the SID is silent while songs play');
});

Deno.test('Next leaves the intro, and a scene, at once', () => {
  const m = fakePlayer(60, 2);
  let pressed = [];
  const { scenes } = run(m, 60, (X) => {
    m.X = X;
    const t = X.clock.time;
    if (t > 5 && !pressed[0]) { pressed[0] = t; m.skip(); }                    // during the intro
    if (t > 20 && !pressed[1]) { pressed[1] = t; m.skip(); }                   // during the first scene
  });
  const gc = scenes.find((s) => s.name === 'Good Christian Men Rejoice');
  const jb = scenes.find((s) => s.name === 'Jingle Bells');
  assert.ok(gc.t - pressed[0] < 0.2, `intro ended ${(gc.t - pressed[0]).toFixed(2)} s after Next`);
  assert.ok(jb.t - pressed[1] < 0.5, `scene ended ${(jb.t - pressed[1]).toFixed(2)} s after Next`);
});

Deno.test('playlist: nothing saved means every song, in list order', () => {
  const X = load(ENHANCED);
  const songs = [{ path: 'a.mp3' }, { path: 'b.mp3' }, { path: 'c.mp3' }];
  assert.deepEqual(X.music.reconcile(songs, null), ['a.mp3', 'b.mp3', 'c.mp3']);
});

Deno.test('playlist: saved order kept, removed songs dropped, new songs added at the end', () => {
  const X = load(ENHANCED);
  const songs = [{ path: 'a.mp3' }, { path: 'b.mp3' }, { path: 'c.mp3' }, { path: 'new.mp3' }, { path: 'off.mp3' }];
  const saved = { playlist: ['c.mp3', 'gone.mp3', 'a.mp3'], available: ['b.mp3', 'off.mp3'] };
  assert.deepEqual(X.music.reconcile(songs, saved), ['c.mp3', 'a.mp3', 'new.mp3']);
});

Deno.test('playlist: load() saves the reconciled state; the index wraps after edits', () => {
  const X = load(ENHANCED);
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const data = { songs: [{ path: 'a.mp3', title: 'A' }, { path: 'b.mp3', title: 'B' }, { path: 'c.mp3', title: 'C' }] };
  storage.setItem(X.music.STORAGE_KEY, JSON.stringify({ playlist: ['b.mp3'], available: ['a.mp3'] }));
  const m = X.music;
  m.load(data, storage);
  assert.deepEqual(m.playlist, ['b.mp3', 'c.mp3']);
  assert.deepEqual(JSON.parse(store.get(m.STORAGE_KEY)), { playlist: ['b.mp3', 'c.mp3'], available: ['a.mp3'] });

  // Next song = the one after the current index in the playlist as it is now.
  const started = [];
  m.start = (s) => { started.push(s.path); m.current = s; m.done = false; };
  m.playNext(); m.playNext();                    // b, c
  m.setPlaylist(['a.mp3', 'b.mp3', 'c.mp3']);    // index is 1 (c's old place)
  m.playNext();                                  // index 2: c
  m.playNext();                                  // wraps: a
  assert.deepEqual(started, ['b.mp3', 'c.mp3', 'c.mp3', 'a.mp3']);
});

Deno.test('song URLs are encoded per path segment', () => {
  const X = load(ENHANCED);
  assert.equal(X.music.songUrl('Album #1/01 50% off?.mp3'), '../songs/Album%20%231/01%2050%25%20off%3F.mp3');
});

// ---------------------------------------------------------------------------
// Pass 2: scene animations (run without a song list, so scenes keep the original carols' length)

const sceneTimes = (() => {
  const { scenes } = run(null, 230);
  return Object.fromEntries(scenes.map((s, i) => [s.name, [s.t, scenes[i + 1] ? scenes[i + 1].t : 1e9]]));
})();

/** Step through one scene, calling fn(X) at every step inside it. */
function during(name, fn, opts = {}) {
  const [, t1] = sceneTimes[name];
  return run(null, t1 + 1, (X) => { if (X.sceneNow === name) fn(X); }, opts);
}

Deno.test('logos: every logo fits the sprite limits and its outline covers it', () => {
  const X = load(ENHANCED);
  assert.deepEqual(X.logos.names, ['commodore', 'chrome', 'firefox', 'edge', 'opera', 'safari']);
  for (const name of X.logos.names.slice(1)) {
    const L = X.logos.build(name);
    assert.ok(L.layers.length >= 2 && L.layers.length <= 5, name);
    assert.ok(L.text.startsWith('FROM ') && L.text.length <= 38, name);
    for (const { data } of L.layers) for (let i = 0; i < 63; i++) assert.equal(data[i] & ~L.mask[i], 0, `${name} byte ${i}`);
    const lit = L.mask.reduce((a, b) => a + b.toString(2).replace(/0/g, '').length, 0);
    assert.ok(lit > 200, `${name}: only ${lit} pixels`);
  }
});

Deno.test('intro: the chosen logo is shown with its text, and its snow outline rises behind it', () => {
  for (const name of ['commodore', 'safari']) {
    const X = load(ENHANCED);
    X.music = null; X.forceLogo = name; X.demo.init(); X.clock.reset();
    const g = X.demo.program();
    let text = '', seenAt = 0;
    while (X.clock.time < 40 && !(seenAt && X.clock.time > seenAt + 0.5)) {
      const r = g.next(); if (r.value) X.clock.spend(r.value);
      const row = [...X.vic.screen.subarray(18 * 40, 19 * 40)].map((c) => (c < 32 ? String.fromCharCode(c + 64) : c === 32 ? ' ' : String.fromCharCode(c))).join('').trim();
      if (row.startsWith('FROM')) { text = row; seenAt = seenAt || X.clock.time; }
    }
    assert.equal(text, name === 'commodore' ? 'FROM COMMODORE' : 'FROM APPLE SAFARI');
    const V = X.vic.regs;
    if (name === 'commodore') assert.equal(V[0x15], 0x7f);
    else { assert.equal(V[0x15], 0xff); assert.ok(V[0x01] - V[0x0f] === 3, `outline raised ${V[0x01] - V[0x0f]} px`); }
  }
});

Deno.test('village: the dark grey house is light grey, and window lights go off and on', () => {
  let grey = 0, offSeen = 0, maxOff = 0;
  during('Good Christian Men Rejoice', (X) => {
    const C = X.vic.color, S = X.vic.screen;
    let off = 0;
    for (let i = 0; i < 1000; i++) {
      if (X.assets.screens.village.colors[i] === 11 && S[i] === X.assets.screens.village.chars[i] && C[i] === 11) grey++;
      if (X.assets.screens.village.colors[i] === 7 && C[i] === 11) off++;
    }
    if (off) offSeen++;
    maxOff = Math.max(maxOff, off);
  });
  assert.equal(grey, 0, 'dark grey cells left');
  assert.ok(offSeen > 0 && maxOff > 0, 'no window went dark');
});

Deno.test('tree: all lights blink, then 5 random big lights, then one running light', () => {
  const states = [];
  during('Jingle Bells', (X) => {
    if (X.vic.regs[0x15] !== 0x7f) return;
    let big = 0;
    for (let n = 1; n < 7; n++) {
      const d = X.vic.spriteData(X.vic.screen[0x3f8 + n]);
      big += d.reduce((a, b) => a + b.toString(2).replace(/0/g, '').length, 0);
    }
    if (states.at(-1) !== big) states.push(big);
  });
  // pixel totals: all small = 6 x 6 dots; each big light adds its cross
  const allSmall = Math.min(...states), allBig = Math.max(...states);
  assert.ok(allBig > allSmall * 3, `${allSmall} / ${allBig}`);
  const firstMixed = states.findIndex((s) => s !== allSmall && s !== allBig);
  assert.ok(firstMixed > 2, 'blinking all together comes first');
  assert.ok(states.slice(firstMixed).some((s) => s < allSmall + (allBig - allSmall) / 10), 'a single running light appears');
});

Deno.test('candle: drops of wax run down the sides of the candle', () => {
  const seen = new Map();
  during('Silent Night', (X) => {
    const S = X.vic.screen;
    for (const [col, ch] of [[15, 0x67], [24, 0x65]]) {
      for (let r = 0; r < 25; r++) if (S[r * 40 + col] === ch && X.vic.color[r * 40 + col] === 2) seen.set(`${col}:${r}`, true);
    }
  });
  const rows = [...seen.keys()];
  assert.ok(rows.length >= 6, `drip seen at ${rows.join(' ')}`);
});

Deno.test('angels: one point of the star at a time turns white; the centre stays yellow', () => {
  const POINTS = [[3, 19], [4, 19], [4, 20], [5, 20], [5, 21], [6, 20], [6, 19], [7, 19], [6, 18], [5, 18], [5, 17], [4, 18]];
  const whites = new Set();
  let bad = 0;
  during('Angels We Have Heard on High', (X) => {
    const C = X.vic.color;
    if (!X.state.tick) return;                                // still drawing the picture
    if (C[5 * 40 + 19] !== 7) bad++;
    const w = POINTS.filter(([r, c]) => C[r * 40 + c] === 1).map(String);
    if (w.length > 2) bad++;
    if (w.length) whites.add(w.join('|'));
  });
  assert.equal(bad, 0);
  assert.ok(whites.size >= 4, `only ${whites.size} different points lit`);
});
