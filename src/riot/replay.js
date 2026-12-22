// 2D replays from match data. Pure: no requests, no files.
// Loaded two ways: require()d in the main process (and the tests), and as a plain
// <script> in the window (src/ui/replay.js adds it), where it sets
// window.ScoutReplayCore. So one copy of the timeline code serves both sides.
//
// Riot's match details record, for every kill, the time in the round and where
// every living player stood (and which way they looked) at that moment, plus
// where and when the spike was planted and defused. That is enough to draw a
// round on the minimap: positions are exact at those moments and estimated
// in between (likely ways over the floor from paths.js, else straight lines).
//
// Two steps:
//   fromMatchDetails(raw, { selfId, namesInMatch, assets }) -> "source": the match
//     without any account ID (players become opaque refs 'p0'..'p11'), every player's
//     Riot ID from the match data, as the scoreboard shows them. This is what is saved and sent to the window.
//   buildReplay(source, map) -> per-round timelines in minimap units (0..1 from the
//     top-left of the minimap picture), using the map's transform from the public
//     catalogue, or a fitted box when the transform is unknown.
// frameAt(round, refs, t) gives every dot at time t. The notes helpers at the end
// decide when your storyboard notes show while watching.

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.ScoutReplayCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const ROUND_MS = 100 * 1000; // combat phase of a round
const SPIKE_MS = 45 * 1000; // spike timer after the plant
const TAIL_MS = 2000; // a little time after the deciding moment
const MIN_ROUND_MS = 5000;
const MAX_ROUND_MS = ROUND_MS + SPIKE_MS + 10 * 1000;
const MAX_PLAYERS = 12;
const MAX_ROUNDS = 60;
const MAX_KILLS = 40; // per round
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF_RE = /^p\d{1,2}$/;
const TEAMS = new Set(['Red', 'Blue']);

const HOW = {
  Eliminated: 'Elimination',
  'Bomb detonated': 'Spike detonated',
  'Bomb defused': 'Spike defused',
  'Round timer expired': 'Time ran out',
  Surrendered: 'Surrender',
};
const HOW_BY_CODE = { Elimination: 'Elimination', Detonate: 'Spike detonated', Defuse: 'Spike defused', Surrendered: 'Surrender' };

// Riot's fixed IDs for the guns, so a replay can name them without asking anyone.
const WEAPONS = Object.freeze({
  '63e6c2b6-4a8e-869c-3d4c-e38355226584': 'Odin',
  '55d8a0f4-4274-ca67-fe2c-06ab45efdf58': 'Ares',
  '9c82e19d-4575-0200-1a81-3eacf00cf872': 'Vandal',
  '8db0a1bf-4a50-832a-4566-faaaa6d250ca': 'Warden',
  'ae3de142-4d85-2547-dd26-4e90bed35cf7': 'Bulldog',
  'ee8e8d15-496b-07ac-e5f6-8fae5d4c7b1a': 'Phantom',
  'ec845bf4-4f79-ddda-a3da-0db3774b2794': 'Judge',
  '910be174-449b-c412-ab22-d0873436b21b': 'Bucky',
  '44d4e95c-4157-0037-81b2-17841bf2e8e3': 'Frenzy',
  '29a0cfab-485b-f5d5-779a-b59f85e204a8': 'Classic',
  '410b2e0b-4ceb-1321-1727-20858f7f3477': 'Bandit',
  '1baa85b4-4c70-1284-64bb-6481dfc3bb4e': 'Ghost',
  'e336c6b8-418d-9340-d77f-7a9e4cfe0702': 'Sheriff',
  '42da8ccc-40d5-affc-beec-15aa47b42eda': 'Shorty',
  'a03b24d3-4319-996d-0f8c-94bbfba1dfc7': 'Operator',
  '4ade7faa-4cf1-8376-95ef-39884480959b': 'Guardian',
  '5f0aaf7a-4289-3998-d5ff-eb9a5cf7ef5c': 'Outlaw',
  'c4883e50-4494-202c-3ec3-6b8a9284f00b': 'Marshal',
  '462080d1-4035-2937-7c09-27aa2a5c27a7': 'Spectre',
  'f7e1b454-4ad4-1063-ec0a-159e56b58941': 'Stinger',
  '2f59173c-4bed-b6c3-2191-dea9b58be9c7': 'Melee',
});
/** What a kill was made with: { gun: { id, name, icon } }, { slot: 'C'|'Q'|'E'|'X' } or {} when the data doesn't say. */
function killTool(k) {
  const w = String((k && k.weapon) || '');
  const id = w.toLowerCase();
  if (WEAPONS[id]) return { gun: gunOf(id) };
  if (/^melee$/i.test((k && k.kind) || '')) return { gun: gunOf('2f59173c-4bed-b6c3-2191-dea9b58be9c7') };
  const slot = { grenadeability: 'C', ability1: 'Q', ability2: 'E', ultimate: 'X' }[id];
  return slot ? { slot } : {};
}
function gunOf(id) {
  const key = String(id || '').toLowerCase();
  return WEAPONS[key] ? { id: key, name: WEAPONS[key], icon: `https://media.valorant-api.com/weapons/${key}/killstreamicon.png` } : null;
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const str = (v, max = 64) => (typeof v === 'string' ? v.slice(0, max) : '');
const round3 = (n) => Math.round(n * 1e4) / 1e4;

// ---------------------------------------------------------------------------
// Minimap transform (valorant-api.com /v1/maps): the axes are swapped.
//   u = location.y * xMultiplier + xScalarToAdd
//   v = location.x * yMultiplier + yScalarToAdd

/** The four numbers from a catalogue map entry (flat, or under .transform / .minimap), or null. */
function normTransform(map) {
  if (!map || typeof map !== 'object') return null;
  const cands = [map, map.transform, map.minimap, map.mapTransform].filter((x) => x && typeof x === 'object');
  for (const c of cands) {
    const xm = c.xMultiplier;
    const ym = c.yMultiplier;
    const xs = c.xScalarToAdd;
    const ys = c.yScalarToAdd;
    if ([xm, ym, xs, ys].every(isNum) && (xm !== 0 || ym !== 0)) return { xm, ym, xs, ys };
  }
  return null;
}

/** Game location {x, y} -> minimap {u, v} with a transform, or null. */
function toMinimap(loc, tf) {
  if (!loc || !tf || !isNum(loc.x) || !isNum(loc.y)) return null;
  return { u: loc.y * tf.xm + tf.xs, v: loc.x * tf.ym + tf.ys };
}

/**
 * A game view angle (radians) as an angle on the minimap (radians, 0 = right,
 * clockwise because v grows downwards). Game direction (cos a, sin a) on (x, y);
 * on the minimap u follows y and v follows x.
 */
function viewToMinimap(rad, tf) {
  if (!isNum(rad) || !tf) return null;
  const du = Math.sin(rad) * tf.xm;
  const dv = Math.cos(rad) * tf.ym;
  if (du === 0 && dv === 0) return null;
  return Math.atan2(dv, du);
}

/** A transform that fits every location of the match into 0.05..0.95 (no catalogue entry). */
function fitTransform(locs) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const l of locs) {
    if (!l || !isNum(l.x) || !isNum(l.y)) continue;
    if (l.x < minX) minX = l.x;
    if (l.x > maxX) maxX = l.x;
    if (l.y < minY) minY = l.y;
    if (l.y > maxY) maxY = l.y;
  }
  if (!isFinite(minX)) return { xm: 1e-4, ym: -1e-4, xs: 0.5, ys: 0.5 };
  const span = Math.max(maxX - minX, maxY - minY, 1);
  const k = 0.9 / span;
  // Same orientation as the real minimaps (u follows y, v follows -x), centred.
  const cy = (minY + maxY) / 2;
  const cx = (minX + maxX) / 2;
  return { xm: k, ym: -k, xs: 0.5 - cy * k, ys: 0.5 + cx * k };
}

