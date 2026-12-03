// The Enhanced version's program flow and playlist handling (headless: a fake
// music player stands in for the page's <audio> element).
import assert from 'node:assert/strict';
import { load, ENGINE } from './lib/load.js';

const ENHANCED = [...ENGINE, 'enhanced/js/music.js', 'enhanced/js/demo.js'];

/** Run the Enhanced program, recording scene starts; music is a fake player or null. */
function run(fakeMusic, seconds, onStep) {
  const X = load(ENHANCED);
  X.music = fakeMusic;
  X.demo.init();
  X.clock.reset();
  const scenes = [];
  X.onScene = (name) => scenes.push({ name, t: X.clock.time });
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
