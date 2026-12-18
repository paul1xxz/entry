'use strict';
// Standalone checks for Neon Rush, the Range game (src/ui/rush.js pure core),
// and how its results are kept (src/ui/reaction.js store).
//   node test/rush.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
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


test('every mode is endless; no timed rounds', () => {
  assert.deepEqual(N.GAMES, ['endless', 'switch', 'track', 'micro']);
  for (const gm of N.GAMES) assert.equal(N.isEndless(gm), true, gm);
  assert.equal(N.TIMED, undefined);
  assert.equal(N.SECONDS, undefined);
  assert.deepEqual(S.RUSH_GAMES, N.GAMES, 'the store knows the same modes');
  assert.equal(S.emptyStore().game, 'endless');
});

test('no score anywhere: no points, multiplier or hype in the core, none in a summary', () => {
  for (const k of ['points', 'multiplier', 'multProgress', 'timePoints', 'hypeAfter', 'switchBonus', 'WASTE_POINTS', 'FRENZY_MS']) assert.equal(N[k], undefined, k);
  const s = N.summarizeRush({ game: 'micro', survived: 61000, shots: 20, hits: 15, pops: 10, perfects: 4, bestCombo: 8, escapes: 2, score: 2100 });
  assert.equal('score' in s, false);
  assert.equal(s.survived, 61000);
  assert.equal(s.accuracy, 0.75);
  assert.equal(s.perfectRate, 0.4);
  const z = N.summarizeRush({ hits: 5, shots: -1, game: 'flick' });
  assert.equal(z.hits, 0);
  assert.equal(z.accuracy, null);
  assert.equal(z.game, 'endless', 'an old timed mode falls back to Endless');
});

test('no obstacles or spikes: nothing but shapes can hurt you', () => {
  for (const s of [0, 59, 60, 300, 900]) {
    const c = N.endlessAt(s);
    assert.equal(c.obstacles, undefined, 'at ' + s);
  }
  assert.equal(N.OBSTACLES_FROM, undefined);
});

test('level and spawn pace climb with time, never under 45%', () => {
  assert.equal(N.level(0), 1);
  assert.equal(N.level(25000), 3);
  assert.ok(N.spawnEvery('flick', 3) < N.spawnEvery('flick', 1));
  assert.equal(N.spawnEvery('flick', 99), Math.round(N.RULES.flick.every * 0.45));
});

test('shapes fly toward you and are hit inside their disc; perfect in the centre', () => {
  const seq = (...v) => {
    let i = 0;
    return () => v[i++ % v.length];
  };
  const s = N.spawnShape(seq(0.5, 0.5, 0, 0, 0.5, 0.5, 0.5, 0.5, 0.5), 'flick', 0, 1);
  const p0 = N.shapeAt(s, 0);
  const p1 = N.shapeAt(s, 1000);
  assert.ok(p1.z < p0.z && p1.size > p0.size);
  assert.deepEqual(N.hitShape({ yaw: 0, pitch: 0 }, [s], 0), { index: 0, perfect: true });
  assert.deepEqual(N.hitShape({ yaw: p0.size * 0.9, pitch: 0 }, [s], 0), { index: 0, perfect: false });
  assert.equal(N.hitShape({ yaw: p0.size * 2, pitch: 0 }, [s], 0), null);
  const late = ((N.RULES.flick.z0 - N.NEAR_Z + 0.1) / s.speed) * 1000;
  assert.equal(N.hitShape({ yaw: 0, pitch: 0 }, [s], late), null);
  for (let i = 0; i < 50; i++) {
    const m = N.spawnShape(Math.random, 'micro', 0, 1, { yaw: (10 * Math.PI) / 180, pitch: 0 });
    assert.ok(Math.abs(m.a0 - 10) <= N.RULES.micro.spread[0] + 1e-9);
  }
});

test('every mode only gets harder, forever', () => {
  let e = N.endlessAt(0);
  let sw = N.switchAt(0);
  let tr = N.modeAt('track', 0);
  let mi = N.modeAt('micro', 0);
  for (let s = 5; s <= 1800; s += 5) {
    const c = N.endlessAt(s);
    assert.ok(c.rate >= e.rate && c.speed >= e.speed && c.size <= e.size && c.escape >= e.escape && c.multi >= e.multi && c.erratic >= e.erratic && c.tough >= e.tough, 'endless at ' + s);
    const w = N.switchAt(s);
    assert.ok(w.alive >= sw.alive && w.hp >= sw.hp && w.speed >= sw.speed && w.escape >= sw.escape, 'switch at ' + s);
    const t = N.modeAt('track', s);
    assert.ok(t.maxAlive >= tr.maxAlive && t.spawnMs <= tr.spawnMs && t.speed >= tr.speed && t.escape >= tr.escape, 'track at ' + s);
    const m = N.modeAt('micro', s);
    assert.ok(m.maxAlive >= mi.maxAlive && m.spawnMs <= mi.spawnMs && m.speed >= mi.speed && m.size <= mi.size && m.escape >= mi.escape, 'micro at ' + s);
    e = c;
    sw = w;
    tr = t;
    mi = m;
  }
  assert.ok(N.endlessAt(1800).size >= 0.4, 'shapes never shrink to nothing');
  assert.equal(N.endlessAt(NaN).rate, N.endlessAt(0).rate);
});

