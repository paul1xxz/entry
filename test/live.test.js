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
    MatchmakingData: { QueueID: 'unrated' },
    Members: [
      { Subject: 'id-b', CompetitiveTier: 12, IsOwner: true, PlayerIdentity: { AccountLevel: 40, HideAccountLevel: true } },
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
  const solo = await describeLobby(null, 'id-me', async () => new Map());
  assert.deepEqual(solo, { queue: null, queueing: false, members: [] });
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
  assert.ok(/pregame && dodgeOn\(\) && typeof api\.dodge === 'function' \? dodgeControl\(\)/.test(app));
  assert.ok(!/dodgeOn\(\)[^\n]*(hurm|deathmatch|competitive)/i.test(app), 'the button does not depend on the mode');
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
