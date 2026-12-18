// Career scoreboards name players whose match data has no Riot ID, from Riot's name service.
const assert = require('assert');
const { MatchBrowser } = require('../src/riot/matches.js');

const ME = 'aaaaaaaa-0000-0000-0000-000000000001';
const ids = Array.from({ length: 10 }, (_, i) => `aaaaaaaa-0000-0000-0000-0000000000${String(i + 1).padStart(2, '0')}`);
const raw = {
  matchInfo: { matchId: 'm1', mapId: '/Game/Maps/Ascent/Ascent', gameMode: 'x', queueID: 'competitive', gameStartMillis: 1, gameLengthMillis: 1 },
  players: ids.map((s, i) => ({ subject: s, gameName: i < 2 ? 'Named' + i : '', tagLine: i < 2 ? 'NA1' : '', teamId: i < 5 ? 'Red' : 'Blue', partyId: 'p' + i, characterId: 'c', competitiveTier: 10, stats: { score: 100, roundsPlayed: 10, kills: 5, deaths: 5 } })),
  teams: [{ teamId: 'Red', won: true, roundsWon: 13 }, { teamId: 'Blue', won: false, roundsWon: 5 }],
  roundResults: [],
  kills: [],
};
const calls = [];
const client = {
  puuid: ME,
  async connect() {},
  async remote(kind, suffix, opts = {}) {
    calls.push([kind, suffix, opts.method || 'GET', opts.body]);
    if (suffix.startsWith('match-details')) return JSON.parse(JSON.stringify(raw));
    if (suffix === 'name-service/v2/players') return opts.body.filter((s) => s !== ids[9]).map((s) => ({ Subject: s, GameName: 'Svc' + s.slice(-2), TagLine: 'T' + s.slice(-2) }));
    throw new Error('unexpected ' + suffix);
  },
};

(async () => {
  const mb = new MatchBrowser({ client, assets: null, delayMs: 0 });
  const sb = await mb.detail('m1');
  const rows = [].concat(...Object.values(sb).filter(Array.isArray), ...(sb.teams || []).map((t) => t.players || []));
  const flat = JSON.stringify(sb);
  assert.ok(flat.includes('Named0') && flat.includes('Named1'), 'names from match data');
  for (let i = 2; i < 9; i++) assert.ok(flat.includes('Svc' + ids[i].slice(-2)), 'name from the name service for player ' + i);
  assert.ok(!flat.includes(ids[0]) && !flat.includes(ids[5]), 'no account IDs in the scoreboard');
  const svc = calls.filter((c) => c[1] === 'name-service/v2/players');
  assert.equal(svc.length, 1);
  assert.equal(svc[0][2], 'PUT');
  assert.deepEqual(svc[0][3], ids.slice(2));
  // Cached: opening it again asks for the one still-unnamed player only.
  await mb.detail('m1');
  const svc2 = calls.filter((c) => c[1] === 'name-service/v2/players');
  assert.deepEqual(svc2[1][3], [ids[9]]);
  console.log('ok career names: missing Riot IDs come from the name service, no IDs leak, cached');
})().catch((e) => {
  console.error('not ok', e);
  process.exit(1);
});
