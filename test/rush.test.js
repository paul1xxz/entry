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

// ---------- Endless, Switch, hype ----------
test('modes: Endless is first (the default), Switch next, the timed three after', () => {
  assert.deepEqual(N.GAMES, ['endless', 'switch', 'flick', 'track', 'micro']);
  assert.deepEqual(N.TIMED, ['flick', 'track', 'micro']);
  assert.equal(N.isEndless('endless'), true);
  assert.equal(N.isEndless('switch'), true);
  assert.equal(N.isEndless('flick'), false);
  assert.equal(S.emptyStore ? S.emptyStore().game : 'endless', 'endless');
});

test('endless curve: everything only gets harder; obstacles from 1:00, easy, then hard by 5:00', () => {
  let prev = N.endlessAt(0);
  for (let s = 5; s <= 900; s += 5) {
    const c = N.endlessAt(s);
    assert.ok(c.rate >= prev.rate && c.speed >= prev.speed && c.size <= prev.size && c.escape >= prev.escape && c.points >= prev.points, 'at ' + s);
    assert.ok(c.obstacles.dps >= prev.obstacles.dps && c.obstacles.count >= prev.obstacles.count, 'obstacles at ' + s);
    prev = c;
  }
  assert.equal(N.endlessAt(59).obstacles.count, 0, 'none before 1:00');
  const early = N.endlessAt(60).obstacles;
  assert.equal(early.count, 1);
  assert.ok(early.dps <= 2, 'barely scratches at 1:00');
  const hard = N.endlessAt(300).obstacles;
  assert.ok(hard.count >= 4 && hard.dps >= 12 && hard.speed >= 15, 'hard by 5:00');
  assert.ok(N.endlessAt(900).size >= 0.55, 'shapes never shrink to nothing');
  assert.equal(N.endlessAt(-5).rate, N.endlessAt(0).rate);
  assert.equal(N.endlessAt(NaN).rate, N.endlessAt(0).rate);
});

test('tuning: modelled players survive about 0:40, 1:45 and 5:00; 10:00 is only for the very best', () => {
  const beginner = N.survivalSim({ kill: 1.35, clean: 0.85, dodge: 0.2 });
  const decent = N.survivalSim({ kill: 0.95, clean: 0.92, dodge: 0.45 });
  const good = N.survivalSim({ kill: 0.68, clean: 0.96, dodge: 0.7 });
  const great = N.survivalSim({ kill: 0.56, clean: 0.97, dodge: 0.8 });
  const elite = N.survivalSim({ kill: 0.47, clean: 0.985, dodge: 0.88 });
  assert.ok(beginner >= 30 && beginner <= 55, 'beginner ' + beginner);
  assert.ok(decent >= 90 && decent <= 125, 'decent ' + decent);
  assert.ok(good >= 250 && good <= 340, 'good ' + good);
  assert.ok(great < 600, 'a great player still falls short of 10:00: ' + great);
  assert.ok(elite >= 600 && elite <= 700, 'elite just past 10:00: ' + elite);
  // a slightly worse player never lasts longer
  assert.ok(N.survivalSim({ kill: 0.7, clean: 0.96, dodge: 0.7 }) <= good);
  assert.ok(N.survivalSim({ kill: 0.68, clean: 0.96, dodge: 0.4 }) <= good, 'getting hit by spikes costs time');
});

test('time points grow, milestones at 1, 2, 5 and 10 minutes, clock text', () => {
  assert.equal(N.timePoints(0), 10);
  assert.ok(N.timePoints(300) > N.timePoints(60));
  assert.equal(N.milestoneCrossed(59, 60), 60);
  assert.equal(N.milestoneCrossed(60, 61), null);
  assert.equal(N.milestoneCrossed(299, 301), 300);
  assert.equal(N.milestoneCrossed(599, 600), 600);
  assert.deepEqual(N.MILESTONES, [60, 120, 300, 600]);
  assert.equal(N.fmtClock(0), '0:00');
  assert.equal(N.fmtClock(105000), '1:45');
  assert.equal(N.fmtClock(600999), '10:00');
});

