'use strict';
// node test/live.test.js — Live match: lobby, lock-in countdown, Game mode (0.7.0)
const assert = require('node:assert/strict');
const { Service, describeLobby, lockEndsAt, queueName } = require('../src/riot/service');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('queue names as the game shows them', () => {
  assert.equal(queueName('competitive'), 'Competitive');
  assert.equal(queueName('SWIFTPLAY'), 'Swiftplay');
  assert.equal(queueName('hurm'), 'Team Deathmatch');
  assert.equal(queueName(''), null);
});

test('lobby: queue, party members with names, levels and ranks; no ids', async () => {
  const party = {
    State: 'MATCHMAKING',
    QueueEntryTime: '2026-12-21T09:12:33.123456789Z',
    MatchmakingData: { QueueID: 'unrated', PreferredGamePods: ['aresriot.aws-rclusterprod-use1-1.na-gp-ashburn-1', 'aresriot.aws-rclusterprod-dfw1-1.na-gp-dallas-1', 'aresriot.aws-rclusterprod-use1-1.na-gp-ashburn-2'] },
    Members: [
      { Subject: 'id-b', CompetitiveTier: 12, IsOwner: true, PlayerIdentity: { AccountLevel: 40, HideAccountLevel: true, PlayerCardID: '1711D20D-4b1c-c64a-14be-d4ae58a457c6' } },
      { Subject: 'id-me', CompetitiveTier: 0, PlayerIdentity: { AccountLevel: 120 } },
    ],
  };
  const lobby = await describeLobby(party, 'id-me', async () => new Map([['id-b', { name: 'Bee', tag: 'b1' }]]));
  assert.equal(lobby.queue, 'Unrated');
  assert.equal(lobby.queueing, true);
  assert.deepEqual(lobby.members.map((m) => [m.name, m.tag, m.level, m.rank, m.isSelf, m.owner]), [
    ['You', '', 120, null, true, false],
    ['Bee', 'b1', null, { tier: 12 }, false, true],
  ]);
  assert.ok(!JSON.stringify(lobby).includes('id-'));
  assert.equal(lobby.queueSince, Date.UTC(2026, 11, 21, 9, 12, 33), 'queue start from Riot\'s UTC time');
  assert.deepEqual(lobby.servers, ['US East (N. Virginia)', 'US Central (Texas)'], 'server names, no duplicates');
  assert.equal(lobby.members[1].card, 'https://media.valorant-api.com/playercards/1711d20d-4b1c-c64a-14be-d4ae58a457c6/smallart.png');
  assert.equal(lobby.members[0].card, null);
  const solo = await describeLobby(null, 'id-me', async () => new Map());
  assert.deepEqual(solo, { queue: null, queueing: false, members: [], queueSince: null, servers: [] });
  const custom = await describeLobby({ State: 'CUSTOM_GAME_SETUP', CustomGameData: {}, Members: [] }, 'x', async () => new Map());
  assert.equal(custom.queue, 'Custom game');
});

test('lock-in countdown from PhaseTimeRemainingNS, steady between reads', () => {
  const now = 1_700_000_000_000;
  const at = lockEndsAt({ PregameState: 'character_select_active', PhaseTimeRemainingNS: 75e9 }, now, null);
  assert.equal(at, now + 75000);
  assert.equal(lockEndsAt({ PregameState: 'character_select_active', PhaseTimeRemainingNS: 70.4e9 }, now + 5000, at), at, 'kept when within 2 s');
  assert.notEqual(lockEndsAt({ PhaseTimeRemainingNS: 30e9 }, now, at), at, 'moved when the phase changes');
  assert.equal(lockEndsAt({ PregameState: 'provisioned', PhaseTimeRemainingNS: 5e9 }, now, null), null);
  assert.equal(lockEndsAt({ PregameState: 'character_select_active', PhaseTimeRemainingNS: 0 }, now, null), null);
  assert.equal(lockEndsAt(null, now, null), null);
});

