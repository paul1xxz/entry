'use strict';
// Polls the Riot client and turns the raw answers into one plain "snapshot"
// object the window can draw. The snapshot never contains tokens or account IDs.

const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { RiotError } = require('./client');
const { StatsLoader, statsMode } = require('./stats');
const { serverName } = require('./servers');
const friendsLib = require('./friends');

const VP = '85ad13f7-3d1b-5128-9eb2-7cd8ee0b5741'; // VALORANT Points currency id
const { ITEM_TYPE, TIER_PRICE, parseWallet, parseAccessoryStore, offerPrices, ownedSkins, accountWorth } = require('./storeinfo');
const MIN = 60 * 1000;
const FORM_GAMES = 10; // rating changes shown per player
const PARTY_REFRESH_MS = 30 * 1000; // how often "who queued together" is re-read once a match has settled
// Agent select ended without a match: wait this long for the match to show up
// before calling it a dodge (the game can take a few seconds to load a match).
const END_CONFIRM_MS = 12 * 1000;
const LOST_CONFIRM_MS = 30 * 1000; // agent select, then nothing to read for this long: the game was closed
const AREA_RETRY_MS = 15 * 1000; // a page that failed is tried again after this, then twice as long each time
const PENALTY_CACHE_MS = 60 * 1000;
const QUEUE_DELAY_CACHE_MS = 15 * 1000;
const MAX_QUEUE_DELAY_MS = 24 * 60 * 60 * 1000;
const FRIEND_STATS_WAIT_MS = 8 * 1000;
const FRIENDS_CACHE_MS = 3 * 1000; // two page reads this close together share one set of local reads
const FRIEND_RANK_MS = 2 * 60 * 1000;
const FRIEND_REF_RE = /^[a-z0-9-]{1,40}$/;

// How long to wait between passes. Slower whenever there is less to see, so the
// app stays out of the game's way.
const DELAYS = {
  noClient: 10 * 1000, // Riot Client closed, or open but nothing to read yet
  clientOnly: 30 * 1000, // Riot Client open, game closed: only store and ranked history
  menus: 5 * 1000, // game open, waiting for a match to be found
  pregame: 5 * 1000, // agent select: picks change by the second
  pregameLoaded: 5 * 1000, // agent select with everything loaded (picks still change)
  match: 5 * 1000, // in a match, ranks and stats still loading
  matchLoaded: 10 * 1000, // in a match, every player's rank and stats are in
  watch: 1500, // your own presence, read from the Riot Client on this PC (no request to Riot)
  watchMatch: 4 * 1000, // … while you play
};

const QUEUES = {
  competitive: 'Competitive',
  unrated: 'Unrated',
  swiftplay: 'Swiftplay',
  spikerush: 'Spike Rush',
  deathmatch: 'Deathmatch',
  ggteam: 'Escalation',
  hurm: 'Team Deathmatch',
  onefa: 'Replication',
  premier: 'Premier',
  newmap: 'New Map',
  snowball: 'Snowball Fight',
  skirmish2v2: 'Skirmish 2v2',
  abilitydraftarena: 'Ability Draft Arena',
};

const LOBBY_MS = 5 * 1000; // the lobby's party read, at most this often
const LOBBY_QUIET_MS = 30 * 1000; // … while your own presence says the party hasn't changed
const RIOT_CHECK_MS = 30 * 1000; // ask Riot for the match at least this often, whatever the presence says
const PRESENCE_LAG_MS = 15 * 1000; // a presence that stays wrong this long isn't used any more
const LOOPS = { MENUS: 'menus', PREGAME: 'pregame', INGAME: 'ingame' };

/** A queue id from a party (MatchmakingData.QueueID) as the game names it. */
function queueName(queueId) {
  const q = String(queueId || '').toLowerCase();
  if (!q) return null;
  return QUEUES[q] || (q === 'custom' ? 'Custom game' : q.charAt(0).toUpperCase() + q.slice(1));
}

/**
 * The lobby from a party read: { queue, queueing, members: [{ name, tag, level, rank, isSelf, owner }] }.
 * namesFor(ids) resolves to a Map id → { name, tag }. Pure apart from that call.
 */
// A player card's small picture (shown beside names in the lobby).
const CARD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function cardUrl(id) {
  return typeof id === 'string' && CARD_ID.test(id) ? `https://media.valorant-api.com/playercards/${id.toLowerCase()}/smallart.png` : null;
}
// What the queue looks like: since when, and the servers it searches (names, not pod IDs).
function queueInfo(party) {
  const mm = (party && party.MatchmakingData) || {};
  const pods = Array.isArray(mm.PreferredGamePods) ? mm.PreferredGamePods : [];
  const servers = [...new Set(pods.map((p) => serverName(p)).filter(Boolean))].slice(0, 6);
  return { queueSince: party && party.State === 'MATCHMAKING' ? friendsLib.parseQueueEntryTime(party.QueueEntryTime) : null, servers };
}

async function describeLobby(party, selfId, namesFor) {
  const members = party && Array.isArray(party.Members) ? party.Members.filter((m) => m && typeof m.Subject === 'string').slice(0, 5) : [];
  const mm = party && party.MatchmakingData;
  const custom = party && party.CustomGameData && party.State === 'CUSTOM_GAME_SETUP';
  const out = {
    queue: custom ? 'Custom game' : queueName(mm && mm.QueueID),
    queueing: !!party && party.State === 'MATCHMAKING',
    members: [],
  };
  Object.assign(out, queueInfo(party));
  if (!members.length) return out;
  let names = new Map();
  try {
    names = (await namesFor(members.map((m) => m.Subject))) || new Map();
  } catch {
    names = new Map();
  }
  for (const m of members) {
    const ident = m.PlayerIdentity || {};
    const isSelf = m.Subject === selfId;
    const n = names.get(m.Subject);
    const tier = Number(m.CompetitiveTier);
    out.members.push({
      name: n && n.name ? n.name : isSelf ? 'You' : 'Party member',
      tag: n && n.tag ? n.tag : '',
      level: ident.HideAccountLevel && !isSelf ? null : Number.isFinite(Number(ident.AccountLevel)) && ident.AccountLevel != null ? Number(ident.AccountLevel) : null,
      rank: Number.isInteger(tier) && tier >= 3 ? { tier } : null,
      isSelf,
      owner: m.IsOwner === true,
      card: cardUrl(ident.PlayerCardID),
      ready: m.IsReady === true,
    });
  }
  out.members.sort((a, b) => (b.isSelf ? 1 : 0) - (a.isSelf ? 1 : 0));
  return out;
}

/** Riot's rating updates → the last ranked games, oldest first: [{ id, at, rr }]. Rows without a map aren't games. */
function formGames(r) {
  return ((r && r.Matches) || [])
    .filter((m) => m && m.MapID !== '')
    .map((m, i) => ({ id: m.MatchID || null, at: Number(m.MatchStartTime) || 0, rr: Number(m.RankedRatingEarned) || 0, i }))
    .sort((a, b) => a.at - b.at || b.i - a.i)
    .slice(-FORM_GAMES)
    .map(({ id, at, rr }) => ({ id, at, rr }));
}

/**
 * What Last 10 shows, oldest first: { form: RR per game, formRes: 'w' | 'l' | 'd' per game }.
 * The result comes from the match itself once it's loaded (`played`, StatsLoader.matchesFor),
 * otherwise from the sign of the RR. A finished game Riot has no RR for yet is added with 0 RR.
 */
function formOf(games, played, notGames) {
  const list = (games || []).filter((g) => !(notGames && notGames.has(g.id))).map((g) => Object.assign({}, g));
  const known = new Map(list.map((g) => [g.id, g]));
  const newest = list.length ? list[list.length - 1].at : 0;
  for (const m of played || []) {
    const res = m.won ? 'w' : m.draw ? 'd' : 'l';
    if (known.has(m.id)) known.get(m.id).res = res;
    else if (newest && m.at > newest) list.push({ id: m.id, at: m.at, rr: 0, res });
  }
  list.sort((a, b) => a.at - b.at); // a stable sort: games without a time keep their order
  const last = list.slice(-FORM_GAMES);
  return { form: last.map((g) => g.rr), formRes: last.map((g) => g.res || (g.rr > 0 ? 'w' : g.rr < 0 ? 'l' : 'd')) };
}

/**
 * When agent select ends (ms since 1970), from a pregame match's PhaseTimeRemainingNS while
 * agents are being picked; null otherwise. A known end for the same match is kept unless it
 * moved by more than 2 s, so the snapshot doesn't change on every read.
 */
function lockEndsAt(m, now, known) {
  if (!m || (m.PregameState && m.PregameState !== 'character_select_active')) return null;
  const ns = Number(m.PhaseTimeRemainingNS);
  if (!Number.isFinite(ns) || ns <= 0) return null;
  const at = Math.round((now + ns / 1e6) / 1000) * 1000;
  return known && Math.abs(known - at) <= 2000 ? known : at;
}

