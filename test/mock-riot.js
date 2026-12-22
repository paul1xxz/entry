'use strict';
// A pretend Riot Client + pretend Riot servers, for testing without the game.
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const zlib = require('node:zlib');

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P = Array.from({ length: 10 }, (_, i) => uuid(i + 1)); // players; P[0] is "you"
const AGENTS = Array.from({ length: 10 }, (_, i) => uuid(100 + i));
const AGENT_NAMES = ['Sova', 'Omen', 'Jett', 'Killjoy', 'Sage', 'Reyna', 'Cypher', 'Raze', 'Viper', 'Breach'];
const SKINS = Array.from({ length: 7 }, (_, i) => uuid(200 + i));
const SEASON = uuid(300);
const OLD_SEASON = uuid(302); // an act from before Ascendant existed
const MATCH = uuid(400);
const PARTY = uuid(500);
const PARTY_B = uuid(501);
const STRANGER = uuid(900);
const DAY = 86400e3;
const T0 = Date.now();
// Recent matches per player, newest first, with the name they had in each one.
function namesFor(id) {
  if (id === P[5]) return Array.from({ length: 40 }, (_, i) => (i < 9 ? ['Tessellate', 'T5'] : i < 22 ? ['oldname', 'T5'] : i < 30 ? ['oldest', 'X'] : ['ancient', 'A']));
  if (id === STRANGER) return Array.from({ length: 3 }, () => ['Stranger', 'zz']);
  return [];
}
const compMatch = (k) => `00000000-0000-4000-9000-${String(k).padStart(12, '0')}`;
const BAD_MATCH = '00000000-0000-4000-9000-999999999999';
const matchFor = (owner, i) => `00000000-0000-4000-${owner.slice(-4)}-${String(100000 + i).padStart(12, '0')}`;
const POD = 'aresriot.aws-rclusterprod-use1-1.na-gp-ashburn-1';
const VP = '85ad13f7-3d1b-5128-9eb2-7cd8ee0b5741';
const MAP_URL = '/Game/Maps/Ascent/Ascent';
const NAMES = ['PaperLantern', 'quietmango', 'Brackish', 'SecretAlly', 'ovenmitt', 'Tessellate', 'noodlearm', 'SecretEnemy', 'HalfPastSix', 'gravel'];

// P[1] is in your party and hides their name (you should still see it).
// P[3] (ally) and P[7] (enemy) hide their names from strangers.
const INCOGNITO = new Set([P[1], P[3], P[7]]);

// ----- past match details (match-details/v1/matches/{id}) -----
const UNRATED_MATCH = '00000000-0000-4000-9000-000000000100';
const DM_MATCH = '00000000-0000-4000-9000-000000000101';
// Your own match list with no queue filter, newest first.
const MY_ALL_MATCHES = [compMatch(0), UNRATED_MATCH, compMatch(1), DM_MATCH, compMatch(2), compMatch(3), compMatch(4), compMatch(5)];
const MATCH_START = { [UNRATED_MATCH]: T0 - 0.5 * DAY, [DM_MATCH]: T0 - 1.5 * DAY };
for (let k = 0; k < 6; k++) MATCH_START[compMatch(k)] = T0 - k * DAY;
const ACS = [200, 150, 260, 230, 120, 210, 180, 245, 140, 170]; // per player, the same in every team match
const FB = [0, 5, 2, 7, 0, 3, 9, 2, 6, 1, 0, 8, 5, 2, 4, 7, 0, 6, 3, 2]; // who drew first blood in round r (index into P)
const HOW = ['Eliminated', 'Bomb detonated', 'Eliminated', 'Bomb defused', 'Round timer expired'];
const BOMB = '/Game/GameModes/Bomb/BombGameMode.BombGameMode_C';
const DM_MODE = '/Game/GameModes/Deathmatch/DeathmatchGameMode.DeathmatchGameMode_C';
const SHARED_PARTY = uuid(520);
const soloParty = (i) => uuid(530 + i);

