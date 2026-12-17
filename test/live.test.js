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
