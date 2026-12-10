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
    if (onStep && onStep(X)) break;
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

const SCENE_ORDER = ['Seasons Greetings', 'Good Christian Men Rejoice', 'Jingle Bells', 'Silent Night', 'Menorah',
  'Rudolph the Red-Nosed Reindeer', 'Sledding', 'Snowball Fight', 'Angels We Have Heard on High', 'Yule Log',
  'Frosty the Snowman', 'end'];

Deno.test('without a song list: the original carols, in order, without the sales pitch, then it loops', () => {
  const { scenes } = run(null, 700);
  const names = scenes.map((s) => s.name);
  assert.deepEqual(names.slice(0, SCENE_ORDER.length + 1), [...SCENE_ORDER, 'Seasons Greetings']);
  assert.ok(!names.includes('The Commodore 64'));
});

Deno.test('the original carols keep their classic timing when there is no song list', () => {
  const { scenes } = run(null, 450);
  const at = (n) => scenes.find((s) => s.name === n).t;
  // Classic: Jingle Bells starts about 77 s in and Frosty about 210 s in (see tools/compare.js);
  // without the new scenes in between (they borrow carols) that is 100-160 s.
  const d = at('Frosty the Snowman') - at('Jingle Bells') - (at('Rudolph the Red-Nosed Reindeer') - at('Menorah'))
    - (at('Angels We Have Heard on High') - at('Sledding')) - (at('Frosty the Snowman') - at('Yule Log'));
  assert.ok(d > 100 && d < 160, `${d.toFixed(1)} s`);
});

