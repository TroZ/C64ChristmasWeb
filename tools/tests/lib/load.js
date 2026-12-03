// Loads the browser scripts into a fresh XMAS namespace for headless runs.
export const ROOT = new URL('../../../', import.meta.url);

export const ENGINE = [
  'shared/c64/sid-core.js',
  'shared/c64/vic.js',
  'shared/c64/sid.js',
  'shared/c64/clock.js',
  'shared/data/assets.js',
];
export const CLASSIC = [...ENGINE, 'classic/js/demo.js'];

export function load(files = CLASSIC) {
  globalThis.XMAS = {};
  for (const f of files) (0, eval)(Deno.readTextFileSync(new URL(f, ROOT)));
  return globalThis.XMAS;
}

/** Snapshot of the port's visible/audible state (same shape as snapshotOriginal). */
export function snapshotPort(X) {
  return {
    screen: X.vic.screen.slice(0, 1000),
    color: X.vic.color.slice(0, 1000),
    ptrs: X.vic.screen.slice(0x3f8, 0x400),
    vic: maskVic(X.vic.regs.slice(0, 0x2f)),
    sid: X.sid.regs.slice(0, 25),
  };
}

/**
 * Runs the port as fast as possible, calling onCheckpoint(kind, scene, X)
 * at each checkpoint (return true to stop) and onFrame(X, frame) once per
 * NTSC frame of virtual time.
 */
export function runPort(onCheckpoint, opts = {}) {
  const X = load(opts.files);
  X.demo.init();
  X.clock.reset();
  let stop = false;
  X.onCheckpoint = (kind, scene) => { if (onCheckpoint(kind, scene, X)) stop = true; };
  const gen = X.demo.program();
  let frame = 0;
  const limit = opts.seconds ?? 400;
  while (!stop && X.clock.time < limit) {
    const r = gen.next();
    if (r.done) break;
    if (r.value) X.clock.spend(r.value);
    if (opts.onFrame) {
      const f = Math.floor(X.clock.time * X.clock.FRAME_HZ);
      while (frame < f) opts.onFrame(X, frame++);
    }
  }
  return X;
}

/** $D011 bit 7 is the raster compare high bit: invisible, and the original sets it at random. */
function maskVic(v) { v[0x11] &= 0x7f; return v; }
