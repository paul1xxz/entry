'use strict';
// Standalone checks for the suspect rule and the live alert. Run: node test/suspect.test.js
const assert = require('node:assert/strict');
const { evaluateSuspect, MIN_ACT_GAMES, SAMPLE, MAX_KD, MAX_WR, MAX_ADR } = require('../src/riot/suspect');
const { Service } = require('../src/riot/service');

let failed = 0;
const pending = [];
function test(name, fn) {
  pending.push(async () => {
    try {
      await fn();
      console.log('ok - ' + name);
    } catch (e) {
      failed++;
      console.log('not ok - ' + name);
      console.log(e && e.stack ? e.stack : e);
    }
  });
}

const ACT = 'act-now';
const OLD = 'act-old';
// One match of the player's own numbers. Defaults: K/D 0.5, ADR 50, a loss.
const m = (o = {}) => Object.assign({ seasonId: ACT, k: 5, d: 10, rounds: 20, dmg: 1000, won: false }, o);
const many = (n, o) => Array.from({ length: n }, () => m(o));

// ---------- evaluateSuspect ----------
test('constants match the rule', () => {
  assert.deepEqual([MIN_ACT_GAMES, SAMPLE, MAX_KD, MAX_WR, MAX_ADR], [10, 10, 0.8, 0.4, 120]);
});

test('few games this act + fine stats -> not flagged', () => {
  const r = evaluateSuspect({ actGames: 9, matches: many(9, { k: 30, d: 10, dmg: 4000, won: true }), seasonId: ACT });
  assert.deepEqual([r.flagged, r.reason, r.games, r.sample, r.kd], [false, null, 9, 9, 3]);
  // one single game, a good one
  assert.equal(evaluateSuspect({ actGames: 1, matches: many(1, { k: 20, d: 10, dmg: 3000, won: true }), seasonId: ACT }).flagged, false);
});

test('0 games this act / missing data -> not flagged, null numbers', () => {
  const r = evaluateSuspect({ actGames: 0, matches: [], seasonId: ACT });
  assert.deepEqual(r, { flagged: false, reason: null, games: 0, kd: null, wr: null, adr: null, sample: 0 });
  assert.deepEqual(evaluateSuspect({ actGames: null }), r);
  assert.deepEqual(evaluateSuspect(), r);
  // 0 games this act, and the only matches on record are (bad) ones from an older act
  const old = evaluateSuspect({ actGames: 0, matches: many(10, { seasonId: OLD }), seasonId: ACT });
  assert.deepEqual([old.flagged, old.reason, old.sample], [false, null, 0]);
});

test('3 games this act, all three numbers bad -> flagged', () => {
  const r = evaluateSuspect({ actGames: 3, matches: many(3), seasonId: ACT });
  assert.deepEqual([r.flagged, r.reason, r.games, r.sample, r.kd, r.wr, r.adr], [true, 'stats', 3, 3, 0.5, 0, 50]);
});

test('few games with only one or two numbers bad -> not flagged', () => {
  // bad K/D and ADR, but they win
  assert.equal(evaluateSuspect({ actGames: 4, matches: many(4, { won: true }), seasonId: ACT }).flagged, false);
  // bad K/D and win rate, fine ADR
  assert.equal(evaluateSuspect({ actGames: 4, matches: many(4, { dmg: 3000 }), seasonId: ACT }).flagged, false);
  // bad win rate and ADR, fine K/D
  assert.equal(evaluateSuspect({ actGames: 4, matches: many(4, { k: 10, d: 10 }), seasonId: ACT }).flagged, false);
  // only the win rate is bad
  assert.equal(evaluateSuspect({ actGames: 4, matches: many(4, { k: 15, d: 10, dmg: 3000 }), seasonId: ACT }).flagged, false);
});

test("the reason is only ever 'stats' or null", () => {
  for (const games of [0, 1, 5, 9, 10, 50]) {
    for (const list of [[], many(1), many(9), many(10), many(9, { won: true }), many(3, { seasonId: OLD })]) {
      const r = evaluateSuspect({ actGames: games, matches: list, seasonId: ACT });
      assert.ok(r.reason === null || r.reason === 'stats');
      assert.equal(r.flagged, r.reason === 'stats');
      assert.equal(r.flagged, r.sample > 0 && r.kd < MAX_KD && r.wr < MAX_WR && r.adr < MAX_ADR);
    }
  }
});

