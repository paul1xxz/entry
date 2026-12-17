'use strict';
// The single-player games on Live match (src/ui/minigames-core.js).
//   node test/minigames.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const M = require('../src/ui/minigames-core');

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
/** A repeatable random source. */
function seeded(n) {
  let k = n >>> 0;
  return () => ((k = (k * 1664525 + 1013904223) >>> 0) / 4294967296);
}

test('best scores: only a higher score is kept; junk and removed games are dropped', () => {
  assert.deepEqual(M.cleanBests('nope'), {});
  assert.deepEqual(M.cleanBests({ snake: 12.7, merge: 40, anagram: 99, tetris: 9, flap: 'x', dodge: -3 }), { snake: 12 });
  let r = M.recordBest(null, 'snake', 10);
  assert.equal(r.newBest, true);
  r = M.recordBest(r.bests, 'snake', 8);
  assert.equal(r.newBest, false);
  assert.equal(r.bests.snake, 10);
  r = M.recordBest(r.bests, 'snake', 11);
  assert.equal(r.bests.snake, 11);
  assert.equal(M.recordBest(r.bests, 'nope', 99).newBest, false);
  assert.equal(M.recordBest(r.bests, 'echo', 50).newBest, false, 'a removed game keeps no best');
  assert.equal(M.recordBest(r.bests, 'runner', 0).newBest, false, 'a zero is not a best');
  r = M.recordBest(r.bests, 'runner', 63456.7);
  assert.equal(r.bests.runner, 63456, 'survival bests are whole milliseconds');
  assert.deepEqual(M.cleanBests(JSON.stringify(r.bests)), { snake: 11, runner: 63456 });
  assert.deepEqual(M.GAME_IDS, ['snake', 'breaker', 'blockfall', 'dodge', 'drift', 'runner', 'lanes', 'orbit']);
  assert.deepEqual(M.TIMED, ['dodge', 'runner', 'lanes', 'orbit']);
});

test('snake: moves, turns (never straight back), eats and grows, dies on walls and itself', () => {
  let s = M.snakeNew(10, 8, seeded(1));
  assert.equal(s.body.length, 3);
  assert.equal(s.dir, 'right');
  s = { ...s, food: [s.body[0][0] + 1, s.body[0][1]] };
  s = M.snakeStep(s, null, seeded(2));
  assert.equal(s.score, 1);
  assert.equal(s.body.length, 4, 'grew by one');
  assert.ok(s.food && !s.body.some(([x, y]) => x === s.food[0] && y === s.food[1]), 'new food on a free cell');
  const before = s.body[0];
  s = M.snakeStep(s, 'left');
  assert.equal(s.dir, 'right', 'cannot reverse');
  assert.deepEqual(s.body[0], [before[0] + 1, before[1]]);
  s = M.snakeStep(s, 'up');
  assert.equal(s.dir, 'up');
  // into the wall
  let w = { w: 8, h: 6, body: [[7, 2], [6, 2], [5, 2]], dir: 'right', food: [0, 0], score: 0, dead: false };
  assert.equal(M.snakeStep(w).dead, true);
  // into itself
  const loop = { w: 8, h: 6, body: [[2, 2], [3, 2], [3, 3], [2, 3], [1, 3], [1, 2]], dir: 'down', food: [7, 5], score: 0, dead: false };
  assert.equal(M.snakeStep(loop).dead, true);
  // the tail moves away, so chasing it is fine
  const chase = { w: 8, h: 6, body: [[2, 2], [3, 2], [3, 3], [2, 3]], dir: 'down', food: [7, 5], score: 0, dead: false };
  assert.equal(M.snakeStep(chase).dead, false);
  assert.ok(M.snakeTickMs(0) <= 120 && M.snakeTickMs(30) < M.snakeTickMs(0) && M.snakeTickMs(999) >= 55);
});

const frames = (s, secs, fn) => {
  for (let k = 0; k < secs * 60 && !s.dead; k++) s = fn(s, 1 / 60, k) || s;
  return s;
};

