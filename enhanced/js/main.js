/*
 * main.js - the Enhanced page: start overlay, render loop, player bar
 * (play/pause, next, song time and title, playlist), keys.
 *
 * Only the 320 x 200 display window is drawn (no border), filling the canvas.
 */
(function (X) {
  'use strict';
  const { vic, sid, clock, demo, music, Runner } = X;

  const canvas = document.getElementById('screen');
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(vic.FRAME_W, vic.FRAME_H);   // the full frame; the window is copied out
  const overlay = document.getElementById('start');
  const playBtn = document.getElementById('play');
  const nextBtn = document.getElementById('next');
  const timeEl = document.getElementById('time');
  const titleEl = document.getElementById('title');
  const listBtn = document.getElementById('playlist');
  const fullBtn = document.getElementById('fullscreen');
  const dialog = document.getElementById('playlist-dialog');

  // The first intro shows this browser's logo (or Commodore's); later ones pick at random.
  X.firstLogo = X.logos.detect(navigator);

  const MAX_STEP = 0.25;     // seconds: after a longer stall (hidden tab) the demo pauses instead of racing

  // The song list from songs/playlist.js (or playlist.json when served over HTTP).
  async function loadSongList() {
    if (globalThis.XMAS_PLAYLIST) return globalThis.XMAS_PLAYLIST;
    try {
      const r = await fetch('../songs/playlist.json', { cache: 'no-cache' });
      if (r.ok) return await r.json();
    } catch (e) { /* opened from disk without playlist.js, or no list yet */ }
    return null;
  }

  function draw() {
    vic.render(img);
    ctx.putImageData(img, -vic.DISP_X, -vic.DISP_Y, vic.DISP_X, vic.DISP_Y, 320, 200);
  }

  demo.init();
  draw();

  let runner = null, t0 = 0, paused = false, sceneName = '';
  X.onScene = (name) => { sceneName = name; showTitle(); };

  function frame(now) {
    if (!paused) {
      let target = (now - t0) / 1000;
      if (target - clock.time > MAX_STEP) {           // resume where we were
        t0 = now - clock.time * 1000;
        target = clock.time;
        sid.sync(clock.time);
      }
      runner.advance(target);
      sid.flush();
      draw();
    }
    showTime();
    requestAnimationFrame(frame);
  }

  // ---------------------------------------------------------------------------
  // Player bar

  const fmt = (s) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '-:--');

  let lastTime = '';
  function showTime() {
    const t = music.current && !music.done ? music.time() : null;
    const text = t ? `${fmt(t.pos)} / ${fmt(t.len)}` : '';
    if (text !== lastTime) { timeEl.textContent = text; lastTime = text; }
  }

  function showTitle() {
    const s = music.current && !music.done ? music.current : null;
    let text;
    if (s) text = s.artist ? `${s.title} — ${s.artist}` : s.title;
    else if (sceneName === 'end' || !sceneName) text = '';
    else text = music.hasSongs() || sceneName === 'Seasons Greetings' ? sceneName : `${sceneName} (original music)`;
    titleEl.textContent = text;
    titleEl.title = s ? [s.title, s.artist, s.album].filter(Boolean).join('\n') : '';
  }
  music.onChange((kind) => { if (kind === 'change') showTitle(); });

  function setPaused(p) {
    if (!runner) return;
    paused = p;
    music.setPaused(p);
    if (sid.ctx) { if (p) sid.ctx.suspend(); else sid.ctx.resume(); }
    if (!p) { t0 = performance.now() - clock.time * 1000; sid.sync(clock.time); }
    playBtn.textContent = p ? '▶' : '❚❚';
    playBtn.title = p ? 'Play (Space)' : 'Pause (Space)';
    playBtn.setAttribute('aria-label', p ? 'Play' : 'Pause');
  }

  function next() {
    if (!runner) return;
    music.skip();
    if (paused) setPaused(false);
  }

  let muted = false;
  function setMuted(m) {
    muted = m;
    sid.setMuted(m);
    music.setMuted(m);
    titleEl.classList.toggle('muted', m);
  }

  playBtn.addEventListener('click', () => setPaused(!paused));
  nextBtn.addEventListener('click', next);
  listBtn.addEventListener('click', () => X.playlistDialog.open());
  fullBtn.addEventListener('click', () => {
    const el = document.getElementById('stage');
    if (document.fullscreenElement) document.exitFullscreen();
    else if (el.requestFullscreen) el.requestFullscreen();
  });

  // ---------------------------------------------------------------------------
  // Start

  let started = false;
  async function start() {
    if (started) return;
    started = true;
    overlay.hidden = true;
    try { await sid.init(); } catch (e) { console.warn('no audio:', e); }
    X.seedRandom(Math.floor(Math.random() * 0x7fffff));
    clock.reset();
    runner = new Runner(demo.program());
    t0 = performance.now();
    sid.sync(0);
    for (const b of [playBtn, nextBtn]) b.disabled = false;
    requestAnimationFrame(frame);
  }
  overlay.addEventListener('click', start);
  overlay.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); start(); } });

  document.addEventListener('keydown', (e) => {
    if (dialog.open || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.target.closest && e.target.closest('button, select, input') && (e.key === ' ' || e.key === 'Enter')) return;
    if (!started) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); start(); }
      return;
    }
    if (e.key === ' ') { e.preventDefault(); setPaused(!paused); }
    else if (e.key === 'n' || e.key === 'N') next();
    else if (e.key === 'p' || e.key === 'P') X.playlistDialog.open();
    else if (e.key === 'm' || e.key === 'M') setMuted(!muted);
    else if (e.key === 'f' || e.key === 'F') fullBtn.click();
  });

  loadSongList().then((data) => {
    music.load(data, (() => { try { return localStorage; } catch (e) { return null; } })());
    listBtn.disabled = !music.songs.length;
    if (!music.songs.length) listBtn.title = 'No song list: see songs/README.txt';
    overlay.querySelector('.songs').textContent = music.songs.length
      ? `${music.playlist.length} songs in the playlist`
      : 'No song list found: playing the original music (see songs/README.txt)';
  });
})(globalThis.XMAS);
