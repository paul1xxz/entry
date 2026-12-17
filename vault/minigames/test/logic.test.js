'use strict';
// Standalone checks for the Duo minigames game logic (vault, not in npm test).
//   node vault/minigames/test/logic.test.js
const assert = require('node:assert/strict');
const MG = require('../logic/index');

let failed = false;
const test = (name, fn) => {
  try { fn(); console.log('ok', name); } catch (err) { failed = true; console.error('FAILED', name); console.error(err); }
};
const json = (o) => JSON.parse(JSON.stringify(o));

test('every game is registered with the full contract', () => {
  assert.equal(MG.order.length, 33);
  for (const id of MG.order) {
    const g = MG.games[id];
    assert.ok(g.name && g.blurb && g.controls, id);
    assert.ok(['turn', 'realtime'].includes(g.kind), id);
    assert.equal(typeof g.init, 'function', id);
    assert.equal(typeof g.bot, 'function', id);
    if (g.kind === 'realtime') assert.equal(typeof g.step, 'function', id);
    else assert.equal(typeof g.move, 'function', id);
  }
});

test('state is plain JSON and the same seed gives the same game (determinism)', () => {
  for (const id of MG.order) {
    const a = MG.games[id].init(99), b = MG.games[id].init(99);
    assert.deepEqual(json(a), a, id + ' init is JSON-safe');
    assert.deepEqual(a, b, id);
    const x = MG.simulate(id, 5, 900, 3), y = MG.simulate(id, 5, 900, 3);
    assert.deepEqual(x, y, id + ' simulate');
  }
});

test('every game ends within its limit with bots on both sides (≤ ~90 s)', () => {
  for (const id of MG.order) {
    for (const seed of [1, 2]) {
      const st = MG.simulate(id, seed, 95 * 60, seed);
      assert.ok(st.over, `${id} seed ${seed} did not end`);
      assert.ok([0, 1, 'draw'].includes(st.over.winner), id);
      if (MG.games[id].kind === 'realtime') assert.ok(st.time <= 90 * 60 + 1, id + ' too long');
    }
  }
});

test('tic-tac-toe: turns, wins, no overwrite', () => {
  const g = MG.games.ttt, st = g.init(0);
  assert.equal(st.turn, 0);
  assert.equal(g.move(st, 1, { i: 0 }), false, 'not your turn');
  for (const [p, i] of [[0, 0], [1, 3], [0, 1], [1, 4]]) assert.ok(g.move(st, p, { i }));
  assert.equal(g.move(st, 0, { i: 3 }), false, 'taken');
  assert.ok(g.move(st, 0, { i: 2 }));
  assert.deepEqual(st.over, { winner: 0 });
  assert.deepEqual(st.line, [0, 1, 2]);
});

test('four in a row: gravity and a vertical win', () => {
  const g = MG.games.c4, st = g.init(0);
  for (let k = 0; k < 3; k++) { g.move(st, 0, { c: 3 }); g.move(st, 1, { c: 4 }); }
  assert.equal(st.board[5 * 7 + 3], 0, 'first disc lands on the bottom row');
  g.move(st, 0, { c: 3 });
  assert.deepEqual(st.over, { winner: 0 });
});

test('rock paper scissors: hidden picks, best of five', () => {
  const g = MG.games.rps, st = g.init(1);
  g.move(st, 0, { pick: 'r' });
  assert.equal(g.view(st, 1).picks[0], 'hidden');
  assert.equal(g.view(st, 0).picks[0], 'r');
  assert.equal(g.move(st, 0, { pick: 'p' }), false, 'one pick per round');
  g.move(st, 1, { pick: 's' });
  assert.deepEqual(st.score, [1, 0]);
  for (let k = 0; k < 2; k++) { g.move(st, 0, { pick: 'p' }); g.move(st, 1, { pick: 'r' }); }
  assert.deepEqual(st.over, { winner: 0 });
});

test('dots and boxes: closing a box scores and keeps the turn', () => {
  const g = MG.games.dots, st = g.init(0);
  g.move(st, 0, { k: 'h', r: 0, c: 0 }); g.move(st, 1, { k: 'h', r: 1, c: 0 }); g.move(st, 0, { k: 'v', r: 0, c: 0 });
  assert.equal(st.turn, 1);
  g.move(st, 1, { k: 'v', r: 0, c: 1 });
  assert.equal(st.boxes[0], 1);
  assert.equal(st.turn, 1, 'goes again');
  assert.equal(g.move(st, 1, { k: 'v', r: 0, c: 1 }), false, 'line taken');
});