// Rounds for a team match: which team won each round.
function roundWinners(id, k) {
  if (id === UNRATED_MATCH) {
    // Red wins 13-11: Blue takes the even rounds up to 20, Red the rest.
    return Array.from({ length: 24 }, (_, r) => (r < 22 && r % 2 === 0 ? 'Blue' : 'Red'));
  }
  // Competitive 13-7: the winner (Blue when k is even) loses only these rounds.
  const winner = k % 2 === 0 ? 'Blue' : 'Red';
  const loser = winner === 'Blue' ? 'Red' : 'Blue';
  const lost = new Set([1, 4, 6, 9, 12, 15, 17]);
  return Array.from({ length: 20 }, (_, r) => (lost.has(r) ? loser : winner));
}

// One kill event, in the shape of the game's killSchema (only what we use).
const kill = (r, roundTime, killer, victim) => ({ gameTime: r * 100000 + roundTime, roundTime, killer, victim, finishingDamage: { damageType: 'Weapon' } });

function teamMatch(id, k) {
  const winners = roundWinners(id, k);
  const n = winners.length;
  const unrated = id === UNRATED_MATCH;
  const won = (team) => winners.filter((w) => w === team).length;
  // P[0] and P[1] queued together, except in the Unrated match where P[1] was solo.
  const partyOf = (i) => (i === 0 || (i === 1 && !unrated) ? SHARED_PARTY : soloParty(i));
  const roundResults = winners.map((w, r) => {
    const fb = FB[r % FB.length];
    const later = (fb + 9) % 10; // a later kill, listed before the first blood whenever later < fb
    return {
      roundNum: r,
      roundResult: HOW[r % HOW.length],
      roundCeremony: 'CeremonyDefault',
      winningTeam: w,
      playerStats: P.map((pid, i) => ({
        subject: pid,
        kills: [
          ...(i === later ? [kill(r, 40000, pid, P[(i + 5) % 10])] : []),
          ...(i === fb ? [kill(r, 12000 + r * 10, pid, P[(i + 5) % 10])] : []),
        ],
        // 100 damage a round; 5 headshots and 15 bodyshots in all
        damage: [{ receiver: P[(i + 5) % 10], damage: 100, headshots: r < 5 ? 1 : 0, bodyshots: r < 15 ? 1 : 0, legshots: 0 }],
        score: 0,
      })),
    };
  });
  return {
    matchInfo: { matchId: id, mapId: MAP_URL, gameLengthMillis: (30 + k) * 60e3, gameStartMillis: MATCH_START[id], provisioningFlowID: 'Matchmaking', isCompleted: true, completionState: 'Completed', gamePodId: POD, queueID: unrated ? 'unrated' : 'competitive', gameMode: BOMB, isRanked: !unrated },
    players: P.map((pid, i) => ({
      subject: pid,
      gameName: NAMES[i],
      tagLine: 'T' + i,
      teamId: i < 5 ? 'Blue' : 'Red',
      partyId: partyOf(i),
      characterId: AGENTS[i],
      competitiveTier: 10 + i,
      isObserver: false,
      stats: { score: ACS[i] * n, roundsPlayed: n, kills: 10 + i, deaths: 10, assists: 3 },
    })),
    teams: ['Blue', 'Red'].map((t) => ({ teamId: t, won: won(t) > n - won(t), roundsPlayed: n, roundsWon: won(t), numPoints: won(t) })),
    roundResults,
  };
}

