'use strict';
// Your Riot friends list, turned into plain rows for the Friends page. Pure:
// the requests are made by the Service (three local reads from the Riot
// Client: /chat/v4/friends, /chat/v4/presences and /chat/v4/friendrequests).
//
// What each friend is doing comes from their chat presence. For VALORANT the
// presence carries `private`, a base64 JSON blob. Riot has shipped two
// layouts of it and moves fields between them:
//   - flat: sessionLoopState, partyState, partySize, matchMap, queueId, ...
//     all at the top level;
//   - nested: matchPresenceData { sessionLoopState, provisioningFlow,
//     matchMap, queueId }, partyPresenceData { partyId, partyState,
//     partyAccessibility, partySize, maxPartySize, queueEntryTime,
//     partyOwnerMatchScoreAllyTeam, ... }, playerPresenceData { accountLevel,
//     competitiveTier, ... }, with a few (isIdle, queueId, partySize, scores)
//     sometimes still at the top.
// Field names were checked against public open-source readers of the same
// data (RadiantConnect's ValorantPresence, valpro-labs/riot-xmpp's
// ValorantPresenceData, valorant-rpc's riotchat decoder). Every field is
// looked up in the nested containers first and then at the top level, and
// every value is type-checked; anything unexpected is treated as unknown.
//
// Privacy: rows are keyed by account ID here, inside the main process only.
// The Service swaps the ID for an opaque ref before anything goes to the
// window. Nothing beyond what the Riot Client itself shows you about a friend
// is produced: status, map, mode, score, party size, rank tier and level.

const MAX_FRIENDS = 2000;
const MAX_PRIVATE = 64 * 1024;
const CONTAINERS = ['matchPresenceData', 'partyPresenceData', 'playerPresenceData'];

// Other Riot products a friend can be playing. Unknown products get a generic name.
const GAMES = {
  league_of_legends: 'League of Legends',
  bacon: 'Legends of Runeterra',
  lion: '2XKO',
};
const CLIENT_PRODUCTS = new Set(['riot_client', 'keystone']);
// Queues with no team score worth showing.
const NO_SCORE = new Set(['deathmatch', 'hurm', 'ggteam', 'snowball', 'newmap']);

const STATUSES = ['match', 'pregame', 'queue', 'menus', 'other-game', 'away', 'mobile', 'offline'];

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v : null);
const int = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null);

/** The decoded VALORANT private presence blob, or null. Never throws. */
const STATUS_ORDER = ['match', 'pregame', 'queue', 'menus', 'other-game', 'online', 'away', 'mobile', 'offline'];

function decodePrivate(value) {
  if (typeof value !== 'string' || !value || value.length > MAX_PRIVATE) return null;
  try {
    const s = value.trim();
    if (!/^[A-Za-z0-9+/=_-]+$/.test(s)) return null;
    const text = Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    const d = JSON.parse(text);
    return isObj(d) ? d : null;
  } catch {
    return null;
  }
}

/** Reads one field from the nested containers first, then the top level. */
function fieldReader(d) {
  const scopes = [];
  if (isObj(d)) {
    for (const c of CONTAINERS) if (isObj(d[c])) scopes.push(d[c]);
    scopes.push(d);
  }
  return (key) => {
    for (const s of scopes) if (Object.prototype.hasOwnProperty.call(s, key) && s[key] !== null && s[key] !== undefined) return s[key];
    return undefined;
  };
}

/** Riot's queue entry time (UTC) as ms, or null: "2024.08.01-12.34.56" (friends) or "2026-12-21T10:00:44.123456789Z" (your party). */
function parseQueueEntryTime(v) {
  if (typeof v !== 'string') return null;
  const iso = v.trim().match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?Z$/);
  if (iso) {
    const at = Date.parse(iso[1] + 'Z');
    return Number.isFinite(at) && at > Date.UTC(2020, 0, 1) ? at : null;
  }
  const m = v.trim().match(/^(\d{4})\.(\d{2})\.(\d{2})-(\d{2})\.(\d{2})\.(\d{2})$/);
  if (!m) return null;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  return Number.isFinite(t) && t > Date.UTC(2020, 0, 1) ? t : null;
}

/**
 * What one presence entry says about a friend. Returns
 * { status, game, map, mode, score, party, rank, level, queueSince } (status
 * one of STATUSES except 'offline').
 * opts: { assets (map(url) -> {name}), modeLabel(modePath, queueId), now }
 */
