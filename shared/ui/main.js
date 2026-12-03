/*
 * main.js - page bootstrap: start overlay, render loop, audio clock sync, controls.
 */
(function (X) {
  'use strict';
  const { vic, sid, clock, demo, Runner } = X;

  const canvas = document.getElementById('screen');
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(vic.FRAME_W, vic.FRAME_H);
  const overlay = document.getElementById('start');
  const status = document.getElementById('status');
  const muteBtn = document.getElementById('mute');
  const fullBtn = document.getElementById('fullscreen');

  const MAX_STEP = 0.25;     // seconds: after a longer stall (hidden tab) the demo pauses instead of racing

  demo.init();
  vic.render(img);
  ctx.putImageData(img, 0, 0);

  let runner = null, t0 = 0;
  X.onScene = (name) => { status.textContent = name; };

  function frame(now) {
    let target = (now - t0) / 1000;
    if (target - clock.time > MAX_STEP) {           // resume where we were
      t0 = now - clock.time * 1000;
      target = clock.time;
      sid.sync(clock.time);
    }
    runner.advance(target);
    sid.flush();
    vic.render(img);
    ctx.putImageData(img, 0, 0);
    requestAnimationFrame(frame);
  }

  let started = false;
  async function start() {
    if (started) return;
    started = true;
    overlay.hidden = true;
    try { await sid.init(); } catch (e) { console.warn('no audio:', e); }
    X.seedRandom(Math.floor(Math.random() * 0x7fffff));   // SID noise differs on every real run too
    clock.reset();
    runner = new Runner(demo.program());
    t0 = performance.now();
    sid.sync(0);
    requestAnimationFrame(frame);
  }
  overlay.addEventListener('click', start);
  overlay.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') start(); });

  function setMuted(m) {
    sid.setMuted(m);
    muteBtn.textContent = m ? 'Unmute' : 'Mute';
    muteBtn.setAttribute('aria-pressed', String(m));
  }
  muteBtn.addEventListener('click', () => setMuted(!sid.muted));

  fullBtn.addEventListener('click', () => {
    const el = document.getElementById('monitor');
    if (document.fullscreenElement) document.exitFullscreen();
    else if (el.requestFullscreen) el.requestFullscreen();
  });

  document.addEventListener('keydown', (e) => {
    if (!started && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); start(); }
    else if (e.key === 'm' || e.key === 'M') setMuted(!sid.muted);
    else if (e.key === 'f' || e.key === 'F') fullBtn.click();
  });
})(globalThis.XMAS);