test('10+ games with bad K/D, win rate and ADR -> flagged stats', () => {
  const r = evaluateSuspect({ actGames: 25, matches: many(10), seasonId: ACT });
  assert.equal(r.flagged, true);
  assert.equal(r.reason, 'stats');
  assert.deepEqual([r.kd, r.wr, r.adr, r.sample, r.games], [0.5, 0, 50, 10, 25]);
});

test('one metric fine -> not flagged', () => {
  // good K/D
  assert.equal(evaluateSuspect({ actGames: 20, matches: many(10, { k: 12, d: 10 }), seasonId: ACT }).flagged, false);
  // good win rate (5 of 10)
  const wins = many(10).map((x, i) => Object.assign(x, { won: i % 2 === 0 }));
  const r = evaluateSuspect({ actGames: 20, matches: wins, seasonId: ACT });
  assert.equal(r.wr, 0.5);
  assert.deepEqual([r.flagged, r.reason], [false, null]);
  // good ADR
  assert.equal(evaluateSuspect({ actGames: 20, matches: many(10, { dmg: 3000 }), seasonId: ACT }).flagged, false);
});

test('only the last 10 matches are used', () => {
  const list = many(10).concat(many(5, { k: 50, d: 1, dmg: 9000, won: true }));
  const r = evaluateSuspect({ actGames: 30, matches: list, seasonId: ACT });
  assert.deepEqual([r.sample, r.reason], [10, 'stats']);
});

test('matches from older acts are ignored', () => {
  // Great games last act, bad games this act: flagged on this act's games only.
  const list = many(4).concat(many(6, { seasonId: OLD, k: 30, d: 5, dmg: 5000, won: true }));
  const r = evaluateSuspect({ actGames: 12, matches: list, seasonId: ACT });
  assert.deepEqual([r.flagged, r.reason, r.sample, r.kd], [true, 'stats', 4, 0.5]);
  // Bad games last act, good this act: not flagged.
  const list2 = many(4, { k: 20, d: 10, dmg: 4000, won: true }).concat(many(6, { seasonId: OLD }));
  const r2 = evaluateSuspect({ actGames: 12, matches: list2, seasonId: ACT });
  assert.deepEqual([r2.flagged, r2.sample], [false, 4]);
  // No matches from this act at all: stats unknown, not flagged.
  const r3 = evaluateSuspect({ actGames: 12, matches: many(10, { seasonId: OLD }), seasonId: ACT });
  assert.deepEqual([r3.flagged, r3.kd, r3.wr, r3.adr, r3.sample], [false, null, null, null, 0]);
});

test('the number of games changes nothing: same numbers, same answer', () => {
  for (const games of [1, 9, 10, 11, 40]) {
    const fine = evaluateSuspect({ actGames: games, matches: many(Math.min(games, 10), { k: 10, d: 10 }), seasonId: ACT });
    assert.deepEqual([fine.flagged, fine.reason], [false, null], 'fine at ' + games);
    const bad = evaluateSuspect({ actGames: games, matches: many(Math.min(games, 10)), seasonId: ACT });
    assert.deepEqual([bad.flagged, bad.reason], [true, 'stats'], 'bad at ' + games);
  }
});

test('boundaries: exactly 0.8 K/D, 40% win rate or 120 ADR -> not flagged', () => {
  const winsOf = (n) => many(10).map((x, i) => Object.assign(x, { won: i < n }));
  // K/D exactly 0.8 (8/10), others bad
  let r = evaluateSuspect({ actGames: 20, matches: many(10, { k: 8, d: 10 }), seasonId: ACT });
  assert.deepEqual([r.kd, r.flagged], [0.8, false]);
  // win rate exactly 40%, others bad
  r = evaluateSuspect({ actGames: 20, matches: winsOf(4), seasonId: ACT });
  assert.deepEqual([r.wr, r.flagged], [0.4, false]);
  // ADR exactly 120 (2400 / 20 rounds), others bad
  r = evaluateSuspect({ actGames: 20, matches: many(10, { dmg: 2400 }), seasonId: ACT });
  assert.deepEqual([r.adr, r.flagged], [120, false]);
  // just under all three -> flagged
  r = evaluateSuspect({ actGames: 20, matches: winsOf(3).map((x) => Object.assign(x, { k: 7, d: 10, dmg: 2399 })), seasonId: ACT });
  assert.deepEqual([r.flagged, r.reason], [true, 'stats']);
});

