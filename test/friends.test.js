'use strict';
// Friends: presence parsing and list building (src/riot/friends.js). Pure.
//   node test/friends.test.js
const assert = require('node:assert/strict');
const f = require('../src/riot/friends');
const fixture = require('./fixtures/sample-friends');

let passed = 0;
const ok = (name) => {
  passed++;
  console.log('ok ' + name);
};
const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const assets = { map: (url) => (url === '/Game/Maps/Ascent/Ascent' ? { name: 'Ascent' } : null) };
const modeLabel = (_m, q) => ({ competitive: 'Competitive', deathmatch: 'Deathmatch' })[q] || q || null;
const now = Date.UTC(2026, 11, 16, 12, 0, 0);
const opts = { assets, modeLabel, now };
const val = (priv, state = 'chat') => ({ product: 'valorant', state, private: enc(Object.assign({ isValid: true }, priv)) });

// presence layouts
let d = f.describePresence(val({ matchPresenceData: { sessionLoopState: 'INGAME', matchMap: '/Game/Maps/Ascent/Ascent', queueId: 'competitive' }, partyPresenceData: { partySize: 2, maxPartySize: 5, partyAccessibility: 'CLOSED', partyOwnerMatchScoreAllyTeam: 7, partyOwnerMatchScoreEnemyTeam: 5 }, playerPresenceData: { accountLevel: 212, competitiveTier: 13 } }), opts);
assert.deepEqual(d, { status: 'match', game: null, map: 'Ascent', mode: 'Competitive', score: { us: 7, them: 5 }, party: { size: 2, max: 5, open: false }, rank: { tier: 13, rr: null }, level: 212, queueSince: null });
d = f.describePresence(val({ sessionLoopState: 'INGAME', matchMap: '/Game/Maps/Ascent/Ascent', queueId: 'deathmatch', partyOwnerMatchScoreAllyTeam: 3, partyOwnerMatchScoreEnemyTeam: 9, partySize: 1 }), opts);
assert.deepEqual([d.status, d.mode, d.score], ['match', 'Deathmatch', null]);
assert.equal(f.describePresence(val({ sessionLoopState: 'PREGAME', matchMap: '/Game/Maps/Nowhere/X', queueId: 'competitive' }), opts).status, 'pregame');
ok('reads the nested and the flat presence layout: match, map, mode, score, party, rank tier, level');

d = f.describePresence(val({ sessionLoopState: 'MENUS', partyState: 'MATCHMAKING', queueId: 'competitive', queueEntryTime: '2026.12.16-11.58.00', partySize: 3, maxPartySize: 5, partyAccessibility: 'OPEN' }), opts);
assert.deepEqual([d.status, d.mode, d.queueSince, d.party], ['queue', 'Competitive', now - 120e3, { size: 3, max: 5, open: true }]);
assert.equal(f.parseQueueEntryTime('yesterday'), null);
assert.equal(f.parseQueueEntryTime('2026-12-21T10:00:44.12345678Z'), Date.UTC(2026, 11, 21, 10, 0, 44)); // what your party sends
assert.equal(f.parseQueueEntryTime('0001-01-01T00:00:00Z'), null);
assert.equal(f.describePresence(val({ sessionLoopState: 'MENUS', partyState: 'DEFAULT' }), opts).status, 'menus');
assert.equal(f.describePresence(val({ sessionLoopState: 'MENUS', isIdle: true }), opts).status, 'away');
assert.equal(f.describePresence(val({ sessionLoopState: 'MENUS' }, 'away'), opts).status, 'away');
assert.equal(f.describePresence(val({ sessionLoopState: 'MENUS', provisioningFlow: 'CustomGame' }), opts).mode, 'Custom game');
assert.deepEqual([f.describePresence({ product: 'league_of_legends', state: 'chat' }, opts).game, f.describePresence({ product: 'league_of_legends', state: 'chat', private: enc({ gameMode: 'TFT' }) }, opts).game], ['League of Legends', 'Teamfight Tactics']);
assert.equal(f.describePresence({ product: 'bacon', state: 'dnd' }, opts).status, 'other-game');
assert.equal(f.describePresence({ product: 'riot_client', state: 'mobile' }, opts).status, 'mobile');
ok('queue (with its start), menus, away, custom games, other Riot games and mobile');