// ---------------------------------------------------------------------------
// Match details -> id-free source

let modeLabelFn = null;
/** Deathmatch and Team Deathmatch have no rounds: Replays leaves them out. */
function isDeathmatch(mode, queue) {
  const m = String(mode || '').toLowerCase();
  const q = String(queue || '').toLowerCase();
  return m.includes('deathmatch') || q === 'deathmatch' || q === 'hurm';
}

function modeLabel(gameMode, queueID) {
  if (!modeLabelFn) {
    try {
      modeLabelFn = require('./service').modeLabel;
    } catch {
      modeLabelFn = () => null;
    }
  }
  try {
    return modeLabelFn(gameMode, queueID) || '';
  } catch {
    return '';
  }
}

const weaponId = (w) => (typeof w === 'string' && WEAPONS[w.toLowerCase()] ? w.toLowerCase() : null);

function loc(l) {
  return l && isNum(l.x) && isNum(l.y) ? { x: Math.round(l.x), y: Math.round(l.y) } : null;
}

/**
 * Riot match details -> replay source with no account IDs.
 * @param {object} raw full match-details response
 * @param {object} opts
 * @param {string} [opts.selfId] whose view (you, or another account of yours)
 * @param {Map<string,{name,tag}>} [opts.namesInMatch] players seen with a visible name in this match
 * @param {{agent(id), map(url)}} [opts.assets]
 * @returns {object|null}
 */
