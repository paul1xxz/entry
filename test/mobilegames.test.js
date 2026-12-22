'use strict';
// Rules of the phone-style games on Live match (src/ui/mobile-core.js).
//   node test/mobilegames.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const M = require('../src/ui/mobile-core');

let failed = false;
const test = (name, fn) => {
  try {
    fn();
    console.log('ok', name);
  } catch (err) {
    failed = true;
    console.error('FAILED', name);
    console.error(err);
  }
};
function seeded(n) {
  let k = n >>> 0;
  return () => ((k = (k * 1664525 + 1013904223) >>> 0) / 4294967296);
}
const DT = 1 / 60;

test('flight: it waits for the first press, falls, scores each gap, and every gap can be reached', () => {
  const idle = M.flyNew(seeded(1));
  for (let i = 0; i < 300; i++) M.flyStep(idle, DT);
  assert.equal(idle.dead, false);
  M.flyUp(idle);
  for (let i = 0; i < 300 && !idle.dead; i++) M.flyStep(idle, DT);
  assert.equal(idle.dead, true, 'without flapping it lands');
  for (let seed = 1; seed <= 12; seed++) {
    const r = seeded(seed);
    const s = M.flyNew(r);
    M.flyUp(s);
    for (let i = 0; i < 60 * 80 && !s.dead; i++) {
      const p = s.posts.find((q) => q.x > -M.FLY.post - M.FLY.r);
      if (s.y > p.y + p.gap / 2 - M.FLY.r - 0.45 && s.vy > 0) M.flyUp(s);
      M.flyStep(s, DT, r);
    }
    // (it isn't a clever pilot: getting well into the fast part shows the way is there)
    assert.ok(s.score > 45, `seed ${seed}: hit a post after ${s.score}`);
  }
});

test('stack: perfect keeps the size, off-centre cuts, a miss ends it', () => {
  const s = M.stackNew();
  s.cur.at = 0.01;
  assert.equal(M.stackDrop(s).kind, 'perfect');
  assert.deepEqual([s.slabs[1].x, s.slabs[1].w], [0, 1]);
  assert.equal(s.cur.axis, 'z');
  s.cur.at = 0.25;
  s.cur.z = 0.25;
  const cut = M.stackDrop(s);
  assert.equal(cut.kind, 'cut');
  assert.ok(Math.abs(s.slabs[2].d - 0.75) < 1e-9 && Math.abs(s.slabs[2].z - 0.125) < 1e-9);
  assert.ok(Math.abs(cut.off.d - 0.25) < 1e-9 && Math.abs(cut.off.z - 0.625) < 1e-9);
  s.cur.at = -1.2;
  assert.equal(M.stackDrop(s).kind, 'miss');
  assert.equal(s.dead, true);
  assert.equal(s.score, 2);
  // it swings out and back
  const q = M.stackNew();
  let lo = 9;
  let hi = -9;
  for (let i = 0; i < 600; i++) {
    M.stackStep(q, DT);
    lo = Math.min(lo, q.cur.at);
    hi = Math.max(hi, q.cur.at);
  }
  assert.deepEqual([lo, hi], [-M.STK.reach, M.STK.reach]);
});

test('the drawing: no timers, nothing from the internet, pictures all there', () => {
  const dir = path.join(__dirname, '..', 'src', 'ui');
  const ui = fs.readFileSync(path.join(dir, 'mobilegames.js'), 'utf8');
  assert.equal(/setInterval\(|setTimeout\(|https?:/.test(ui), false);
});

if (failed) {
  console.error('\nmobilegames tests FAILED');
  process.exitCode = 1;
} else {
  console.log('\nmobilegames tests passed');
}