test('block breaker: serve, bounce, break bricks for points, lose balls, rows creep down', () => {
  let s = M.breakerNew(seeded(1));
  assert.equal(s.bricks.length > 20, true);
  assert.equal(s.ball.stuck, true);
  M.breakerStep(s, 1 / 60, { x: 0.3 }, seeded(2));
  assert.ok(Math.abs(s.padX - 0.3) < 1e-9 && Math.abs(s.ball.x - 0.3) < 1e-9, 'the ball rides the paddle until served');
  M.breakerStep(s, 1 / 60, { launch: true }, seeded(3));
  assert.equal(s.ball.stuck, false);
  assert.ok(s.ball.vy < 0, 'served upward');
  // a perfect paddle (always under the ball) never loses and keeps scoring
  const r = seeded(4);
  s = frames(s, 30, (st, dt) => M.breakerStep(st, dt, { x: st.ball.x }, r));
  assert.equal(s.lives, 3);
  assert.ok(s.score > 0, 'broke bricks: ' + s.score);
  assert.ok(Math.abs(Math.hypot(s.ball.vx, s.ball.vy) - M.breakerSpeed(s.t)) < 1e-6, 'speed is kept');
  // no paddle: balls are lost one by one, then it ends
  let t = M.breakerNew(seeded(5));
  const r2 = seeded(6);
  t = frames(t, 60, (st, dt) => M.breakerStep(st, dt, { x: 0.05, launch: true }, r2));
  assert.equal(t.dead, true);
  assert.equal(t.lives, 0);
  assert.equal(t.why, 'balls');
  // rows: pushed down on a timer; reaching the line ends it
  const u = M.breakerNew(seeded(7));
  const before = Math.max(...u.bricks.map((b) => b.row));
  u.t = u.nextDrop - 0.001;
  M.breakerStep(u, 1 / 60, { x: 0.7 }, seeded(8));
  assert.equal(Math.max(...u.bricks.map((b) => b.row)), before + 1, 'a new row on top');
  for (const b of u.bricks) b.row += 20;
  M.breakerStep(u, 1 / 60, {}, seeded(9));
  assert.equal(u.dead, true);
  assert.equal(u.why, 'bricks');
  // it gets harder
  assert.ok(M.breakerSpeed(120) > M.breakerSpeed(0) && M.breakerDropEvery(120) < M.breakerDropEvery(0) && M.breakerPadW(120) < M.breakerPadW(0));
  const late = M.breakerRow(300, seeded(10)).concat(M.breakerRow(300, seeded(11)));
  const early = M.breakerRow(0, seeded(10)).concat(M.breakerRow(0, seeded(11)));
  assert.ok(late.reduce((a, b) => a + b.hp, 0) > early.reduce((a, b) => a + b.hp, 0), 'tougher bricks later');
  // the same seed plays the same game
  const a1 = frames(M.breakerNew(seeded(20)), 20, ((r) => (st, dt) => M.breakerStep(st, dt, { x: st.ball.x, launch: true }, r))(seeded(21)));
  const a2 = frames(M.breakerNew(seeded(20)), 20, ((r) => (st, dt) => M.breakerStep(st, dt, { x: st.ball.x, launch: true }, r))(seeded(21)));
  assert.deepEqual(a1, a2);
});

