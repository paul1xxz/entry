'use strict';
// A game opened from a Live match player's recent games: the scoreboard is seen from that
// player's side (two teams, rounds, result), like Career shows your own games.
//   node test/live-scoreboard.test.js
const assert = require('node:assert/strict');
const { MatchBrowser } = require('../src/riot/matches.js');
const { StatsLoader } = require('../src/riot/stats.js');

const ME = 'aaaaaaaa-0000-0000-0000-0000000000ff'; // you: not in this match
const ids = Array.from({ length: 10 }, (_, i) => `aaaaaaaa-0000-0000-0000-0000000000${String(i + 1).padStart(2, '0')}`);
const raw = {
  matchInfo: { matchId: 'm2', mapId: '/Game/Maps/Ascent/Ascent', gameMode: 'x', queueID: 'competitive', gameStartMillis: 1, gameLengthMillis: 1 },
  players: ids.map((s, i) => ({ subject: s, gameName: 'P' + i, tagLine: 'T' + i, teamId: i < 5 ? 'Red' : 'Blue', partyId: 'party' + (i % 2), characterId: 'c', competitiveTier: 10, stats: { score: 100 + i, roundsPlayed: 10, kills: 5, deaths: 5 } })),
  teams: [{ teamId: 'Red', won: true, roundsWon: 13 }, { teamId: 'Blue', won: false, roundsWon: 5 }],
  roundResults: [{ roundNum: 0, winningTeam: 'Red', roundResult: 'Eliminated', playerStats: [] }, { roundNum: 1, winningTeam: 'Blue', roundResult: 'Eliminated', playerStats: [] }],
  kills: [],
};
const client = {
  puuid: ME,
  async connect() {},
  async remote(kind, suffix) {
    if (suffix.startsWith('match-details')) return JSON.parse(JSON.stringify(raw));
    throw new Error('unexpected ' + suffix);
  },
};

let failed = false;
const test = async (name, fn) => {
  try {
    await fn();
    console.log('ok', name);
  } catch (err) {
    failed = true;
    console.error('FAILED', name);
    console.error(err);
  }
};

(async () => {
  const mb = new MatchBrowser({ client, assets: null, delayMs: 0 });

  await test('a game you did not play (player not identified): still split by team, winners first, no result', async () => {
    const sb = await mb.detail('m2');
    assert.deepEqual(sb.teams.map((t) => [t.key, t.title, t.won]), [
      ['ally', 'Winning team', true],
      ['enemy', 'Losing team', false],
    ]);
    assert.equal(sb.result, null);
    assert.ok(sb.rounds.length > 0, 'rounds are shown');
    assert.ok(sb.teams.every((t) => t.players.length > 0));
  });

  await test('seen from the Live match player: their team, the other team, rounds, their result', async () => {
    const sb = await mb.detail('m2', { accountId: ids[6], asOther: true, hideIds: [ids[7].toUpperCase()] });
    assert.deepEqual(sb.teams.map((t) => [t.key, t.title, t.won, t.roundsWon]), [
      ['ally', 'Their team', false, 5],
      ['enemy', 'Other team', true, 13],
    ]);
    assert.equal(sb.result, 'loss');
    assert.deepEqual(sb.rounds.map((r) => r.winner), ['enemy', 'ally']);
    const rows = sb.teams.flatMap((t) => t.players);
    assert.ok(rows.every((r) => !r.isSelf), 'nobody is "You"');
    assert.ok(rows.every((r) => !r.inParty), 'no "Party" badges for someone else’s party');
    const focus = rows.filter((r) => r.focus);
    assert.equal(focus.length, 1);
    assert.equal(focus[0].name, 'P6', 'their row is marked');
    const hidden = rows.find((r) => r.tag === '' && !r.shownName);
    assert.ok(hidden, 'a player who hides their name stays hidden');
    assert.ok(!JSON.stringify(sb).includes('P7'), 'their name is nowhere in the scoreboard');
    assert.ok(!JSON.stringify(sb).includes(ids[6]), 'no account IDs');
  });

  await test('Career is unchanged: your own side still says Your team / You', async () => {
    const own = Object.assign({}, client, { puuid: ids[0] });
    const sb = await new MatchBrowser({ client: own, assets: null, delayMs: 0 }).detail('m2');
    assert.deepEqual(sb.teams.map((t) => t.title), ['Your team', 'Enemy team']);
    assert.equal(sb.teams[0].players.filter((r) => r.isSelf).length, 1);
    assert.ok(sb.teams.flatMap((t) => t.players).every((r) => !r.focus));
  });

  await test('StatsLoader.playerOf: the player whose whole recent list the window showed', async () => {
    const sl = new StatsLoader({ client, assets: null, delayMs: 0 });
    sl.byPlayer.set('competitive|' + ids[6], { status: 'ready', matchIds: ['m2', 'm3', 'm4'], view: null });
    sl.byPlayer.set('competitive|' + ids[7], { status: 'ready', matchIds: ['m2', 'm5'], view: null });
    sl.byPlayer.set('competitive|' + ids[8], { status: 'loading', matchIds: ['m2', 'm3', 'm4'], view: null });
    sl.matches.set('m2', { players: { [ids[6]]: {}, [ids[7]]: {} } });
    assert.deepEqual(sl.playerOf('m2', ['m2', 'm3', 'm4'], ME), { id: ids[6], withYou: false });
    assert.deepEqual(sl.playerOf('m2', ['m2', 'm5'], ME), { id: ids[7], withYou: false });
    assert.deepEqual(sl.playerOf('m2', ['m2', 'm5'], ids[6].toUpperCase()), { id: ids[7], withYou: true }, 'you played it too');
    assert.equal(sl.playerOf('m2', ['m2'], ME), null, 'two players share that game: not sure whose list it is');
    assert.equal(sl.playerOf('m9', [], ME), null);
  });

  if (failed) {
    console.error('\nlive scoreboard tests FAILED');
    process.exitCode = 1;
  } else console.log('\nlive scoreboard tests passed');
})();