test('tuning: modelled players survive about 0:35, 1:20, 3:00 and 5:00; 10:00 is near-impossible', () => {
  const beginner = N.survivalSim({ kill: 1.35, clean: 0.85 });
  const decent = N.survivalSim({ kill: 0.95, clean: 0.92 });
  const good = N.survivalSim({ kill: 0.68, clean: 0.96 });
  const elite = N.survivalSim({ kill: 0.47, clean: 0.985 });
  const superhuman = N.survivalSim({ kill: 0.3, clean: 0.998 });
  assert.ok(beginner >= 28 && beginner <= 42, 'beginner ' + beginner);
  assert.ok(decent >= 65 && decent <= 95, 'decent ' + decent);
  assert.ok(good >= 160 && good <= 210, 'good ' + good);
  assert.ok(elite >= 270 && elite <= 330, 'elite ' + elite);
  assert.ok(superhuman < 600, '10:00 is near-impossible even for ' + superhuman);
  assert.ok(N.survivalSim({ kill: 0.7, clean: 0.96 }) <= good);
});

test('much harder over time: gentle first 20 s, then a new level every 30 s from 2:00, no plateau', () => {
  assert.equal(N.levelAt(0), 0);
  assert.equal(N.levelAt(119.9), 0);
  assert.equal(N.levelAt(120), 1);
  assert.equal(N.levelAt(149), 1);
  assert.equal(N.levelAt(150), 2);
  assert.equal(N.levelAt(600), 17);
  const a = N.endlessAt(0);
  const b = N.endlessAt(20);
  assert.ok(b.rate / a.rate < 1.2 && b.multi === 0 && b.erratic === 0 && b.tough === 0, 'the first 20 s stay gentle');
  // every 30 s after 2:00 is a step up in every part, and it keeps going well past 5 minutes
  for (let s = 150; s <= 1200; s += 30) {
    const before = N.endlessAt(s - 0.01);
    const after = N.endlessAt(s);
    assert.equal(after.level, before.level + 1, 'level step at ' + s);
    assert.ok(after.rate > before.rate && after.speed > before.speed && after.escape > before.escape && after.weave > before.weave, 'step at ' + s);
  }
  const m3 = N.endlessAt(180);
  const m5 = N.endlessAt(300);
  const m8 = N.endlessAt(480);
  for (const k of ['rate', 'speed', 'escape', 'multi', 'erratic', 'weave', 'tough']) assert.ok(m8[k] > m5[k] && m5[k] > m3[k], k + ' keeps climbing past 3 and 5 minutes');
  assert.ok(m8.size < m5.size, 'shapes keep shrinking');
  for (const s of [300, 600]) {
    assert.ok(N.switchAt(s + 30).speed > N.switchAt(s).speed && N.switchAt(s + 30).escape > N.switchAt(s).escape, 'switch climbs at ' + s);
    for (const g of ['track', 'micro']) assert.ok(N.modeAt(g, s + 30).speed > N.modeAt(g, s).speed, g + ' climbs at ' + s);
  }
});

test('the timer: m:ss.t on screen, m:ss for bests; milestones at 1, 2, 5 and 10 minutes', () => {
  assert.equal(N.fmtTimer(0), '0:00.0');
  assert.equal(N.fmtTimer(83456), '1:23.4');
  assert.equal(N.fmtClock(105000), '1:45');
  assert.equal(N.fmtClock(600999), '10:00');
  assert.equal(N.milestoneCrossed(59, 60), 60);
  assert.equal(N.milestoneCrossed(60, 61), null);
  assert.deepEqual(N.MILESTONES, [60, 120, 300, 600]);
});

test('kills: a popup word each, multi-kill calls; no character and no dances', () => {
  assert.equal(N.killWord(1, false), 'CLEAN!');
  assert.equal(N.killWord(N.KILL_WORDS.length + 1, false), 'CLEAN!');
  assert.equal(N.killWord(7, true), 'PERFECT!');
  assert.equal(N.multiAfter(1, 300), 2);
  assert.equal(N.multiAfter(3, N.MULTI_MS), 4);
  assert.equal(N.multiAfter(3, N.MULTI_MS + 1), 1);
  assert.equal(N.multiAfter(1, Infinity), 1);
  assert.deepEqual([1, 2, 3, 4, 5, 9].map(N.multiWord), [null, 'DOUBLE!', 'TRIPLE!', 'QUAD!', 'RAMPAGE!', 'RAMPAGE!']);
  for (const k of ['DANCE_LIST', 'DANCE_MS', 'danceFor']) assert.equal(N[k], undefined, k + ' is gone with Noodle');
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'rush.js'), 'utf8');
  assert.equal(/noodle|dance/i.test(src), false, 'no Noodle and no dances left in rush.js');
});