function modeLabel(modePath, queueId) {
  if (queueId && QUEUES[queueId]) return QUEUES[queueId];
  const p = String(modePath || '').toLowerCase();
  if (p.includes('quickbomb')) return 'Spike Rush';
  if (p.includes('swiftplay')) return 'Swiftplay';
  if (p.includes('hurm')) return 'Team Deathmatch';
  if (p.includes('deathmatch')) return 'Deathmatch';
  if (p.includes('gungame')) return 'Escalation';
  if (p.includes('oneforall')) return 'Replication';
  if (p.includes('shootingrange')) return 'The Range';
  if (p.includes('/bomb/')) return 'Standard';
  return queueId || 'Match';
}

/**
 * Highest rank reached in any act. Acts before Ascendant existed (mid 2022)
 * numbered Immortal and Radiant three steps lower, so those are shifted up.
 */
function peakFromMmr(mmr, oldSeasons) {
  const comp = mmr && mmr.QueueSkills && mmr.QueueSkills.competitive;
  const seasons = comp && comp.SeasonalInfoBySeasonID;
  if (!seasons) return 0;
  let peak = 0;
  for (const [id, s] of Object.entries(seasons)) {
    if (!s) continue;
    const tiers = [s.CompetitiveTier || 0].concat(Object.keys(s.WinsByTier || {}).map(Number)).filter(Number.isFinite);
    let t = Math.max(0, ...tiers);
    if (oldSeasons && oldSeasons.has(id) && t > 20) t += 3;
    if (t > peak) peak = t;
  }
  return Math.min(peak, 27);
}

function rankFromMmr(mmr, seasonId, oldSeasons) {
  if (!mmr) return null;
  const comp = mmr.QueueSkills && mmr.QueueSkills.competitive;
  const seasons = comp && comp.SeasonalInfoBySeasonID;
  const s = seasons && seasonId ? seasons[seasonId] : null;
  const peak = peakFromMmr(mmr, oldSeasons);
  if (!s) return { tier: 0, rr: 0, wins: 0, games: 0, peak };
  const tier = s.CompetitiveTier || 0;
  const out = {
    tier,
    rr: s.RankedRating || 0,
    wins: s.NumberOfWinsWithPlacements != null ? s.NumberOfWinsWithPlacements : s.NumberOfWins || 0,
    games: s.NumberOfGames || 0,
    peak: Math.max(peak, tier),
  };
  // Immortal and above: the leaderboard position this act (SeasonalInfoBySeasonID[].LeaderboardRank).
  // Only present when Riot gives one; 0 means not on the leaderboard.
  const lb = s.LeaderboardRank;
  if (tier >= IMMORTAL_1 && Number.isInteger(lb) && lb > 0 && lb < 1e6) out.leaderboard = lb;
  return out;
}

const IMMORTAL_1 = 24;
const ASCENDANT_ADDED = Date.parse('2022-06-23T00:00:00Z');

/** Run async jobs a few at a time. */
async function pool(items, size, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) {
      const item = items[i++];
      await fn(item);
    }
  });
  await Promise.all(workers);
}

/** sha256 of an account ID: a stable stand-in that is never the ID itself (same as settings-sync fingerprint()). */
function fingerprint(id) {
  return crypto.createHash('sha256').update(String(id)).digest('hex');
}

// What each penalty effect means, in the window's words. Effects not listed here
// (notifications, chat mutes the game shows by itself) are left out.
const EFFECTS = [
  ['QueueRestrictionEffect', 'queue', 'Queue restriction'],
  ['QueueDelayEffect', 'queue', 'Queue delay'],
  ['RankedRatingPenaltyEffect', 'rr', 'RR penalty'],
  ['RankedRRPenalizedEffect', 'rr', 'RR penalty'],
  ['PremierRestrictionEffect', 'other', 'Premier restriction'],
  ['GameBanEffect', 'other', 'Game ban'],
  ['RiotRestrictionEffect', 'other', 'Account restriction'],
  ['XPMultiplierEffect', 'other', 'Reduced XP'],
  ['WarningEffect', 'other', 'Warning'],
];
const RANKED_QUEUES = new Set(['competitive', 'premier']);

/** Expiry as ms, or null for "no date" (missing, unreadable, or Riot's year-1 placeholder). */
function parseExpiry(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value > 946684800000 ? value : null;
  if (typeof value !== 'string' || !value.trim()) return null;
  const t = Date.parse(value.trim().replace(/(\.\d{3})\d+/, '$1'));
  return Number.isFinite(t) && t > 946684800000 ? t : null; // after 2000
}

/**
 * Your active matchmaking penalties from restrictions/v3/penalties, in plain
 * words: [{ kind: 'queue'|'ranked'|'rr'|'other', endsAt|null, gamesLeft|null, text }].
 * One row per effect. Expired ones are dropped. Nothing else from the response
 * (IDs, match IDs, infraction details) is kept. Pure.
 */
function parsePenalties(raw, now = Date.now()) {
  const rows = raw && typeof raw === 'object' && Array.isArray(raw.Penalties) ? raw.Penalties : [];
  const out = [];
  for (const p of rows) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) continue;
    const endsAt = parseExpiry(p.Expiry);
    const games = Number(p.GamesRemaining);
    const gamesLeft = Number.isFinite(games) && games > 0 ? Math.floor(games) : null;
    if (gamesLeft === null && (endsAt === null || endsAt <= now)) continue; // over, or nothing to wait for
    const seen = new Set();
    for (const [field, kind0, text0] of EFFECTS) {
      const e = p[field];
      if (e === null || e === undefined || e === false) continue;
      let kind = kind0;
      let text = text0;
      if (field === 'QueueRestrictionEffect') {
        const ids = e && Array.isArray(e.QueueIDs) ? e.QueueIDs.filter((q) => typeof q === 'string').map((q) => q.toLowerCase()) : [];
        if (ids.length && ids.every((q) => RANKED_QUEUES.has(q))) {
          kind = 'ranked';
          text = 'Ranked restriction';
        }
      }
      if (seen.has(text)) continue;
      seen.add(text);
      out.push({ kind, endsAt: endsAt !== null && endsAt > now ? endsAt : null, gamesLeft, text });
    }
    if (!seen.size) out.push({ kind: 'other', endsAt: endsAt !== null && endsAt > now ? endsAt : null, gamesLeft, text: 'Penalty' });
  }
  out.sort((a, b) => (a.endsAt === null) - (b.endsAt === null) || (a.endsAt || 0) - (b.endsAt || 0));
  return out;
}

/**
 * Your own short matchmaking waits: the timed queue effects in
 * restrictions/v3/penalties, which carry a real end time. The party's
 * RestrictedSeconds isn't used: it's a fixed number that doesn't count down and
 * is there when you have no penalty at all. Returns
 * [{ queue: 'all'|'competitive', endsAt, text }], one row per queue at most,
 * only waits still running and no longer than a day (longer ones are bans, not
 * queue delays). Pure.
 */
function parseQueueDelays(penalties, now = Date.now()) {
  const best = new Map();
  const add = (queue, endsAt) => {
    if (!Number.isFinite(endsAt) || endsAt <= now || endsAt - now > MAX_QUEUE_DELAY_MS) return;
    if (!best.has(queue) || best.get(queue) < endsAt) best.set(queue, endsAt);
  };
  const rows = penalties && typeof penalties === 'object' && Array.isArray(penalties.Penalties) ? penalties.Penalties : [];
  for (const p of rows) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) continue;
    const endsAt = parseExpiry(p.Expiry);
    if (endsAt === null) continue;
    for (const field of ['QueueDelayEffect', 'QueueRestrictionEffect']) {
      const e = p[field];
      if (e === null || e === undefined || e === false) continue;
      const ids = e && Array.isArray(e.QueueIDs) ? e.QueueIDs.filter((q) => typeof q === 'string').map((q) => q.toLowerCase()) : [];
      if (!ids.length) add('all', endsAt);
      else if (ids.includes('competitive')) add(ids.every((q) => RANKED_QUEUES.has(q)) ? 'competitive' : 'all', endsAt);
      else if (!ids.every((q) => q === 'premier')) add('all', endsAt);
    }
  }
  const out = [];
  for (const queue of ['all', 'competitive']) {
    if (!best.has(queue)) continue;
    if (queue === 'competitive' && best.has('all') && best.get('all') >= best.get('competitive')) continue; // already covered
    out.push({ queue, endsAt: best.get(queue), text: queue === 'all' ? 'Queue delay · all queues' : 'Queue delay · Competitive' });
  }
  return out;
}

function blank(status, message, reason) {
  return {
    demo: false,
    status, // 'no-client' | 'no-game' | 'connected' | 'error'
    message: message || null,
    // Why there is no game, for 'no-game': 'no-valorant' (Riot Client open, VALORANT not
    // found), 'no-tokens' (VALORANT found, sign-in tokens unavailable), 'no-region'.
    reason: reason || null,
    errors: {}, // per page: { live, career, store } -> { code, message, retryAt }
    rateLimitedUntil: null, // Riot is limiting requests until then (ms since 1970)
    clientOnly: false, // true when running from the Riot Client without the game
    account: null,
    live: { phase: 'menus' },
    matches: null,
    store: null,
    updatedAt: Date.now(),
  };
}

