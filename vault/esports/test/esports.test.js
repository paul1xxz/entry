'use strict';
// Standalone checks for the Esports tab's logic, adapter and sample data (vault/esports).
//   node vault/esports/test/esports.test.js
const assert = require('node:assert/strict');
const L = require('../esports-logic');
const A = require('../esports-adapter');
const F = require('../esports-fixtures');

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
const HOUR = 3600000;
const map = (a, b, done = true) => ({ name: 'Bind', score: [a, b], done });
const M = (id, teams, maps, start, bestOf = 3) => ({ id, event: 'e', teams, maps, start, bestOf });

test('series state: upcoming, live, done; winner from maps; explicit state wins', () => {
  const now = 1000 * HOUR;
  assert.equal(L.matchState(M('a', ['x', 'y'], [], now + HOUR), now), 'upcoming');
  assert.equal(L.matchState(M('a', ['x', 'y'], [map(13, 5)], now - HOUR), now), 'live');
  const done = M('a', ['x', 'y'], [map(13, 5), map(9, 13), map(14, 12)], now - 3 * HOUR);
  assert.equal(L.matchState(done, now), 'done');
  assert.deepEqual(L.mapWins(done), [2, 1]);
  assert.equal(L.winner(done), 0);
  assert.equal(L.winner(M('b', ['x', 'y'], [map(13, 5), map(7, 3, false)], 0)), null, 'an unfinished map does not count');
  assert.equal(L.matchState({ ...done, state: 'live' }, now), 'live');
  const bo5 = M('c', ['x', 'y'], [map(13, 1), map(13, 1)], 0, 5);
  assert.equal(L.matchState(bo5, now), 'live', 'Bo5 needs three maps');
});

test('countdowns and how often to redraw them', () => {
  const now = 0;
  assert.equal(L.countdown(2 * 86400000 + 4 * HOUR + 5 * 60000, now), 'in 2d 4h');
  assert.equal(L.countdown(3 * HOUR + 7 * 60000, now), 'in 3h 07m');
  assert.equal(L.countdown(45 * 60000, now), 'in 45m');
  assert.equal(L.countdown(30000, now), 'in under a minute');
  assert.equal(L.countdown(-1, now), 'starting now');
  assert.equal(L.tickEvery([M('a', ['x', 'y'], [], 30 * 60000)], 0), 15000);
  assert.equal(L.tickEvery([M('a', ['x', 'y'], [], 5 * HOUR)], 0), 60000);
  assert.equal(L.tickEvery([M('a', ['x', 'y'], [], 3 * 86400000)], 0), 0, 'nothing soon: no timer');
  assert.equal(L.tickEvery([], 0), 0);
});

test('standings: wins, then map difference, then rounds, then head-to-head', () => {
  const ms = [
    M('1', ['a', 'b'], [map(13, 2), map(13, 2)], 1),
    M('2', ['c', 'd'], [map(13, 11), map(11, 13), map(13, 11)], 2),
    M('3', ['a', 'c'], [map(2, 13), map(2, 13)], 3),
    M('4', ['b', 'd'], [map(13, 0), map(13, 0)], 4),
    M('5', ['a', 'd'], [map(13, 0), map(13, 0)], 5),
    M('6', ['b', 'c'], [map(13, 10), map(13, 10)], 6),
    M('7', ['a', 'b'], [], 99 * HOUR), // not played yet
  ];
  const rows = L.standings(ms, ['a', 'b', 'c', 'd'], 10);
  assert.deepEqual(rows.map((r) => r.team), ['a', 'b', 'c', 'd']);
  assert.deepEqual(rows.map((r) => `${r.w}-${r.l}`), ['2-1', '2-1', '2-1', '0-3']);
  assert.equal(rows[0].md, 2);
  assert.deepEqual(rows[0].form, ['W', 'L', 'W']);
  assert.equal(rows[3].pos, 4);
  // head-to-head breaks an exact tie
  const tie = [M('1', ['p', 'q'], [map(13, 10), map(10, 13), map(13, 10)], 1), M('2', ['q', 'p'], [], 1e12)];
  assert.equal(L.standings(tie, ['q', 'p'], 10)[0].team, 'p');
});