test('kill popups are small, quick and stay in the top-right corner, clear of the crosshair', () => {
  assert.ok(N.POP_MS <= 700, 'gone in under 0.7 s');
  assert.ok(N.POP_MAX <= 4);
  for (const [W, H] of [[640, 360], [900, 420], [1200, 700], [420, 260]]) {
    const L = N.popLayout(W, H);
    assert.ok(L.size <= 13, 'small text');
    assert.ok(L.right && L.x >= W - 20, 'at the right edge');
    assert.ok(N.popClearOfCentre(W, H), `clear of the centre at ${W}x${H}`);
  }
});

test('the gorilla knockout: charge, windup, smash, crack, done; shorter with reduced motion', () => {
  const T = N.KO_MS;
  assert.deepEqual([0, 0.3, 0.4, 0.5, 0.8, 1].map((f) => N.koStage(T * f, false)), ['charge', 'charge', 'windup', 'smash', 'crack', 'done']);
  assert.equal(N.koStage(N.KO_MS_CALM, true), 'done');
  assert.ok(N.KO_MS_CALM < N.KO_MS);
  const a = N.crackLines(300, 200, 500, 42);
  const b = N.crackLines(300, 200, 500, 42);
  assert.deepEqual(a, b, 'the same crack for the same seed');
  assert.ok(a.length >= 11, 'spokes and ring pieces');
  for (const line of a) for (const [x, y] of line) assert.ok(Number.isFinite(x) && Number.isFinite(y));
});

test('faster pacing: more shapes, sooner and quicker from the very start than 1.0.0', () => {
  const c = N.endlessAt(0);
  assert.ok(c.rate >= 1.1, 'at least 1.1 shapes a second from the start (1.0.0: 0.75)');
  assert.ok(c.speed >= 1.1, 'shapes fly at least 10% faster from the start');
  assert.ok(N.modeAt('track', 0).spawnMs <= 1400 && N.modeAt('micro', 0).spawnMs <= 560);
  assert.ok(N.switchAt(0).speed >= 0.7);
});

test('results: the best time per mode is kept; no score is stored', () => {
  let r = S.addResult(null, { mode: 'rush', at: 1, ...N.summarizeRush({ game: 'endless', survived: 125000, shots: 50, hits: 30, pops: 25, bestCombo: 12 }) });
  assert.equal(r.newBestTime, true);
  assert.equal(r.store.times.endless, 125000);
  assert.equal('score' in r.store.recent[0], false);
  r = S.addResult(r.store, { mode: 'rush', at: 2, ...N.summarizeRush({ game: 'endless', survived: 90000, shots: 5 }) });
  assert.equal(r.newBestTime, false, 'a shorter run keeps the best time');
  assert.equal(r.newBest, false);
  r = S.addResult(r.store, { mode: 'rush', at: 3, ...N.summarizeRush({ game: 'micro', survived: 30000, shots: 5 }) });
  assert.equal(r.newBestTime, true, 'micro keeps its own best time');
  r = S.addResult(r.store, { mode: 'rush', at: 4, ...N.summarizeRush({ game: 'switch', survived: 601000, shots: 5 }) });
  assert.equal(r.badge, true);
  r = S.addResult(r.store, { mode: 'rush', at: 5, ...N.summarizeRush({ game: 'track', survived: 700000, shots: 5 }) });
  assert.equal(r.badge, false, 'the badge is earned once');
  const back = S.parseStore(JSON.stringify(r.store));
  assert.equal(back.times.endless, 125000);
  assert.equal(back.times.micro, 30000);
  assert.equal(back.times.track, 700000);
  assert.equal(back.best['rush:endless'].survived, 125000);
  assert.deepEqual(back.badges, ['10min']);
  // an old timed Flick result or a run with no time is dropped
  assert.equal(S.addResult(back, { mode: 'rush', game: 'flick', score: 900, survived: 5000 }).newBest, false);
  assert.equal(S.addResult(back, { mode: 'rush', game: 'endless', survived: 0 }).newBest, false);
  assert.equal(S.parseStore('{"game":"flick"}').game, 'endless');
});

if (failed) {
  console.error('\nrush tests FAILED');
  process.exitCode = 1;
} else {
  console.log('\nrush tests passed');
}