for (const bad of [undefined, null, 5, '', 'not base64 json', enc([1]), enc('x'), 'A'.repeat(70000)]) assert.equal(f.decodePrivate(bad), null);
assert.equal(f.describePresence(null, opts), null);
assert.equal(f.describePresence({ product: 'valorant', state: 'chat', private: '%%%' }, opts).status, 'menus');
d = f.describePresence(val({ sessionLoopState: 7, partySize: 'many', maxPartySize: -1, competitiveTier: 999, accountLevel: {}, partyOwnerMatchScoreAllyTeam: 'x', queueId: [] }), opts);
assert.deepEqual([d.status, d.party, d.rank, d.level, d.score], ['menus', null, null, null, null]);
assert.equal(f.describePresence({ product: 'valorant', state: 'chat', private: enc({ isValid: false, sessionLoopState: 'INGAME' }) }, opts).status, 'menus');
ok('junk presences never throw and never invent values');

// the list
const friendsRaw = { friends: [
  { puuid: id(1), game_name: 'quietmango', game_tag: '0421', note: 'duo\u0000', last_online_ts: now - 3600e3 },
  { puuid: id(2).toUpperCase(), game_name: 'Old Kettle', game_tag: 'steam', last_online_ts: now - 5000 },
  { puuid: id(2), game_name: 'dupe', game_tag: 'x' },
  { puuid: id(3), game_name: '', game_tag: '' },
  { puuid: id(9), game_name: 'me', game_tag: 'me' },
  { puuid: 'not-an-id', game_name: 'x' }, null, 'x',
] };
const presRaw = { presences: [
  Object.assign({ puuid: id(1) }, { product: 'riot_client', state: 'chat' }),
  Object.assign({ puuid: id(1) }, val({ sessionLoopState: 'INGAME', matchMap: '/Game/Maps/Ascent/Ascent', queueId: 'competitive' })),
  { puuid: id(3), product: 'valorant', state: 'chat', game_name: 'FromPresence', game_tag: 'fp', private: enc({ isValid: true, sessionLoopState: 'MENUS' }) },
  { puuid: id(77), product: 'valorant', state: 'chat' }, // not a friend
] };
const rows = f.buildFriends(friendsRaw, presRaw, Object.assign({ selfId: id(9) }, opts));
// busiest first (in a match before the menus), then A–Z
assert.deepEqual(rows.map((r) => [r.name, r.tag, r.status]), [['quietmango', '0421', 'match'], ['FromPresence', 'fp', 'menus'], ['Old Kettle', 'steam', 'offline']]);
assert.deepEqual([rows[0].note, rows[0].lastOnlineAt, rows[2].lastOnlineAt], ['duo', null, now - 5000]);
assert.deepEqual(f.buildFriends(null, null), []);
assert.deepEqual(f.buildFriends({ friends: 'x' }, { presences: 4 }), []);
assert.deepEqual(f.countRequests({ requests: [{ subscription: 'pending_in' }, { subscription: 'pending_out' }, { subscription: 'pending_out' }, null, { subscription: 'both' }] }), { incoming: 1, outgoing: 2 });
assert.deepEqual(f.countRequests(null), { incoming: 0, outgoing: 0 });
ok('builds the list: best presence per friend, duplicates and yourself left out, offline friends keep "last online", request counts');

// when a status began
const since = new Map();
f.trackSince(since, rows, now);
assert.deepEqual(rows.map((r) => r.since), [null, null, null]); // first sight: unknown
const later = f.buildFriends(friendsRaw, { presences: [presRaw.presences[2]] }, Object.assign({ selfId: id(9) }, opts));
f.trackSince(since, later, now + 15e3);
assert.deepEqual(later.map((r) => [r.status, r.since]), [['menus', null], ['offline', null], ['offline', null]]);
const back = f.buildFriends(friendsRaw, presRaw, Object.assign({ selfId: id(9) }, opts));
f.trackSince(since, back, now + 30e3);
assert.equal(back.find((r) => r.status === 'match').since, now + 30e3); // went into a match between two reads
f.trackSince(since, [], now);
assert.equal(since.size, 0);
ok('tracks when each status began between reads and forgets removed friends');

// the fixture the page was built on uses the same statuses and row fields
const sample = fixture.list();
const keys = ['name', 'tag', 'status', 'game', 'map', 'mode', 'score', 'party', 'rank', 'level', 'since', 'lastOnlineAt', 'note'];
for (const fr of sample.friends) {
  assert.ok(f.STATUSES.includes(fr.status), fr.status);
  assert.match(fr.ref, /^[a-z0-9-]{1,40}$/);
  for (const k of keys) assert.ok(k in fr, k);
}
for (const k of keys) assert.ok(k in back[0], 'row has ' + k);
ok('rows have the fields and statuses the Friends page reads (test/fixtures/sample-friends.js)');

console.log(`\nfriends tests passed (${passed})`);