function fromMatchDetails(raw, opts = {}) {
  if (!raw || !raw.matchInfo || !Array.isArray(raw.players)) return null;
  const { selfId = null, assets = null } = opts;
  const seen = opts.namesInMatch instanceof Map ? opts.namesInMatch : new Map();
  const mi = raw.matchInfo;
  const people = raw.players.filter((p) => p && typeof p.subject === 'string' && p.subject && !p.isObserver).slice(0, MAX_PLAYERS);
  const refOf = new Map();
  people.forEach((p, i) => refOf.set(p.subject, 'p' + i));
  const ref = (id) => (typeof id === 'string' && refOf.has(id) ? refOf.get(id) : null);
  const sameId = (a, b) => typeof a === 'string' && typeof b === 'string' && a !== '' && a.toLowerCase() === b.toLowerCase();
  const me = people.find((p) => sameId(p.subject, selfId)) || null;
  const myParty = me && me.partyId ? me.partyId : null;

  const players = people.map((p) => {
    const isSelf = sameId(p.subject, selfId);
    const inParty = !isSelf && !!myParty && p.partyId === myParty;
    let name = null;
    let tag = '';
    // A finished match: every player's Riot ID from the match data (hiding applies to live matches only).
    if (p.gameName) {
      name = str(String(p.gameName), 32);
      tag = p.tagLine ? str(String(p.tagLine), 8) : '';
    } else {
      const s = seen.get(p.subject);
      if (s && s.name) {
        name = str(String(s.name), 32);
        tag = s.tag ? str(String(s.tag), 8) : '';
      }
    }
    const a = assets && typeof assets.agent === 'function' ? assets.agent(p.characterId) : null;
    const st = p.stats || {};
    return {
      ref: refOf.get(p.subject),
      team: TEAMS.has(p.teamId) ? p.teamId : null,
      agentId: typeof p.characterId === 'string' && UUID_RE.test(p.characterId) ? p.characterId.toLowerCase() : null,
      agent: a ? { name: str(a.name, 32), icon: typeof a.icon === 'string' ? a.icon : null } : null,
      name,
      tag,
      isSelf,
      inParty,
      tier: isNum(p.competitiveTier) ? p.competitiveTier : 0,
      k: isNum(st.kills) ? st.kills : null,
      d: isNum(st.deaths) ? st.deaths : null,
      // Utility: Riot's match data has only whole-match cast counts per player (no per-cast times).
      casts: castsOf(st.abilityCasts),
    };
  });

  const where = (list) =>
    (Array.isArray(list) ? list : [])
      .map((pl) => {
        const r = pl && ref(pl.subject);
        const l = pl && loc(pl.location);
        if (!r || !l) return null;
        return { ref: r, x: l.x, y: l.y, view: isNum(pl.viewRadians) ? round3(pl.viewRadians) : null };
      })
      .filter(Boolean);

  const killOf = (k) => {
    if (!k || !isNum(k.roundTime)) return null;
    const victim = ref(k.victim);
    if (!victim) return null;
    const fd = k.finishingDamage || {};
    return {
      time: Math.max(0, Math.round(k.roundTime)),
      killer: ref(k.killer),
      victim,
      assists: (Array.isArray(k.assistants) ? k.assistants : []).map(ref).filter(Boolean).slice(0, 4),
      at: loc(k.victimLocation),
      players: where(k.playerLocations),
      kind: str(fd.damageType, 16) || null,
      weapon: typeof fd.damageItem === 'string' && UUID_RE.test(fd.damageItem) ? fd.damageItem.toLowerCase() : str(fd.damageItem, 24) || null,
    };
  };

  const topKills = Array.isArray(raw.kills) ? raw.kills : [];
  const rounds = (Array.isArray(raw.roundResults) ? raw.roundResults : [])
    .filter((r) => r && isNum(r.roundNum))
    .sort((a, b) => a.roundNum - b.roundNum)
    .slice(0, MAX_ROUNDS)
    .map((r) => {
      let kills = [];
      for (const ps of r.playerStats || []) for (const k of (ps && ps.kills) || []) kills.push(k);
      if (!kills.length) kills = topKills.filter((k) => k && k.round === r.roundNum);
      const seenKill = new Set();
      const ks = kills
        .map(killOf)
        .filter((k) => {
          if (!k) return false;
          const key = k.time + ':' + k.victim;
          if (seenKill.has(key)) return false;
          seenKill.add(key);
          return true;
        })
        .sort((a, b) => a.time - b.time)
        .slice(0, MAX_KILLS);
      const plant =
        isNum(r.plantRoundTime) && r.plantRoundTime > 0 && (r.bombPlanter || r.plantLocation)
          ? {
              time: Math.round(r.plantRoundTime),
              site: /^[ABC]$/.test(r.plantSite) ? r.plantSite : null,
              at: loc(r.plantLocation),
              by: ref(r.bombPlanter),
              players: where(r.plantPlayerLocations),
            }
          : null;
      const defuse =
        isNum(r.defuseRoundTime) && r.defuseRoundTime > 0 && (r.bombDefuser || r.defuseLocation)
          ? {
              time: Math.round(r.defuseRoundTime),
              at: loc(r.defuseLocation),
              by: ref(r.bombDefuser),
              players: where(r.defusePlayerLocations),
            }
          : null;
      const economy = (Array.isArray(r.playerEconomies) ? r.playerEconomies : [])
        .map((e) => {
          const rr = e && ref(e.subject);
          if (!rr) return null;
          return {
            ref: rr,
            loadout: isNum(e.loadoutValue) ? e.loadoutValue : null,
            spent: isNum(e.spent) ? e.spent : null,
            remaining: isNum(e.remaining) ? e.remaining : null,
            weapon: weaponId(e.weapon),
          };
        })
        .filter(Boolean);
      return {
        n: r.roundNum,
        winningTeam: TEAMS.has(r.winningTeam) ? r.winningTeam : null,
        how: HOW[r.roundResult] || HOW_BY_CODE[r.roundResultCode] || '',
        code: str(r.roundResultCode, 24),
        plant,
        defuse,
        kills: ks,
        economy,
      };
    });

  const teams = Array.isArray(raw.teams) ? raw.teams : [];
  let score = null;
  let result = null;
  if (me && TEAMS.has(me.teamId)) {
    const mine = teams.find((t) => t && t.teamId === me.teamId);
    const other = teams.find((t) => t && TEAMS.has(t.teamId) && t.teamId !== me.teamId);
    if (mine && other) score = { us: mine.roundsWon | 0, them: other.roundsWon | 0 };
    if (mine) result = mine.won ? 'win' : score && score.us === score.them ? 'draw' : 'loss';
  }
  const m = assets && typeof assets.map === 'function' ? assets.map(mi.mapId) : null;

  return {
    v: 1,
    matchId: typeof mi.matchId === 'string' && /^[0-9a-zA-Z-]{1,64}$/.test(mi.matchId) ? mi.matchId : null,
    mapId: str(mi.mapId, 96),
    map: (m && str(m.name, 32)) || str(String(mi.mapId || '').split('/').filter(Boolean).pop() || '', 32) || 'Unknown map',
    mode: str(modeLabel(mi.gameMode, mi.queueID), 32),
    queue: str(mi.queueID, 32),
    at: isNum(mi.gameStartMillis) ? mi.gameStartMillis : null,
    durationMs: isNum(mi.gameLengthMillis) ? mi.gameLengthMillis : null,
    myTeam: me && TEAMS.has(me.teamId) ? me.teamId : null,
    score,
    result,
    players,
    rounds,
  };
}