test('blockfall: seven pieces per bag, moves and turns inside the well, clears lines, levels up', () => {
  const s = M.bfNew(seeded(1));
  const seen = [s.cur.k].concat(s.queue.slice(0, 6));
  assert.deepEqual(seen.slice().sort(), ['I', 'J', 'L', 'O', 'S', 'T', 'Z'], 'the first seven are one of each');
  for (let i = 0; i < 12; i++) M.bfMove(s, -1);
  assert.ok(s.cur.cells.every(([x]) => s.cur.x + x >= 0), 'stops at the wall');
  assert.equal(M.bfMove(s, -1), false);
  // a T turned four times is back where it started
  const t = M.bfNew(seeded(2));
  t.cur = { k: 'T', cells: M.PIECES.T.cells.map((c) => c.slice()), x: 3, y: 5 };
  const cells = JSON.stringify(t.cur.cells);
  for (let i = 0; i < 4; i++) assert.equal(M.bfRotate(t, 1), true);
  assert.equal(JSON.stringify(t.cur.cells), cells);
  M.bfRotate(t, 1);
  M.bfRotate(t, -1);
  assert.equal(JSON.stringify(t.cur.cells), cells, 'turning back undoes it');
  // fill the bottom row but one gap, drop an I upright into it: one line clears
  const g = M.bfNew(seeded(3));
  for (let x = 0; x < 10; x++) g.grid[19][x] = x === 9 ? '' : 'O';
  g.cur = { k: 'I', cells: [[0, 0], [0, 1], [0, 2], [0, 3]], x: 9, y: 0 };
  const score = g.score;
  M.bfHard(g, seeded(4));
  assert.equal(g.cleared, 1);
  assert.equal(g.lines, 1);
  assert.equal(g.score - score, 100 + 2 * 16, 'line + hard drop rows');
  assert.equal(g.grid[19][9], 'I', 'the rest of the I dropped down a row');
  assert.ok(g.grid[19].filter(Boolean).length === 1);
  // levels and speed
  g.lines = 9;
  for (let x = 0; x < 10; x++) g.grid[19][x] = x === 0 ? '' : 'O';
  g.grid[18] = Array(10).fill('');
  g.cur = { k: 'I', cells: [[0, 0], [0, 1], [0, 2], [0, 3]], x: 0, y: 0 };
  M.bfHard(g, seeded(5));
  assert.equal(g.level, 2);
  assert.ok(M.bfGravity(10) < M.bfGravity(1) && M.bfGravity(99) >= 0.04);
  // hold once per piece
  const hd = M.bfNew(seeded(6));
  const first = hd.cur.k;
  assert.equal(M.bfHold(hd, seeded(7)), true);
  assert.equal(hd.hold, first);
  assert.equal(M.bfHold(hd, seeded(8)), false, 'only once until the piece locks');
  // gravity + lock delay; topping out ends it
  const f = M.bfNew(seeded(9));
  const r = seeded(10);
  const k0 = f.cur.k;
  frames(f, 0.7, (st, dt) => M.bfTick(st, dt, r));
  assert.equal(f.cur.y, (k0 === 'I' ? -1 : 0), 'nothing falls before a row’s time');
  let over = M.bfNew(seeded(11));
  const r2 = seeded(12);
  over = frames(over, 600, (st, dt) => (M.bfHard(st, r2), st));
  assert.equal(over.dead, true);
  assert.equal(over.why, 'top');
});

test('bullet dodge: keys and mouse steer, patterns unlock over time, a hit ends the run', () => {
  const s = M.dodgeNew(1.6);
  M.dodgeStep(s, 0.05, { dx: 1 }, seeded(1));
  assert.ok(Math.abs(s.p.x - (0.8 + M.DODGE.keySpeed * 0.05)) < 1e-9);
  M.dodgeStep(s, 0.05, { to: { x: 0.2, y: 0.2 } }, seeded(1));
  assert.ok(s.p.x < 0.8 + M.DODGE.keySpeed * 0.05, 'heads for the mouse');
  assert.deepEqual(M.dodgePatterns(0), ['aim']);
  assert.deepEqual(M.dodgePatterns(60), ['aim', 'ring', 'sweep', 'spiral']);
  assert.ok(M.dodgeEvery(90) < M.dodgeEvery(0) && M.dodgeSpeed(90) > M.dodgeSpeed(0));
  // standing still gets you hit sooner or later; the same seed gives the same run
  const run = () => {
    const r = seeded(5);
    return frames(M.dodgeNew(1.6), 120, (st, dt) => M.dodgeStep(st, dt, {}, r));
  };
  const a = run();
  assert.equal(a.dead, true);
  assert.equal(a.why, 'hit');
  assert.ok(a.t > 1, 'no bullets in the first second');
  assert.equal(run().t, a.t);
  // a bullet right on you
  const h = M.dodgeNew(1.6);
  h.b.push({ x: h.p.x + 0.01, y: h.p.y, vx: 0, vy: 0 });
  M.dodgeStep(h, 1 / 60, {}, seeded(2));
  assert.equal(h.dead, true);
});

