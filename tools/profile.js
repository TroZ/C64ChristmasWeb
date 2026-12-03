// Profiles the original: total / average cycles per call of the demo's main
// subroutines (inclusive of nested calls), to calibrate the port's cycle costs.
//   deno run --allow-read tools/profile.js
import { runOriginal } from './harness/original.js';
import { load, runPort } from './tests/lib/load.js';

const NAMES = {
  0xc2e4: 'introSnowFall', 0xc381: 'introWind', 0xc31c: 'delayLong', 0xc3a1: 'delayShort',
  0xc3ba: 'sceneSnow', 0xc0c5: 'revealRandom', 0xc1a6: 'clearMarks', 0xc062: 'drawPicture',
  0xc521: 'revealFromCenter', 0xc443: 'spiral', 0xc5c9: 'drawCell', 0xc503: 'fillCell',
  0xc9ff: 'runSteps', 0x5878: 'playStep', 0x58d6: 'releaseStep', 0xcb05: 'hook',
  0xc998: 'setCutoff', 0xc256: 'initSnow', 0xc223: 'rowTable',
};
const stats = {};
const BASIC = load().BASIC_COST;
const stack = [];
let m0 = null;
runOriginal(BASIC, (kind, scene, m) => {
  if (!m0) {
    m0 = m;
    const step0 = m.step.bind(m);
    m.step = () => {
      const c = m.cpu, pc = c.pc;
      while (stack.length && pc === stack.at(-1).ret && c.sp === stack.at(-1).sp) {
        const e = stack.pop();
        const s = (stats[e.name] = stats[e.name] || { calls: 0, cycles: 0 });
        s.calls++; s.cycles += c.cycles - e.start;
      }
      if (NAMES[pc] && m.ram[0x100 + ((c.sp + 1) & 255)] !== undefined) {
        const ret = ((m.ram[0x100 + ((c.sp + 1) & 255)] | (m.ram[0x100 + ((c.sp + 2) & 255)] << 8)) + 1) & 0xffff;
        const j = (ret - 3) & 0xffff;   // entered by JSR? (some are reached by a branch)
        if (m.ram[j] === 0x20 && (m.ram[j + 1] | (m.ram[j + 2] << 8)) === pc) stack.push({ name: NAMES[pc], start: c.cycles, ret, sp: (c.sp + 2) & 255 });
      }
      step0();
    };
  }
});
// the port, with XMAS.PROFILE set before demo.js loads
const P = {};
const files = ['shared/c64/sid-core.js', 'shared/c64/vic.js', 'shared/c64/sid.js', 'shared/c64/clock.js', 'shared/data/assets.js'];
globalThis.__P = P;
runPort((kind) => kind === 'done', { files: [...files, 'tools/tests/lib/profile-on.js', 'classic/js/demo.js'] });
console.log('routine            calls(orig/port)   avg ms orig   avg ms port   ratio');
for (const [n, s] of Object.entries(stats).sort((a, b) => b[1].cycles - a[1].cycles)) {
  const q = P[n];
  const ao = s.cycles / s.calls / 1022727 * 1000;
  const ap = q ? q.t / q.calls * 1000 : NaN;
  console.log(`${n.padEnd(18)} ${String(s.calls).padStart(6)}/${String(q ? q.calls : '-').padEnd(6)}   ${ao.toFixed(3).padStart(9)}   ${ap.toFixed(3).padStart(11)}   ${(ap / ao).toFixed(3)}   port cpu cycles/call ${q ? (q.cycles / q.calls).toFixed(0) : '-'}`);
}