function describePresence(p, opts = {}) {
  const out = { status: 'menus', game: null, map: null, mode: null, score: null, party: null, rank: null, level: null, queueSince: null };
  if (!isObj(p)) return null;
  const product = str(p.product) ? p.product.toLowerCase() : '';
  const state = str(p.state) ? p.state.toLowerCase() : '';
  if (product !== 'valorant') {
    if (state === 'mobile') return Object.assign(out, { status: 'mobile' });
    if (CLIENT_PRODUCTS.has(product) || !product) return Object.assign(out, { status: state === 'away' ? 'away' : 'other-game', game: 'Riot Client' });
    let game = GAMES[product] || 'Another Riot game';
    if (product === 'league_of_legends') {
      const d = decodePrivate(p.private);
      const gm = d && str(d.gameMode);
      if (gm && gm.toUpperCase() === 'TFT') game = 'Teamfight Tactics';
    }
    return Object.assign(out, { status: state === 'away' ? 'away' : 'other-game', game });
  }

  const d = decodePrivate(p.private);
  if (!d || d.isValid === false) {
    if (state === 'mobile') return Object.assign(out, { status: 'mobile' });
    return Object.assign(out, { status: state === 'away' ? 'away' : 'menus' });
  }
  const f = fieldReader(d);
  const assets = opts.assets;
  const label = typeof opts.modeLabel === 'function' ? opts.modeLabel : (_m, q) => q || null;

  const loop = (str(f('sessionLoopState')) || '').toUpperCase();
  const partyState = (str(f('partyState')) || '').toUpperCase();
  const flow = str(f('provisioningFlow')) || '';
  const queueId = (str(f('queueId')) || '').toLowerCase();
  const mapUrl = str(f('matchMap')) || (loop !== 'MENUS' ? str(f('partyOwnerMatchMap')) : null);

  const size = int(f('partySize'));
  const max = int(f('maxPartySize'));
  if (size !== null && size > 0 && size <= 20) {
    const access = (str(f('partyAccessibility')) || '').toUpperCase();
    out.party = {
      size,
      max: max !== null && max >= size && max <= 20 ? max : null,
      open: access === 'OPEN' ? true : access === 'CLOSED' ? false : null,
    };
  }
  const tier = int(f('competitiveTier'));
  if (tier !== null && tier > 0 && tier <= 40) out.rank = { tier, rr: null };
  const level = int(f('accountLevel'));
  if (level !== null && level > 0 && level < 100000) out.level = level;

  const modeName = () => {
    if (/customgame/i.test(flow)) return 'Custom game';
    if (queueId) return label(null, queueId) || null;
    return null;
  };
  const mapName = () => {
    if (!mapUrl) return null;
    const m = assets && typeof assets.map === 'function' ? assets.map(mapUrl) : null;
    return m && m.name ? String(m.name) : null;
  };

  if (loop === 'INGAME') {
    out.status = 'match';
    out.map = mapName();
    out.mode = modeName();
    const us = int(f('partyOwnerMatchScoreAllyTeam'));
    const them = int(f('partyOwnerMatchScoreEnemyTeam'));
    if (us !== null && them !== null && us >= 0 && them >= 0 && us < 100 && them < 100 && !NO_SCORE.has(queueId) && !/customgame/i.test(flow)) {
      out.score = { us, them };
    }
  } else if (loop === 'PREGAME') {
    out.status = 'pregame';
    out.map = mapName();
    out.mode = modeName();
  } else if (partyState === 'MATCHMAKING' || partyState === 'STARTING_MATCHMAKING' || partyState === 'MATCHMADE_GAME_STARTING') {
    out.status = 'queue';
    out.mode = modeName();
    const t = parseQueueEntryTime(f('queueEntryTime'));
    const now = typeof opts.now === 'number' ? opts.now : Date.now();
    if (t !== null && t <= now + 60e3) out.queueSince = Math.min(t, now);
  } else {
    out.status = 'menus';
    if (/customgame/i.test(flow) || partyState.startsWith('CUSTOM_GAME')) out.mode = 'Custom game';
  }
  if (out.status === 'menus' && (state === 'away' || f('isIdle') === true)) out.status = 'away';
  return out;
}

// Which presence wins when a friend has several (one per product/device).
function presenceRank(p) {
  const product = str(p && p.product) ? p.product.toLowerCase() : '';
  const state = str(p && p.state) ? p.state.toLowerCase() : '';
  if (state === 'mobile') return 1;
  if (product === 'valorant') return 4;
  if (product && !CLIENT_PRODUCTS.has(product)) return 3;
  return 2;
}