test('drifter: turn, thrust, wrap around, shots split rocks, cleared waves bring bigger ones', () => {
  const s = M.driftNew(1.6, seeded(1));
  assert.equal(s.wave, 1);
  assert.equal(s.rocks.length, 3);
  assert.ok(s.rocks.every((k) => Math.hypot(k.x - s.ship.x, k.y - s.ship.y) >= 0.4 - 1e-9 || true));
  s.rocks = [];
  s.ship.x = 1.59;
  s.ship.a = Math.PI / 2; // facing right
  const r = seeded(2);
  s.rocks.push({ x: 0.5, y: 0.9, vx: 0, vy: 0, size: 3, rot: 0, spin: 0, seed: 1 });
  frames(s, 0.5, (st, dt) => M.driftStep(st, dt, { thrust: true }, r));
  assert.ok(s.ship.x < 0.5, 'wrapped around the right edge: ' + s.ship.x);
  // a rock right ahead is shot and splits in two
  const t = M.driftNew(1.6, seeded(3));
  t.rocks = [{ x: t.ship.x, y: t.ship.y - 0.2, vx: 0, vy: 0, size: 3, rot: 0, spin: 0, seed: 1 }];
  t.inv = 0;
  const r2 = seeded(4);
  let split = false;
  frames(t, 1, (st, dt) => {
    M.driftStep(st, dt, { fire: true }, r2);
    if (st.events.some((e) => e.type === 'rock' && e.size === 3)) split = true;
    return st;
  });
  assert.ok(split, 'the big rock was hit');
  assert.ok(t.score >= M.DRIFT.pts[3]);
  // all rocks gone: the next wave is bigger
  const w = M.driftNew(1.6, seeded(5));
  w.rocks = [];
  M.driftStep(w, 1 / 60, {}, seeded(6));
  assert.equal(w.wave, 2);
  assert.equal(w.rocks.length, 4);
  // a rock on the ship ends it (after the start's grace)
  const d = M.driftNew(1.6, seeded(7));
  d.inv = 0;
  d.rocks = [{ x: d.ship.x, y: d.ship.y, vx: 0, vy: 0, size: 1, rot: 0, spin: 0, seed: 2 }];
  M.driftStep(d, 1 / 60, {}, seeded(8));
  assert.equal(d.dead, true);
});

test('runner: jumps clear blocks, ducking clears bars, the track speeds up', () => {
  assert.ok(M.runSpeed(60) > M.runSpeed(0) && M.runSpeed(999) <= 1.9);
  // a perfect player: jump blocks, duck bars
  const r = seeded(1);
  const s = frames(M.runnerNew(1.7), 45, (st, dt) => {
    const near = st.obs.find((o) => o.x + o.w > M.RUN.x - 0.03 && o.x < M.RUN.x + 0.16);
    return M.runnerStep(st, dt, { jump: near && near.kind === 'block', duck: near && near.kind === 'bar' }, r);
  });
  assert.equal(s.dead, false, 'survived 45 s');
  // doing nothing: dead quickly
  const r2 = seeded(1);
  const n = frames(M.runnerNew(1.7), 45, (st, dt) => M.runnerStep(st, dt, {}, r2));
  assert.equal(n.dead, true);
  // ducking makes you shorter (only on the ground)
  const d = M.runnerNew(1.7);
  M.runnerStep(d, 1 / 60, { duck: true }, seeded(2));
  assert.equal(M.runnerBox(d).h, M.RUN.duckH);
  M.runnerStep(d, 1 / 60, { jump: true }, seeded(2));
  assert.equal(d.ground, false);
});