class Service extends EventEmitter {
  /**
   * @param {object} opts
   * @param {import('./client').RiotClient} opts.client
   * @param {import('./assets').Assets} opts.assets
   * @param {object} [opts.delays] overrides for DELAYS (tests)
   */
  /**
   * @param {object} [opts.matchBrowser] the MatchBrowser (Friends page: a friend's matches, results of games together)
   * @param {(id: string) => string} [opts.friendRef] stable opaque ref for a friend's account ID
   *   (main.js keeps it across restarts); without it, refs last until Entry closes
   */
  constructor({ client, assets, delays = null, statsDelayMs, endConfirmMs = END_CONFIRM_MS, matchBrowser = null, friendRef = null }) {
    super();
    this.matchBrowser = matchBrowser;
    this.friendRef = typeof friendRef === 'function' ? friendRef : null;
    this.friendKey = crypto.randomBytes(16); // fallback refs: stable for this run only
    this.friendIds = new Map(); // account ID -> row, from the last friends read (main process only)
    this.friendSince = new Map(); // account ID -> { key, since }
    this.friendCache = null; // { at, rows, requests }
    this.friendLoad = null;
    this.friendInfo = new Map(); // account ID -> { at, rank, form }
    this.endConfirmMs = endConfirmMs;
    this.stats = new StatsLoader({ client, assets, delayMs: statsDelayMs, onChange: () => this.soon() });
    if (matchBrowser && matchBrowser.rawCache) this.stats.known = (id) => matchBrowser.rawCache.get(id) || null;
    this.client = client;
    this.assets = assets;
    this.delays = Object.assign({}, DELAYS, delays || {});
    this.snapshot = blank('no-client');
    this.sig = null; // what the last published snapshot said, to skip repeats
    this.timer = null;
    this.running = false;
    this.busy = false;
    this.clearAll();
  }

  clearAll() {
    if (this.stats) this.stats.reset();
    this.errors = {};
    this.retry = {}; // per read: { n, at } after a failure
    this.hiddenIds = new Set();
    this.selfId = null;
    this.seasonId = null;
    this.oldSeasons = new Set();
    this.account = null;
    this.accountAt = 0;
    this.matches = null;
    this.matchesAt = 0;
    this.store = null;
    this.storeAt = 0;
    this.lastPhase = 'menus';
    this.lobbyCache = null;
    this.lobbyNames = new Map(); // party members' names, read once per sign-in
    this.lockEndsAt = null;
    this.refreshAfter = 0;
    this.pregameInfo = null; // what agent select looked like, for the dodge log
    this.endPending = null; // agent select ended; waiting to see whether a match starts
    this.penaltyCache = null;
    this.queueDelayCache = null;
    this.friendInfo = new Map();
    this.presence = null; // what your own presence last said: { loop, sig, at }
    this.presenceOff = false; // it turned out wrong: ask Riot every time instead
    this.presenceLagAt = 0;
    this.riotAt = 0; // when Riot was last asked which match you are in
    this.lastLive = null;
    this.behindAt = 0; // since when the presence and Riot disagree
    this.clearMatch();
  }

  /**
   * Your own VALORANT presence, from the Riot Client on this PC: { loop: 'menus'|'pregame'|'ingame',
   * sig } (sig changes whenever your party does), or null when it can't be read. Asks Riot nothing.
   */
  async readPresence() {
    if (!this.selfId) return null;
    let list;
    try {
      const r = await this.client.local('/chat/v4/presences');
      list = (r && r.presences) || [];
    } catch {
      return null;
    }
    this.presenceList = { at: Date.now(), list: Array.isArray(list) ? list : [] }; // loadParties uses the same read
    const mine = Array.isArray(list) ? list.find((x) => x && x.puuid === this.selfId && x.product === 'valorant' && x.private) : null;
    const d = mine ? friendsLib.decodePrivate(mine.private) : null;
    if (!d || d.isValid === false) return null;
    const f = friendsLib.fieldReader(d);
    const loop = LOOPS[String(f('sessionLoopState') || '').toUpperCase()];
    if (!loop) return null;
    const sig = ['partyId', 'partyVersion', 'partyState', 'partySize', 'queueId'].map((k) => String(f(k) == null ? '' : f(k))).join('|');
    return { loop, sig, at: Date.now() };
  }

  /**
   * Between passes: a change in your presence starts a pass at once, so a match shows up right
   * away. Runs only while the game is open, and reads nothing but this PC.
   */
  async watchPresence() {
    const s = this.snapshot;
    if (this.busy || this.presenceOff || s.status !== 'connected' || s.clientOnly) return false;
    const seen = this.presence;
    const now = await this.readPresence();
    if (!now || this.busy || !seen || (now.loop === seen.loop && now.sig === seen.sig)) return false;
    if (now.sig !== seen.sig) this.lobbyCache = null; // the party changed: read it again
    await this.tick();
    return true;
  }

  /** Emit without letting a listener's mistake stop the polling. */
  safeEmit(name, payload) {
    try {
      this.emit(name, payload);
    } catch {
      /* listeners are niceties */
    }
  }

  /** sha256 of the signed-in account ID, or null. Never the ID itself. */
  accountFp() {
    return this.selfId ? fingerprint(this.selfId) : null;
  }

  /** Tell listeners agent select ended without a match. Never includes IDs. */
  agentSelectEnded(info, at, extra) {
    const payload = Object.assign(
      {
        at,
        map: info.map,
        mode: info.mode,
        queue: info.queue,
        rrBefore: info.rrBefore,
        tierBefore: info.tierBefore,
        team: info.team || [],
        side: info.side || null,
        left: info.lockEndsAt ? Math.max(0, Math.round((info.lockEndsAt - at) / 1000)) : null,
        requeued: typeof info.requeued === 'boolean' ? info.requeued : null,
        partySize: info.partySize || null,
        closed: info.closed === true,
        fp: info.fp || this.accountFp(), // whose agent select it was: a one-way hash, never the ID
      },
      extra || {}
    );
    this.refreshAfter = Date.now() + 20 * 1000; // read your rating again once any RR penalty has landed
    this.safeEmit('agentSelectEnded', payload);
  }

  /**
   * Called once per pass with the phase found. Agent select that ends in the
   * menus is a dodge (yours or someone else's) once no match has shown up for
   * endConfirmMs, or straight away if the game closed.
   */
  watchAgentSelect(phase, gameClosed, lobby = null) {
    const now = Date.now();
    const back = (q) => {
      // When someone else dodges, Riot puts you straight back in the queue; when you or
      // someone in your party did, it doesn't.
      if (q && lobby && q.info.requeued !== true) q.info.requeued = lobby.queueing === true;
      if (q && lobby && Array.isArray(lobby.members) && lobby.members.length) q.info.partySize = lobby.members.length;
      if (q && gameClosed) q.info.closed = true;
    };
    const p = this.endPending;
    if (phase === 'pregame' || phase === 'ingame') {
      // The same match carrying on means agent select did not end after all.
      if (p && p.info.matchId !== this.matchId) this.agentSelectEnded(p.info, p.at);
      this.endPending = null;
      if (phase === 'ingame') this.pregameInfo = null;
      return;
    }
    if (this.lastPhase === 'pregame' && this.pregameInfo && !p) {
      this.endPending = { info: this.pregameInfo, at: now };
    }
    this.pregameInfo = null;
    const q = this.endPending;
    back(q);
    if (q && (gameClosed || now - q.at >= this.endConfirmMs)) {
      this.endPending = null;
      this.agentSelectEnded(q.info, q.at);
    }
  }

  /**
   * The game or the Riot Client can't be read any more. During agent select that is either the
   * game closing (a dodge) or one failed read, so it only counts once it stays gone for
   * LOST_CONFIRM_MS, or the game comes back somewhere else (see settleLost).
   */
  lostGame() {
    const info = (this.endPending && this.endPending.info) || (this.lastPhase === 'pregame' ? this.pregameInfo : null);
    if (info) this.lostSelect = { info, at: this.endPending ? this.endPending.at : Date.now(), self: this.selfId, backAt: 0 };
    this.endPending = null;
    this.pregameInfo = null;
    const l = this.lostSelect;
    if (l && Date.now() - l.at >= LOST_CONFIRM_MS) {
      this.lostSelect = null;
      l.info.closed = true;
      this.agentSelectEnded(l.info, l.at);
    }
  }

  /** The game can be read again after lostGame(): the same match carrying on was never a dodge. */
  settleLost(phase, gameClosed) {
    const l = this.lostSelect;
    if (!l) return;
    const now = Date.now();
    if (phase === 'pregame' || phase === 'ingame') {
      this.lostSelect = null;
      if (l.self !== this.selfId || l.info.matchId !== this.matchId) this.agentSelectEnded(l.info, l.at);
      return;
    }
    if (!l.backAt) l.backAt = now;
    if (gameClosed || now - l.backAt >= this.endConfirmMs) {
      this.lostSelect = null;
      l.info.closed = true;
      this.agentSelectEnded(l.info, l.at);
    }
  }