test('switch: harder over time, bonus for quick kill-to-kill, wasted shots right after a kill', () => {
  const a = N.switchAt(0);
  const b = N.switchAt(300);
  assert.equal(a.alive, 3);
  assert.ok(b.alive > a.alive && b.hp > a.hp && b.speed > a.speed && b.escape > a.escape);
  assert.ok(N.switchAt(9999).alive <= 7 && N.switchAt(9999).hp <= 7);
  assert.equal(N.switchBonus(0), 200);
  assert.equal(N.switchBonus(600), 100);
  assert.equal(N.switchBonus(1200), 0);
  assert.equal(N.switchBonus(5000), 0);
  assert.equal(N.switchBonus(-1), 0);
  assert.ok(N.switchBonus(300) > N.switchBonus(900), 'faster switches earn more');
  assert.equal(N.isWasted(1100, 1000), true);
  assert.equal(N.isWasted(1300, 1000), false);
  assert.equal(N.isWasted(900, 1000), false);
  assert.equal(N.isWasted(1000, null), false);
});

test('hype fills with pops (perfects more), frenzy at full; combo colour tiers', () => {
  let h = 0;
  let n = 0;
  while (h < 1 && n < 100) {
    h = N.hypeAfter(h, false);
    n++;
  }
  assert.equal(n, 13, 'about a dozen pops in a row fill it');
  assert.ok(N.hypeAfter(0, true) > N.hypeAfter(0, false));
  assert.equal(N.hypeAfter(0.99, true), 1);
  assert.ok(N.FRENZY_MS >= 4000 && N.FRENZY_MS <= 10000);
  assert.deepEqual([0, 9, 10, 24, 25, 49, 50, 500].map(N.comboTier), [0, 0, 1, 1, 2, 2, 3, 3]);
});

test('endless results: time survived kept, best time and the 10:00 badge saved once', () => {
  const sum = N.summarizeRush({ game: 'endless', survived: 125000, shots: 50, hits: 30, pops: 25, score: 4000, bestCombo: 12 });
  assert.equal(sum.survived, 125000);
  assert.equal(sum.seconds, null);
  let r = S.addResult(null, { mode: 'rush', at: 1, ...sum });
  assert.equal(r.newBestTime, true);
  assert.equal(r.store.times.endless, 125000);
  assert.equal(r.badge, false);
  r = S.addResult(r.store, { mode: 'rush', at: 2, ...N.summarizeRush({ game: 'endless', survived: 90000, shots: 5, score: 9000 }) });
  assert.equal(r.newBestTime, false, 'shorter run: time kept');
  assert.equal(r.newBest, true, 'but the higher score is the best score');
  r = S.addResult(r.store, { mode: 'rush', at: 3, ...N.summarizeRush({ game: 'switch', survived: 601000, shots: 5, score: 100, switches: 4, wasted: 2 }) });
  assert.equal(r.badge, true);
  assert.deepEqual(r.store.badges, ['10min']);
  assert.equal(r.store.recent[0].switches, 4);
  r = S.addResult(r.store, { mode: 'rush', at: 4, ...N.summarizeRush({ game: 'switch', survived: 700000, shots: 5, score: 100 }) });
  assert.equal(r.badge, false, 'the badge is earned once');
  const back = S.parseStore(JSON.stringify(r.store));
  assert.equal(back.times.switch, 700000);
  assert.deepEqual(back.badges, ['10min']);
  assert.deepEqual(S.parseStore(JSON.stringify({ badges: ['hacked', '10min'], times: { endless: -5, switch: 'x' } })).badges, ['10min']);
  assert.equal(S.parseStore('{}').game, 'endless');
});

if (failed) {
  console.error('\nrush tests FAILED');
  process.exitCode = 1;
} else {
  console.log('\nrush tests passed');
}