// ---------------------------------------------------------------------------
// Validation of a source coming back from disk (or anywhere else)

function cleanWhere(list) {
  return (Array.isArray(list) ? list : [])
    .slice(0, MAX_PLAYERS)
    .map((p) => (p && REF_RE.test(p.ref) && isNum(p.x) && isNum(p.y) ? { ref: p.ref, x: p.x, y: p.y, view: isNum(p.view) ? p.view : null } : null))
    .filter(Boolean);
}
const cleanLoc = (l) => (l && isNum(l.x) && isNum(l.y) ? { x: l.x, y: l.y } : null);
const cleanRef = (r) => (typeof r === 'string' && REF_RE.test(r) ? r : null);
const cleanTime = (t) => (isNum(t) ? clamp(Math.round(t), 0, MAX_ROUND_MS) : null);

/** A source with only known fields, checked types and sizes; null if unusable. Never keeps unknown fields. */
/** { C, Q, E, X } whole-match ability casts, from Riot's abilityCasts or an already-clean copy; null when none. */
function castsOf(a) {
  if (!a || typeof a !== 'object') return null;
  const n = (v) => (isNum(v) && v >= 0 ? Math.min(999, Math.round(v)) : null);
  const out = { C: n(a.C != null ? a.C : a.grenadeCasts), Q: n(a.Q != null ? a.Q : a.ability1Casts), E: n(a.E != null ? a.E : a.ability2Casts), X: n(a.X != null ? a.X : a.ultimateCasts) };
  return Object.values(out).some((v) => v != null) ? out : null;
}