test('no deaths: K/D is the kill count; unknown current act counts every match', () => {
  const r = evaluateSuspect({ actGames: 20, matches: many(10, { k: 0, d: 0 }), seasonId: ACT });
  assert.equal(r.kd, 0);
  const r2 = evaluateSuspect({ actGames: 20, matches: many(10, { seasonId: OLD }), seasonId: null });
  assert.equal(r2.sample, 10);
});

// ---------- Service.describePlayers / live.alert with fakes ----------
const SELF = 'p-self';
const FEW = 'p-few'; // 8 games this act, fine stats
const BAD = 'p-bad'; // 20 games, all three numbers bad
const GOOD = 'p-good'; // 20 games, fine stats
const HID = 'p-hidden'; // hides their name; 3 games this act, all bad
const ZERO = 'p-zero'; // 0 games this act; bad games, but all from an older act
const FAIL = 'p-fail'; // stats can't be read
const WINS = 'p-wins'; // 5 games, bad K/D and ADR but they win
const NORANK = 'p-norank'; // rank can't be read
const ALL = [SELF, FEW, BAD, GOOD, HID, ZERO, FAIL, WINS, NORANK];
const GAMES = { [SELF]: 3, [FEW]: 8, [BAD]: 20, [GOOD]: 20, [HID]: 3, [ZERO]: 0, [FAIL]: 20, [WINS]: 5 };
const NAMES = { [SELF]: 'Me', [FEW]: 'Fresh', [BAD]: 'Sinker', [GOOD]: 'Solid', [ZERO]: 'Returner', [FAIL]: 'Mystery', [WINS]: 'Carried', [NORANK]: 'Unranked' };
const AGENTS = Object.fromEntries(ALL.map((id, i) => [id, 'ag-' + i]));
// Recent ranked matches on record: how many, whether the player's numbers are fine, whether they won, which act.
const RECENT = {
  [SELF]: { n: 3, fine: true, won: true },
  [FEW]: { n: 8, fine: true, won: true },
  [BAD]: { n: 10, fine: false, won: false },
  [GOOD]: { n: 10, fine: true, won: true },
  [HID]: { n: 3, fine: false, won: false },
  [ZERO]: { n: 10, fine: false, won: false, act: OLD },
  [WINS]: { n: 5, fine: false, won: true },
  [NORANK]: { n: 10, fine: false, won: false },
};

function fakeDetails(mid) {
  const [n, k] = mid.slice(1).split('-').map(Number); // 'm<player>-<k>': match IDs don't contain account IDs
  const owner = ALL[n];
  const cfg = RECENT[owner];
  return {
    matchInfo: { matchId: mid, mapId: 'map', gameStartMillis: 1e12 - k * 1e6, seasonId: cfg.act || ACT },
    players: [{ subject: owner, teamId: 'Blue', characterId: AGENTS[owner], stats: { kills: cfg.fine ? 20 : 6, deaths: 10, roundsPlayed: 20, score: 4000 } }],
    teams: [{ teamId: 'Blue', won: cfg.won }],
    roundResults: [{ playerStats: [{ subject: owner, damage: [{ damage: cfg.fine ? 3000 : 1600, headshots: 1, bodyshots: 3, legshots: 0 }] }] }],
  };
}