test('memory race: own boards, view hides faces', () => {
  const g = MG.games.memory, st = g.init(5);
  const a = st.layout.indexOf(0), b = st.layout.lastIndexOf(0);
  g.move(st, 0, { i: a }); g.move(st, 0, { i: b });
  assert.equal(st.score[0], 1);
  const v1 = g.view(st, 1);
  assert.equal(v1.layout, undefined);
  assert.ok(v1.faces.every((f) => f === null), 'player 1 sees no faces of its own unopened board');
});

test('sea battle: enemy ships hidden until sunk; alternate shots', () => {
  const g = MG.games.battleship, st = g.init(2);
  const v = g.view(st, st.turn);
  assert.ok(v.ships[1 - st.turn].every((s) => s === -1));
  const p = st.turn, cells = st.ships[1 - p].map((s, i) => (s === 2 ? i : -1)).filter((i) => i >= 0);
  g.move(st, p, { i: cells[0] });
  assert.equal(st.turn, 1 - p);
  assert.equal(g.move(st, p, { i: cells[1] }), false);
});

test('trivia: right answer hidden in the view, first right answer scores', () => {
  const g = MG.games.trivia, st = g.init(3);
  const v = g.view(st, 0);
  assert.equal(v.cur.right, null);
  assert.equal(v.cur.answers.length, 4);
  const right = st.cur.order.indexOf(require('../logic/data').TRIVIA[st.cur.qi].c);
  g.move(st, 1, { a: (right + 1) % 4 });
  assert.equal(st.cur.locked[1], true);
  g.move(st, 0, { a: right });
  assert.deepEqual(st.score, [1, 0]);
  assert.equal(g.view(st, 0).cur.right, right);
});

test('trivia questions are well formed', () => {
  for (const q of require('../logic/data').TRIVIA) { assert.equal(q.a.length, 4); assert.ok(q.c >= 0 && q.c < 4); assert.equal(new Set(q.a).size, 4); }
});

test('hangman: word hidden from the view, solve scores', () => {
  const g = MG.games.hangman, st = g.init(4);
  assert.equal(g.view(st, 0).word, undefined);
  for (const ch of new Set(st.word)) g.move(st, 1, { l: ch });
  assert.equal(st.score[1], 1);
  assert.equal(g.view(st, 0).word, st.word, 'revealed after the round');
});

test('last stick (Nim): taking the last stick loses', () => {
  const g = MG.games.nim, st = g.init(0);
  st.rows = [0, 0, 0, 1];
  g.move(st, 0, { row: 3, n: 1 });
  assert.deepEqual(st.over, { winner: 1 });
});

test('pig: bank adds the run, rolls come from the seed', () => {
  const g = MG.games.pig, a = g.init(8), b = g.init(8);
  g.move(a, a.turn, { act: 'roll' }); g.move(b, b.turn, { act: 'roll' });
  assert.deepEqual(a.roll, b.roll);
  const st = g.init(0); st.run = 7;
  g.move(st, 0, { act: 'bank' });
  assert.equal(st.totals[0], 7); assert.equal(st.turn, 1);
});

test('checkers: captures are forced, kings crown', () => {
  const g = MG.games.checkers, st = g.init(0);
  st.board = Array(36).fill(null);
  st.board[4 * 6 + 1] = { p: 0, k: false }; st.board[3 * 6 + 2] = { p: 1, k: false }; st.board[5 * 6 + 5] = { p: 0, k: false }; st.board[0 * 6 + 5] = { p: 1, k: false };
  const ms = MG.ckMoves(st, 0);
  assert.ok(ms.every((m) => m.cap != null), 'only the capture is allowed');
  assert.ok(g.move(st, 0, { from: 25, to: 15 }));
  assert.equal(st.board[20], null);
  const st2 = g.init(0); st2.board = Array(36).fill(null); st2.board[6 + 1] = { p: 0, k: false }; st2.board[30] = { p: 1, k: false };
  g.move(st2, 0, { from: 7, to: 0 });
  assert.equal(st2.board[0].k, true);
});

test('wild eights: must match, 8 picks the colour, hands hidden', () => {
  const g = MG.games.eights, st = g.init(6);
  const p = st.turn;
  st.hands[p] = [{ s: (st.suit + 1) % 4, r: st.pile[0].r === 2 ? 3 : 2 }, { s: 0, r: 8 }];
  assert.equal(g.move(st, p, { i: 0 }), false, 'no match');
  assert.equal(g.move(st, p, { draw: true }), false, 'cannot draw while an 8 is playable');
  assert.ok(g.move(st, p, { i: 1, suit: 2 }));
  assert.equal(st.suit, 2);
  assert.ok(g.view(st, p).hands[1 - p].every((c) => c === null));
});