function sanitizeSource(s) {
  if (!s || typeof s !== 'object' || !Array.isArray(s.players) || !Array.isArray(s.rounds)) return null;
  const players = s.players
    .slice(0, MAX_PLAYERS)
    .map((p) => {
      if (!p || !REF_RE.test(p.ref)) return null;
      return {
        ref: p.ref,
        team: TEAMS.has(p.team) ? p.team : null,
        agentId: typeof p.agentId === 'string' && UUID_RE.test(p.agentId) ? p.agentId.toLowerCase() : null,
        agent:
          p.agent && typeof p.agent === 'object'
            ? { name: str(p.agent.name, 32), icon: typeof p.agent.icon === 'string' && /^https:\/\/media\.valorant-api\.com\//.test(p.agent.icon) ? p.agent.icon.slice(0, 200) : null }
            : null,
        name: typeof p.name === 'string' && p.name ? str(p.name, 32) : null,
        tag: str(p.tag, 8),
        isSelf: p.isSelf === true,
        inParty: p.inParty === true,
        tier: isNum(p.tier) ? clamp(Math.round(p.tier), 0, 30) : 0,
        k: isNum(p.k) ? p.k : null,
        d: isNum(p.d) ? p.d : null,
        casts: castsOf(p.casts),
      };
    })
    .filter(Boolean);
  if (!players.length) return null;
  const rounds = s.rounds.slice(0, MAX_ROUNDS).map((r, i) => {
    r = r && typeof r === 'object' ? r : {};
    const ev = (e, withSite) => {
      if (!e || !isNum(e.time)) return null;
      const out = { time: cleanTime(e.time), at: cleanLoc(e.at), by: cleanRef(e.by), players: cleanWhere(e.players) };
      if (withSite) out.site = /^[ABC]$/.test(e.site) ? e.site : null;
      return out;
    };
    return {
      n: isNum(r.n) ? Math.round(r.n) : i,
      winningTeam: TEAMS.has(r.winningTeam) ? r.winningTeam : null,
      how: str(r.how, 32),
      code: str(r.code, 24),
      plant: ev(r.plant, true),
      defuse: ev(r.defuse, false),
      kills: (Array.isArray(r.kills) ? r.kills : [])
        .slice(0, MAX_KILLS)
        .map((k) =>
          k && isNum(k.time) && cleanRef(k.victim)
            ? {
                time: cleanTime(k.time),
                killer: cleanRef(k.killer),
                victim: k.victim,
                assists: (Array.isArray(k.assists) ? k.assists : []).map(cleanRef).filter(Boolean).slice(0, 4),
                at: cleanLoc(k.at),
                players: cleanWhere(k.players),
                kind: str(k.kind, 16) || null,
                weapon: str(k.weapon, 40) || null,
              }
            : null
        )
        .filter(Boolean),
      economy: (Array.isArray(r.economy) ? r.economy : [])
        .slice(0, MAX_PLAYERS)
        .map((e) =>
          e && cleanRef(e.ref)
            ? { ref: e.ref, loadout: isNum(e.loadout) ? e.loadout : null, spent: isNum(e.spent) ? e.spent : null, remaining: isNum(e.remaining) ? e.remaining : null, weapon: weaponId(e.weapon) }
            : null
        )
        .filter(Boolean),
    };
  });
  return {
    v: 1,
    matchId: typeof s.matchId === 'string' && /^[0-9a-zA-Z-]{1,64}$/.test(s.matchId) ? s.matchId : null,
    mapId: str(s.mapId, 96),
    map: str(s.map, 32) || 'Unknown map',
    mode: str(s.mode, 32),
    queue: str(s.queue, 32),
    at: isNum(s.at) ? s.at : null,
    durationMs: isNum(s.durationMs) ? s.durationMs : null,
    myTeam: TEAMS.has(s.myTeam) ? s.myTeam : null,
    score: s.score && isNum(s.score.us) && isNum(s.score.them) ? { us: s.score.us, them: s.score.them } : null,
    result: ['win', 'loss', 'draw'].includes(s.result) ? s.result : null,
    players,
    rounds,
  };
}

// ---------------------------------------------------------------------------
// Source -> per-round timelines

/** Rounds per half for a queue (side swap). */
function halfLength(queue, mode) {
  const q = String(queue || '').toLowerCase();
  const m = String(mode || '').toLowerCase();
  if (q === 'swiftplay' || m.includes('swiftplay')) return 4;
  if (q === 'spikerush' || m.includes('spike rush')) return 3;
  return 12;
}

/** Which team attacks in round n (0-based), by the usual rule: Red attacks first. */
function attackersFor(n, half) {
  if (n < half * 2) return n < half ? 'Red' : 'Blue';
  // overtime: sides swap every round, starting the way the match started
  return (n - half * 2) % 2 === 0 ? 'Red' : 'Blue';
}

/**
 * A defuse time that is earlier than the plant was counted from the plant (some
 * match data does that): put it on the round clock. Returns ms from round start.
 */
function defuseTime(r) {
  if (!r.defuse) return null;
  const d = r.defuse.time;
  if (r.plant && d < r.plant.time && d <= SPIKE_MS) return r.plant.time + d;
  return d;
}

/**
 * How the round ended: 'defuse' | 'detonate' | 'time' | 'elimination' | 'surrender'.
 * Uses Riot's result when there is one; otherwise works it out from the events
 * (ctx.attackers and ctx.teamOf, when known, tell a time-out from an elimination).
 */
function roundEnd(r, ctx) {
  const txt = (r.how || '') + ' ' + (r.code || '');
  if (r.defuse || /defuse/i.test(txt)) return 'defuse';
  if (/detonat/i.test(txt)) return 'detonate';
  if (/time ran out|timer/i.test(txt)) return 'time';
  if (/surrender/i.test(txt)) return 'surrender';
  if (/eliminat/i.test(txt)) return 'elimination';
  // no result given: infer it
  const teamOf = ctx && ctx.teamOf;
  const dead = { Red: 0, Blue: 0 };
  const alive = { Red: 0, Blue: 0 };
  if (teamOf) {
    for (const t of teamOf.values()) if (alive[t] !== undefined) alive[t]++;
    const seen = new Set();
    for (const k of r.kills) if (!seen.has(k.victim)) { seen.add(k.victim); const t = teamOf.get(k.victim); if (dead[t] !== undefined) dead[t]++; }
  }
  const wiped = teamOf ? ['Red', 'Blue'].some((t) => alive[t] > 0 && dead[t] >= alive[t]) : false;
  if (wiped) return 'elimination';
  if (r.plant) return 'detonate';
  if (teamOf) return 'time';
  return r.kills.length ? 'elimination' : 'time';
}

/**
 * How long a round lasts on the timeline (ms): from 0 to its real end, plus a short
 * tail. Elimination ends at the last kill; a plant runs the 45 s spike timer to
 * detonation; a defuse ends at the defuse; a time-out runs the full 100 s.
 */
function roundLength(r, ctx) {
  const lastKill = r.kills.length ? r.kills[r.kills.length - 1].time : 0;
  const plantT = r.plant ? r.plant.time : 0;
  const how = roundEnd(r, ctx);
  let end;
  if (how === 'defuse') end = defuseTime(r) !== null ? defuseTime(r) : r.plant ? plantT + SPIKE_MS : lastKill;
  else if (how === 'detonate') end = r.plant ? plantT + SPIKE_MS : Math.max(lastKill, ROUND_MS);
  else if (how === 'time') end = r.plant ? plantT + SPIKE_MS : ROUND_MS;
  else end = lastKill;
  end = Math.max(end, lastKill, plantT);
  return clamp(end + TAIL_MS, MIN_ROUND_MS, MAX_ROUND_MS);
}

/**
 * Per-round timelines in minimap units.
 * @param {object} source  from fromMatchDetails (or a saved replay)
 * @param {object} [map]   catalogue entry for the map (with the minimap transform), if known
 */
function buildReplay(source, map) {
  const src = sanitizeSource(source);
  if (!src) return null;
  let tf = normTransform(map);
  const exact = !!tf;
  if (!tf) {
    const all = [];
    for (const r of src.rounds) {
      for (const k of r.kills) {
        if (k.at) all.push(k.at);
        for (const p of k.players) all.push(p);
      }
      for (const e of [r.plant, r.defuse]) if (e) for (const p of e.players) all.push(p);
    }
    tf = fitTransform(all);
  }
  const P = (l) => {
    const m = toMinimap(l, tf);
    return m ? { u: round3(m.u), v: round3(m.v) } : null;
  };
  const dirOf = (rad) => {
    const d = viewToMinimap(rad, tf);
    return d === null ? null : round3(d);
  };
  const myTeam = src.myTeam;
  const side = (team) => (!myTeam || !team ? (team === 'Blue' ? 'enemy' : 'ally') : team === myTeam ? 'ally' : 'enemy');
  const teamOf = new Map(src.players.map((p) => [p.ref, p.team]));
  const half = halfLength(src.queue, src.mode);

  const rounds = src.rounds.map((r, index) => {
    const tracks = {};
    const deaths = {};
    const add = (ref, t, at, view) => {
      if (!ref || !at) return;
      const list = (tracks[ref] = tracks[ref] || []);
      if (list.some((s) => s.t === t)) return; // first sample at a moment wins
      list.push({ t, u: at.u, v: at.v, dir: view });
    };
    const eventPlayers = (time, players) => {
      for (const p of players) add(p.ref, time, P(p), dirOf(p.view));
    };
    const kills = r.kills.map((k) => {
      eventPlayers(k.time, k.players);
      const vAt = P(k.at) || (k.players.find((p) => p.ref === k.victim) ? P(k.players.find((p) => p.ref === k.victim)) : null);
      add(k.victim, k.time, vAt, null);
      if (deaths[k.victim] === undefined) deaths[k.victim] = { t: k.time, u: vAt ? vAt.u : null, v: vAt ? vAt.v : null };
      const kp = k.killer ? k.players.find((p) => p.ref === k.killer) : null;
      const kAt = kp ? P(kp) : null;
      return {
        t: k.time,
        killer: k.killer,
        victim: k.victim,
        assists: k.assists,
        kind: k.kind,
        weapon: k.weapon,
        from: kAt,
        to: vAt,
      };
    });
    let plant = null;
    if (r.plant) {
      eventPlayers(r.plant.time, r.plant.players);
      const at = P(r.plant.at);
      if (r.plant.by && at) add(r.plant.by, r.plant.time, at, null);
      plant = { t: r.plant.time, site: r.plant.site, by: r.plant.by, u: at ? at.u : null, v: at ? at.v : null };
    }
    let defuse = null;
    if (r.defuse) {
      r = Object.assign({}, r, { defuse: Object.assign({}, r.defuse, { time: defuseTime(r) }) });
      eventPlayers(r.defuse.time, r.defuse.players);
      const at = P(r.defuse.at) || (plant && plant.u !== null ? { u: plant.u, v: plant.v } : null);
      if (r.defuse.by && at) add(r.defuse.by, r.defuse.time, at, null);
      defuse = { t: r.defuse.time, by: r.defuse.by, u: at ? at.u : null, v: at ? at.v : null };
    }
    for (const ref of Object.keys(tracks)) {
      tracks[ref].sort((a, b) => a.t - b.t);
      // nothing after a death
      if (deaths[ref]) tracks[ref] = tracks[ref].filter((s) => s.t <= deaths[ref].t);
    }
    let attackers = attackersFor(r.n, half);
    if (plant && plant.by && teamOf.get(plant.by)) attackers = teamOf.get(plant.by);
    else if (defuse && defuse.by && teamOf.get(defuse.by)) attackers = teamOf.get(defuse.by) === 'Red' ? 'Blue' : 'Red';
    const winner = r.winningTeam ? side(r.winningTeam) : null;
    const gear = {};
    for (const e of r.economy) gear[e.ref] = { gun: gunOf(e.weapon), loadout: e.loadout, remaining: e.remaining };
    return {
      index,
      gear,
      n: r.n + 1,
      winner,
      how: r.how,
      attackers,
      youAttack: myTeam ? attackers === myTeam : null,
      duration: roundLength(r, { teamOf }),
      detonated: !!(r.plant && roundEnd(r, { teamOf }) === 'detonate'),
      plant,
      defuse,
      kills,
      tracks,
      deaths,
    };
  });

  return {
    v: 1,
    matchId: src.matchId,
    mapId: src.mapId,
    map: src.map,
    mode: src.mode,
    at: src.at,
    score: src.score,
    result: src.result,
    exact,
    players: src.players.map((p) => ({
      ref: p.ref,
      team: p.team,
      side: side(p.team),
      agentId: p.agentId,
      agent: p.agent,
      // the scoreboard rule: a name only where it was shown; otherwise the agent
      label: p.name ? p.name : p.agent ? p.agent.name : 'Unknown agent',
      shownName: !!p.name,
      tag: p.name ? p.tag : '',
      isSelf: p.isSelf,
      inParty: p.inParty,
      casts: p.casts || null,
    })),
    rounds,
  };
}

// ---------------------------------------------------------------------------
// Positions at a moment.
const FRAME_EXACT_MS = 60;
const FLASH_MS = 1200;

function lerpAngle(a, b, f) {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return a + d * f;
}

/** One player's place at time t: { u, v, dir, alive, estimated } or null when never seen this round. */
function placeAt(round, ref, t) {
  const track = (round.tracks && round.tracks[ref]) || [];
  const death = round.deaths && round.deaths[ref];
  if (death && t >= death.t) {
    if (death.u === null || death.u === undefined) return null;
    return { u: death.u, v: death.v, dir: null, alive: false, estimated: false };
  }
  if (!track.length) return null;
  if (t <= track[0].t) {
    const s = track[0];
    return { u: s.u, v: s.v, dir: s.dir, alive: true, estimated: !!s.est || s.t - t > FRAME_EXACT_MS };
  }
  const last = track[track.length - 1];
  if (t >= last.t) return { u: last.u, v: last.v, dir: last.dir, alive: true, estimated: !!last.est || t - last.t > FRAME_EXACT_MS };
  let i = 0;
  while (i < track.length - 1 && track[i + 1].t < t) i++;
  const a = track[i];
  const b = track[i + 1];
  const f = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
  let dir = null;
  if (a.dir !== null && a.dir !== undefined && b.dir !== null && b.dir !== undefined) dir = lerpAngle(a.dir, b.dir, f);
  else dir = a.dir !== null && a.dir !== undefined ? a.dir : b.dir !== undefined ? b.dir : null;
  const near = (!a.est && t - a.t <= FRAME_EXACT_MS) || (!b.est && b.t - t <= FRAME_EXACT_MS);
  return { u: a.u + (b.u - a.u) * f, v: a.v + (b.v - a.v) * f, dir, alive: true, estimated: !near };
}

/**
 * Dots that would cover each other, moved just far enough apart to tell them apart.
 * spots: [{ ref, u, v, fixed }]; gap: how far apart two dots should be (map units); no dot
 * moves further than one and a half times that. Returns { ref: { u, v } }. The same input always gives the same result.
 */
function spreadDots(spots, gap) {
  const at = spots.map((s) => ({ ref: s.ref, u: s.u, v: s.v, u0: s.u, v0: s.v, fixed: !!s.fixed }));
  // a hair's breadth in different directions, so a queue of players fans out instead of staying in line
  at.forEach((p, i) => {
    if (p.fixed) return;
    p.u += Math.cos(i * 2.4) * gap * 0.03;
    p.v += Math.sin(i * 2.4) * gap * 0.03;
  });
  for (let pass = 0; pass < 40; pass++) {
    let moved = false;
    for (let i = 0; i < at.length; i++) {
      for (let j = i + 1; j < at.length; j++) {
        const a = at[i];
        const b = at[j];
        let du = b.u - a.u;
        let dv = b.v - a.v;
        let d = Math.hypot(du, dv);
        if (d >= gap * 0.995) continue;
        if (d < 1e-5) {
          const ang = ((i * 7 + j * 3) % 16) * (Math.PI / 8);
          du = Math.cos(ang);
          dv = Math.sin(ang);
          d = 1;
        }
        const push = gap - (d === 1 ? 0 : d);
        const share = a.fixed && b.fixed ? 0 : a.fixed || b.fixed ? 1 : 0.5;
        if (!a.fixed) (a.u -= (du / d) * push * share), (a.v -= (dv / d) * push * share);
        if (!b.fixed) (b.u += (du / d) * push * share), (b.v += (dv / d) * push * share);
        moved = true;
      }
    }
    if (!moved) break;
  }
  const out = {};
  for (const p of at) {
    const d = Math.hypot(p.u - p.u0, p.v - p.v0);
    const k = d < gap * 0.031 ? 0 : d > gap * 1.5 ? (gap * 1.5) / d : 1;
    out[p.ref] = { u: p.u0 + (p.u - p.u0) * k, v: p.v0 + (p.v - p.v0) * k };
  }
  return out;
}

/** The match as it stood at time t of a round: { ref: { k, d, a } } and rounds won before it. */
function standings(replay, index, t) {
  const stats = {};
  for (const p of replay.players) stats[p.ref] = { k: 0, d: 0, a: 0 };
  const sideOf = new Map(replay.players.map((p) => [p.ref, p.side]));
  let us = 0;
  let them = 0;
  replay.rounds.forEach((r, i) => {
    if (i > index) return;
    if (i < index) {
      if (r.winner === 'ally') us++;
      else if (r.winner === 'enemy') them++;
    }
    for (const k of r.kills) {
      if (i === index && k.t > t) continue;
      if (stats[k.victim]) stats[k.victim].d++;
      if (k.killer && k.killer !== k.victim && stats[k.killer] && sideOf.get(k.killer) !== sideOf.get(k.victim)) stats[k.killer].k++;
      for (const a of k.assists || []) if (stats[a]) stats[a].a++;
    }
  });
  return { stats, us, them };
}

/** Everything drawn at time t of a round. */
function frameAt(round, refs, t) {
  const players = {};
  for (const ref of refs) players[ref] = placeAt(round, ref, t);
  const flashes = round.kills.filter((k) => k.t <= t && t - k.t < FLASH_MS).map((k) => ({ kill: k, age: (t - k.t) / FLASH_MS }));
  let spike = null;
  if (round.plant && t >= round.plant.t) {
    const defused = !!(round.defuse && t >= round.defuse.t);
    const blown = !defused && round.detonated && t >= round.plant.t + 45000;
    spike = { u: round.plant.u, v: round.plant.v, site: round.plant.site, defused, blown };
  }
  let clock;
  if (round.plant && t >= round.plant.t) clock = { kind: 'spike', left: Math.max(0, 45000 - (t - round.plant.t)) };
  else clock = { kind: 'round', left: Math.max(0, 100000 - t) };
  const dead = round.kills.filter((k) => k.t <= t).length;
  return { t, players, flashes, spike, clock, killsSoFar: dead };
}

// ---------------------------------------------------------------------------
// Storyboard notes: when they show. A note belongs to one moment (round index and
// time in the round) and optionally to one player ref.

const NOTE_TOLERANCE_MS = 250; // "at this moment" while paused
const NOTE_SHOW_MS = 4000; // real time a note stays up while playing
const NOTE_SHOW_MAX_MS = 7000; // ...longer notes get more, up to this

/** How long a note stays up while playing (real ms, whatever the playback speed). */
function noteShowMs(text) {
  const len = typeof text === 'string' ? text.trim().length : 0;
  if (len <= 60) return NOTE_SHOW_MS;
  return Math.min(NOTE_SHOW_MAX_MS, NOTE_SHOW_MS + (len - 60) * 25);
}

const momentKey = (round, t) => `${round | 0}:${Math.round(t)}`;
const sameMoment = (a, round, t, tol = NOTE_TOLERANCE_MS) => !!a && a.round === round && Math.abs(a.t - t) <= tol;

/** The notes (or marks) that belong to the moment you are stopped at. */
function notesAt(notes, round, t, tol = NOTE_TOLERANCE_MS) {
  return (Array.isArray(notes) ? notes : []).filter((n) => sameMoment(n, round, t, tol));
}

/**
 * The notes playback has just reached: those in this round with fromT < t <= toT
 * (a note at 0 counts when playback starts from 0: pass fromT = -1), in time order.
 * Scrubbing never calls this, so dragging past notes shows none of them.
 */
function notesCrossed(notes, round, fromT, toT) {
  if (!(toT > fromT)) return [];
  return (Array.isArray(notes) ? notes : []).filter((n) => n && n.round === round && n.t > fromT && n.t <= toT).sort((a, b) => a.t - b.t);
}

/**
 * Where a scrub stops: the time of the nearest note within `within` ms (so letting
 * go next to a marker lands on it), else the time itself.
 */
function snapToNote(notes, round, t, within) {
  let best = null;
  for (const n of Array.isArray(notes) ? notes : []) {
    if (!n || n.round !== round) continue;
    const d = Math.abs(n.t - t);
    if (d <= within && (best === null || d < Math.abs(best - t))) best = n.t;
  }
  return best === null ? t : best;
}

/**
 * Storyboard cards: one per moment that has notes or marks (drawings, moved dots),
 * in order through the match. Each: { key, round, t, notes: [...], mark|null }.
 */
function storyboard(notes, marks) {
  const cards = new Map();
  const card = (round, t) => {
    const key = momentKey(round, t);
    if (!cards.has(key)) cards.set(key, { key, round, t: Math.round(t), notes: [], mark: null });
    return cards.get(key);
  };
  for (const n of Array.isArray(notes) ? notes : []) if (n && isNum(n.round) && isNum(n.t)) card(n.round, n.t).notes.push(n);
  for (const m of Array.isArray(marks) ? marks : []) {
    if (!m || !isNum(m.round) || !isNum(m.t)) continue;
    const moved = m.moved && typeof m.moved === 'object' ? Object.keys(m.moved).length : 0;
    const drawn = Array.isArray(m.drawing) ? m.drawing.length : m.drawing && typeof m.drawing === 'object' ? Object.keys(m.drawing).length : 0;
    if (moved || drawn) card(m.round, m.t).mark = m;
  }
  return [...cards.values()].sort((a, b) => a.round - b.round || a.t - b.t);
}

const BOARD_GAP = 0.042; // map units between two agents on the board
/**
 * The paused frame as a new Strategy board: { mapId, side, agents: [{ agentId, team, u, v }], drawing }.
 * Living players only, at their moved place when you moved them. No names, no refs.
 */
function boardPayload(replay, round, frame, opts = {}) {
  const moved = opts.moved && typeof opts.moved === 'object' ? opts.moved : {};
  const agents = [];
  // Markers on the board are a little bigger than in the replay: keep the living ones apart there too.
  const apart = (players, hand) =>
    spreadDots(
      ((replay && replay.players) || [])
        .filter((p) => players && players[p.ref] && players[p.ref].alive)
        .map((p) => {
          const m = hand[p.ref];
          const own = !!(m && isNum(m.u) && isNum(m.v));
          return { ref: p.ref, u: own ? m.u : players[p.ref].u, v: own ? m.v : players[p.ref].v, fixed: own };
        }),
      BOARD_GAP
    );
  const spots = apart(frame && frame.players, moved);
  for (const p of (replay && replay.players) || []) {
    const at = frame && frame.players ? frame.players[p.ref] : null;
    if (!at) continue;
    const { u, v } = spots[p.ref] || at;
    const agent = { agentId: p.agentId || null, team: p.side === 'enemy' ? 'enemy' : 'ally', u: round3(clamp(u, 0, 1)), v: round3(clamp(v, 0, 1)) };
    if (!at.alive) agent.dead = true; // shown as an X on the board
    agents.push(agent);
  }
  // The whole round, sampled, so the board can play it (no names, no refs).
  let timeline = null;
  if (round && isNum(round.duration) && round.duration > 0 && opts.refs && typeof opts.sample === 'function') {
    const stepMs = 250;
    const tracks = [];
    const ps = ((replay && replay.players) || []).filter((p) => p.agentId);
    for (const p of ps) tracks.push({ agentId: p.agentId, team: p.side === 'enemy' ? 'enemy' : 'ally', pts: [] });
    for (let t = 0; t <= round.duration; t += stepMs) {
      const f = opts.sample(t);
      const now = apart(f && f.players, {});
      ps.forEach((p, i) => {
        const at = f && f.players ? f.players[p.ref] : null;
        const s = now[p.ref] || at;
        tracks[i].pts.push(at ? round3(clamp(s.u, 0, 1)) : -1, at ? round3(clamp(s.v, 0, 1)) : -1, at && at.alive ? 1 : 0);
      });
    }
    timeline = { duration: round.duration, stepMs, t: isNum(opts.t) ? clamp(opts.t, 0, round.duration) : 0, tracks };
  }
  return {
    mapId: opts.mapId || (replay && replay.mapId) || null,
    side: round && round.youAttack === false ? 'defence' : 'attack',
    agents,
    drawing: opts.drawing || null,
    timeline,
  };
}

return {
  ROUND_MS,
  SPIKE_MS,
  normTransform,
  toMinimap,
  viewToMinimap,
  fitTransform,
  fromMatchDetails,
  sanitizeSource,
  buildReplay,
  roundLength,
  roundEnd,
  defuseTime,
  halfLength,
  attackersFor,
  placeAt,
  frameAt,
  spreadDots,
  standings,
  killTool,
  gunOf,
  WEAPONS,
  lerpAngle,
  NOTE_TOLERANCE_MS,
  NOTE_SHOW_MS,
  NOTE_SHOW_MAX_MS,
  noteShowMs,
  momentKey,
  sameMoment,
  notesAt,
  notesCrossed,
  snapToNote,
  storyboard,
  boardPayload,
  isDeathmatch,
};
});