function makeService({ queue = 'competitive' } = {}) {
  let release;
  const gate = new Promise((r) => (release = r));
  const calls = { profileFor: 0, presences: 0 };
  const client = {
    puuid: SELF,
    region: 'eu',
    async connect() {},
    async local() {
      calls.presences++;
      return { presences: [] };
    },
    async remote(kind, p, opts) {
      if (p === 'name-service/v2/players') {
        return opts.body.map((id) => ({ Subject: id, GameName: NAMES[id] || 'X', TagLine: 'T' }));
      }
      let h;
      if ((h = p.match(/^mmr\/v1\/players\/([^/?]+)\/competitiveupdates/))) return { Matches: [] };
      if ((h = p.match(/^mmr\/v1\/players\/([^/?]+)$/))) {
        if (h[1] === NORANK) throw new Error('rank unreadable');
        return { QueueSkills: { competitive: { SeasonalInfoBySeasonID: { [ACT]: { CompetitiveTier: 10, RankedRating: 5, NumberOfGames: GAMES[h[1]], NumberOfWins: 1 } } } } };
      }
      if ((h = p.match(/^match-history\/v1\/history\/([^/?]+)/))) {
        await gate; // stats wait until the test lets them through
        if (h[1] === FAIL) throw new Error('stats unreadable');
        return { History: Array.from({ length: RECENT[h[1]].n }, (_, k) => ({ MatchID: `m${ALL.indexOf(h[1])}-${k}` })) };
      }
      if ((h = p.match(/^match-details\/v1\/matches\/(.+)$/))) return fakeDetails(h[1]);
      if (/^parties\//.test(p)) throw new Error('no party');
      if (/^pregame\/v1\/matches\//.test(p)) {
        return {
          AllyTeam: {
            TeamID: 'Blue',
            Players: ALL.map((id) => ({ Subject: id, CharacterID: AGENTS[id], CharacterSelectionState: 'locked', PlayerIdentity: { Incognito: id === HID, AccountLevel: 50 } })),
          },
          MapID: 'map',
          QueueID: queue,
        };
      }
      throw new Error('unexpected ' + p);
    },
  };
  const assets = {
    loaded: true,
    agent: (id) => (id ? { name: 'Agent' + id.slice(-1), icon: null } : null),
    map: () => ({ name: 'Ascent' }),
  };
  // A history that still offers the old watchlist/notes read. The service must
  // never call it, and must keep refs away from hidden players and from you.
  const history = {
    summary: () => null,
    refFor: (id) => 'ref-' + ALL.indexOf(id),
    profileFor: (id) => {
      calls.profileFor++;
      return { ref: 'x', note: 'note for ' + (NAMES[id] || 'hidden'), tags: ['smurf'], watch: true };
    },
    recordMatch() {},
  };
  const service = new Service({ client, assets, history, statsDelayMs: 0 });
  service.selfId = SELF;
  service.seasonId = ACT;
  return { service, release, calls };
}

const waitIdle = async (service) => {
  for (let i = 0; i < 400 && !service.stats.idle(); i++) await new Promise((r) => setTimeout(r, 5));
};
const byId = (live) => Object.fromEntries(live.teams[0].players.map((p, i) => [ALL[i], p]));

test('describePlayers: loading until stats arrive, then only players with all three bad are flagged', async () => {
  const { service, release, calls } = makeService();
  const live = await service.pregame('match-1');
  const by = byId(live);
  // Nothing is decided from the number of games: everyone waits for their stats.
  assert.equal(by[SELF].suspect, null);
  for (const id of [FEW, BAD, GOOD, HID, ZERO, FAIL, WINS, NORANK]) {
    assert.deepEqual([by[id].suspect.status, by[id].suspect.flagged, by[id].suspect.reason, by[id].suspect.sample], ['loading', false, null, 0], id);
  }
  assert.deepEqual([by[FEW].suspect.games, by[HID].suspect.games, by[ZERO].suspect.games, by[NORANK].suspect.games], [8, 3, 0, 0]);
  assert.equal(live.alert, null);
  assert.equal(service.matchLoaded, false);

  release();
  await waitIdle(service);
  const live2 = await service.pregame('match-1');
  const by2 = byId(live2);
  const short = (s) => [s.status, s.flagged, s.reason, s.sample, s.games];
  // few games + fine stats -> not flagged
  assert.deepEqual(short(by2[FEW].suspect), ['ready', false, null, 8, 8]);
  assert.equal(by2[FEW].suspect.kd, 2);
  // 3 games this act, all bad -> flagged (hidden or not)
  assert.deepEqual(short(by2[HID].suspect), ['ready', true, 'stats', 3, 3]);
  // 20 games, all bad -> flagged
  const b = by2[BAD].suspect;
  assert.deepEqual(short(b), ['ready', true, 'stats', 10, 20]);
  assert.deepEqual([b.kd, b.wr, b.adr], [0.6, 0, 80]);
  assert.deepEqual(short(by2[GOOD].suspect), ['ready', false, null, 10, 20]);
  // 0 games this act (older-act matches don't count) -> not flagged
  const z = by2[ZERO].suspect;
  assert.deepEqual(short(z), ['ready', false, null, 0, 0]);
  assert.deepEqual([z.kd, z.wr, z.adr], [null, null, null]);
  // bad K/D and ADR but a fine win rate -> not flagged
  const w = by2[WINS].suspect;
  assert.deepEqual(short(w), ['ready', false, null, 5, 5]);
  assert.deepEqual([w.kd, w.wr, w.adr], [0.6, 1, 80]);
  // stats or rank unreadable -> no verdict at all
  assert.equal(by2[FAIL].suspect, null);
  assert.equal(by2[FAIL].stats.status, 'failed');
  assert.equal(by2[NORANK].suspect, null);
  assert.equal(service.matchLoaded, true);
  for (const p of live2.teams[0].players) assert.ok(!p.suspect || p.suspect.reason !== 'few-games');

  // the alert lists exactly the flagged players; the hidden one by placeholder name only
  assert.match(live2.alert.key, /^a[0-9a-f]{8}$/);
  assert.deepEqual(live2.alert.players.map((p) => [p.name, p.reason, p.team, p.sample, p.games]), [['Sinker', 'stats', 'ally', 10, 20], ['Player 5', 'stats', 'ally', 3, 3]]);
  const sinker = live2.alert.players[0];
  assert.deepEqual(Object.keys(sinker).sort(), ['adr', 'agent', 'games', 'kd', 'name', 'reason', 'sample', 'team', 'wr']);
  assert.deepEqual([sinker.kd, sinker.wr, sinker.adr], [0.6, 0, 80]);
  const again = await service.pregame('match-1');
  assert.equal(again.alert.key, live2.alert.key, 'key is stable while nothing changes');
  // a different set of flagged players is a different alert
  const rows = ALL.map((id, i) => ({ id, player: live2.teams[0].players[i], team: 'ally' }));
  const fewer = service.liveExtras(rows.filter((r) => r.id !== HID));
  assert.deepEqual(fewer.alert.players.map((p) => p.name), ['Sinker']);
  assert.notEqual(fewer.alert.key, live2.alert.key, 'a newly flagged player re-alerts');
  assert.deepEqual(Object.keys(fewer), ['alert']);

  // ref: visible non-self players only. The watchlist is gone: no field, no banner list, no read.
  assert.equal(by2[SELF].ref, null);
  assert.equal(by2[HID].ref, null);
  assert.equal(by2[GOOD].ref, 'ref-3');
  for (const l of [live, live2, again]) {
    assert.ok(!('watched' in l));
    for (const p of l.teams[0].players) assert.ok(!('watch' in p) && !('note' in p));
  }
  assert.equal(calls.profileFor, 0);

  // a short key for the match, the same on every pass, never the match ID
  assert.match(live.matchKey, /^m[0-9a-f]{8}$/);
  assert.deepEqual([live2.matchKey, again.matchKey], [live.matchKey, live.matchKey]);

  // nothing identifying reaches the window
  const text = JSON.stringify(live2);
  for (const id of ALL) assert.ok(!text.includes(id), 'leaked ' + id);
  assert.ok(!text.includes('match-1'));
  assert.ok(!text.includes('note for'));

  // a new match gets a new key and a new alert key
  service.clearMatch();
  const other = await service.pregame('match-2');
  assert.notEqual(other.alert.key, live2.alert.key);
  assert.notEqual(other.matchKey, live.matchKey);
});

test('party data is not re-read on every pass once the match has settled', async () => {
  const { service, release, calls } = makeService();
  await service.pregame('match-1');
  await service.pregame('match-1');
  assert.equal(calls.presences, 2); // still loading: read each pass
  release();
  await waitIdle(service);
  for (let i = 0; i < 6; i++) await service.pregame('match-1');
  const settled = calls.presences;
  assert.ok(settled <= 4, 'reads: ' + settled); // one more look, then it stops (nobody here has party data)
  for (let i = 0; i < 5; i++) await service.pregame('match-1');
  assert.equal(calls.presences, settled);
  service.partiesAt -= 31 * 1000; // 30 s later: one refresh
  await service.pregame('match-1');
  await service.pregame('match-1');
  assert.equal(calls.presences, settled + 1);
});

test('outside Competitive nobody is judged', async () => {
  const { service, release } = makeService({ queue: 'unrated' });
  release();
  await service.pregame('match-u');
  await waitIdle(service);
  const live = await service.pregame('match-u');
  assert.ok(live.teams[0].players.every((p) => p.suspect === null));
  assert.equal(live.alert, null);
  assert.equal(byId(live)[BAD].stats.status, 'ready'); // stats still show
});

test('no alert when nobody is flagged; no suspect when the act is unknown', async () => {
  // Act not known yet: every player would read as 0 games, so no one is judged.
  const { service, release } = makeService();
  release();
  service.seasonId = null;
  const live = await service.pregame('match-3');
  assert.ok(live.teams[0].players.every((p) => p.suspect === null));
  assert.equal(live.alert, null);
  assert.ok(!('watched' in live));

  // Only fine players (one of them with few games): no alert.
  const { service: s2, release: r2 } = makeService();
  r2();
  const only = [SELF, GOOD, FEW];
  const raw = only.map((id) => ({ Subject: id, CharacterID: AGENTS[id], PlayerIdentity: {} }));
  await s2.describePlayers(raw, { pregame: false });
  await waitIdle(s2);
  const res2 = await s2.describePlayers(raw, { pregame: false });
  const extras = s2.liveExtras(res2.map((p, i) => ({ id: only[i], player: p, team: 'ally' })));
  assert.equal(extras.alert, null);
  assert.deepEqual(res2.map((p) => p.suspect && p.suspect.flagged), [null, false, false]);
});

// ---------- StatsLoader: memory stays flat over a long session ----------
test('stats for old players are dropped once more than MAX_PLAYERS are held', async () => {
  const { StatsLoader, MAX_PLAYERS } = require('../src/riot/stats');
  const client = {
    async remote(kind, p) {
      let h;
      if ((h = p.match(/^match-history\/v1\/history\/([^/?]+)/))) return { History: [{ MatchID: 'solo-' + h[1] }, { MatchID: 'shared' }] };
      if ((h = p.match(/^match-details\/v1\/matches\/(.+)$/))) {
        const owner = h[1].replace(/^solo-/, '');
        return { matchInfo: { mapId: 'map', gameStartMillis: 1, seasonId: ACT }, players: [{ subject: owner, teamId: 'Blue', stats: { kills: 1, deaths: 1, roundsPlayed: 1, score: 1 } }], teams: [{ teamId: 'Blue', won: true }], roundResults: [] };
      }
      throw new Error('unexpected ' + p);
    },
  };
  const stats = new StatsLoader({ client, assets: { agent: () => null, map: () => null }, delayMs: 0 });
  const idle = async () => {
    for (let i = 0; i < 400 && !stats.idle(); i++) await new Promise((r) => setTimeout(r, 2));
  };
  const total = MAX_PLAYERS + 25;
  for (let n = 0; n < total; n += 10) {
    stats.want(Array.from({ length: 10 }, (_, k) => 'pl' + (n + k))); // one "match" of ten players at a time
    await idle();
  }
  assert.ok(stats.byPlayer.size <= MAX_PLAYERS, 'players held: ' + stats.byPlayer.size);
  assert.ok(stats.matches.size <= MAX_PLAYERS + 1, 'matches held: ' + stats.matches.size);
  assert.equal(stats.get('pl0'), null); // the oldest are gone...
  assert.ok(!stats.matches.has('solo-pl0'));
  const last = stats.get('pl' + (total - 1)); // ...the latest are intact
  assert.deepEqual([last.status, last.games], ['ready', 1]);
  assert.ok(stats.matches.has('shared')); // a match someone still refers to is kept
  assert.equal(stats.get('pl' + (total - 1)), last); // finished numbers are worked out once
  assert.equal(stats.done('pl' + (total - 1)), true);
  assert.equal(stats.done('pl0'), false);
  stats.want(['pl0']); // asked for again: simply loaded again
  await idle();
  assert.equal(stats.get('pl0').status, 'ready');
});

(async () => {
  for (const t of pending) await t();
  if (failed) {
    console.log(`${failed} failed`);
    process.exit(1);
  }
  console.log('all suspect tests passed');
})();