test('Game mode holds background reads only in agent select or a match, and only when on', () => {
  const s = Object.create(Service.prototype);
  s.lastPhase = 'menus';
  assert.equal(s.gameModeHolds(), false);
  s.lastPhase = 'ingame';
  assert.equal(s.gameModeHolds(), true, 'on by default');
  s.lastPhase = 'pregame';
  assert.equal(s.gameModeHolds(), true);
  s.setGameMode(false);
  assert.equal(s.gameModeHolds(), false);
  s.setGameMode(true);
  assert.equal(s.gameModeHolds(), true);
});

// ---- 1.2.1: stats from games of the match's mode; Dodge in every mode's agent select ----
const { StatsLoader, statsMode, statsQueue } = require('../src/riot/stats');
const fakeAssets = { agent: () => ({ name: 'Jett', icon: null }), map: () => ({ name: 'Ascent' }) };
const matchFor = (id, queueID, players) => ({
  matchInfo: { matchId: id, mapId: '/Game/Maps/Ascent/Ascent', gameStartMillis: 1, queueID },
  players: players.map(([subject, k, d, rounds, score, teamId]) => ({ subject, teamId, characterId: 'a', stats: { kills: k, deaths: d, roundsPlayed: rounds, score } })),
  teams: [{ teamId: 'Red', won: true }, { teamId: 'Blue', won: false }],
  roundResults: [],
});

test('stats mode per queue: round modes get everything, DM/TDM only what makes sense', () => {
  assert.deepEqual(statsMode('competitive'), { queue: 'competitive', label: 'Competitive', fields: ['kd', 'acs', 'adr', 'hs', 'win'], games: 10 });
  assert.deepEqual(statsMode('HURM'), { queue: 'hurm', label: 'Team Deathmatch', fields: ['kd', 'hs', 'kpg', 'win'], games: 10 });
  assert.deepEqual(statsMode('deathmatch').fields, ['kd', 'hs', 'kpg']); // no win rate, no ACS/ADR in a free-for-all
  assert.deepEqual([statsMode('ggteam').label, statsMode('swiftplay').label, statsMode('spikerush').label, statsMode('unrated').label], ['Escalation', 'Swiftplay', 'Spike Rush', 'Unrated']);
  assert.equal(statsMode('unrated').fields.includes('acs'), true);
  // custom games and unknown queues use Competitive; nothing odd ever reaches a URL
  for (const q of ['custom', '', null, undefined, '../x', 'competitive&x=1']) assert.equal(statsQueue(q), 'competitive', String(q));
});