test('who is it: answers are true for the secret, wrong guess locks', () => {
  const g = MG.games.guess, st = g.init(9);
  for (const q of g.QUESTIONS) g.move(st, 0, { ask: q.id });
  assert.ok(g.view(st, 0).left.includes(st.secret));
  assert.equal(g.view(st, 1).secret, undefined);
  const wrong = g.NAMES.find((n) => n !== st.secret);
  g.move(st, 1, { guess: wrong });
  assert.equal(g.move(st, 1, { guess: st.secret }), false, 'locked for a moment');
  g.move(st, 0, { guess: st.secret });
  assert.deepEqual(st.score, [1, 0]);
});

test('word hunt: path, dictionary, no repeats, opponent words hidden', () => {
  const g = MG.games.wordhunt, st = g.init(12);
  const words = MG.solveGrid(st.grid);
  assert.ok(words.length >= 20);
  const w = words.find((x) => x.length === 4) || words[0];
  g.move(st, 0, { w });
  assert.equal(st.score[0], g.WORD_PTS[w.length]);
  g.move(st, 0, { w });
  assert.equal(st.last[0].ok, false);
  g.move(st, 0, { w: 'zzzq' });
  assert.equal(st.found[0].length, 1);
  assert.deepEqual(g.view(st, 1).found[0], ['•']);
});

test('anagrams: only these letters, real words', () => {
  const g = MG.games.anagrams, st = g.init(13);
  const w = [...MG.dict()].find((x) => x.length === 3 && MG.canMake(st.letters, x));
  g.move(st, 1, { w });
  assert.equal(st.score[1], 100);
  assert.equal(MG.canMake(['A', 'B', 'C'], 'cab'), true);
  assert.equal(MG.canMake(['A', 'B', 'C'], 'abba'), false);
});

test('word list has no obvious slurs', () => {
  for (const bad of ['fag', 'faggot', 'kike', 'spic', 'chink', 'retard']) assert.equal(MG.dict().has(bad), false, bad);
});

test('darts scoring: bull, treble 20, double, miss', () => {
  assert.equal(MG.dartScore(0, 0), 50);
  assert.equal(MG.dartScore(0, -10), 25);
  assert.equal(MG.dartScore(0, -103), 60);
  assert.equal(MG.dartScore(0, -166), 40);
  assert.equal(MG.dartScore(103, 0), 18, 'treble 6 to the right');
  assert.equal(MG.dartScore(0, 200), 0);
});

test('reaction duel: pressing early gives the other side the point', () => {
  const g = MG.games.reaction, st = g.init(1);
  g.step(st, [MG.input({ a: true }), MG.input()]);
  assert.deepEqual(st.score, [0, 1]);
});

test('pong: a missed ball scores for the other side', () => {
  const g = MG.games.pong, st = g.init(0);
  st.pause = 0; st.ball = { x: 5, y: 10, vx: -20, vy: 0 }; st.pad = [300, 180];
  g.step(st, [MG.input(), MG.input()]);
  assert.deepEqual(st.score, [0, 1]);
});

test('sumo: leaving the ring is a point', () => {
  const g = MG.games.sumo, st = g.init(0);
  st.pause = 0; st.ws[0].x = 320 - 170;
  g.step(st, [MG.input(), MG.input()]);
  assert.deepEqual(st.score, [0, 1]);
});

test('time limit ends a real-time game with the leader winning', () => {
  const g = MG.games.airhockey, st = g.init(0);
  st.score = [2, 1]; st.time = st.limit - 1;
  g.step(st, [MG.input(), MG.input()]);
  assert.equal(st.over.winner, 0);
  assert.equal(st.over.time, true);
});

test('golf: a slow ball over the hole drops; strokes counted', () => {
  const g = MG.games.golf, st = g.init(0);
  st.pause = 0;
  const b = st.ball[0]; b.x = g.HOLE.x - 3; b.y = g.HOLE.y; b.vx = 1; b.vy = 0; b.strokes = 2;
  g.step(st, [MG.input(), MG.input()]);
  assert.equal(b.holed, true);
});

test('pool: potting the black early loses', () => {
  const g = MG.games.pool, st = g.init(0);
  st.pause = 0; st.shooting = true;
  const eight = st.balls.find((b) => b.id === 'eight');
  eight.x = 44; eight.y = 54; eight.vx = -1; eight.vy = -1;
  for (let k = 0; k < 400 && !st.over; k++) g.step(st, [MG.input(), MG.input()]);
  assert.equal(st.over.winner, 1 - st.turn);
});

if (failed) process.exit(1);
console.log('all minigame logic checks passed');