/** { incoming, outgoing } counts from /chat/v4/friendrequests. */
function countRequests(raw) {
  const list = isObj(raw) && Array.isArray(raw.requests) ? raw.requests : [];
  let incoming = 0;
  let outgoing = 0;
  for (const r of list) {
    const s = isObj(r) ? str(r.subscription) : null;
    if (s === 'pending_in') incoming++;
    else if (s === 'pending_out') outgoing++;
  }
  return { incoming, outgoing };
}

const ID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const clean = (v, max) => {
  const s = str(v);
  if (!s) return '';
  return s.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
};

/**
 * Rows for every friend, keyed by account ID (main process only):
 * [{ id, name, tag, status, game, map, mode, score, party, rank, level,
 *    queueSince, lastOnlineAt, note }], sorted by name.
 * friendsRaw: /chat/v4/friends; presencesRaw: /chat/v4/presences.
 * opts: { assets, modeLabel, now, selfId }
 */
function buildFriends(friendsRaw, presencesRaw, opts = {}) {
  const friends = isObj(friendsRaw) && Array.isArray(friendsRaw.friends) ? friendsRaw.friends : [];
  const presences = isObj(presencesRaw) && Array.isArray(presencesRaw.presences) ? presencesRaw.presences : [];
  const self = str(opts.selfId) ? opts.selfId.toLowerCase() : null;

  const best = new Map(); // id -> presence entry
  for (const p of presences) {
    if (!isObj(p) || !str(p.puuid) || !ID_RE.test(p.puuid)) continue;
    const id = p.puuid.toLowerCase();
    const have = best.get(id);
    if (!have || presenceRank(p) > presenceRank(have)) best.set(id, p);
  }

  const rows = [];
  const seen = new Set();
  for (const fr of friends) {
    if (rows.length >= MAX_FRIENDS) break;
    if (!isObj(fr) || !str(fr.puuid) || !ID_RE.test(fr.puuid)) continue;
    const id = fr.puuid.toLowerCase();
    if (id === self || seen.has(id)) continue;
    seen.add(id);
    const pres = best.get(id);
    const name = clean(fr.game_name, 32) || (pres ? clean(pres.game_name, 32) : '') || 'Unknown';
    const tag = clean(fr.game_tag, 10) || (pres ? clean(pres.game_tag, 10) : '');
    const d = pres ? describePresence(pres, opts) : null;
    const row = {
      id,
      name,
      tag,
      status: d ? d.status : 'offline',
      game: d ? d.game : null,
      map: d ? d.map : null,
      mode: d ? d.mode : null,
      score: d ? d.score : null,
      party: d ? d.party : null,
      rank: d ? d.rank : null,
      level: d ? d.level : null,
      queueSince: d ? d.queueSince : null,
      lastOnlineAt: null,
      note: clean(fr.note, 200) || null,
    };
    if (row.status === 'offline') {
      const t = int(fr.last_online_ts);
      if (t !== null && t > Date.UTC(2009, 0, 1)) row.lastOnlineAt = t;
    }
    rows.push(row);
  }
  // busiest first: in a match, agent select, in queue, then the menus and the rest; A–Z within each
  const order = (st) => { const i = STATUS_ORDER.indexOf(st); return i < 0 ? STATUS_ORDER.length : i; };
  rows.sort((a, b) => order(a.status) - order(b.status) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.tag.localeCompare(b.tag));
  return rows;
}

/**
 * When each friend's current status began. `prev` is the Map kept between
 * reads (id -> { status, since }); it is updated in place. A status seen for
 * the first time has an unknown start (null), except a queue, whose entry
 * time the presence carries.
 */
function trackSince(prev, rows, now = Date.now()) {
  const alive = new Set();
  for (const r of rows) {
    alive.add(r.id);
    const key = r.status + '|' + (r.status === 'match' || r.status === 'pregame' ? r.map || '' : '');
    const was = prev.get(r.id);
    let since;
    if (!was) since = r.queueSince !== null && r.queueSince !== undefined ? r.queueSince : null;
    else if (was.key !== key) since = r.queueSince !== null && r.queueSince !== undefined ? r.queueSince : now;
    else since = was.since;
    prev.set(r.id, { key, since });
    r.since = r.status === 'offline' ? null : since;
  }
  for (const id of [...prev.keys()]) if (!alive.has(id)) prev.delete(id);
  return rows;
}

module.exports = {
  decodePrivate,
  fieldReader,
  describePresence,
  buildFriends,
  countRequests,
  trackSince,
  parseQueueEntryTime,
  STATUSES,
  GAMES,
};