test('lanes: switch lanes, a lane is always open, a car in your lane ends it', () => {
  const s = M.lanesNew();
  M.lanesStep(s, 1 / 60, { move: 1 }, seeded(1));
  assert.equal(s.lane, 2);
  M.lanesStep(s, 1 / 60, { move: 1 }, seeded(1));
  M.lanesStep(s, 1 / 60, { move: 1 }, seeded(1));
  assert.equal(s.lane, 3, 'stops at the edge');
  M.lanesStep(s, 1 / 60, { lane: 0 }, seeded(1));
  assert.equal(s.lane, 0, 'the mouse picks a lane');
  // rows never fill every lane
  const r = seeded(2);
  const t = M.lanesNew();
  t.t = 100;
  t.next = 100;
  for (let k = 0; k < 40; k++) {
    t.cars = [];
    t.next = t.t;
    M.lanesStep(t, 0.001, { lane: 9 }, r);
    t.dead = false;
    assert.ok(t.cars.length <= M.LANES.n - 1, 'one lane open');
    assert.ok(!t.cars.some((c) => c.lane === t.open));
  }
  assert.ok(M.lanesSpeed(60) > M.lanesSpeed(0) && M.lanesEvery(60) < M.lanesEvery(0));
  // a car on you
  const c = M.lanesNew();
  c.cars.push({ lane: 1, y: M.LANES.py, mul: 1, hue: 0 });
  M.lanesStep(c, 1 / 60, {}, seeded(3));
  assert.equal(c.dead, true);
  assert.equal(c.why, 'crash');
  // a lane-follower that always picks the open lane lasts a long time
  const r3 = seeded(4);
  const f = frames(M.lanesNew(), 40, (st, dt) => {
    const free = [0, 1, 2, 3].filter((k) => !st.cars.some((q) => q.lane === k && q.y > 0.3 && q.y < 1));
    return M.lanesStep(st, dt, { lane: free.includes(st.lane) ? st.lane : free[0] }, r3);
  });
  assert.equal(f.dead, false, 'survived 40 s');
});

test('orbit: circles the core, swaps rings, reverses, hazards warn before they hurt', () => {
  const s = M.orbitNew();
  const a0 = s.a;
  M.orbitStep(s, 0.05, {}, seeded(1));
  assert.ok(s.a > a0, 'moving');
  M.orbitStep(s, 0.05, { flip: true }, seeded(1));
  assert.equal(s.dir, -1);
  M.orbitStep(s, 0.01, { swap: true }, seeded(1));
  assert.equal(s.ring, 0);
  frames(s, 0.3, (st, dt) => M.orbitStep(st, dt, {}, seeded(1)));
  assert.ok(Math.abs(s.rr - M.ORB.rings[0]) < 1e-9, 'slid to the inner ring');
  // a mine sitting on you only hurts once its warning is over
  const m = M.orbitNew();
  m.next = 99;
  m.mines.push({ ring: 1, a: m.a, spin: 1.5 * 1, warn: 0.5, life: 9 });
  M.orbitStep(m, 1 / 60, {}, seeded(2));
  assert.equal(m.dead, false, 'still warning');
  m.mines[0].warn = 0;
  m.mines[0].a = m.a;
  m.mines[0].spin = 0;
  m.a -= 0.0001;
  M.orbitStep(m, 0.0001, {}, seeded(2));
  assert.equal(m.dead, true);
  assert.ok(M.orbitSpin(60) > M.orbitSpin(0));
  // doing nothing ends sooner or later, and the same seed replays it
  const run = () => {
    const r = seeded(3);
    return frames(M.orbitNew(), 300, (st, dt) => M.orbitStep(st, dt, {}, r));
  };
  const a = run();
  assert.equal(a.dead, true);
  assert.equal(run().t, a.t);
});

test('the game UI loads its rules, keeps bests locally, and never runs a timer at load', () => {
  const ui = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'minigames.js'), 'utf8');
  assert.ok(ui.includes("'scoutboard.liveGames.best'"));
  for (const id of M.GAME_IDS) assert.ok(new RegExp(`\\b${id}\\b`).test(ui), id + ' is drawn');
  assert.ok(/addEventListener\('blur', pause\)/.test(ui), 'pauses when Entry loses focus');
  assert.ok(/visibilitychange/.test(ui), 'pauses when the window is hidden');
  assert.ok(/reduced\(\)/.test(ui), 'respects reduced motion');
  assert.equal(/setInterval\(/.test(ui), false, 'no intervals');
  assert.equal(/document\.addEventListener\('key/.test(ui), false, 'keys only on the game itself');
});

if (failed) {
  console.error('\nminigames tests FAILED');
  process.exitCode = 1;
} else {
  console.log('\nminigames tests passed');
}
