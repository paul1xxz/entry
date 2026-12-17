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

test('best scores: only a higher score is kept; junk is dropped', () => {
  assert.deepEqual(M.cleanBests('nope'), {});
  assert.deepEqual(M.cleanBests({ snake: 12.7, merge: -3, tetris: 9, flap: 'x' }), { snake: 12 });
  let r = M.recordBest(null, 'snake', 10);
  assert.equal(r.newBest, true);
  r = M.recordBest(r.bests, 'snake', 8);
  assert.equal(r.newBest, false);
  assert.equal(r.bests.snake, 10);
  r = M.recordBest(r.bests, 'snake', 11);
  assert.equal(r.bests.snake, 11);
  assert.equal(M.recordBest(r.bests, 'nope', 99).newBest, false);
  assert.equal(M.recordBest(r.bests, 'echo', 0).newBest, false, 'a zero is not a best');
  assert.deepEqual(M.cleanBests(JSON.stringify(r.bests)), { snake: 11 });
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

test('anagram rush: scrambles differ from the word, guesses are checked, longer words pay more', () => {
  const r = seeded(7);
  for (const w of M.WORDS) {
    const s = M.scramble(w, r);
    assert.notEqual(s, w, w);
    assert.equal(s.split('').sort().join(''), w.split('').sort().join(''), w + ' keeps its letters');
    assert.ok(/^[A-Z]+$/.test(w) && w.length >= 3 && w.length <= 8, w);
  }
  assert.equal(new Set(M.WORDS).size, M.WORDS.length, 'no repeats');
  assert.equal(M.anagramOk('clutch', 'CLUTCH'), true);
  assert.equal(M.anagramOk(' Clutch ', 'CLUTCH'), true);
  assert.equal(M.anagramOk('CLUTHC', 'CLUTCH'), false);
  assert.equal(M.anagramOk('', 'AIM'), false);
  assert.ok(M.anagramReward('RIFLE').points < M.anagramReward('HEADSHOT').points);
  assert.ok(M.anagramReward('HEADSHOT').addMs > M.anagramReward('AIM').addMs);
  const first = M.anagramNext(0, [], seeded(3));
  assert.ok(first.length <= 5, 'short words first');
  assert.notEqual(M.anagramNext(0, ['AIM'], () => 0), 'AIM', 'not the word you just had');
});

test('paper toss: straight and full power goes in; short, long and wide miss; wind pushes it', () => {
  assert.equal(M.tossLand(0, 1, 0).made, true);
  assert.equal(M.tossLand(0, 0.6, 0).short, true);
  assert.equal(M.tossLand(0, 1.25, 0).long, true);
  assert.equal(M.tossLand(0.6, 1, 0).made, false, 'wide');
  assert.equal(M.tossLand(0, 1, 0.8).made, false, 'wind blows it off');
  // aim into the wind to make it
  const fix = -(0.5 * 0.8 * 0.35) / 0.5;
  assert.equal(M.tossLand(fix, 1, 0.8).made, true);
  assert.equal(M.tossWind(0), 0);
  assert.equal(M.tossWind(1), 0, 'the first throws are calm');
  for (let n = 2; n < 40; n++) assert.ok(Math.abs(M.tossWind(n, seeded(n))) <= 0.9);
  const end = M.tossPath(0.2, 1, 0.3, 1);
  assert.ok(Math.abs(end.x - M.tossLand(0.2, 1, 0.3).x) < 1e-9 && end.y < 1e-9, 'the path ends where it lands');
  assert.ok(M.tossPath(0, 1, 0, 0.5).y > 0.4, 'it arcs');
});

test('merge: slides, merges each tile once, scores merges, knows when no move is left', () => {
  assert.deepEqual(M.slideRow([2, 2, 2, 2]), { row: [4, 4, 0, 0], gained: 8 });
  assert.deepEqual(M.slideRow([2, 0, 2, 4]), { row: [4, 4, 0, 0], gained: 4 });
  assert.deepEqual(M.slideRow([4, 4, 8, 0]), { row: [8, 8, 0, 0], gained: 8 }, 'a merged tile does not merge again');
  const b = [[0, 0, 2, 2], [0, 0, 0, 0], [4, 0, 0, 4], [0, 0, 0, 0]];
  assert.deepEqual(M.slide(b, 'left').board[0], [4, 0, 0, 0]);
  assert.deepEqual(M.slide(b, 'right').board[2], [0, 0, 0, 8]);
  assert.equal(M.slide(b, 'up').board[0][0], 4);
  assert.equal(M.slide(b, 'down').board[3][3], 4);
  assert.equal(M.slide(b, 'down').board[2][3], 2);
  assert.equal(M.slide([[2, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], 'left').moved, false);
  const stuck = [[2, 4, 2, 4], [4, 2, 4, 2], [2, 4, 2, 4], [4, 2, 4, 2]];
  assert.equal(M.canMove(stuck), false);
  const fresh = M.mergeNew(seeded(5));
  assert.equal(fresh.flat().filter(Boolean).length, 2);
  assert.ok(fresh.flat().every((v) => [0, 2, 4].includes(v)));
});

test('flap: gravity pulls down, a flap kicks up, gates score and walls end it', () => {
  let s = M.flapNew(1.6);
  const y0 = s.y;
  for (let i = 0; i < 10; i++) s = M.flapStep(s, 0.016, false, seeded(1));
  assert.ok(s.y > y0, 'falls');
  const y1 = s.y;
  s = M.flapStep(s, 0.016, true, seeded(1));
  assert.ok(s.vy < 0 && s.y < y1 + 0.01, 'kicks up');
  // just falling ends on the floor
  let f = M.flapNew(1.6);
  for (let i = 0; i < 400 && !f.dead; i++) f = M.flapStep(f, 0.016, false, seeded(2));
  assert.equal(f.dead, true);
  // a perfect flyer holding the gap's height passes gates
  let p = M.flapNew(1.6);
  const r = seeded(1);
  for (let i = 0; i < 60 * 12 && !p.dead; i++) {
    const g = p.gates.find((x) => x.x > M.FLAP.x * p.aspect - 0.1);
    const target = g ? g.mid + 0.02 : 0.5;
    p = M.flapStep(p, 1 / 60, p.y > target && p.vy > -0.25, r);
  }
  assert.ok(p.score >= 3, 'scored ' + p.score);
});

test('stack: overhang is cut, near-misses snap as perfect, a full miss ends it, speed climbs', () => {
  let s = M.stackNew();
  let r = M.stackDrop(s, 0.35);
  assert.equal(r.state.score, 1);
  const top = r.state.blocks[r.state.blocks.length - 1];
  assert.ok(Math.abs(top.x - 0.35) < 1e-9 && Math.abs(top.w - 0.35) < 1e-9, 'trimmed to the overlap');
  assert.ok(Math.abs(r.cut.w - 0.05) < 1e-9);
  r = M.stackDrop(r.state, top.x + 0.01);
  assert.equal(r.perfect, true);
  assert.equal(r.cut, null);
  r = M.stackDrop(r.state, 0.95);
  assert.equal(r.state.dead, true);
  assert.equal(M.stackDrop(r.state, 0.3).state.score, r.state.score, 'nothing after the end');
  assert.ok(M.stackSpeed(20) > M.stackSpeed(0) && M.stackSpeed(999) <= 1.4);
});

test('echo: the sequence grows by one; presses are checked in order', () => {
  let seq = M.echoGrow([], seeded(4));
  assert.equal(seq.length, 1);
  seq = M.echoGrow(seq, seeded(5));
  assert.equal(seq.length, 2);
  assert.ok(seq.every((p) => p >= 0 && p < M.PADS));
  assert.equal(M.echoCheck([1, 2, 3], [1]), 'ok');
  assert.equal(M.echoCheck([1, 2, 3], [1, 2, 3]), 'round');
  assert.equal(M.echoCheck([1, 2, 3], [1, 3]), 'wrong');
  assert.ok(M.echoShowMs(20) < M.echoShowMs(1) && M.echoShowMs(999) >= 260);
});

test('the game UI loads its rules, keeps bests locally, and never runs a timer at load', () => {
  const ui = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'minigames.js'), 'utf8');
  assert.ok(ui.includes("'scoutboard.liveGames.best'"));
  for (const id of M.GAME_IDS) assert.ok(new RegExp(`\\b${id}\\b`).test(ui), id + ' is drawn');
  assert.equal(/setInterval\(/.test(ui), false, 'no intervals');
  assert.equal(/document\.addEventListener\('key/.test(ui), false, 'keys only on the game itself');
});

if (failed) {
  console.error('\nminigames tests FAILED');
  process.exitCode = 1;
} else {
  console.log('\nminigames tests passed');
}