test('spoiler-free hides finished and live scores until revealed, never "vs"', () => {
  const m = M('z', ['a', 'b'], [map(13, 2), map(13, 4)], 0);
  assert.equal(L.scoreView(m, 10, false).text, '2 : 0');
  assert.equal(L.scoreView(m, 10, true, new Set()).hidden, true);
  assert.equal(L.scoreView(m, 10, true, new Set(['z'])).text, '2 : 0');
  assert.equal(L.scoreView(M('u', ['a', 'b'], [], 100), 10, true).text, 'vs');
  assert.equal(L.scoreView(m, 10, false).winner, 0);
});

test('favourites first, order kept', () => {
  const ms = ['ab', 'cd', 'ef', 'cg'].map((id) => ({ id, teams: [id[0], id[1]] }));
  assert.deepEqual(L.favouritesFirst(ms, ['c']).map((m) => m.id), ['cd', 'cg', 'ab', 'ef']);
  assert.deepEqual(L.favouritesFirst(ms, []).map((m) => m.id), ['ab', 'cd', 'ef', 'cg']);
});

test("pick'em: 10 a right pick, streak bonus after three, pending and locked picks", () => {
  const win = (id, t) => M(id, t, [map(13, 1), map(13, 1)], Number(id.slice(1)));
  const ms = ['m1', 'm2', 'm3', 'm4', 'm5'].map((id) => win(id, ['a', 'b']));
  ms.push(M('m9', ['a', 'b'], [], 1e12));
  const s = L.pickemScore(ms, { m1: 'a', m2: 'a', m3: 'a', m4: 'a', m5: 'b', m9: 'a', gone: 'x' }, 100);
  assert.equal(s.correct, 4);
  assert.equal(s.wrong, 1);
  assert.equal(s.points, 10 + 10 + 10 + 12);
  assert.equal(s.best, 4);
  assert.equal(s.streak, 0);
  assert.equal(s.pending, 1);
  assert.equal(s.accuracy, 0.8);
  assert.equal(L.canPick(ms[5], 100), true);
  assert.equal(L.canPick(ms[0], 100), false);
  assert.deepEqual(L.pickemScore(ms, {}, 100).points, 0);
});

test('player totals and rating', () => {
  const rows = [
    { player: 'p', agent: 'Jett', k: 20, d: 10, a: 3, acs: 260, adr: 170, kast: 0.8, hs: 0.3, fk: 4, fd: 1 },
    { player: 'p', agent: 'Raze', k: 10, d: 15, a: 5, acs: 160, adr: 110, kast: 0.6, hs: 0.2, fk: 1, fd: 3 },
  ];
  const [t] = L.playerTotals(rows);
  assert.equal(t.maps, 2);
  assert.equal(t.k, 30);
  assert.equal(t.acs, 210);
  assert.equal(t.kd, 30 / 25);
  assert.deepEqual(t.agents, { Jett: 1, Raze: 1 });
  assert.ok(t.rating > 0.8 && t.rating < 1.3);
  assert.ok(L.rating({ acs: 300, kd: 2, kast: 0.85, adr: 190 }) > L.rating({ acs: 150, kd: 0.7, kast: 0.6, adr: 100 }));
});

test('team form and matches by day', () => {
  const ms = [M('1', ['a', 'b'], [map(13, 2), map(13, 2)], 1), M('2', ['c', 'a'], [map(13, 2), map(13, 2)], 2)];
  assert.deepEqual(L.teamForm(ms, 'a', 10, 5), [{ id: '2', opp: 'c', won: false, score: '0–2' }, { id: '1', opp: 'b', won: true, score: '2–0' }]);
  const days = L.byDay([{ start: Date.UTC(2026, 6, 18, 23) }, { start: Date.UTC(2026, 6, 19, 1) }], 0);
  assert.equal(days.length, 2);
  assert.equal(L.byDay([{ start: Date.UTC(2026, 6, 18, 23) }, { start: Date.UTC(2026, 6, 19, 1) }], 180).length, 1, 'UTC-3: both on the 18th');
});