// A free-for-all Deathmatch: every player is their own team; P[0] wins with the most kills.
function deathmatch(id) {
  const kills = P.map((_, i) => 40 - 3 * i);
  return {
    matchInfo: { matchId: id, mapId: MAP_URL, gameLengthMillis: 9 * 60e3, gameStartMillis: MATCH_START[id], provisioningFlowID: 'Matchmaking', isCompleted: true, queueID: 'deathmatch', gameMode: DM_MODE, isRanked: false },
    players: P.map((pid, i) => ({
      subject: pid,
      gameName: NAMES[i],
      tagLine: 'T' + i,
      teamId: pid,
      partyId: i < 2 ? SHARED_PARTY : soloParty(i),
      characterId: AGENTS[i],
      competitiveTier: 10 + i,
      isObserver: false,
      stats: { score: kills[i] * 100, roundsPlayed: 1, kills: kills[i], deaths: 20 + i, assists: 0 },
    })),
    teams: P.map((pid, i) => ({ teamId: pid, won: i === 0, roundsPlayed: 1, roundsWon: kills[i], numPoints: kills[i] })),
    roundResults: [],
  };
}

function matchDetails(id) {
  if (id === UNRATED_MATCH) return teamMatch(id, 0);
  if (id === DM_MATCH) return deathmatch(id);
  const k = Array.from({ length: 6 }, (_, j) => compMatch(j)).indexOf(id);
  return k < 0 ? null : teamMatch(id, k);
}

function identity(i) {
  return { Subject: P[i], PlayerCardID: uuid(600), PlayerTitleID: uuid(601), AccountLevel: 50 + i, PreferredLevelBorderID: uuid(602), Incognito: INCOGNITO.has(P[i]), HideAccountLevel: i === 3 };
}

