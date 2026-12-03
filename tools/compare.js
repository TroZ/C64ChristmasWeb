// Runs the original (6502 harness) and the JS port side by side and compares
// their state at every checkpoint (scene start, scene ready, every note).
//
//   deno run --allow-read tools/compare.js [--verbose]
import { runOriginal, snapshotOriginal } from './harness/original.js';
import { load, runPort, snapshotPort } from './tests/lib/load.js';

const verbose = Deno.args.includes('--verbose');
const BASIC = load().BASIC_COST;

export function collect() {
  const orig = [];
  runOriginal(BASIC, (kind, scene, m) => { orig.push({ kind, scene, t: m.cpu.cycles / 1022727, s: snapshotOriginal(m) }); });
  const port = [];
  runPort((kind, scene, X) => { port.push({ kind, scene, t: X.clock.time, s: snapshotPort(X) }); return kind === 'done'; });
  return { orig, port };
}

export function diffSnap(a, b) {
  const out = [];
  for (const k of Object.keys(a)) {
    const x = a[k], y = b[k];
    for (let i = 0; i < x.length; i++) {
      if (x[i] !== y[i]) {
        const where = k === 'screen' || k === 'color' ? `row ${Math.floor(i / 40)} col ${i % 40}` : `$${i.toString(16)}`;
        out.push(`${k}[${where}] orig=${x[i].toString(16)} port=${y[i].toString(16)}`);
      }
    }
  }
  return out;
}

if (import.meta.main) {
  const { orig, port } = collect();
  console.log(`checkpoints: original ${orig.length}, port ${port.length}`);
  let firstBad = -1, maxDt = 0;
  const n = Math.min(orig.length, port.length);
  let lastScene = '';
  for (let i = 0; i < n; i++) {
    const a = orig[i], b = port[i];
    if (a.kind !== b.kind || a.scene !== b.scene) { console.log(`#${i} order differs: orig ${a.kind}/${a.scene} port ${b.kind}/${b.scene}`); firstBad = i; break; }
    const dt = (b.t - a.t);
    if (Math.abs(dt) > Math.abs(maxDt)) maxDt = dt;
    if (a.scene !== lastScene || a.kind !== 'note' || verbose) {
      console.log(`#${i} ${a.kind.padEnd(5)} ${a.scene.padEnd(32)} orig ${a.t.toFixed(3)}s port ${b.t.toFixed(3)}s (${(dt * 1000).toFixed(0)} ms)`);
      lastScene = a.scene;
    }
    const d = diffSnap(a.s, b.s);
    if (d.length && firstBad < 0) {
      firstBad = i;
      console.log(`#${i} STATE DIFFERS (${d.length} items) at ${a.kind} ${a.scene}:`);
      console.log('  ' + d.slice(0, 20).join('\n  '));
      if (!verbose) break;
    }
  }
  console.log(firstBad < 0 ? `all ${n} checkpoints match; largest time difference ${(maxDt * 1000).toFixed(0)} ms` : `first mismatch at #${firstBad}`);
}