test("live stats are read from the match's queue and labelled with it", async () => {
  const urls = [];
  const client = {
    remote: async (kind, suffix) => {
      urls.push(suffix);
      if (suffix.startsWith('match-history/')) {
        const q = new URL('http://x/' + suffix).searchParams.get('queue');
        return { History: [{ MatchID: q + '-1' }, { MatchID: q + '-2' }] };
      }
      const id = suffix.split('/').pop();
      return matchFor(id, id.split('-')[0], [['p1', 20, 10, 1, 0, 'Red'], ['p2', 5, 10, 1, 0, 'Blue']]);
    },
  };
  const loader = new StatsLoader({ client, assets: fakeAssets, delayMs: 0 });
  loader.want(['p1'], 'hurm');
  loader.want(['p1']); // competitive, kept apart
  for (let i = 0; i < 100 && !loader.idle(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(urls.includes('match-history/v1/history/p1?startIndex=0&endIndex=10&queue=hurm'));
  assert.ok(urls.includes('match-history/v1/history/p1?startIndex=0&endIndex=10&queue=competitive'));
  const tdm = loader.get('p1', 'hurm');
  assert.deepEqual([tdm.status, tdm.games, tdm.mode, tdm.queue, tdm.kd, tdm.kpg, tdm.wins], ['ready', 2, 'Team Deathmatch', 'hurm', 2, 20, 2]);
  assert.deepEqual(tdm.fields, ['kd', 'hs', 'kpg', 'win']);
  assert.deepEqual(tdm.recent.map((g) => g.id), ['hurm-1', 'hurm-2']);
  assert.equal(tdm.recent[0].kills, 20);
  assert.equal(loader.get('p1').mode, 'Competitive');
  assert.deepEqual(loader.get('p1').recent.map((g) => g.id), ['competitive-1', 'competitive-2']);
  assert.equal(loader.done('p1', 'deathmatch'), false, 'not asked for in Deathmatch');
  assert.equal(loader.matchesFor('p1').length, 2, 'the competitive list stays as before');
});

const liveClient = (queue, calls) => ({
  remote: async (kind, suffix, opts) => {
    calls.push([kind, suffix, opts && opts.method]);
    if (suffix === 'pregame/v1/players/me') return { MatchID: 'm-' + queue };
    if (suffix === 'pregame/v1/matches/m-' + queue) {
      return { ID: 'm-' + queue, MapID: '/Game/Maps/Ascent/Ascent', Mode: '/Game/GameModes/HURM/HURMGameMode.HURMGameMode_C', QueueID: queue, PregameState: 'character_select_active', AllyTeam: { TeamID: 'Red', Players: [{ Subject: 'me', CharacterID: '', CharacterSelectionState: '', PlayerIdentity: {} }] } };
    }
    return null;
  },
  local: async () => ({ presences: [] }),
  dodge: async (id) => calls.push(['dodge', id]),
});

test('agent select of any mode with one (Team Deathmatch too) is a pregame the Dodge button shows in, and dodging it works', async () => {
  for (const queue of ['hurm', 'competitive', 'unrated', 'swiftplay', 'spikerush', 'ggteam']) {
    const calls = [];
    const s = new Service({ client: liveClient(queue, calls), assets: fakeAssets, statsDelayMs: 0 });
    s.selfId = 'me';
    const live = await s.pregame('m-' + queue);
    assert.equal(live.phase, 'pregame', queue);
    assert.equal(live.statsMode.queue, queue);
    assert.equal(await s.dodge(), true);
    assert.ok(calls.some((c) => c[0] === 'dodge' && c[1] === 'm-' + queue), queue + ' dodged');
    s.stats.reset();
  }
  // The window shows the button for every pregame when the setting is on, whatever the mode,
  // and nothing outside agent select (Deathmatch has no agent select, so no button).
  const app = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', 'ui', 'app.js'), 'utf8');
  assert.ok(/const canDodge = pregame && typeof api\.dodge === 'function';/.test(app) && /canDodge && dodgeOn\(\) \? dodgeControl\(\)/.test(app));
  assert.ok(!/dodgeOn\(\)[^\n]*(hurm|deathmatch|competitive)/i.test(app), 'the button does not depend on the mode');
});

test('Last 10: real results win over the RR sign, a game without RR yet is there, order is by time', () => {
  const { formGames, formOf } = require('../src/riot/service');
  // Riot's list, deliberately out of order, with a row that isn't a game
  const g = formGames({ Matches: [{ MatchID: 'b', MapID: '/m', MatchStartTime: 200, RankedRatingEarned: 0 }, { MatchID: 'c', MapID: '/m', MatchStartTime: 300, RankedRatingEarned: 21 }, { MatchID: 'x', MapID: '', MatchStartTime: 250, RankedRatingEarned: -3 }, { MatchID: 'a', MapID: '/m', MatchStartTime: 100, RankedRatingEarned: -15 }] });
  assert.deepEqual(g.map((x) => x.id), ['a', 'b', 'c']);
  assert.deepEqual(formOf(g, []), { form: [-15, 0, 21], formRes: ['l', 'd', 'w'] });
  const played = [{ id: 'e', at: 500, won: false }, { id: 'd', at: 400, won: false }, { id: 'b', at: 200, won: false }, { id: 'old', at: 50, won: true }];
  assert.deepEqual(formOf(g, played), { form: [-15, 0, 21, 0, 0], formRes: ['l', 'l', 'w', 'l', 'l'] }, 'your last two losses show');
  assert.deepEqual(formOf(g, [{ id: 'b', at: 200, won: false, draw: true }]).formRes, ['l', 'd', 'w']);
  assert.deepEqual(formOf(undefined, undefined), { form: [], formRes: [] });
});

test('stats are read again in a new match, keeping the old numbers until the new ones are in', async () => {
  const { StatsLoader } = require('../src/riot/stats');
  let history = ['m1'];
  let reads = 0;
  const seen = [];
  const client = {
    remote: async (_k, p) => {
      if (p.includes('match-history')) { reads++; return { History: history.map((MatchID) => ({ MatchID })) }; }
      seen.push(p);
      const won = p.endsWith('m1');
      return { matchInfo: { mapId: '/m', gameStartMillis: won ? 1 : 2 }, teams: [{ teamId: 'Blue', won }, { teamId: 'Red', won: !won }], players: [{ subject: 'p', teamId: 'Blue', stats: { kills: won ? 20 : 5, deaths: 10, score: 1, roundsPlayed: 1 } }] };
    },
  };
  const s = new StatsLoader({ client, assets: { agent: () => null, map: () => null }, delayMs: 0 });
  const settled = async () => { while (!s.idle()) await new Promise((r) => setTimeout(r, 5)); };
  s.want(['p'], 'competitive', 'game1');
  await settled();
  s.want(['p'], 'competitive', 'game1');
  assert.equal(reads, 1, 'once per match');
  assert.equal(s.get('p').kd, 2);
  history = ['m2', 'm1'];
  s.want(['p'], 'competitive', 'game2');
  assert.equal(s.get('p').kd, 2, 'old numbers meanwhile');
  await settled();
  assert.equal(s.get('p').kd, 1.25);
  assert.equal(seen.length, 2, 'only the new game was downloaded');
  assert.deepEqual(s.matchesFor('p').map((m) => m.won), [false, true]);
  // the rating list knows a newer game than the match list: it's added; an RR change that isn't a match isn't
  const { formOf } = require('../src/riot/service');
  const form = [{ id: 'm1', at: 1, rr: 20 }, { id: 'm2', at: 2, rr: -18 }, { id: 'm3', at: 3, rr: -19 }, { id: 'gone', at: 4, rr: -3 }];
  assert.deepEqual(formOf(form, s.matchesFor('p')).formRes, ['w', 'l', 'l', 'l']);
  const real = client.remote;
  client.remote = async (k, p) => (p.endsWith('gone') ? null : p.endsWith('m3') ? Object.assign(await real(k, 'x/m3'), { matchInfo: { mapId: '/m', gameStartMillis: 3 } }) : real(k, p));
  s.alsoPlayed('p', ['gone', 'm3']);
  await settled();
  assert.deepEqual(s.matchesFor('p').map((m) => m.id), ['m3', 'm2', 'm1'], 'the list shows the last game');
  assert.deepEqual(formOf(form, s.matchesFor('p'), s.notGames('p')), { form: [20, -18, -19], formRes: ['w', 'l', 'l'] });
  const n = reads;
  s.alsoPlayed('p', ['gone', 'm3']);
  assert.equal(reads, n, 'asked once');

  // Career: a ranked game that's only in Riot's rating list so far is on top; an RR change without a match isn't listed
  {
    const { MatchBrowser: MB } = require('../src/riot/matches');
    const b = Object.create(MB.prototype);
    b.call = async (p) => { if (b.fail) throw new Error('x'); assert.match(p, /competitiveupdates/); return { Matches: [{ MatchID: 'old', MatchStartTime: 5 }, { MatchID: 'n1', MatchStartTime: 20 }, { MatchID: 'n2', MatchStartTime: 30 }, { MatchID: 'h1', MatchStartTime: 10 }] }; };
    assert.deepEqual(await b.newerRanked('me', [{ MatchID: 'h1', GameStartTime: 10 }]), ['n2', 'n1']);
    b.fail = true;
    assert.deepEqual(await b.newerRanked('me', [{ MatchID: 'h1', GameStartTime: 10 }]), []);
  }
});

(async () => {
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log('ok ' + name);
    } catch (e) {
      console.error('FAILED ' + name + '\n' + (e && e.stack ? e.stack : e));
      process.exit(1);
    }
  }
  console.log('live tests passed');
})();
