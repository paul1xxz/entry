'use strict';
// Standalone checks for the Improvement tab's scoring and smoothing (vault/improvement).
//   node vault/improvement/test/improve.test.js
const assert = require('node:assert/strict');
const L = require('../improve-logic');
const F = require('../improve-fixtures');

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
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= (eps || 1e-9), `${msg || ''} ${a} ≈ ${b}`);

test('ranks ↔ divisions: Iron 1 = 0, Gold 2 = 10, Immortal 3 = 23, Radiant = 24, RR as hundredths', () => {
  assert.equal(L.rankToDiv('Iron', 1, 0), 0);
  near(L.rankToDiv('Gold', 2, 40), 10.4);
  assert.equal(L.rankToDiv('Immortal', 3, 0), 23);
  near(L.rankToDiv('Radiant', null, 50), 24.5);
  assert.equal(L.rankToDiv('Nope', 1, 0), null);
  assert.deepEqual(L.divToRank(10.4), { name: 'Gold 2', rr: 40 });
  assert.deepEqual(L.divToRank(0), { name: 'Iron 1', rr: 0 });
  assert.deepEqual(L.divToRank(24.2), { name: 'Radiant', rr: 20 });
  assert.deepEqual(L.divToRank(-3), { name: 'Iron 1', rr: 0 });
});

test('change in words is in rank terms', () => {
  assert.equal(L.divText(0.62), '+0.6 of a division');
  assert.equal(L.divText(-1.24), '−1.2 divisions');
  assert.equal(L.divText(1.0), '+1.0 division');
  assert.equal(L.divText(0.01), 'no change');
  assert.equal(L.divText(NaN), '–');
});

test('weights: rank and lobby rank weigh most, everything sums to 1', () => {
  const total = L.W.rank + L.W.lobby + L.W_PERF;
  near(total, 1, 1e-9);
  const maxStat = Math.max(...L.STAT_WEIGHTS.map((s) => s.w));
  assert.ok(L.W.rank > L.W.lobby && L.W.lobby > maxStat);
  assert.ok(L.STAT_WEIGHTS.every((s) => s.w > 0 && (s.dir === 1 || s.dir === -1)));
  assert.equal(L.STAT_WEIGHTS.find((s) => s.key === 'fd').dir, -1, 'first deaths count against you');
  assert.equal(L.STAT_WEIGHTS.length, 12);
});

test('a game exactly at your baseline scores your lobby/rank mix; better play scores higher', () => {
  const g = { rounds: 20, kills: 15, deaths: 15, damage: 2800, score: 4100, shots: 100, headshots: 20, kastRounds: 14, won: true, firstKills: 2, firstDeaths: 2, clutches: 1, multikills: 2, plants: 1, defuses: 0, creditsSpent: 60000, rankDiv: 10, lobbyDiv: 10.5 };
  const base = L.baseline([g]); // one game: sd falls back to 1, every z is 0
  const s = L.scoreGame(g, base);
  near(s.perf, 0, 1e-9);
  near(s.score, 0.4 * 10 + 0.25 * 10.5 + 0.35 * 10.5, 1e-9);
  const better = L.scoreGame({ ...g, kills: 25, damage: 4000 }, L.baseline([g, { ...g, kills: 5, damage: 1600 }]));
  const worse = L.scoreGame({ ...g, kills: 5, damage: 1600 }, L.baseline([g, { ...g, kills: 25, damage: 4000 }]));
  assert.ok(better.score > worse.score);
  // more first deaths is worse
  const b2 = L.baseline([g, { ...g, firstDeaths: 6 }]);
  assert.ok(L.scoreGame({ ...g, firstDeaths: 6 }, b2).score < L.scoreGame(g, b2).score);
});

test('z-scores are clamped so one wild game cannot dominate', () => {
  const a = { rounds: 13, kills: 10, deaths: 10, damage: 1700, score: 2600, shots: 60, headshots: 12, kastRounds: 9, won: false, creditsSpent: 40000, rankDiv: 9, lobbyDiv: 9 };
  const base = L.baseline([a, { ...a, kills: 11 }]);
  const wild = L.scoreGame({ ...a, kills: 60 }, base);
  assert.equal(wild.z.kd, 3);
});