  clearMatch() {
    this.matchId = null;
    this.party = new Set();
    this.names = new Map(); // puuid -> { name, tag }
    this.ranks = new Map(); // puuid -> rank
    this.forms = new Map(); // puuid -> rating change of recent ranked games, oldest first
    this.formsEarly = new Set(); // whose form was read in agent select
    this.formsOld = new Map(); // … and what it was, in case the second read fails
    this.rankTries = new Map();
    this.partyOf = new Map(); // puuid -> party id, for players in this match
    this.matchQueue = null; // queue of the current match, once known
    this.matchLoaded = false; // every player's rank and stats are in
    this.partiesFor = ''; // the players the party read was last done for
    this.partiesAt = 0;
    this.partyTries = 0;
    this.server = null; // friendly name of the match's game server, once known
  }

  /** Redraw shortly after background stats arrive, without waiting for the next poll. */
  soon() {
    this.lastLive = null; // the next pass builds the players again
    if (!this.running || this.soonTimer) return;
    this.soonTimer = setTimeout(() => {
      this.soonTimer = null;
      this.tick();
    }, 400);
  }

  /** Time until the next pass, from what the last one found. */
  nextDelay() {
    const base = this.baseDelay();
    // Riot is limiting requests: wait it out instead of asking again.
    const rl = typeof this.client.rateLimit === 'function' ? this.client.rateLimit() : null;
    if (rl) return Math.min(Math.max(base, rl.until - Date.now() + 500), 10 * MIN);
    // Something keeps failing: no faster than the "nothing to read" pace.
    // (Career and Store have their own retry times, so they never slow Live match down.)
    if (this.errors && this.errors.live) return Math.max(base, this.delays.noClient);
    return base;
  }

  baseDelay() {
    const s = this.snapshot;
    const d = this.delays;
    if (s.status !== 'connected') return d.noClient;
    if (s.clientOnly) return d.clientOnly;
    // your presence is ahead of Riot's answer (a match is just starting or ending): look again soon
    if (this.behindAt && Date.now() - this.behindAt < 10 * 1000) return Math.min(d.menus, d.watch || d.menus);
    const phase = s.live && s.live.phase;
    if (phase === 'ingame') return this.matchLoaded ? d.matchLoaded : d.match;
    if (phase === 'pregame') return this.matchLoaded ? d.pregameLoaded : d.pregame;
    return d.menus;
  }

  start() {
    if (this.running) return;
    this.running = true;
    const loop = async () => {
      if (!this.running) return;
      await this.tick();
      if (!this.running) return;
      clearTimeout(this.timer);
      this.timer = setTimeout(loop, this.nextDelay());
    };
    const watch = async () => {
      if (!this.running) return;
      await this.watchPresence().catch(() => false);
      if (!this.running) return;
      const phase = this.snapshot.live && this.snapshot.live.phase;
      this.watchTimer = setTimeout(watch, phase === 'ingame' ? this.delays.watchMatch : this.delays.watch);
    };
    loop();
    if (this.delays.watch) this.watchTimer = setTimeout(watch, this.delays.watch);
  }

