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
  assert.deepEqual(M.cleanBests({ snake: 12.7, merge: 40, stack: 21, anagram: 99, tetris: 9, flap: 'x', dodge: -3 }), { snake: 12 });
  let r = M.recordBest(null, 'snake', 10);
  assert.equal(r.newBest, true);
  r = M.recordBest(r.bests, 'snake', 8);
  assert.equal(r.newBest, false);
  assert.equal(r.bests.snake, 10);
  r = M.recordBest(r.bests, 'snake', 11);
  assert.equal(r.bests.snake, 11);
  assert.equal(M.recordBest(r.bests, 'nope', 99).newBest, false);
  assert.equal(M.recordBest(r.bests, 'echo', 50).newBest, false, 'a removed game keeps no best');
  assert.equal(M.recordBest(r.bests, 'flight', 0).newBest, false, 'a zero is not a best');
  assert.deepEqual(M.cleanBests({ snake: 11, runner: 63456 }), { snake: 11 });
  assert.equal(M.GAME_IDS.length, 5);
});

test('last rounds: the newest six of each game, oldest first; junk is dropped', () => {
  assert.deepEqual(M.cleanRounds('nope'), {});
  assert.deepEqual(M.cleanRounds({ flight: [3, 'x', 4.8, -1], flicks: [5], snake: 7 }), { flight: [3, 4] });
  let r = {};
  for (let i = 1; i <= 9; i++) r = M.addRound(JSON.stringify(r), 'tower', i);
  assert.deepEqual(r, { tower: [4, 5, 6, 7, 8, 9] });
  assert.deepEqual(M.addRound(r, 'tower', 0).tower.slice(-2), [9, 0], 'a zero round is still a round');
  assert.deepEqual(M.addRound(r, 'nope', 3), r);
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
  assert.ok(M.snakeTickMs(0) <= 100 && M.snakeTickMs(0) > M.snakeTickMs(10) && M.snakeTickMs(999) === 52, 'quick from the start, quicker as you eat');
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

test('the game UI loads its rules, keeps bests locally, and never runs a timer at load', () => {
  const ui = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'minigames.js'), 'utf8');
  assert.ok(ui.includes("'scoutboard.liveGames.best'"));
  for (const id of ['snake', 'breaker', 'blockfall']) assert.ok(new RegExp(`\\b${id}\\b`).test(ui), id + ' is drawn');
  assert.ok(/addEventListener\('blur', pause\)/.test(ui), 'pauses when Entry loses focus');
  assert.ok(/visibilitychange/.test(ui), 'pauses when the window is hidden');
  assert.ok(/reduced\(\)/.test(ui), 'respects reduced motion');
  assert.equal(/setInterval\(/.test(ui), false, 'no intervals');
  assert.equal(/document\.addEventListener\('key/.test(ui), false, 'keys only on the game itself');
});

test('blockfall says what landed and which rows went, for the drawing', () => {
  const s = M.bfNew(seeded(3));
  s.grid[19] = Array(10).fill('T');
  s.grid[19][s.cur.x + s.cur.cells[0][0]] = 'T';
  M.bfHard(s);
  assert.equal(s.locked.length, 4);
  assert.deepEqual(s.wiped.map((r) => r.y), [19]);
  assert.equal(s.wiped[0].row.every((k) => k === 'T'), true);
  assert.equal(s.lines, 1);
});

test('the games kit: every picture it asks for is there, small, and nothing comes from the internet', () => {
  const dir = path.join(__dirname, '..', 'src', 'ui');
  const all = ['gamekit.js', 'minigames.js', 'mobilegames.js'].map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  const files = fs.readdirSync(path.join(dir, 'games')).map((f) => f.replace('.webp', ''));
  for (const f of files) assert.ok(f.startsWith('icon_') || all.includes(`'${f}'`), f + ' is used');
  const asked = [...all.matchAll(/(?:art\.get|K\.pic)\('([a-z_]+)'/g), ...all.matchAll(/scene\(c, io, W, H, '([a-z_]+)'/g), ...all.matchAll(/\['((?:ob|s)_[a-z]+)'/g)].map((m) => m[1]);
  for (const f of asked) assert.ok(files.includes(f), f + ' is there');
  assert.ok(files.reduce((n, f) => n + fs.statSync(path.join(dir, 'games', f + '.webp')).size, 0) < 2500000);
  assert.equal(/https?:|setInterval\(/.test(all), false);
});

if (failed) {
  console.error('\nminigames tests FAILED');
  process.exitCode = 1;
} else {
  console.log('\nminigames tests passed');
}