async function start() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scoutboard-test-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem'), '-days', '1', '-subj', '/CN=127.0.0.1'], { stdio: 'ignore' });

  const state = {
    gameRunning: true, // a VALORANT session exists
    signedIn: true, // the Riot Client has a signed-in session (it hands out tokens with or without the game)
    holdStats: null, // a promise: match-history answers wait for it (keeps background stats "loading")
    phase: 'menus', // menus | pregame | ingame
    tokenGen: 1,
    storeV3: true,
    matchId: MATCH,
    account: null, // who the Riot Client is signed in as (null: P[0], "you"); Settings sync tests switch it
    prefs: {}, // the player-preferences store: account id -> base64(raw-deflate(JSON)) as Riot keeps it
    prefsDown: false, // the preferences server answers 503
    prefsReject: false, // the preferences server refuses writes (400)
    penalties: [], // restrictions/v3/penalties rows
    restrictedSeconds: 0, // the party's RestrictedSeconds (queue delay)
    leaderboard: {}, // account id -> leaderboard position (makes them Immortal 2)
    friends: [], // /chat/v4/friends rows
    friendRequests: [], // /chat/v4/friendrequests rows
    presences: null, // /chat/v4/presences rows instead of the default ones
    log: [], // { where, method, path, body }
  };
  const password = 'local-secret';
  const json = (res, code, body) => {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const read = (req) =>
    new Promise((resolve) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });

  // ----- local Riot Client -----
  const local = https.createServer({ key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) }, (req, res) => {
    state.log.push({ where: 'local', method: req.method, path: req.url });
    const want = 'Basic ' + Buffer.from('riot:' + password).toString('base64');
    if (req.headers.authorization !== want) return json(res, 401, {});
    if (req.url === '/product-session/v1/external-sessions') {
      const sessions = { a: { productId: 'riot_client', version: '1', launchConfiguration: { arguments: [] } } };
      if (state.gameRunning) {
        sessions.b = { productId: 'valorant', version: 'release-test', launchConfiguration: { arguments: ['-ares-deployment=na', `-subject=${P[0]}`] } };
      }
      return json(res, 200, sessions);
    }
    if (req.url === '/chat/v4/friends') return json(res, 200, { friends: state.friends });
    if (req.url === '/chat/v4/friendrequests') return json(res, 200, { requests: state.friendRequests });
    if (req.url === '/chat/v4/presences' && state.presences) return json(res, 200, { presences: state.presences });
    if (req.url === '/chat/v4/presences') {
      const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
      const me = () => enc(Object.assign({ isValid: true, partyPresenceData: { partyId: PARTY, partySize: 1, partyState: state.partyState || 'DEFAULT', partyVersion: state.partyVersion || 1 } }, state.loop ? { matchPresenceData: { sessionLoopState: state.loop } } : {}));
      const nested = (partyId) => enc({ isValid: true, partyPresenceData: { partyId, partySize: 1 }, playerPresenceData: { accountLevel: 1 } });
      const flat = (partyId) => enc({ isValid: true, partyId, partySize: 1 });
      return json(res, 200, { presences: [
        { puuid: P[0], product: 'valorant', private: me() },
        { puuid: P[1], product: 'valorant', private: nested(PARTY) },
        { puuid: P[2], product: 'valorant', private: nested(uuid(510)) },
        { puuid: P[3], product: 'valorant', private: 'not base64 json' },
        { puuid: P[4], product: 'league_of_legends', private: nested(PARTY_B) },
        { puuid: P[5], product: 'valorant', private: flat(PARTY_B) },
        { puuid: P[6], product: 'valorant', private: flat(PARTY_B) },
        { puuid: P[7], product: 'valorant', private: flat(uuid(511)) },
        { puuid: P[8], product: 'valorant', private: nested(PARTY_B) },
        { puuid: uuid(999), product: 'valorant', private: nested(PARTY_B) }, // a friend who is not in this match
      ] });
    }
    if (req.url === '/entitlements/v1/token') {
      if (!state.signedIn) return json(res, 404, {});
      return json(res, 200, { accessToken: 'access-' + state.tokenGen, token: 'entitle-' + state.tokenGen, subject: state.account || P[0], issuer: 'x', entitlements: [] });
    }
    json(res, 404, {});
  });

  // ----- Riot servers (pd, glz, shared) and the asset catalogue, on one port -----
  const remote = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const body = await read(req);
    const [, where, ...rest] = url.pathname.split('/');
    const p = rest.join('/');
    state.log.push({ where, method: req.method, path: p, body });

    if (where === 'assets') {
      if (p === 'v1/version') return json(res, 200, { data: { riotClientVersion: 'release-test-shipping' } });
      if (p === 'v1/agents') return json(res, 200, { data: AGENTS.map((id, i) => ({ uuid: id.toUpperCase(), displayName: AGENT_NAMES[i], displayIconSmall: null })) });
      if (p === 'v1/maps') return json(res, 200, { data: [{ mapUrl: MAP_URL, displayName: 'Ascent' }] });
      if (p === 'v1/weapons/skinlevels') return json(res, 200, { data: SKINS.map((id, i) => ({ uuid: id, displayName: 'Skin ' + i, displayIcon: null })) });
      return json(res, 404, {});
    }

    if (req.headers.authorization !== 'Bearer access-' + state.tokenGen || req.headers['x-riot-entitlements-jwt'] !== 'entitle-' + state.tokenGen) {
      return json(res, 401, { errorCode: 'BAD_CLAIMS' });
    }

    // ----- player preferences (Settings sync): the account is whoever the token belongs to -----
    if (where === 'prefs') {
      const who = state.account || P[0];
      if (state.prefsDown) return json(res, 503, {});
      if (state.prefsGarbage) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end('<html>not json</html>');
      }
      if (req.method === 'GET' && p === 'playerPref/v3/getPreference/Ares.PlayerSettings') {
        const data = state.prefs[who];
        if (data === undefined) return json(res, 404, { errorCode: 'RESOURCE_NOT_FOUND' });
        return json(res, 200, { type: 'Ares.PlayerSettings', data, modified: 1700000000000 });
      }
      if (req.method === 'PUT' && p === 'playerPref/v3/savePreference') {
        if (state.prefsReject) return json(res, 400, { errorCode: 'BAD_REQUEST' });
        let b;
        try {
          b = JSON.parse(body);
          JSON.parse(zlib.inflateRawSync(Buffer.from(b.data, 'base64')).toString('utf8'));
        } catch {
          return json(res, 400, { errorCode: 'BAD_REQUEST' });
        }
        if (b.type !== 'Ares.PlayerSettings') return json(res, 400, { errorCode: 'BAD_TYPE' });
        state.prefs[who] = b.data;
        state.prefsWrites = (state.prefsWrites || 0) + 1;
        return json(res, 200, { type: 'Ares.PlayerSettings', data: b.data, modified: Date.now() });
      }
      return json(res, 404, {});
    }

    if (where === 'shared' && p === 'content-service/v3/content') {
      return json(res, 200, { Seasons: [
        { ID: OLD_SEASON, Type: 'act', IsActive: false, StartTime: '2021-11-02T00:00:00Z', EndTime: '2022-01-11T00:00:00Z' },
        { ID: uuid(301), Type: 'episode', IsActive: true, StartTime: '2026-06-01T00:00:00Z', EndTime: '2027-01-01T00:00:00Z' },
        { ID: SEASON, Type: 'act', IsActive: true, StartTime: '2026-11-01T00:00:00Z', EndTime: '2027-01-01T00:00:00Z' },
      ] });
    }

    if (where === 'pd') {
      if (p === 'name-service/v2/players' && req.method === 'PUT') {
        const ids = JSON.parse(body);
        return json(res, 200, ids.map((id) => ({ Subject: id, GameName: NAMES[P.indexOf(id)], TagLine: 'T' + P.indexOf(id), DisplayName: '' })));
      }
      let m = p.match(/^mmr\/v1\/players\/([^/]+)$/);
      if (m) {
        const i = P.indexOf(m[1]);
        const seasons = { [SEASON]: { CompetitiveTier: 12 + (i % 4), RankedRating: 10 + i, NumberOfWins: 10 + i, NumberOfWinsWithPlacements: 10 + i, NumberOfGames: 20 + i, WinsByTier: { 13: 4, 16: 1 } } };
        // P[2] once reached old-numbering tier 22 (Immortal 2), which is tier 25 today
        if (i === 2) seasons[OLD_SEASON] = { CompetitiveTier: 0, RankedRating: 0, NumberOfWins: 3, NumberOfGames: 9, WinsByTier: { 20: 2, 22: 1 } };
        if (i === 9) seasons[SEASON].WinsByTier = null;
        seasons[SEASON].LeaderboardRank = 0;
        if (state.leaderboard[m[1]]) Object.assign(seasons[SEASON], { CompetitiveTier: 25, RankedRating: 187, LeaderboardRank: state.leaderboard[m[1]] });
        return json(res, 200, { QueueSkills: { competitive: { SeasonalInfoBySeasonID: seasons } }, LatestCompetitiveUpdate: { SeasonID: SEASON } });
      }
      const cu = p.match(/^mmr\/v1\/players\/([^/]+)\/competitiveupdates$/);
      if (cu && cu[1] === P[5]) {
        const start = Number(url.searchParams.get('startIndex') || 0);
        const end = Math.min(Number(url.searchParams.get('endIndex') || 10), start + 20);
        const list = namesFor(P[5]);
        return json(res, 200, { Matches: list.slice(start, end).map((_, k) => ({ MatchID: matchFor(P[5], start + k), MapID: MAP_URL, SeasonID: SEASON, MatchStartTime: T0 - (start + k) * DAY, RankedRatingEarned: 10 + start + k })) });
      }
      if (/^mmr\/v1\/players\/[^/]+\/competitiveupdates$/.test(p)) {
        return json(res, 200, { Matches: [
          { MatchID: compMatch(0), MapID: MAP_URL, SeasonID: SEASON, MatchStartTime: Date.now() - 1000, TierAfterUpdate: 14, TierBeforeUpdate: 14, RankedRatingAfterUpdate: 47, RankedRatingBeforeUpdate: 29, RankedRatingEarned: 18, AFKPenalty: 0 },
          { MatchID: compMatch(1), MapID: '/Game/Maps/Unknown/Mystery', SeasonID: SEASON, MatchStartTime: Date.now() - 7200e3, TierAfterUpdate: 14, TierBeforeUpdate: 14, RankedRatingAfterUpdate: 29, RankedRatingBeforeUpdate: 43, RankedRatingEarned: -14, AFKPenalty: 0 },
        ] });
      }
      // Recent competitive games: the same 6 matches for everyone, except P[9] (none) and P[8] (one unreadable).
      // Without a queue filter, your own list also has an Unrated match and a Deathmatch in between.
      let h = p.match(/^match-history\/v1\/history\/([^/]+)$/);
      if (h) {
        if (state.holdStats) await state.holdStats;
        const who = P.indexOf(h[1]);
        const start = Number(url.searchParams.get('startIndex') || 0);
        const end = Number(url.searchParams.get('endIndex') || 20);
        const queue = url.searchParams.get('queue');
        let ids = who === 9 ? [] : Array.from({ length: 6 }, (_, k) => compMatch(k));
        if (who === 8) ids = [BAD_MATCH].concat(ids.slice(0, 4));
        if (who === 0 && !queue) ids = MY_ALL_MATCHES;
        const startOf = (id, n) => (MATCH_START[id] !== undefined ? MATCH_START[id] : T0 - n * DAY);
        return json(res, 200, { Subject: h[1], BeginIndex: start, EndIndex: end, Total: ids.length, History: ids.slice(start, end).map((id, k) => ({ MatchID: id, GameStartTime: startOf(id, start + k), QueueID: queue || 'competitive' })) });
      }
      h = p.match(/^match-details\/v1\/matches\/([^/]+)$/);
      if (h) {
        state.detailCalls = (state.detailCalls || 0) + 1;
        const m = matchDetails(h[1]);
        return m ? json(res, 200, m) : json(res, 404, {});
      }
      if (/^account-xp\/v1\/players\//.test(p)) return json(res, 200, { Progress: { Level: 142, XP: 1 } });
      if (p === 'restrictions/v3/penalties' && req.method === 'GET') return json(res, 200, { Subject: state.account || P[0], Penalties: state.penalties, Version: 3 });
      const store = {
        SkinsPanelLayout: {
          SingleItemOffers: SKINS.slice(0, 4),
          SingleItemStoreOffers: SKINS.slice(0, 4).map((id, i) => ({ OfferID: id, IsDirectPurchase: true, Cost: { [VP]: 875 + i * 400 }, Rewards: [{ ItemTypeID: 'x', ItemID: id, Quantity: 1 }] })),
          SingleItemOffersRemainingDurationInSeconds: 3600,
        },
        BonusStore: {
          BonusStoreOffers: SKINS.slice(4).map((id) => ({ BonusOfferID: uuid(800), Offer: { OfferID: id, Cost: { [VP]: 1775 }, Rewards: [{ ItemTypeID: 'x', ItemID: id, Quantity: 1 }] }, DiscountPercent: 36, DiscountCosts: { [VP]: 1136 }, IsSeen: true })),
          BonusStoreRemainingDurationInSeconds: 86400,
        },
      };
      if (/^store\/v3\/storefront\//.test(p) && req.method === 'POST') return state.storeV3 ? json(res, 200, store) : json(res, 404, {});
      if (/^store\/v2\/storefront\//.test(p) && req.method === 'GET') return json(res, 200, store);
    }

    if (where === 'glz') {
      // Dodge: only the match you are in, only during agent select.
      if (req.method === 'POST' && p === `pregame/v1/matches/${state.matchId}/quit`) {
        if (state.phase !== 'pregame') return json(res, 404, { errorCode: 'RESOURCE_NOT_FOUND' });
        state.phase = 'menus';
        state.dodged = (state.dodged || 0) + 1;
        res.writeHead(204);
        return res.end();
      }
      if (/^pregame\/v1\/players\//.test(p)) return state.phase === 'pregame' ? json(res, 200, { Subject: P[0], MatchID: state.matchId, Version: 1 }) : json(res, 404, { errorCode: 'RESOURCE_NOT_FOUND' });
      if (/^core-game\/v1\/players\//.test(p)) return state.phase === 'ingame' ? json(res, 200, { Subject: P[0], MatchID: state.matchId, Version: 1 }) : json(res, 404, { errorCode: 'RESOURCE_NOT_FOUND' });
      if (p === `pregame/v1/matches/${state.matchId}`) {
        const states = ['locked', 'locked', 'selected', 'locked', ''];
        return json(res, 200, {
          ID: MATCH,
          AllyTeam: { TeamID: 'Blue', Players: [0, 1, 2, 3, 4].map((i) => ({ Subject: P[i], CharacterID: states[i] ? AGENTS[i] : '', CharacterSelectionState: states[i], CompetitiveTier: 0, PlayerIdentity: identity(i) })) },
          EnemyTeam: null,
          MapID: MAP_URL,
          GamePodID: POD,
          Mode: '/Game/GameModes/Bomb/BombGameMode.BombGameMode_C',
          QueueID: 'competitive',
        });
      }
      if (p === `core-game/v1/matches/${state.matchId}`) {
        return json(res, 200, {
          MatchID: state.matchId,
          MapID: MAP_URL,
          GamePodID: POD,
          ModeID: '/Game/GameModes/Bomb/BombGameMode.BombGameMode_C',
          Players: P.map((id, i) => ({ Subject: id, TeamID: i < 5 ? 'Blue' : 'Red', CharacterID: AGENTS[i], PlayerIdentity: identity(i), IsCoach: false })),
        });
      }
      if (/^parties\/v1\/players\//.test(p)) return json(res, 200, { Subject: P[0], CurrentPartyID: PARTY });
      if (p === `parties/v1/parties/${PARTY}`) return json(res, 200, { ID: PARTY, State: state.partyState || undefined, Members: [{ Subject: P[0] }, { Subject: P[1] }], RestrictedSeconds: state.restrictedSeconds, EligibleQueues: ['competitive', 'unrated'], QueueIneligibilities: [] });
    }
    json(res, 404, { errorCode: 'RESOURCE_NOT_FOUND' });
  });

  await new Promise((r) => local.listen(0, '127.0.0.1', r));
  await new Promise((r) => remote.listen(0, '127.0.0.1', r));
  const lockfilePath = path.join(dir, 'lockfile');
  const remoteBase = `http://127.0.0.1:${remote.address().port}`;

  return {
    state,
    lockfilePath,
    writeLockfile: () => fs.writeFileSync(lockfilePath, `Riot Client:1234:${local.address().port}:${password}:https`),
    removeLockfile: () => fs.rmSync(lockfilePath, { force: true }),
    urls: { pd: remoteBase + '/pd', glz: remoteBase + '/glz', shared: remoteBase + '/shared', prefs: remoteBase + '/prefs' },
    prefsUrl: remoteBase + '/prefs',
    assetsUrl: remoteBase + '/assets',
    /** Store settings for an account the way Riot keeps them. */
    setPrefs: (account, obj) => {
      state.prefs[account] = zlib.deflateRawSync(Buffer.from(JSON.stringify(obj))).toString('base64');
    },
    getPrefs: (account) => (state.prefs[account] === undefined ? undefined : JSON.parse(zlib.inflateRawSync(Buffer.from(state.prefs[account], 'base64')).toString('utf8'))),
    T0,
    DAY,
    ids: { P, MATCH, STRANGER, hidden: [P[3], P[7]], compMatch, unrated: UNRATED_MATCH, dm: DM_MATCH, myMatches: MY_ALL_MATCHES, parties: [SHARED_PARTY, ...P.map((_, i) => soloParty(i))] },
    agentNames: AGENT_NAMES,
    matchDetails,
    pod: POD,
    acs: ACS,
    firstBloods: FB,
    close: () => {
      local.close();
      remote.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

module.exports = { start };