  stop() {
    this.running = false;
    if (this.soonTimer) clearTimeout(this.soonTimer);
    this.soonTimer = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.watchTimer) clearTimeout(this.watchTimer);
    this.watchTimer = null;
  }

  /** Ask for fresh data on the next pass. what: 'store' | 'matches' | 'all' */
  async refresh(what = 'all') {
    this.retry = {}; // you asked: don't wait
    if (what === 'store' || what === 'all') this.storeAt = 0;
    if (what === 'matches' || what === 'all') {
      this.matchesAt = 0;
      this.accountAt = 0;
    }
    await this.tick();
    return this.snapshot;
  }

  /**
   * Publish a snapshot, unless it says exactly what the last one said: then
   * nothing is sent and the window has nothing to redraw. Returns true if sent.
   */
  put(snap) {
    delete snap.updatedAt; // the time stamp alone is not news
    const sig = JSON.stringify(snap);
    if (sig === this.sig) return false;
    this.sig = sig;
    snap.updatedAt = Date.now();
    this.snapshot = snap;
    this.emit('update', snap);
    return true;
  }

  set(next) {
    return this.put(Object.assign({}, this.snapshot, next));
  }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.client.connect();
      const clientOnly = !!this.client.clientOnly;
      const self = this.client.puuid;
      if (self !== this.selfId) {
        this.clearAll();
        this.selfId = self;
      }
      if (!this.assets.loaded) await this.assets.load();

      const now = Date.now();
      if (this.refreshAfter && now > this.refreshAfter) {
        this.refreshAfter = 0;
        this.accountAt = 0;
        this.matchesAt = 0;
      }

      let message = null;
      const failed = new Set();
      const soft = async (label, area, fn) => {
        try {
          await fn();
          if (!failed.has(area)) delete this.errors[area];
          delete this.retry[label];
        } catch (e) {
          if (e instanceof RiotError && (e.code === 'NO_CLIENT' || e.code === 'NO_GAME')) throw e;
          message = `${label}: ${e.message}`;
          failed.add(area);
          this.noteError(area, label, e);
          if (area !== 'live' && e.code !== 'RATE_LIMITED') {
            const n = ((this.retry[label] && this.retry[label].n) || 0) + 1;
            this.retry[label] = { n, at: Date.now() + Math.min(10 * MIN, AREA_RETRY_MS * 2 ** (n - 1)) };
          }
        }
      };
      const due = (label) => !this.retry[label] || Date.now() >= this.retry[label].at;
      // Riot is limiting requests: skip this pass's reads instead of adding to the pile.
      const limited = typeof this.client.rateLimit === 'function' ? this.client.rateLimit() : null;

      // Game mode: while you are in a match, only Live match is read (the rest waits until it ends).
      const held = this.gameModeHolds() || !!limited;
      if (!limited && due('Account') && (!this.account || (!held && now - this.accountAt > 5 * MIN))) await soft('Account', 'career', () => this.loadAccount());
      if (!held && due('Matches') && (!this.matches || now - this.matchesAt > 5 * MIN)) await soft('Matches', 'career', () => this.loadMatches());
      if (!held && due('Store') && (!this.store || now - this.storeAt > 10 * MIN || now > this.store.dailyEndsAt)) {
        await soft('Store', 'store', () => this.loadStore());
      }

      let live = { phase: 'menus' };
      if (clientOnly) {
        // The game is closed, so there is no match to read and the match servers are left alone.
        if (this.matchId) this.clearMatch();
      } else {
        live = this.snapshot.live;
        if (limited) {
          message = this.rateMessage(limited.until);
        } else {
          await soft('Live match', 'live', async () => {
            live = await this.loadLive();
          });
        }
      }
      if (this.lastPhase === 'ingame' && live.phase === 'menus') {
        this.refreshAfter = Date.now() + 20 * 1000; // give the rank update a moment to land
      }
      this.settleLost(live.phase, clientOnly);
      this.watchAgentSelect(live.phase, clientOnly, live.lobby);
      this.lastPhase = live.phase;

      const rl = typeof this.client.rateLimit === 'function' ? this.client.rateLimit() : null;
      if (rl) {
        // Every page that has nothing yet says why, with the time it retries.
        for (const area of clientOnly ? ['career', 'store'] : ['live', 'career', 'store']) {
          if (!this.errors[area]) this.errors[area] = { code: 'RATE_LIMITED', message: 'Riot is limiting requests.', retryAt: rl.until };
          else if (this.errors[area].code === 'RATE_LIMITED') this.errors[area].retryAt = rl.until;
        }
        if (!message) message = this.rateMessage(rl.until);
      }

      this.set({
        demo: false,
        status: 'connected',
        message,
        reason: null,
        clientOnly,
        account: this.account,
        live,
        matches: this.matches,
        store: this.store,
        errors: Object.assign({}, this.errors),
        rateLimitedUntil: rl ? rl.until : null,
      });
    } catch (e) {
      if (e instanceof RiotError && ['NO_CLIENT', 'NO_GAME', 'NO_REGION'].includes(e.code)) this.lostGame();
      if (e instanceof RiotError && e.code === 'NO_CLIENT') {
        this.clearAll();
        this.put(blank('no-client'));
      } else if (e instanceof RiotError && (e.code === 'NO_GAME' || e.code === 'NO_REGION')) {
        this.clearAll();
        const reason = e.code === 'NO_REGION' ? 'no-region' : e.reason || (e.step === 'tokens' && !this.client.clientOnly && this.client.gameSession ? 'no-tokens' : 'no-valorant');
        this.put(blank('no-game', e.message, reason));
      } else {
        this.set({ status: this.account ? 'connected' : 'error', message: e && e.message ? e.message : String(e) });
      }
    } finally {
      this.busy = false;
    }
  }

  /** Remember why a page's data could not be read (kept until it loads). No IDs or tokens. */
  noteError(area, label, e) {
    const code = (e && e.code) || 'ERROR';
    const prev = this.errors[area];
    const next = { code, message: e && e.message ? String(e.message).slice(0, 200) : 'Unknown error', status: (e && e.status) || null };
    if (e && e.retryAt) next.retryAt = e.retryAt;
    if (e && e.riotCode) next.riotCode = e.riotCode;
    this.errors[area] = next;
    if (!prev || prev.code !== next.code || prev.message !== next.message) this.safeEmit('areaError', { area, label, code, status: next.status, riotCode: next.riotCode || null });
  }

  rateMessage(until) {
    const secs = Math.max(1, Math.ceil((until - Date.now()) / 1000));
    return `Riot is limiting requests. Retrying in ${secs}s.`;
  }

  /**
   * The Reconnect button: read the lockfile, tokens, region and version again,
   * forget the old errors and run a pass now. Returns the new snapshot.
   */
  async reconnect() {
    this.retry = {}; // you asked: read every page again now
    try {
      if (typeof this.client.reconnect === 'function') await this.client.reconnect();
    } catch {
      /* the pass below reports what is wrong */
    }
    this.errors = {};
    this.accountAt = 0;
    this.matchesAt = 0;
    this.storeAt = 0;
    while (this.busy) await new Promise((r) => setTimeout(r, 50));
    await this.tick();
    return this.snapshot;
  }

  /** For Settings → Troubleshooting. No tokens, no account IDs. */
  diagnostics() {
    const s = this.snapshot || {};
    const info = typeof this.client.info === 'function' ? this.client.info() : {};
    return {
      status: s.status || null,
      reason: s.reason || null,
      message: s.message || null,
      clientOnly: !!s.clientOnly,
      phase: (s.live && s.live.phase) || null,
      errors: Object.assign({}, this.errors),
      client: info,
      updatedAt: s.updatedAt || null,
    };
  }

  async loadAccount() {
    const c = this.client;
    const self = this.selfId;
    const names = await c.remote('pd', 'name-service/v2/players', { method: 'PUT', body: [self] });
    const me = (names || []).find((n) => n.Subject === self) || {};
    if (!this.seasonId) {
      const content = await c.remote('shared', 'content-service/v3/content').catch(() => null);
      const seasons = (content && content.Seasons) || [];
      const act = seasons.find((s) => s.IsActive && s.Type === 'act');
      this.seasonId = act ? act.ID : null;
      this.oldSeasons = new Set(
        seasons.filter((s) => s.Type === 'act' && s.EndTime && Date.parse(s.EndTime) < ASCENDANT_ADDED).map((s) => s.ID)
      );
    }
    const [xp, mmr] = await Promise.all([
      c.remote('pd', `account-xp/v1/players/${self}`).catch(() => null),
      c.remote('pd', `mmr/v1/players/${self}`).catch(() => null),
    ]);
    if (!this.seasonId && mmr && mmr.LatestCompetitiveUpdate) this.seasonId = mmr.LatestCompetitiveUpdate.SeasonID || null;
    const rank = rankFromMmr(mmr, this.seasonId, this.oldSeasons);
    this.names.set(self, { name: me.GameName || 'You', tag: me.TagLine || '' });
    if (rank) this.ranks.set(self, rank);
    if (rank && mmr) this.safeEmit('rankRead', { rr: rank.rr, tier: rank.tier, at: Date.now() });
    this.account = {
      name: me.GameName || 'You',
      tag: me.TagLine || '',
      level: xp && xp.Progress ? xp.Progress.Level : null,
      rank,
      region: c.region,
    };
    this.accountAt = Date.now();
  }

  async loadMatches() {
    const r = await this.client.remote(
      'pd',
      `mmr/v1/players/${this.selfId}/competitiveupdates?startIndex=0&endIndex=15&queue=competitive`
    );
    const items = ((r && r.Matches) || []).map((m) => {
      const map = this.assets.map(m.MapID);
      return {
        id: m.MatchID,
        map: map ? map.name : 'Unknown map',
        at: m.MatchStartTime || null,
        tierBefore: m.TierBeforeUpdate || 0,
        tierAfter: m.TierAfterUpdate || 0,
        rrAfter: m.RankedRatingAfterUpdate || 0,
        rrEarned: m.RankedRatingEarned || 0,
        afkPenalty: m.AFKPenalty || 0,
      };
    });
    this.matches = { items, updatedAt: Date.now() };
    this.matchesAt = Date.now();
  }

  async loadStore() {
    const c = this.client;
    let s = null;
    try {
      s = await c.remote('pd', `store/v3/storefront/${this.selfId}`, { method: 'POST', body: {} });
    } catch (e) {
      if (!(e instanceof RiotError) || e.code !== 'HTTP') throw e;
    }
    if (!s) s = await c.remote('pd', `store/v2/storefront/${this.selfId}`); // older servers
    if (!s) throw new RiotError('HTTP', 'Store is not available right now');

    const now = Date.now();
    const price = (cost) => {
      if (!cost) return null;
      if (cost[VP] != null) return cost[VP];
      const first = Object.values(cost)[0];
      return first != null ? first : null;
    };
    const describe = (id) => {
      const skin = this.assets.skin(id);
      return { name: skin ? skin.name : 'Unknown item', icon: skin ? skin.icon : null };
    };

    const panel = s.SkinsPanelLayout || {};
    let daily;
    if (Array.isArray(panel.SingleItemStoreOffers) && panel.SingleItemStoreOffers.length) {
      daily = panel.SingleItemStoreOffers.map((o) => {
        const id = (o.Rewards && o.Rewards[0] && o.Rewards[0].ItemID) || o.OfferID;
        return Object.assign(describe(id), { price: price(o.Cost) });
      });
    } else {
      daily = (panel.SingleItemOffers || []).map((id) => Object.assign(describe(id), { price: null }));
    }

    const bonus = s.BonusStore;
    const nightMarket = bonus
      ? (bonus.BonusStoreOffers || []).map((b) => {
          const o = b.Offer || {};
          const id = (o.Rewards && o.Rewards[0] && o.Rewards[0].ItemID) || o.OfferID;
          return Object.assign(describe(id), {
            price: price(b.DiscountCosts),
            was: price(o.Cost),
            off: b.DiscountPercent != null ? Math.round(b.DiscountPercent) : null,
          });
        })
      : [];

    // Kingdom Credits store (accessories) and wallet: niceties, never a reason to fail the store.
    let accessories = null;
    try {
      const acc = s.AccessoryStore ? await this.assets.extra('accessories') : null;
      accessories = parseAccessoryStore(s, now, (kind, id) => (acc && acc[kind] && acc[kind][id]) || null);
    } catch {
      accessories = null;
    }
    let wallet = null;
    try {
      wallet = parseWallet(await c.remote('pd', `store/v1/wallet/${this.selfId}`));
    } catch {
      wallet = null;
    }

    this.store = {
      daily,
      dailyEndsAt: now + (panel.SingleItemOffersRemainingDurationInSeconds || 0) * 1000,
      nightMarket,
      nightEndsAt: bonus ? now + (bonus.BonusStoreRemainingDurationInSeconds || 0) * 1000 : null,
      accessories,
      wallet,
      updatedAt: now,
    };
    this.storeAt = now;
  }

  /**
   * Account worth, an estimate (Store page, on request; kept 10 minutes): owned skins from
   * your entitlements, priced from the store's offers; skins not sold there count as 0.
   * → { vp, skins, fromStore, unpriced, at }. No ids in the result.
   */
  async accountWorth() {
    const self = this.selfId;
    if (!self || this.snapshot.status !== 'connected') throw new RiotError('NO_GAME', 'Not signed in yet');
    if (this.worth && this.worth.for === self && Date.now() - this.worth.at < 10 * MIN) return this.worth.value;
    const c = this.client;
    const ent = await c.remote('pd', `store/v1/entitlements/${self}/${ITEM_TYPE.skin}`);
    // Only skins sold in the store count. Battle pass, agent contract and event pass skins
    // were never in the store, so they count 0 even if Riot's price list names them; so do
    // skins with no store content tier (free and default skins).
    const [tiersRaw, contractRaw] = await Promise.all([this.assets.extra('skinTiers').catch(() => null), this.assets.extra('contractSkins').catch(() => null)]);
    const tiers = tiersRaw || {};
    const fromContracts = new Set(Array.isArray(contractRaw) ? contractRaw : []);
    const hasTiers = Object.keys(tiers).length > 0;
    let prices = new Map();
    try {
      // Riot has taken this list away (404) for now: asked once, then not again until Entry restarts
      const offers = this.noOffers ? null : await c.remote('pd', 'store/v1/offers/');
      if (offers) prices = offerPrices(offers);
      else this.noOffers = true;
    } catch {
      prices = new Map();
    }
    for (const id of [...prices.keys()]) if (fromContracts.has(id) || (hasTiers && !tiers[id])) prices.delete(id);
    if (!prices.size) {
      // no price list from Riot: the usual price of each store skin's content tier
      for (const [id, tier] of Object.entries(tiers)) if (TIER_PRICE[tier] && !fromContracts.has(id)) prices.set(id, TIER_PRICE[tier]);
      if (!prices.size) throw new Error('store prices unavailable');
    }
    const value = Object.assign(accountWorth(ownedSkins(ent), prices), { at: Date.now() });
    this.worth = { for: self, at: Date.now(), value };
    return value;
  }

  /** Game mode (on by default): true while you are in agent select or a match. */
  gameModeHolds() {
    return this.gameMode !== false && (this.lastPhase === 'pregame' || this.lastPhase === 'ingame');
  }

  /** Switch Game mode on or off (from Settings / the Live match switch). */
  setGameMode(on) {
    this.gameMode = on !== false;
  }

  /**
   * The lobby (menus): your queue and party, read at most every LOBBY_MS.
   * Party members' names are shown (the game shows them to you too); levels follow
   * each member's "hide account level" choice. No account IDs in the result.
   */
  async lobby() {
    const self = this.selfId;
    const now = Date.now();
    if (this.lobbyCache && this.lobbyCache.for === self && now - this.lobbyCache.at < (this.presence && !this.presenceOff ? LOBBY_QUIET_MS : LOBBY_MS)) return this.lobbyCache.value;
    const c = this.client;
    let party = null;
    try {
      const p = await c.remote('glz', `parties/v1/players/${self}`);
      party = p && p.CurrentPartyID ? await c.remote('glz', `parties/v1/parties/${p.CurrentPartyID}`) : null;
    } catch {
      party = null;
    }
    const value = await describeLobby(party, self, async (ids) => {
      const need = ids.filter((id) => !this.lobbyNames.has(id));
      if (need.length) {
        try {
          const got = await c.remote('pd', 'name-service/v2/players', { method: 'PUT', body: need });
          for (const n of got || []) this.lobbyNames.set(n.Subject, { name: n.GameName || '', tag: n.TagLine || '' });
        } catch {
          /* names are retried on the next read */
        }
      }
      return this.lobbyNames;
    });
    this.noteQueue(value, party);
    this.lobbyCache = { for: self, at: now, value };
    return value;
  }

  /**
   * Queue timer backup: if Riot's queue start time can't be read, count from when Entry first saw
   * the queue. Also logs the party state when it changes (state name and time format only).
   */
  noteQueue(v, party) {
    if (!v) return;
    const st = party && typeof party.State === 'string' ? party.State.slice(0, 40) : 'NONE';
    if (st !== this.lastPartyState) {
      this.lastPartyState = st;
      const qt = party && typeof party.QueueEntryTime === 'string' ? party.QueueEntryTime.replace(/[0-9]/g, '9').slice(0, 40) : null;
      this.safeEmit('partyState', { state: st, queueTimeFormat: qt, queueSince: !!v.queueSince });
    }
    if (v.queueing) {
      if (!this.queueSeenAt) this.queueSeenAt = Date.now();
      if (!v.queueSince) v.queueSince = this.queueSeenAt;
    } else this.queueSeenAt = null;
  }

  /**
   * Where you are right now. Your presence (on this PC) says whether you are in the menus, agent
   * select or a match; Riot is asked when that changes, when the two disagree, when it can't be
   * read, and every 30 s to be sure.
   */
  async loadLive() {
    const now = Date.now();
    const before = this.presence;
    const pres = this.presenceOff ? null : await this.readPresence();
    if (pres && before && pres.sig !== before.sig) this.lobbyCache = null;
    this.presence = pres;
    const same = !!pres && pres.loop === this.lastPhase && now - this.riotAt < RIOT_CHECK_MS;
    let live = null;
    if (same && pres.loop === 'ingame' && this.matchId && this.matchLoaded && this.lastLive && this.lastLive.phase === 'ingame') return this.lastLive;
    if (same && pres.loop === 'pregame' && this.matchId) live = await this.pregame(this.matchId); // picks change; the match doesn't
    if (!live && !(same && pres.loop === 'menus')) {
      this.riotAt = now;
      live = await this.liveFromRiot();
    }
    if (pres) {
      // Riot has a match but the presence keeps saying "menus": stop trusting it
      if (live && pres.loop === 'menus') {
        if (!this.presenceLagAt) this.presenceLagAt = now;
        else if (now - this.presenceLagAt > PRESENCE_LAG_MS) {
          this.presenceOff = true;
          this.safeEmit('detect', { by: 'riot', note: 'presence stayed behind', phase: live.phase });
        }
      } else this.presenceLagAt = 0;
    }
    this.behindAt = pres && pres.loop !== (live ? live.phase : 'menus') ? this.behindAt || now : 0;
    if (live) {
      if (live.phase !== this.lastPhase) this.safeEmit('detect', { by: pres && pres.loop === live.phase ? 'presence' : 'riot', phase: live.phase });
      this.lastLive = live;
      return live;
    }
    this.lastLive = null;
    if (this.matchId) this.clearMatch();
    let lobby = null;
    try {
      lobby = await this.lobby();
    } catch {
      lobby = null;
    }
    return lobby ? { phase: 'menus', lobby, queueing: lobby.queueing === true } : { phase: 'menus' };
  }

  /** The match Riot has you in, or null in the menus. */
  async liveFromRiot() {
    const c = this.client;
    const self = this.selfId;
    const pre = await c.remote('glz', `pregame/v1/players/${self}`);
    if (pre && pre.MatchID) {
      const live = await this.pregame(pre.MatchID);
      if (live) return live;
    }
    const core = await c.remote('glz', `core-game/v1/players/${self}`);
    if (core && core.MatchID) {
      const live = await this.ingame(core.MatchID);
      if (live) return live;
    }
    return null;
  }

  async enterMatch(matchId) {
    if (matchId === this.matchId) return;
    const mine = this.names.get(this.selfId);
    const myRank = this.ranks.get(this.selfId);
    this.clearMatch();
    this.matchId = matchId;
    if (mine) this.names.set(this.selfId, mine);
    if (myRank) this.ranks.set(this.selfId, myRank);
    // Who you queued with: the game shows you their names even if they hide them from strangers.
    try {
      const p = await this.client.remote('glz', `parties/v1/players/${this.selfId}`);
      const party = p && p.CurrentPartyID ? await this.client.remote('glz', `parties/v1/parties/${p.CurrentPartyID}`) : null;
      for (const m of (party && party.Members) || []) this.party.add(m.Subject);
    } catch {
      /* party info is a nicety */
    }
  }

  /**
   * A player who has turned on "hide my name from players outside my party".
   * The game masks these players, and so do we: their ID is never sent to the
   * name lookup, so this app cannot learn or show who they are.
   */
  isHidden(p) {
    if (p.Subject === this.selfId || this.party.has(p.Subject)) return false;
    return !!(p.PlayerIdentity && p.PlayerIdentity.Incognito);
  }

  async describePlayers(list, { pregame }) {
    const c = this.client;
    this.liveIds = list.map((p) => p.Subject).filter((x) => typeof x === 'string'); // main process only
    // players who hide their name: kept for this session so their name stays hidden on a
    // scoreboard opened from Live match too (main process only)
    if (!this.hiddenIds) this.hiddenIds = new Set();
    for (const p of list) if (p && p.Subject && this.isHidden(p)) this.hiddenIds.add(String(p.Subject).toLowerCase());
    while (this.hiddenIds.size > 500) this.hiddenIds.delete(this.hiddenIds.values().next().value);
    const ids = list.map((p) => p.Subject);
    const statsQ = statsMode(this.matchQueue).queue; // stats from games of this match's mode
    this.stats.want(ids, statsQ, this.matchId);
    // Last 10 read in agent select can miss a game that had only just ended: read it once more in the match.
    if (!pregame && this.formsEarly.size) {
      for (const id of this.formsEarly) {
        if (!ids.includes(id)) continue;
        this.formsOld.set(id, this.forms.get(id));
        this.forms.delete(id);
        this.rankTries.set(id, 0);
      }
      this.formsEarly.clear();
    }
    const needNames = list.filter((p) => !this.isHidden(p) && !this.names.has(p.Subject)).map((p) => p.Subject);
    if (needNames.length) {
      try {
        const got = await c.remote('pd', 'name-service/v2/players', { method: 'PUT', body: needNames });
        for (const n of got || []) this.names.set(n.Subject, { name: n.GameName || '', tag: n.TagLine || '' });
      } catch {
        /* names fall back to "Unknown" and are retried next pass */
      }
    }
    const needRanks = ids
      .filter((id) => (!this.ranks.has(id) || !this.forms.has(id)) && (this.rankTries.get(id) || 0) < 2);
    await pool(needRanks, 3, async (id) => {
      this.rankTries.set(id, (this.rankTries.get(id) || 0) + 1);
      if (!this.ranks.has(id)) {
        try {
          const mmr = await c.remote('pd', `mmr/v1/players/${id}`);
          const rank = rankFromMmr(mmr, this.seasonId, this.oldSeasons);
          if (rank) this.ranks.set(id, rank);
        } catch {
          /* leave blank */
        }
      }
      if (!this.forms.has(id)) {
        try {
          const r = await c.remote('pd', `mmr/v1/players/${id}/competitiveupdates?startIndex=0&endIndex=${FORM_GAMES}&queue=competitive`);
          this.forms.set(id, formGames(r));
          if (pregame) this.formsEarly.add(id);
        } catch (e) {
          if (this.formsOld.has(id)) this.forms.set(id, this.formsOld.get(id));
          // while Riot limits requests nothing was asked, so it doesn't count as a try
          else if (e && e.code === 'RATE_LIMITED') this.rankTries.set(id, this.rankTries.get(id) - 1);
        }
      }
    });
    // a game in the rating list that the match list doesn't have yet: get it, so both show the same games
    if (statsQ === 'competitive') {
      for (const id of ids) {
        const played = this.stats.matchesFor(id);
        if (!played.length) continue;
        const have = new Set(played.map((m) => m.id));
        const no = this.stats.notGames(id);
        this.stats.alsoPlayed(id, (this.forms.get(id) || []).filter((g) => g.at > played[0].at && !have.has(g.id) && !no.has(g.id)).map((g) => g.id).reverse());
      }
    }
    this.matchLoaded = this.allLoaded(ids, statsQ);
    await this.loadParties(ids);

    // Players who queued together: same party id, at least two of them in this match.
    const selfKey = this.partyKey(this.selfId);
    const sizes = new Map();
    for (const p of list) {
      const key = this.partyKey(p.Subject);
      if (key) sizes.set(key, (sizes.get(key) || 0) + 1);
    }
    const order = [...sizes.keys()].filter((k) => sizes.get(k) > 1 && k !== selfKey);
    const groupOf = (id) => {
      const key = this.partyKey(id);
      if (!key || sizes.get(key) < 2) return null;
      if (key === selfKey) return { n: 0, size: sizes.get(key), mine: true };
      return { n: order.indexOf(key) + 1, size: sizes.get(key), mine: false };
    };

    return list.map((p, i) => {
      const isSelf = p.Subject === this.selfId;
      const hidden = this.isHidden(p);
      const agent = this.assets.agent(p.CharacterID);
      const known = this.names.get(p.Subject);
      const ident = p.PlayerIdentity || {};
      let name;
      if (hidden) name = pregame || !agent ? `Player ${i + 1}` : agent.name;
      else name = (known && known.name) || 'Unknown';
      return {
        isSelf,
        inParty: !isSelf && this.partyKey(p.Subject) === 'mine',
        hidden,
        name,
        tag: hidden ? '' : (known && known.tag) || '',
        agent: agent ? { name: agent.name, icon: agent.icon } : null,
        state: pregame ? p.CharacterSelectionState || '' : 'locked',
        level: ident.HideAccountLevel && !isSelf ? null : ident.AccountLevel != null ? ident.AccountLevel : null,
        rank: this.ranks.get(p.Subject) || null,
        ...formOf(this.forms.get(p.Subject), this.stats.matchesFor(p.Subject), this.stats.notGames(p.Subject)),
        group: groupOf(p.Subject),
        stats: this.stats.get(p.Subject, statsQ),
      };
    });
  }

  /**
   * The Live match player whose recent games the window shows (main process only):
   * { id, withYou, hidden } or null. See StatsLoader.playerOf.
   */
  livePlayerFor(matchId, recentIds, raw) {
    let r = this.stats && typeof this.stats.playerOf === 'function' ? this.stats.playerOf(matchId, recentIds, this.selfId || this.client.puuid) : null;
    if (!r && raw && Array.isArray(raw.players) && Array.isArray(this.liveIds)) {
      // Fallback: the one player of this live match (not you) who played that game.
      const self = String(this.selfId || this.client.puuid || '').toLowerCase();
      const inGame = new Set(raw.players.map((p) => p && String(p.subject || '').toLowerCase()));
      const live = this.liveIds.map((x) => x.toLowerCase());
      const withYou = inGame.has(self);
      const cands = live.filter((x) => x !== self && inGame.has(x));
      if (cands.length === 1) r = { id: cands[0], withYou };
    }
    if (!r) return null;
    return Object.assign(r, { hidden: !!(this.hiddenIds && this.hiddenIds.has(String(r.id).toLowerCase())) });
  }

  /** Every player's rank, recent form and stats have arrived (or were given up on). */
  allLoaded(ids, queue) {
    return ids.every((id) => {
      const ranked = (this.ranks.has(id) && this.forms.has(id)) || (this.rankTries.get(id) || 0) >= 2;
      return ranked && this.stats.done(id, queue);
    });
  }

  /** Short stand-in for the current match, so the window can tell matches apart. Never the match ID. */
  matchKey() {
    return 'm' + crypto.createHash('sha1').update(String(this.matchId || '')).digest('hex').slice(0, 8);
  }

  /** Your own party comes from the party service; everyone else's from client presence. */
  partyKey(id) {
    if (id === this.selfId || this.party.has(id)) return 'mine';
    const pid = this.partyOf.get(id);
    if (!pid) return null;
    return pid === this.partyOf.get(this.selfId) ? 'mine' : pid;
  }

  /**
   * Read which party each player in this match is in. Only the party id is kept.
   * Read on every pass while the match is still loading; once every player is
   * loaded and grouped (or a few reads found no party for someone), only every
   * 30 seconds. A change of players always reads again.
   */
  async loadParties(ids) {
    const roster = ids.join(',');
    const now = Date.now();
    if (roster !== this.partiesFor) {
      this.partiesFor = roster;
      this.partyTries = 0;
    } else if (this.matchLoaded) {
      const settled = this.partyTries >= 3 || ids.every((id) => this.partyOf.has(id));
      if (settled && now - this.partiesAt < PARTY_REFRESH_MS) return;
    }
    this.partiesAt = now;
    this.partyTries++;
    const wanted = new Set(ids);
    let list;
    const got = this.presenceList; // read moments ago, in this pass
    this.presenceList = null;
    if (got && now - got.at < 3000) list = got.list;
    else {
      try {
        const r = await this.client.local('/chat/v4/presences');
        list = (r && r.presences) || [];
      } catch {
        return; // grouping is a nicety
      }
    }
    for (const pr of list) {
      if (!pr || !wanted.has(pr.puuid) || !pr.private) continue;
      if (pr.product && pr.product !== 'valorant') continue;
      let d;
      try {
        d = JSON.parse(Buffer.from(String(pr.private), 'base64').toString('utf8'));
      } catch {
        continue;
      }
      if (!d || typeof d !== 'object' || d.isValid === false) continue;
      // Riot has shipped both a nested and a flat layout for this.
      const pid = (d.partyPresenceData && d.partyPresenceData.partyId) || d.partyId;
      if (pid && typeof pid === 'string') this.partyOf.set(pr.puuid, pid);
    }
  }

  /**
   * Leave agent select. Asks the servers which match you are in right now and
   * only quits that one, so a stale screen can never dodge the wrong thing.
   */
  async dodge() {
    if (this.busyDodge) throw Object.assign(new Error('Already leaving'), { code: 'BUSY' });
    this.busyDodge = true;
    try {
      const c = this.client;
      if (!this.selfId) throw Object.assign(new Error('Not signed in'), { code: 'NO_GAME' });
      const pre = await c.remote('glz', `pregame/v1/players/${this.selfId}`);
      if (!pre || !pre.MatchID) {
        throw Object.assign(new Error('You are not in agent select'), { code: 'NOT_IN_AGENT_SELECT' });
      }
      await c.dodge(pre.MatchID);
      const info = this.pregameInfo && this.pregameInfo.matchId === pre.MatchID ? this.pregameInfo : this.describeAgentSelect(pre.MatchID);
      this.pregameInfo = null;
      this.endPending = null;
      this.agentSelectEnded(info, Date.now(), { byButton: true });
      this.clearMatch();
      // Redraw soon; your rating is read again about 20 s later, once the RR penalty has landed.
      setTimeout(() => this.tick().catch(() => {}), 1500);
      return true;
    } finally {
      this.busyDodge = false;
    }
  }

  /** What the dodge log needs to know about agent select (kept in the main process only). */
  describeAgentSelect(matchId, map = null, mode = null) {
    const rank = this.account && this.account.rank;
    return {
      matchId, // compared, never emitted
      fp: this.accountFp(), // you may be on another account by the time it ends
      map,
      mode,
      queue: this.matchQueue || null,
      rrBefore: rank ? rank.rr : null,
      tierBefore: rank ? rank.tier : null,
    };
  }

  /**
   * Your active matchmaking penalties (see parsePenalties), read at most once a
   * minute. Rejects with a RiotError when not signed in or Riot can't be reached.
   */
  async penalties() {
    const self = this.selfId;
    const c = this.penaltyCache;
    const copy = (list) => list.map((x) => Object.assign({}, x));
    if (c && c.for === self && Date.now() - c.at < PENALTY_CACHE_MS) return copy(c.list);
    if (!self || this.snapshot.status !== 'connected') throw new RiotError('NO_GAME', 'Not signed in to VALORANT yet');
    if (!this.penaltyLoad) {
      this.penaltyLoad = (async () => {
        try {
          const r = await this.client.remote('pd', 'restrictions/v3/penalties');
          const list = parsePenalties(r, Date.now());
          if (this.selfId === self) this.penaltyCache = { for: self, at: Date.now(), list };
          return list;
        } finally {
          this.penaltyLoad = null;
        }
      })();
    }
    return copy(await this.penaltyLoad);
  }

  /**
   * Short queue delays right now (see parseQueueDelays), read at most every
   * 15 s, from your own penalties. Rejects when not signed in or when they
   * could not be read.
   */
  async queueDelays() {
    const self = this.selfId;
    const c = this.queueDelayCache;
    const copy = (list) => list.map((x) => Object.assign({}, x));
    if (c && c.for === self && Date.now() - c.at < QUEUE_DELAY_CACHE_MS) return copy(c.list);
    if (!self || this.snapshot.status !== 'connected') throw new RiotError('NO_GAME', 'Not signed in to VALORANT yet');
    if (!this.queueDelayLoad || this.queueDelayLoadFor !== self) {
      this.queueDelayLoadFor = self; // never another account's answer
      const load = (async () => {
        try {
          const penalties = await this.client.remote('pd', 'restrictions/v3/penalties');
          const list = parseQueueDelays(penalties, Date.now());
          if (this.selfId === self) this.queueDelayCache = { for: self, at: Date.now(), list };
          return list;
        } finally {
          if (this.queueDelayLoad === load) this.queueDelayLoad = null;
        }
      })();
      this.queueDelayLoad = load;
    }
    return copy(await this.queueDelayLoad);
  }

  // ---------- Friends (read-only; only when the Friends page asks) ----------

  /**
   * Your friends list with what each friend is doing, from three local reads of
   * the Riot Client. Works with the game closed. Rows carry the friend's account
   * ID as `id` for the main process, which swaps it for an opaque ref before
   * anything goes to the window. Rejects with NO_CLIENT when the Riot Client is closed.
   * → { ok: true, friends: [row], requests: { incoming, outgoing }, checkedAt }
   */
  async friends() {
    const hit = this.friendCache;
    if (hit && Date.now() - hit.at < FRIENDS_CACHE_MS) return hit.value;
    if (!this.friendLoad) {
      this.friendLoad = (async () => {
        try {
          const c = this.client;
          const fr = await c.chat('/chat/v4/friends');
          const [pr, rq] = await Promise.all([c.chat('/chat/v4/presences').catch(() => null), c.chat('/chat/v4/friendrequests').catch(() => null)]);
          if (!this.assets.loaded) await Promise.resolve(this.assets.load()).catch(() => {});
          const now = Date.now();
          const rows = friendsLib.buildFriends(fr, pr, { assets: this.assets, modeLabel, now, selfId: this.selfId || c.puuid });
          friendsLib.trackSince(this.friendSince, rows, now);
          this.friendIds = new Map(rows.map((r) => [r.id, r]));
          const value = { ok: true, friends: rows, requests: friendsLib.countRequests(rq), checkedAt: now };
          this.friendCache = { at: now, value };
          return value;
        } finally {
          this.friendLoad = null;
        }
      })();
    }
    return this.friendLoad;
  }

  /**
   * More about one friend, read when you open them: rank with RR and peak (one
   * rating read, kept 2 minutes), the last 10 rating changes, last-10 stats (the
   * same card as the live match), your tags and games together from Entry's
   * Only for account IDs on your friends list. No IDs in the result.
   */
  async friendDetail(id) {
    const key = typeof id === 'string' ? id.toLowerCase() : '';
    if (!key || !this.friendIds.has(key)) throw new RiotError('NOT_FOUND', 'That friend is not on your list');
    const row = this.friendIds.get(key);
    const out = { rank: row.rank || null, stats: null, form: [], hasMatches: false };
    if (this.snapshot.status !== 'connected' || !this.selfId) return out; // rank and stats need a signed-in session
    const c = this.client;
    let info = this.friendInfo.get(key);
    if (!info || Date.now() - info.at > FRIEND_RANK_MS) {
      info = { at: Date.now(), rank: null, form: [] };
      try {
        const r = rankFromMmr(await c.remote('pd', `mmr/v1/players/${key}`), this.seasonId, this.oldSeasons);
        if (r) info.rank = Object.assign({ tier: r.tier, rr: r.rr, peak: r.peak }, r.leaderboard ? { leaderboard: r.leaderboard } : {});
      } catch {
        info.rank = null;
      }
      try {
        const r = await c.remote('pd', `mmr/v1/players/${key}/competitiveupdates?startIndex=0&endIndex=${FORM_GAMES}&queue=competitive`);
        info.form = formGames(r).map((g) => g.rr);
      } catch {
        info.form = [];
      }
      this.friendInfo.set(key, info);
      if (this.friendInfo.size > 100) this.friendInfo.delete(this.friendInfo.keys().next().value);
    }
    if (info.rank) out.rank = info.rank;
    out.form = info.form;
    out.hasMatches = true;
    try {
      this.stats.want([key]);
      const until = Date.now() + FRIEND_STATS_WAIT_MS;
      while (!this.stats.done(key) && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
      const st = this.stats.get(key);
      if (st && st.status === 'ready') {
        out.stats = {
          status: 'ready', games: st.games || 0, wins: st.wins || 0,
          kd: st.kd != null ? st.kd : null, acs: st.acs != null ? st.acs : null, adr: st.adr != null ? st.adr : null, hs: st.hs != null ? st.hs : null,
          recent: (st.recent || []).map((g) => ({ id: g.id, at: g.at, map: g.map, agent: g.agent, kd: g.kd, acs: g.acs, adr: g.adr, won: g.won })),
        };
      } else out.stats = { status: st ? st.status : 'failed' };
    } catch {
      out.stats = { status: 'failed' };
    }
    return out;
  }

  async pregame(matchId) {
    const m = await this.client.remote('glz', `pregame/v1/matches/${matchId}`);
    if (!m) return null;
    await this.enterMatch(matchId);
    this.server = serverName(m.GamePodID) || this.server;
    const self = this.selfId;
    const team =
      m.AllyTeam || (m.Teams || []).find((t) => (t.Players || []).some((p) => p.Subject === self)) || { Players: [] };
    const list = team.Players || [];
    if (m.QueueID) this.matchQueue = String(m.QueueID).toLowerCase();
    else if (m.ProvisioningFlowID === 'CustomGame') this.matchQueue = 'custom';
    const players = await this.describePlayers(list, { pregame: true });
    const map = this.assets.map(m.MapID);
    let side = null;
    if (team.TeamID === 'Red') side = 'You attack first';
    else if (team.TeamID === 'Blue') side = 'You defend first';
    this.lockEndsAt = lockEndsAt(m, Date.now(), this.lockEndsAt && this.lockEndsAt.match === matchId ? this.lockEndsAt.at : null);
    this.lockEndsAt = this.lockEndsAt ? { match: matchId, at: this.lockEndsAt } : null;
    this.pregameInfo = Object.assign(this.describeAgentSelect(matchId, map ? map.name : null, modeLabel(m.Mode, m.QueueID)), {
      side,
      lockEndsAt: this.lockEndsAt ? this.lockEndsAt.at : null,
      // the lineup, for the Dodge log: agents and ranks only, no names
      team: players.map((p) => ({ agent: p.agent ? p.agent.name : null, tier: p.rank && p.rank.tier >= 3 ? p.rank.tier : null, locked: p.state === 'locked', self: p.isSelf, party: p.inParty })),
    });
    return {
      phase: 'pregame',
      lockEndsAt: this.lockEndsAt ? this.lockEndsAt.at : null,
      matchKey: this.matchKey(),
      map: map ? map.name : null,
      mode: modeLabel(m.Mode, m.QueueID),
      statsMode: statsMode(this.matchQueue),
      side,
      server: this.server,
      teams: [{ key: 'ally', title: 'Your team', players }],
    };
  }

  async ingame(matchId) {
    const m = await this.client.remote('glz', `core-game/v1/matches/${matchId}`);
    if (!m) return null;
    await this.enterMatch(matchId);
    this.server = serverName(m.GamePodID) || this.server;
    const self = this.selfId;
    const all = (m.Players || []).filter((p) => !p.IsCoach);
    const me = all.find((p) => p.Subject === self);
    const teamed = me && (me.TeamID === 'Red' || me.TeamID === 'Blue');
    const map = this.assets.map(m.MapID);
    const mm = m.MatchmakingData;
    if (mm && mm.QueueID) this.matchQueue = String(mm.QueueID).toLowerCase();
    else if (m.ProvisioningFlow === 'CustomGame') this.matchQueue = 'custom';
    const base = { phase: 'ingame', matchKey: this.matchKey(), map: map ? map.name : null, mode: modeLabel(m.ModeID, this.matchQueue), statsMode: statsMode(this.matchQueue), side: null, server: this.server };
    if (!teamed) {
      const players = await this.describePlayers(all, { pregame: false });
      // No teams (e.g. Deathmatch): everyone else counts as an opponent.
      return Object.assign(base, { teams: [{ key: 'all', title: 'Players', players }] });
    }
    const described = await this.describePlayers(all, { pregame: false });
    const ally = [];
    const enemy = [];
    all.forEach((p, i) => (p.TeamID === me.TeamID ? ally : enemy).push(described[i]));
    return Object.assign(base, {
      teams: [
        { key: 'ally', title: 'Your team', players: ally },
        { key: 'enemy', title: 'Enemy team', players: enemy },
      ],
    });
  }
}

module.exports = { Service, formGames, formOf, rankFromMmr, peakFromMmr, modeLabel, describeLobby, lockEndsAt, queueName, parsePenalties, parseQueueDelays, fingerprint, DELAYS };
