'use strict';
// Standalone checks for Neon Rush, the Range game (src/ui/rush.js pure core),
// and how its results are kept (src/ui/reaction.js store).
//   node test/rush.test.js
const assert = require('node:assert/strict');
const N = require('../src/ui/rush');
const S = require('../src/ui/reaction');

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
const seq = (...v) => {
  let i = 0;
  return () => v[i++ % v.length];
};

test('multiplier: x1, +1 every 5 in a row, capped at x8', () => {
  assert.equal(N.multiplier(0), 1);
  assert.equal(N.multiplier(4), 1);
  assert.equal(N.multiplier(5), 2);
  assert.equal(N.multiplier(19), 4);
  assert.equal(N.multiplier(35), 8);
  assert.equal(N.multiplier(500), 8);
  assert.equal(N.multiplier(-3), 1);
  assert.equal(N.multiplier(NaN), 1);
  assert.equal(N.multProgress(7), 0.4);
  assert.equal(N.multProgress(999), 1);
});

test('points: pops, perfects and track hits, scaled by the combo so far', () => {
  assert.equal(N.points('flick', 'pop', false, 0), 100);
  assert.equal(N.points('flick', 'pop', true, 0), 150);
  assert.equal(N.points('flick', 'pop', false, 10), 300);
  assert.equal(N.points('micro', 'pop', false, 0), 150);
  assert.equal(N.points('track', 'hit', false, 5), 24);
  assert.equal(N.points('track', 'pop', false, 0), 250);
  assert.equal(N.points('nope', 'pop', false, 0), 100);
  assert.equal(N.points('flick', 'other', false, 0), 0);
});

test('level and spawn pace climb with time, never under 45%', () => {
  assert.equal(N.level(0), 1);
  assert.equal(N.level(9999), 1);
  assert.equal(N.level(25000), 3);
  assert.ok(N.spawnEvery('flick', 3) < N.spawnEvery('flick', 1));
  assert.equal(N.spawnEvery('flick', 99), Math.round(N.RULES.flick.every * 0.45));
});

test('shapes fly toward you and are hit inside their disc; perfect in the centre', () => {
  const s = N.spawnShape(seq(0.5, 0.5, 0, 0, 0.5, 0.5, 0.5, 0.5, 0.5), 'flick', 0, 1);
  assert.equal(s.a0, 0);
  assert.equal(s.e0, 0);
  assert.equal(s.hp, 1);
  const p0 = N.shapeAt(s, 0);
  const p1 = N.shapeAt(s, 1000);
  assert.equal(p0.z, N.RULES.flick.z0);
  assert.ok(p1.z < p0.z && p1.size > p0.size); // closer and bigger
  assert.deepEqual(N.hitShape({ yaw: 0, pitch: 0 }, [s], 0), { index: 0, perfect: true });
  const edge = p0.size * 0.9;
  assert.deepEqual(N.hitShape({ yaw: edge, pitch: 0 }, [s], 0), { index: 0, perfect: false });
  assert.equal(N.hitShape({ yaw: p0.size * 2, pitch: 0 }, [s], 0), null);
  // one that has got past you cannot be hit
  const late = (N.RULES.flick.z0 - N.NEAR_Z + 0.1) / s.speed * 1000;
  assert.equal(N.hitShape({ yaw: 0, pitch: 0 }, [s], late), null);
  // the nearer of two overlapping shapes takes the shot
  const near = { ...s, born: -1000 };
  assert.equal(N.hitShape({ yaw: 0, pitch: 0 }, [s, near], 0).index, 1);
});

test('track comets take many hits and weave; micro shapes are born near your aim', () => {
  const t = N.spawnShape(Math.random, 'track', 0, 1);
  assert.equal(t.hp, N.RULES.track.hp);
  assert.ok(t.amp > 0);
  for (let i = 0; i < 50; i++) {
    const m = N.spawnShape(Math.random, 'micro', 0, 1, { yaw: 10 * Math.PI / 180, pitch: 0 });
    assert.ok(Math.abs(m.a0 - 10) <= N.RULES.micro.spread[0] + 1e-9);
    assert.ok(Math.abs(m.e0) <= N.RULES.micro.spread[1] + 1e-9);
  }
});

test('summarizeRush: rates and safe numbers', () => {
  const s = N.summarizeRush({ game: 'micro', seconds: 60, shots: 20, hits: 15, pops: 10, perfects: 4, bestCombo: 8, escapes: 2, score: 2100 });
  assert.equal(s.accuracy, 0.75);
  assert.equal(s.perfectRate, 0.4);
  assert.equal(s.game, 'micro');
  assert.equal(s.seconds, 60);
  const z = N.summarizeRush({ hits: 5, shots: -1, game: 'x' });
  assert.equal(z.hits, 0);
  assert.equal(z.accuracy, null);
  assert.equal(z.game, 'flick');
});

test('results: one best per game, kept and read back; odd ones dropped', () => {
  let store = S.emptyStore();
  let r = S.addResult(store, { mode: 'rush', game: 'flick', at: 1, score: 900, pops: 8, bestCombo: 8, accuracy: 0.5, perfectRate: 0.25, seconds: 30 });
  assert.equal(r.newBest, true);
  r = S.addResult(r.store, { mode: 'rush', game: 'track', at: 2, score: 400, pops: 2, bestCombo: 2, accuracy: 0.9, perfectRate: 0, seconds: 30 });
  assert.equal(r.newBest, true);
  r = S.addResult(r.store, { mode: 'rush', game: 'flick', at: 3, score: 500, pops: 4, bestCombo: 4, accuracy: 0.5, perfectRate: 0, seconds: 30 });
  assert.equal(r.newBest, false);
  const back = S.parseStore(JSON.stringify({ ...r.store, game: 'micro' }));
  assert.equal(back.best['rush:flick'].score, 900);
  assert.equal(back.best['rush:track'].score, 400);
  assert.equal(back.best['rush:micro'], null);
  assert.equal(back.recent.length, 3);
  assert.equal(back.game, 'micro');
  assert.equal(S.addResult(back, { mode: 'rush', game: 'nope', score: 5 }).newBest, false);
  assert.equal(S.parseStore('{"best":{"rush:flick":{"mode":"rush","game":"track","score":5}}}').best['rush:flick'], null);
});

if (failed) {
  console.error('\nrush tests FAILED');
  process.exitCode = 1;
} else {
  console.log('\nrush tests passed');
}