test('adapter: HenrikDev schedule answer → teams, events, matches', () => {
  const json = {
    status: 200,
    data: [
      { date: '2026-07-18T17:00:00Z', state: 'completed', type: 'match', vod: 'https://youtu.be/x', league: { name: 'VCT EMEA', identifier: 'vct_emea', icon: '', region: 'EMEA' }, tournament: { name: 'Stage 2', season: '2026' }, match: { id: '111', game_type: { count: 3, type: 'playAll' }, teams: [{ name: 'FNATIC', code: 'FNC', icon: '', has_won: true, game_wins: 2, record: { wins: 4, losses: 0 } }, { name: 'Team Liquid', code: 'TL', icon: '', has_won: false, game_wins: 1, record: { wins: 3, losses: 1 } }] } },
      { date: '2026-07-19T17:00:00Z', state: 'unstarted', type: 'match', league: { name: 'VCT EMEA', identifier: 'vct_emea' }, tournament: { name: 'Stage 2' }, match: { id: '112', game_type: { count: 3 }, teams: [{ name: 'FNATIC', code: 'FNC', game_wins: 0 }, { name: 'Karmine Corp', code: 'KC', game_wins: 0 }] } },
      { date: 'bad', type: 'match', match: { teams: [{}, {}] } },
      { type: 'event', match: null },
      { date: '2026-09-12T10:00:00Z', state: 'inProgress', type: 'match', league: { name: 'Champions', identifier: 'champions' }, tournament: { name: 'Group A' }, match: { id: '200', game_type: { count: 3 }, teams: [{ name: 'Paper Rex', code: 'PRX', game_wins: 1 }, { name: 'Sentinels', code: 'SEN', game_wins: 0 }] } },
    ],
  };
  const out = A.fromHenrikSchedule(json);
  assert.equal(out.matches.length, 3);
  assert.equal(out.teams.length, 5);
  const fnc = out.teams.find((t) => t.code === 'FNC');
  assert.equal(fnc.region, 'EMEA');
  const done = out.matches.find((m) => m.id === '111');
  assert.equal(L.matchState(done, Date.now()), 'done');
  assert.deepEqual(L.mapWins(done), [2, 1]);
  assert.equal(L.winner(done), 0);
  assert.equal(out.matches.find((m) => m.id === '112').state, 'upcoming');
  assert.equal(out.matches.find((m) => m.id === '200').state, 'live');
  assert.equal(out.events.find((e) => e.kind === 'champions').name, 'Champions');
  assert.deepEqual(A.fromHenrikSchedule(null), { teams: [], events: [], matches: [] });
  assert.equal(A.slug('LEVIATÁN Esports'), 'leviatan-esports');
});

test('sample data: four leagues of twelve, live and upcoming now, Masters finished, Bo5 final', () => {
  const d = F.build();
  assert.equal(d.teams.length, 48);
  assert.equal(d.players.length, 240);
  const states = {};
  for (const m of d.matches) states[L.matchState(m, d.now)] = (states[L.matchState(m, d.now)] || 0) + 1;
  assert.equal(states.live, 1);
  assert.ok(states.upcoming >= 10 && states.done >= 100);
  const gf = d.matches.filter((m) => m.event === 'masters').pop();
  assert.equal(gf.bestOf, 5);
  assert.equal(L.matchState(gf, d.now), 'done');
  for (const m of d.matches.filter((x) => L.matchState(x, d.now) === 'done')) {
    for (const mp of m.maps) assert.ok(Math.max(...mp.score) >= 13 && (Math.max(...mp.score) === 13 || Math.abs(mp.score[0] - mp.score[1]) === 2), JSON.stringify(mp.score));
    assert.equal(m.maps[0].players[0].length, 5);
  }
  assert.ok(!/puuid|token/i.test(JSON.stringify(d)), 'no account ids in the sample');
  assert.deepEqual(F.build().matches[5], d.matches[5], 'same every run');
});

if (failed) process.exit(1);