Deno.test('with songs: every scene but the intro starts the next song and lasts until it ends', () => {
  const m = fakePlayer(30, 4);
  const { X, scenes } = run(m, 400, (X) => { m.X = X; });
  // intro (no song), then ten scenes with a song each, wrapping round the 4-song playlist
  assert.deepEqual(m.plays.slice(0, 6).map((p) => p.song), ['song0.mp3', 'song1.mp3', 'song2.mp3', 'song3.mp3', 'song0.mp3', 'song1.mp3']);
  const songScenes = scenes.filter((s) => s.name !== 'Seasons Greetings' && s.name !== 'end').slice(0, 10);
  assert.deepEqual(songScenes.map((s) => s.name), SCENE_ORDER.slice(1, 11));
  for (let i = 0; i < 9; i++) {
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

Deno.test('the browser is recognised from its navigator; unknown browsers get the Commodore logo', () => {
  const { detect } = load(ENHANCED).logos;
  const ua = (s) => ({ userAgent: s });
  const brands = (list, s = '') => ({ userAgent: s, userAgentData: { brands: list.map((brand) => ({ brand, version: '1' })) } });
  const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  assert.equal(detect(brands(['Google Chrome', 'Chromium', 'Not_A Brand'], CHROME_UA)), 'chrome');
  assert.equal(detect(brands(['Microsoft Edge', 'Chromium'], CHROME_UA + ' Edg/131.0')), 'edge');
  assert.equal(detect(brands(['Opera', 'Chromium'], CHROME_UA + ' OPR/115.0')), 'opera');
  assert.equal(detect(brands(['Chromium', 'Not_A Brand'], CHROME_UA)), 'commodore');            // e.g. Vivaldi
  assert.equal(detect({ ...brands(['Brave', 'Chromium'], CHROME_UA), brave: {} }), 'commodore');
  assert.equal(detect(ua(CHROME_UA)), 'chrome');
  assert.equal(detect(ua('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0')), 'firefox');
  assert.equal(detect(ua('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15')), 'safari');
  assert.equal(detect(ua('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1')), 'chrome');
  assert.equal(detect(ua('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15')), 'firefox');
  assert.equal(detect(ua('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0 Mobile Safari/537.36')), 'commodore');
  assert.equal(detect(ua('')), 'commodore');
  assert.equal(detect(undefined), 'commodore');
});

Deno.test('the first intro shows the logo of the browser, later ones a random logo', () => {
  /** The logo each intro picks, for the first `loops` loops of the program. */
  function introLogos(firstLogo, loops) {
    const X = load(ENHANCED);
    X.music = null; X.firstLogo = firstLogo; X.demo.init(); X.clock.reset();
    const logos = [];
    X.onScene = (name) => { if (name === 'Good Christian Men Rejoice') logos.push(X.state.lastLogo); };
    const gen = X.demo.program();
    while (logos.length < loops) { const r = gen.next(); if (r.value) X.clock.spend(r.value); }
    return { logos, X };
  }
  const { logos, X } = introLogos('opera', 2);
  assert.equal(logos[0], 'opera');
  assert.ok(X.logos.names.includes(logos[1]) && logos[1] !== 'opera', `second intro: ${logos[1]}`);
  assert.equal(X.firstLogo, null, 'used only once');
  assert.deepEqual(introLogos('netscape', 1).logos, ['commodore'], 'a browser without a logo');
});

// All scene tests watch one shared run of the program (without a song list), which
// plays every scene once and stops at the closing spiral.
const watchers = [];
let sharedRunDone = false;
function runShared() {
  if (sharedRunDone) return;
  sharedRunDone = true;
  run(null, 1000, (X) => {
    for (const w of watchers) {
      if (w.error || X.sceneNow !== w.scene) continue;
      try { w.step(X); } catch (e) { w.error = e; }
    }
    return X.sceneNow === 'end';
  });
}

/**
 * A test of one scene: make(during) sets up its state, calls during(scene, step)
 * to have step(X) called at every step of that scene, and returns the check to
 * run afterwards.
 */
function sceneTest(title, make) {
  const w = { scene: null, step: null, error: null, check: null };
  w.check = make((scene, step) => { w.scene = scene; w.step = step; });
  watchers.push(w);
  Deno.test(title, () => {
    runShared();
    if (w.error) throw w.error;
    w.check();
  });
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

sceneTest('village: the dark grey house is light grey, and window lights go off and on', (during) => {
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
  return () => {
    assert.equal(grey, 0, 'dark grey cells left');
    assert.ok(offSeen > 0 && maxOff > 0, 'no window went dark');
  };
});

sceneTest('tree: all lights blink, then 5 random big lights, then one running light', (during) => {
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
  return () => {
    // pixel totals: all small = 6 x 6 dots; each big light adds its cross
    const allSmall = Math.min(...states), allBig = Math.max(...states);
    assert.ok(allBig > allSmall * 3, `${allSmall} / ${allBig}`);
    const firstMixed = states.findIndex((s) => s !== allSmall && s !== allBig);
    assert.ok(firstMixed > 2, 'blinking all together comes first');
    assert.ok(states.slice(firstMixed).some((s) => s < allSmall + (allBig - allSmall) / 10), 'a single running light appears');
  };
});

sceneTest('candle: drops of wax run down the sides of the candle', (during) => {
  const seen = new Map();
  during('Silent Night', (X) => {
    const S = X.vic.screen;
    for (const [col, ch] of [[15, 0x67], [24, 0x65]]) {
      for (let r = 0; r < 25; r++) if (S[r * 40 + col] === ch && X.vic.color[r * 40 + col] === 2) seen.set(`${col}:${r}`, true);
    }
  });
  return () => {
    const rows = [...seen.keys()];
    assert.ok(rows.length >= 6, `drip seen at ${rows.join(' ')}`);
  };
});

sceneTest('angels: one point of the star at a time turns white; the centre stays yellow', (during) => {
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
  return () => {
    assert.equal(bad, 0);
    assert.ok(whites.size >= 4, `only ${whites.size} different points lit`);
  };
});

// ---------------------------------------------------------------------------
// Pass 3: new scenes

sceneTest('sledding: a hill with trees; sledders ride down it, left to right, one at a time', (during) => {
  const rides = [];
  let cur = null, maskOk = true, picOk = false;
  during('Sledding', (X) => {
    const V = X.vic.regs, S = X.vic.screen;
    if (!X.state.tick) return;
    // the hill: white below the slope, from about row 6 on the left to row 19 on the right
    picOk = S[10 * 40 + 0] === 0xa0 && S[10 * 40 + 39] === 32 && S[24 * 40 + 39] === 0xa0 && S.includes(0x41);
    if (!(V[0x15] & 0x80) || !(V[0x1b] & 0x80)) maskOk = false;
    if ((V[0x15] & 3) === 3) {
      const x = V[0] | ((V[0x10] & 1) << 8), y = V[1];
      assert.equal(V[2], V[0]); assert.equal(V[3], V[1]);
      if (!cur || x < cur.x - 100) { cur = { x0: x, x, y0: y, y, t0: X.clock.time, t: X.clock.time, shirt: V[0x27] }; rides.push(cur); }
      assert.ok(x >= cur.x && y >= cur.y, 'moves right and down');
      cur.x = x; cur.y = y; cur.t = X.clock.time;
    } else cur = null;
  });
  return () => {
    assert.ok(picOk, 'hill and trees drawn');
    assert.ok(maskOk, 'the white sprite stays behind the bottom-left tree');
    const whole = rides.filter((r) => r.x0 < 30 && r.x > 330);
    assert.ok(whole.length >= 3, `${whole.length} whole rides`);
    for (const r of whole) {
      assert.ok(r.t - r.t0 > 3.5 && r.t - r.t0 < 7.2, `ride took ${(r.t - r.t0).toFixed(2)} s`);
      assert.ok([2, 7].includes(r.shirt));
    }
  };
});

sceneTest('snowball fight: the two children throw snowballs at each other', (during) => {
  const throws = [[], []];
  let flying = [false, false];
  during('Snowball Fight', (X) => {
    const V = X.vic.regs, S = X.vic.screen;
    if (!X.state.tick) return;
    assert.equal(S[20 * 40 + 5], 0xa0);
    for (const b of [0, 1]) {
      const on = !!(V[0x15] & (1 << b));
      if (on && !flying[b]) throws[b].push({ x: V[b * 2] | (((V[0x10] >> b) & 1) << 8), t: X.clock.time });
      flying[b] = on;
    }
  });
  return () => {
    for (const b of [0, 1]) {
      assert.ok(throws[b].length >= 4, `child ${b + 1}: ${throws[b].length} throws`);
      for (let i = 1; i < throws[b].length; i++) {
        const gap = throws[b][i].t - throws[b][i - 1].t;
        assert.ok(gap > 2.9 && gap < 5.8, `gap ${gap.toFixed(2)} s`);
      }
    }
    assert.ok(throws[0][0].x < 140 && throws[1][0].x > 200, 'each throws from their own side');
  };
});

sceneTest('menorah: the shamash is lit, then one candle every 2 s from the left; 5 s after all nine, they go out', (during) => {
  const FLAME_CELLS = [[5, 4], [5, 8], [5, 12], [5, 16], [2, 20], [5, 24], [5, 28], [5, 32], [5, 36]];
  const changes = [];
  let colours = new Set(), last = '';
  during('Menorah', (X) => {
    const S = X.vic.screen, C = X.vic.color;
    if (!X.state.tick) return;
    const lit = FLAME_CELLS.map(([r, c]) => (S[r * 40 + c] === 0x5a ? 1 : 0)).join('');
    for (const [r, c] of FLAME_CELLS) if (S[r * 40 + c] === 0x5a) colours.add(C[r * 40 + c]);
    if (lit !== last) { changes.push({ lit, t: X.clock.time }); last = lit; }
  });
  return () => {
    if (changes[0].lit === '000000000') changes.shift();      // the first frame, before the flames are drawn
    const seq = changes.map((c) => c.lit);
    assert.deepEqual(seq.slice(0, 10), ['000010000', '100010000', '110010000', '111010000', '111110000',
      '111111000', '111111100', '111111110', '111111111', '000010000']);
    for (let i = 1; i < 9; i++) {
      const gap = changes[i].t - changes[i - 1].t;
      if (i > 1) assert.ok(Math.abs(gap - 2) < 0.1, `gap ${gap.toFixed(2)}`);
    }
    assert.ok(Math.abs(changes[9].t - changes[8].t - 5) < 0.1);
    assert.ok(colours.has(7) && colours.has(8) && colours.has(2), [...colours].join(','));
  };
});

sceneTest('yule log: a fire of sprites burns behind the logs, and sparks fly up', (during) => {
  const pixels = [0, 0, 0, 0], frames = new Set();
  let picOk = false, setupOk = true, sparkYs = [];
  during('Yule Log', (X) => {
    const V = X.vic.regs, S = X.vic.screen;
    if (!X.state.tick) return;
    // logs (cut ends at the log ends) in the empty opening, bricks round it, the hearth below
    picOk = S[20 * 40 + 12] === 0x51 && S[20 * 40 + 27] === 0x51 && S[12 * 40 + 20] === 32
      && [0xef, 0xfa].includes(S[12 * 40 + 5]) && S[22 * 40 + 20] === 0xa0;
    if ((V[0x15] & 0x3f) !== 0x3f || (V[0x1b] & 0x3f) !== 0x3f || V[0x1c] !== 0x3f || V[0x1d] !== 0x3f) setupOk = false;
    let sig = '';
    for (let n = 0; n < 6; n++) {
      const d = X.vic.spriteData(S[0x3f8 + n]);
      for (let i = 0; i < 63; i++) for (let k = 0; k < 4; k++) pixels[(d[i] >> (k * 2)) & 3]++;
      sig += d.join(',');
    }
    frames.add(sig);
    if (V[0x15] & 0x40) sparkYs.push(V[0x0d]);
  });
  return () => {
    assert.ok(picOk, 'fireplace drawn');
    assert.ok(setupOk, 'six multicolour, expanded fire sprites behind the characters');
    assert.ok(pixels[1] > 0 && pixels[2] > 0 && pixels[3] > 0, `red / orange / yellow pixels: ${pixels.slice(1)}`);
    assert.ok(frames.size > 100, `the fire moves (${frames.size} different frames)`);
    assert.ok(sparkYs.length > 50 && sparkYs.some((y, i) => i > 0 && y < sparkYs[i - 1]), 'sparks rise');
  };
});

Deno.test('without a song list, scenes with the same carol have at least two scenes between them', () => {
  const { SCENES } = load(ENHANCED).demo;
  SCENES.forEach(([name, , tune], i) => {
    for (let j = i + 1; j < Math.min(i + 3, SCENES.length); j++) assert.notEqual(SCENES[j][2], tune, `${name} / ${SCENES[j][0]}`);
  });
});