test('LOESS: follows a straight line exactly, smooths noise, keeps short input', () => {
  const xs = [0, 1, 2, 3, 4, 5, 6, 7];
  const line = xs.map((x) => 2 + 0.5 * x);
  L.loess(xs, line, 0.5).forEach((y, i) => near(y, line[i], 1e-9));
  const noisy = line.map((y, i) => y + (i % 2 ? 0.4 : -0.4));
  const sm = L.loess(xs, noisy, 0.8);
  const err = (arr) => arr.reduce((s, y, i) => s + Math.abs(y - line[i]), 0);
  assert.ok(err(sm) < err(noisy) / 2, 'closer to the truth than the raw points');
  assert.deepEqual(L.loess([1, 2], [5, 6], 0.5), [5, 6]);
  // weights: a heavy point pulls the curve
  const w = L.loess([0, 1, 2, 3, 4], [0, 0, 5, 0, 0], 1, [1, 1, 100, 1, 1]);
  assert.ok(w[2] > L.loess([0, 1, 2, 3, 4], [0, 0, 5, 0, 0], 1)[2]);
});

test('moving average and noise band', () => {
  assert.deepEqual(L.movingAverage([2, 4, 6, 8], 2), [2, 3, 5, 7]);
  const band = L.noiseBand([{ n: 4 }, { n: 100 }], [10, 11], 1, 2);
  near(band[0].hi - band[0].lo, 2, 1e-9); // ±2·1/√4
  near(band[1].hi - band[1].lo, 0.4, 1e-9); // ±2·1/√100
  near(L.pooledGameSd([{ n: 3, sd: 1 }, { n: 3, sd: 1 }]), 1, 1e-9);
});

test('periods: month, week (Monday), act; small periods dropped', () => {
  const t0 = Date.UTC(2026, 0, 5, 18); // Monday 5 Jan 2026
  const mk = (t, score) => ({ t, score, z: {} });
  const scored = [mk(t0, 10), mk(t0 + 3600000, 11), mk(t0 + 86400000, 12), mk(Date.UTC(2026, 1, 2), 9)];
  const m = L.groupBy(scored, 'month', null);
  assert.equal(m.length, 1, 'Feb has 1 game: dropped');
  assert.equal(m[0].label, 'Jan 26');
  near(m[0].mean, 11);
  assert.equal(L.groupBy(scored, 'month', null, 1).length, 2);
  assert.equal(L.weekStart(Date.UTC(2026, 0, 11, 23)), Date.UTC(2026, 0, 5)); // Sunday → that Monday
  const acts = [{ id: 'a', name: 'Act A', start: Date.UTC(2026, 0, 1), end: Date.UTC(2026, 0, 20) }];
  const a = L.groupBy(scored, 'act', acts);
  assert.equal(a[0].label, 'Act A');
  assert.equal(a[0].n, 3);
  assert.equal(L.groupBy(scored, 'game', null).length, 4);
});

test('trend: improving / dropping / flat against noise, rate per month', () => {
  const M = 30.44 * 86400000;
  const per = [0, 1, 2, 3].map((i) => ({ start: i * M, n: 50 }));
  const up = L.trend(per, [10, 10.3, 10.6, 10.9], 0.5, 3);
  assert.equal(up.label, 'improving');
  near(up.perMonth, 0.3, 1e-6);
  assert.equal(L.trend(per, [10, 9.7, 9.4, 9.1], 0.5, 3).label, 'dropping');
  assert.equal(L.trend(per, [10, 10.02, 9.99, 10.03], 0.5, 3).label, 'flat');
  assert.equal(L.trend([per[0]], [10], 0.5).label, 'flat');
});

test('y-axis zooms to the data with a minimum span and round ticks', () => {
  const r = L.yRange([12.1, 12.3, 12.25]);
  assert.ok(r.lo <= 12.1 && r.hi >= 12.3);
  assert.ok(r.hi - r.lo <= 1.2, 'zoomed in, not 0–24');
  assert.ok(r.ticks.length >= 3);
  assert.deepEqual(L.yRange([]).ticks, [0, 0.5, 1]);
});

test('sample history: several acts, climbs overall, and the monthly view says so', () => {
  const games = F.games();
  assert.ok(games.length > 400);
  const acts = L.groupBy([], 'act', F.ACTS);
  assert.equal(acts.length, 0);
  const base = L.baseline(games);
  const scored = games.map((g) => ({ t: g.t, ...L.scoreGame(g, base) }));
  const actP = L.groupBy(scored, 'act', F.ACTS);
  assert.ok(actP.length >= 6);
  const months = L.groupBy(scored, 'month', F.ACTS);
  const sm = L.loess(months.map((p) => p.start), months.map((p) => p.mean), 0.5, months.map((p) => p.n));
  assert.ok(sm[sm.length - 1] > sm[0] + 1, 'climbed more than a division over the history');
  const tr = L.trend(months, sm, L.pooledGameSd(months), 3);
  assert.equal(tr.label, 'improving');
  const d = L.drivers(months);
  assert.equal(d.length, 12);
  assert.ok(Math.abs(d[0].divs) >= Math.abs(d[d.length - 1].divs));
  assert.deepEqual(F.games().slice(0, 3), games.slice(0, 3), 'same every run');
});

if (failed) process.exit(1);
