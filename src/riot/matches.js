'use strict';
// Your past matches: a paged list across all queues, and a full scoreboard
// for one match, like a tracker's match page.
//
// Names: "hide my name" (streamer mode) only applies during a live match, so
// a finished match's scoreboard shows every player's Riot ID from match
// details, as the game's own Career and trackers do (since 1.2.1). Live match
// (src/riot/service.js isHidden) still hides them. A player with no name in the
// data is shown as their agent. Account IDs and party IDs never leave this file.

const { RiotError } = require('./client');
const { modeLabel } = require('./service');
const { serverName } = require('./servers');

const PAGE_SIZE = 15;
const MAX_PER_REQUEST = 20; // the history endpoint returns at most 20 at a time
const DELAY_MS = 150;
const CACHE_SIZE = 120;
const RAW_CACHE_SIZE = 6; // whole match-details responses kept for 2D replays (they are large)
const ACCOUNT_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const SHARDS = new Set(['na', 'eu', 'ap', 'kr', 'pbe']);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const HOW = {
  Eliminated: 'Elimination',
  'Bomb detonated': 'Spike detonated',
  'Bomb defused': 'Spike defused',
  'Round timer expired': 'Time ran out',
};
const HOW_BY_CODE = {
  Elimination: 'Elimination',
  Detonate: 'Spike detonated',
  Defuse: 'Spike defused',
};

const isTeamColour = (t) => t === 'Red' || t === 'Blue';
/** Account IDs compared without regard to letter case (Riot's are lowercase, but not every source promises it). */
const sameId = (a, b) => typeof a === 'string' && typeof b === 'string' && a !== '' && a.toLowerCase() === b.toLowerCase();
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Keep only the parts of a match-details response we use, so the cache stays small. */
function slim(m) {
  if (!m || !m.matchInfo || !Array.isArray(m.players)) return null;
  const mi = m.matchInfo;
  const killLite = (k) => ({ killer: k && k.killer, roundTime: k && k.roundTime, round: k && k.round });
  return {
    matchInfo: {
      matchId: mi.matchId,
      mapId: mi.mapId,
      gameMode: mi.gameMode,
      queueID: mi.queueID,
      gameStartMillis: mi.gameStartMillis,
      gameLengthMillis: mi.gameLengthMillis,
      gamePodId: typeof mi.gamePodId === 'string' ? mi.gamePodId : null,
      completionState: typeof mi.completionState === 'string' ? mi.completionState : null,
      provisioningFlowID: typeof mi.provisioningFlowID === 'string' ? mi.provisioningFlowID : null,
    },
    players: m.players.map((p) => ({
      subject: p.subject,
      gameName: p.gameName,
      tagLine: p.tagLine,
      teamId: p.teamId,
      partyId: p.partyId,
      characterId: p.characterId,
      competitiveTier: p.competitiveTier,
      isObserver: p.isObserver,
      stats: p.stats ? { score: p.stats.score, roundsPlayed: p.stats.roundsPlayed, kills: p.stats.kills, deaths: p.stats.deaths } : null,
    })),
    teams: Array.isArray(m.teams) ? m.teams.map((t) => ({ teamId: t.teamId, won: t.won, roundsWon: t.roundsWon })) : null,
    roundResults: Array.isArray(m.roundResults)
      ? m.roundResults.map((r) => ({
          roundNum: r.roundNum,
          roundResult: r.roundResult,
          roundResultCode: r.roundResultCode,
          winningTeam: r.winningTeam,
          playerStats: (r.playerStats || []).map((ps) => ({
            subject: ps.subject,
            kills: (ps.kills || []).map(killLite),
            damage: (ps.damage || []).map((d) => ({
              damage: d.damage,
              headshots: d.headshots,
              bodyshots: d.bodyshots,
              legshots: d.legshots,
            })),
          })),
        }))
      : null,
    kills: Array.isArray(m.kills) ? m.kills.map(killLite) : null,
  };
}

/**
 * Per-player numbers for one match (internal: keyed by account ID).
 * Returns null when the details are unusable.
 */
function analyze(raw, selfId) {
  if (!raw || !raw.matchInfo || !Array.isArray(raw.players)) return null;
  const players = raw.players.filter((p) => p && p.subject && !p.isObserver && p.stats);
  const known = new Set(players.map((p) => p.subject));

  // Damage and shots, summed over every round.
  const shots = new Map();
  const shotsOf = (id) => {
    let s = shots.get(id);
    if (!s) shots.set(id, (s = { dmg: 0, hs: 0, bs: 0, ls: 0 }));
    return s;
  };
  const rounds = Array.isArray(raw.roundResults) ? raw.roundResults : [];
  for (const r of rounds) {
    for (const ps of (r && r.playerStats) || []) {
      if (!ps || !known.has(ps.subject)) continue;
      const s = shotsOf(ps.subject);
      for (const d of ps.damage || []) {
        s.dmg += num(d.damage);
        s.hs += num(d.headshots);
        s.bs += num(d.bodyshots);
        s.ls += num(d.legshots);
      }
    }
  }

  // First bloods: the earliest kill of each round.
  const fb = new Map();
  const topKills = Array.isArray(raw.kills) ? raw.kills : [];
  const roundNums = new Set(rounds.map((r) => r && r.roundNum).filter((n) => typeof n === 'number'));
  for (const k of topKills) if (k && typeof k.round === 'number') roundNums.add(k.round);
  for (const n of roundNums) {
    const r = rounds.find((x) => x && x.roundNum === n);
    let kills = [];
    if (r) for (const ps of r.playerStats || []) kills = kills.concat((ps && ps.kills) || []);
    if (!kills.length) kills = topKills.filter((k) => k && k.round === n);
    let first = null;
    for (const k of kills) {
      if (!k || typeof k.roundTime !== 'number') continue;
      if (!first || k.roundTime < first.roundTime) first = k;
    }
    if (first && known.has(first.killer)) fb.set(first.killer, (fb.get(first.killer) || 0) + 1);
  }

  const stats = new Map();
  for (const p of players) {
    const st = p.stats;
    const played = num(st.roundsPlayed);
    const sh = shots.get(p.subject) || { dmg: 0, hs: 0, bs: 0, ls: 0 };
    const total = sh.hs + sh.bs + sh.ls;
    const k = num(st.kills);
    const d = num(st.deaths);
    stats.set(p.subject, {
      k,
      d,
      kd: d ? k / d : k,
      acs: played ? num(st.score) / played : 0,
      adr: played ? sh.dmg / played : 0,
      hs: total ? sh.hs / total : null,
      fb: fb.get(p.subject) || 0,
    });
  }

  // Placement by ACS (1 = best), ties broken by kills.
  const order = players
    .map((p) => p.subject)
    .sort((a, b) => stats.get(b).acs - stats.get(a).acs || stats.get(b).k - stats.get(a).k);
  order.forEach((id, i) => (stats.get(id).placement = i + 1));

  const me = players.find((p) => sameId(p.subject, selfId)) || null;
  const teams = Array.isArray(raw.teams) ? raw.teams : [];
  // Not in this game yourself (or the player couldn't be told apart): still split it by team,
  // seen from the winning team (or the first team on a draw), with neutral titles.
  let pov = me;
  let neutral = false;
  if (!pov || !isTeamColour(pov.teamId)) {
    const colours = teams.filter((t) => t && isTeamColour(t.teamId));
    if (!me && colours.length >= 2) {
      const anchor = colours.find((t) => t.won) || colours[0];
      pov = players.find((p) => p.teamId === anchor.teamId) || null;
      neutral = !!pov;
    }
  }
  const teamed = !!pov && isTeamColour(pov.teamId);
  const myTeam = teamed ? teams.find((t) => t && t.teamId === pov.teamId) || null : null;
  const otherTeam = teamed ? teams.find((t) => t && isTeamColour(t.teamId) && t.teamId !== pov.teamId) || null : null;
  const ownEntry = me ? teams.find((t) => t && t.teamId === me.teamId) || null : null;

  let score = null;
  if (myTeam && otherTeam) score = { us: num(myTeam.roundsWon), them: num(otherTeam.roundsWon) };

  let result = null;
  if (ownEntry && !neutral) {
    if (ownEntry.won) result = 'win';
    else if (score && score.us === score.them) result = 'draw';
    else result = 'loss';
  }

  return { players, stats, me, pov, neutral, teamed, myTeam, otherTeam, score, result, rounds };
}

function agentOf(assets, id) {
  const a = assets && assets.agent(id);
  return a ? { name: a.name, icon: a.icon || null } : null;
}

function mapName(assets, mapId) {
  const m = assets && assets.map(mapId);
  return m && m.name ? m.name : 'Unknown map';
}

/**
 * Full scoreboard for one match. Pure: no requests.
 * @param {object} raw          match-details response
 * @param {string} selfId       your account ID
 * @param {object} assets       { agent(id), map(url) }
 * @param {Map<string,{name,tag}>} [namesInMatch] players Entry saw with a visible name in this match
 * @param {object} [opts]
 * @param {boolean} [opts.partyNames=true] name selfId's party members (true for your own accounts;
 *   false when selfId is a friend: their party is not yours, so only names you saw yourself count)
 * @param {string} [opts.alsoNamed] one more account whose own name may show (you, on a friend's scoreboard)
 * @param {boolean} [opts.asOther] selfId is another player you met (Live match), not you: their
 *   row is marked `focus` instead of "You", and the teams are "Their team" / "Other team"
 * @param {Iterable<string>} [opts.hideIds] players whose name stays hidden (they hid it in Live match):
 *   their row shows their agent, as in the game
 */
function summarizeScoreboard(raw, selfId, assets, namesInMatch, opts = {}) {
  const a = analyze(raw, selfId);
  if (!a) throw new RiotError('BAD_DATA', 'Could not read that match');
  const seen = namesInMatch instanceof Map ? namesInMatch : new Map();
  const mi = raw.matchInfo;
  const partyNames = !opts || opts.partyNames !== false;
  const alsoNamed = opts && typeof opts.alsoNamed === 'string' ? opts.alsoNamed.toLowerCase() : null;
  const myParty = partyNames && a.me && a.me.partyId ? a.me.partyId : null;
  const asOther = !!(opts && opts.asOther === true);
  const hideIds = new Set();
  if (opts && opts.hideIds && typeof opts.hideIds[Symbol.iterator] === 'function') for (const x of opts.hideIds) if (typeof x === 'string') hideIds.add(x.toLowerCase());

  const row = (p) => {
    const st = a.stats.get(p.subject);
    const agent = agentOf(assets, p.characterId);
    const isPov = sameId(p.subject, selfId);
    const isSelf = isPov && !asOther;
    const inParty = !isPov && !!myParty && p.partyId === myParty;
    const hideName = typeof p.subject === 'string' && hideIds.has(p.subject.toLowerCase());
    let name = null;
    let tag = '';
    // Every player's Riot ID from the match data (a finished match: names are not hidden after it),
    // except a player who hides their name in the match you saw them in.
    if (hideName) {
      name = null;
    } else if (p.gameName) {
      name = String(p.gameName);
      tag = p.tagLine ? String(p.tagLine) : '';
    } else {
      const s = seen.get(p.subject);
      if (s && s.name) {
        name = String(s.name);
        tag = s.tag ? String(s.tag) : '';
      }
    }
    const shownName = name !== null;
    const out = {
      isSelf,
      inParty,
      name: shownName ? name : agent ? agent.name : 'Unknown agent',
      tag: shownName ? tag : '',
      shownName,
      agent,
      tier: num(p.competitiveTier),
      acs: st.acs,
      k: st.k,
      d: st.d,
      kd: st.kd,
      adr: st.adr,
      hs: st.hs,
      fb: st.fb,
    };
    if (asOther && isPov) out.focus = true;
    return out;
  };
  const byAcs = (x, y) => y.acs - x.acs || y.k - x.k;

  let teams;
  let rounds = [];
  if (a.teamed) {
    const myColour = a.pov.teamId;
    const drawn = a.neutral && a.myTeam && a.otherTeam && !a.myTeam.won && !a.otherTeam.won;
    const ally = a.players.filter((p) => p.teamId === myColour).map(row).sort(byAcs);
    const enemy = a.players.filter((p) => p.teamId !== myColour).map(row).sort(byAcs);
    teams = [
      {
        key: 'ally',
        title: a.neutral ? (drawn ? 'Team A' : 'Winning team') : asOther ? 'Their team' : 'Your team',
        won: a.myTeam ? !!a.myTeam.won : null,
        roundsWon: a.myTeam ? num(a.myTeam.roundsWon) : null,
        players: ally,
      },
      {
        key: 'enemy',
        title: a.neutral ? (drawn ? 'Team B' : 'Losing team') : asOther ? 'Other team' : 'Enemy team',
        won: a.otherTeam ? !!a.otherTeam.won : null,
        roundsWon: a.otherTeam ? num(a.otherTeam.roundsWon) : null,
        players: enemy,
      },
    ];
    rounds = a.rounds
      .filter((r) => r && typeof r.roundNum === 'number')
      .sort((x, y) => x.roundNum - y.roundNum)
      .map((r) => ({
        n: r.roundNum + 1,
        winner: isTeamColour(r.winningTeam) ? (r.winningTeam === myColour ? 'ally' : 'enemy') : null,
        how: HOW[r.roundResult] || HOW_BY_CODE[r.roundResultCode] || '',
      }));
  } else {
    // Free-for-all (e.g. Deathmatch): one table, no rounds.
    teams = [{ key: 'all', title: 'Players', won: null, roundsWon: null, players: a.players.map(row).sort(byAcs) }];
  }

  return {
    id: String(mi.matchId || ''),
    at: typeof mi.gameStartMillis === 'number' ? mi.gameStartMillis : null,
    map: mapName(assets, mi.mapId),
    mode: mi.provisioningFlowID === 'CustomGame' ? 'Custom' : modeLabel(mi.gameMode, mi.queueID),
    durationMs: typeof mi.gameLengthMillis === 'number' ? mi.gameLengthMillis : null,
    server: serverName(mi.gamePodId),
    remake: isRemake(raw),
    achievements: achievementsOf(a),
    score: a.score,
    result: a.result,
    rounds,
    teams,
  };
}

/**
 * Did this match end by a remake? Riot's match details have no documented
 * "remake" flag (completionState is documented as Completed / Surrendered /
 * VoteDraw / ""), so this is a careful guess: a completionState that says
 * remake, or a matchmade team game that stopped by a vote (Surrendered, or a
 * round that ended "Surrendered") after at most 2 finished rounds. A normal
 * surrender can't be called that early. Pure.
 */
function isRemake(raw) {
  const mi = raw && raw.matchInfo;
  if (!mi) return false;
  const state = typeof mi.completionState === 'string' ? mi.completionState.toLowerCase() : '';
  if (state.includes('remake')) return true;
  if (mi.provisioningFlowID === 'CustomGame') return false;
  const teams = (Array.isArray(raw.teams) ? raw.teams : []).filter((t) => t && isTeamColour(t.teamId));
  if (teams.length !== 2) return false;
  const rounds = Array.isArray(raw.roundResults) ? raw.roundResults : [];
  const played = Math.max(num(teams[0].roundsWon) + num(teams[1].roundsWon), 0);
  if (played > 2 || rounds.length > 3) return false;
  const voted = state === 'surrendered' || rounds.some((r) => r && (r.roundResultCode === 'Surrendered' || r.roundResult === 'Surrendered'));
  return voted;
}

/**
 * Your badges for one match: rounds with 3, 4, 5 (ace), 6 and 7+ kills, Match
 * MVP (best ACS of everyone) and Team MVP (best ACS on your team when someone
 * on the other team was the Match MVP). a: analyze() result. Pure.
 */
function achievementsOf(a) {
  const multi = { k3: 0, k4: 0, k5: 0, k6: 0, k7: 0 };
  const out = { multi, matchMvp: false, teamMvp: false };
  if (!a || !a.me) return out;
  const me = a.me.subject;
  for (const r of a.rounds) {
    let n = 0;
    for (const ps of (r && r.playerStats) || []) if (ps && ps.subject === me) n += (ps.kills || []).filter((k) => !k || k.killer === undefined || k.killer === me).length;
    if (n >= 3) multi['k' + Math.min(n, 7)]++;
  }
  if (a.teamed && a.players.length > 1 && a.rounds.length) {
    const st = a.stats.get(me);
    if (st.placement === 1) out.matchMvp = true;
    else {
      const mates = a.players.filter((p) => p.teamId === a.me.teamId);
      out.teamMvp = mates.every((p) => a.stats.get(p.subject).placement >= st.placement);
    }
  }
  return out;
}

/** One row of your match list, or null if you are not in the match. */
function listItem(raw, selfId, assets, fallbackId) {
  const a = analyze(raw, selfId);
  if (!a || !a.me) return null;
  const mi = raw.matchInfo;
  const st = a.stats.get(a.me.subject);
  return {
    id: String(mi.matchId || fallbackId || ''),
    at: typeof mi.gameStartMillis === 'number' ? mi.gameStartMillis : null,
    map: mapName(assets, mi.mapId),
    mode: mi.provisioningFlowID === 'CustomGame' ? 'Custom' : modeLabel(mi.gameMode, mi.queueID),
    agent: agentOf(assets, a.me.characterId),
    result: a.result,
    score: a.score,
    k: st.k,
    d: st.d,
    kd: st.kd,
    acs: st.acs,
    adr: st.adr,
    hs: st.hs,
    placement: st.placement || null,
    remake: isRemake(raw),
    achievements: achievementsOf(a),
  };
}

class MatchBrowser {
  /**
   * @param {object} opts
   * @param {import('./client').RiotClient} opts.client
   * @param {import('./assets').Assets} opts.assets
   * @param {number} [opts.pageSize]
   * @param {number} [opts.delayMs]
   */
  constructor({ client, assets, pageSize = PAGE_SIZE, delayMs = DELAY_MS }) {
    this.client = client;
    this.assets = assets;
    this.pageSize = Math.max(1, Math.min(MAX_PER_REQUEST, Math.floor(pageSize) || PAGE_SIZE));
    this.delayMs = delayMs;
    this.cache = new Map(); // matchId -> slimmed details, oldest first
    this.rawCache = new Map(); // matchId -> whole details, for 2D replays; a few only
  }

  /**
   * Whose matches: the signed-in account, or opts.accountId (another account
   * of yours, read with the signed-in session's token). Account IDs stay in the
   * main process; the results never contain them.
   */
  async self(opts = {}) {
    opts = MatchBrowser.opts(opts);
    await this.client.connect();
    const signedIn = this.client.puuid;
    if (!signedIn) throw new RiotError('NO_GAME', 'Not signed in to VALORANT yet');
    if (opts.accountId === undefined || opts.accountId === null || opts.accountId === '') return signedIn;
    if (typeof opts.accountId !== 'string' || !ACCOUNT_RE.test(opts.accountId)) throw new RiotError('BAD_INPUT', 'Not an account ID');
    return opts.accountId.toLowerCase();
  }

  /** Options may be given as just the account ID string. */
  static opts(o) {
    if (typeof o === 'string') return { accountId: o };
    return o && typeof o === 'object' ? o : {};
  }

  /** The shard an account plays on, if the caller knows it ('na', 'eu', ...); else the signed-in one. */
  static shardOf(o = {}) {
    const opts = MatchBrowser.opts(o);
    const s = typeof opts.shard === 'string' ? opts.shard.trim().toLowerCase() : '';
    return SHARDS.has(s) ? s : undefined;
  }

  /** One request, with a single retry after a pause if Riot asks us to slow down. */
  async call(suffix, shard, extra) {
    const opts = Object.assign(shard ? { shard } : {}, extra || {});
    try {
      return await this.client.remote('pd', suffix, opts);
    } catch (e) {
      // A short rate-limit wait is waited out once; a long one is reported (with
      // e.retryAt) so the page can say when it retries, instead of hanging.
      if (e instanceof RiotError && e.code === 'RATE_LIMITED') {
        const left = e.retryAt ? e.retryAt - Date.now() : this.delayMs * 40;
        if (left > 5000) throw e;
        await wait(Math.max(left, 0));
        return this.client.remote('pd', suffix, opts);
      }
      throw e;
    }
  }

  remember(id, data) {
    this.cache.delete(id);
    this.cache.set(id, data);
    while (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value);
  }

  rememberRaw(id, raw) {
    this.rawCache.delete(id);
    this.rawCache.set(id, raw);
    while (this.rawCache.size > RAW_CACHE_SIZE) this.rawCache.delete(this.rawCache.keys().next().value);
  }

  /** Match details from the cache or Riot. Returns null if the match can't be found. */
  async details(id, { pause = false, shard } = {}) {
    if (this.cache.has(id)) {
      const hit = this.cache.get(id);
      this.remember(id, hit); // mark as recently used
      return hit;
    }
    if (pause) await wait(this.delayMs);
    const raw = await this.call(`match-details/v1/matches/${encodeURIComponent(id)}`, shard);
    const data = slim(raw);
    if (data) {
      this.remember(id, data);
      this.rememberRaw(id, raw); // a replay opened from this scoreboard needs no second read
    }
    return data;
  }

  /** The whole match-details response (for replays), from the small raw cache or Riot. */
  async rawDetails(id, { shard } = {}) {
    if (this.rawCache.has(id)) {
      const hit = this.rawCache.get(id);
      this.rememberRaw(id, hit);
      return hit;
    }
    const raw = await this.call(`match-details/v1/matches/${encodeURIComponent(id)}`, shard);
    if (!raw || !raw.matchInfo || !Array.isArray(raw.players)) return null;
    this.rememberRaw(id, raw);
    const data = slim(raw);
    if (data && !this.cache.has(id)) this.remember(id, data);
    return raw;
  }

  /**
   * Riot IDs for players a finished match's data gives no name for, looked up from
   * Riot's name service (what the game's own Career uses). Kept in memory only, per match.
   */
  async namesFor(id, raw, shard) {
    const out = new Map();
    const players = raw && Array.isArray(raw.players) ? raw.players : [];
    const need = players.filter((p) => p && typeof p.subject === 'string' && !p.gameName).map((p) => p.subject);
    if (!need.length) return out;
    if (!this.nameCache) this.nameCache = new Map();
    const missing = need.filter((s) => !this.nameCache.has(s));
    if (missing.length) {
      try {
        const got = await this.call('name-service/v2/players', shard, { method: 'PUT', body: missing.slice(0, 20) });
        for (const n of Array.isArray(got) ? got : []) {
          if (n && typeof n.Subject === 'string' && n.GameName) this.nameCache.set(n.Subject, { name: String(n.GameName), tag: String(n.TagLine || '') });
        }
        while (this.nameCache.size > 500) this.nameCache.delete(this.nameCache.keys().next().value);
      } catch {
        /* no names: those players show as their agent */
      }
    }
    for (const s of need) if (this.nameCache.has(s)) out.set(s, this.nameCache.get(s));
    return out;
  }

  /**
   * Matches in all queues, newest first. page is 0-based.
   * opts: { accountId, shard } to list another of your accounts (see self()).
   */
  async list(page = 0, opts = {}) {
    const p = Math.max(0, Math.floor(Number(page)) || 0);
    const selfId = await this.self(opts);
    const shard = MatchBrowser.shardOf(opts);
    const start = p * this.pageSize;
    const end = start + this.pageSize;
    const hist = await this.call(`match-history/v1/history/${selfId}?startIndex=${start}&endIndex=${end}`, shard);
    if (!hist || !Array.isArray(hist.History)) {
      throw new RiotError('HTTP', 'Your match history is not available right now');
    }
    const ids = hist.History.map((h) => h && h.MatchID).filter((x) => typeof x === 'string' && x);
    if (p === 0) ids.unshift(...(await this.newerRanked(selfId, hist.History, shard)));
    const items = [];
    for (const id of ids) {
      let raw = null;
      try {
        raw = await this.details(id, { pause: true, shard });
      } catch (e) {
        // Lost the game or Riot keeps refusing: stop and report. Other failures skip the match.
        if (e instanceof RiotError && ['NO_CLIENT', 'NO_GAME', 'NO_REGION', 'RATE_LIMITED', 'NETWORK'].includes(e.code)) throw e;
        raw = null;
      }
      const item = raw ? listItem(raw, selfId, this.assets, id) : null;
      if (item) items.push(item);
    }
    const hasMore = typeof hist.Total === 'number' ? end < hist.Total : ids.length >= this.pageSize;
    return { items, hasMore };
  }

  /**
   * Ranked games Riot already gave RR for, but hasn't put in the match list yet (it can lag
   * behind after a game). Newest first. An RR change without a match is skipped by list().
   */
  async newerRanked(selfId, history, shard) {
    try {
      const newest = Math.max(0, ...history.map((h) => Number(h && h.GameStartTime) || 0));
      if (history.length && !newest) return [];
      const r = await this.call(`mmr/v1/players/${selfId}/competitiveupdates?startIndex=0&endIndex=5&queue=competitive`, shard);
      const have = new Set(history.map((h) => h && h.MatchID));
      return ((r && r.Matches) || [])
        .filter((m) => m && typeof m.MatchID === 'string' && m.MatchID && !have.has(m.MatchID) && Number(m.MatchStartTime) > newest)
        .sort((a, b) => b.MatchStartTime - a.MatchStartTime)
        .map((m) => m.MatchID);
    } catch {
      return []; // the match list alone is still right, only a little behind
    }
  }

  /**
   * Full scoreboard for one match, seen from your account or opts.accountId.
   * opts.friend: true when opts.accountId is a friend, not one of your
   * accounts: their party's names are not shown (only you, them, and players
   * Entry saw by name in that match). opts.asOther / opts.hideIds: see
   * summarizeScoreboard (a player from Live match, and names kept hidden).
   */
  async detail(matchId, opts = {}) {
    const id = String(matchId || '');
    if (!/^[0-9a-zA-Z-]{1,64}$/.test(id)) throw new RiotError('BAD_INPUT', 'That is not a valid match ID');
    const o = MatchBrowser.opts(opts);
    const selfId = await this.self(o);
    const raw = await this.details(id, { shard: MatchBrowser.shardOf(o) });
    if (!raw) throw new RiotError('NOT_FOUND', 'That match could not be found');
    const view = o.friend === true ? { partyNames: false, alsoNamed: this.client.puuid || null } : {};
    if (o.asOther === true) Object.assign(view, { partyNames: false, asOther: true });
    if (o.hideIds) view.hideIds = o.hideIds;
    return summarizeScoreboard(raw, selfId, this.assets, await this.namesFor(id, raw, MatchBrowser.shardOf(o)), view);
  }

  /**
   * What a 2D replay is built from (main process only; never sent to the
   * window as is): { raw, selfId, names }. raw is the whole match-details
   * response (kills with every player's position and view direction, plant
   * and defuse times and places, economies, round results); selfId is the
   * account the replay is seen from (yours, or opts.accountId); names is the
   * same Map of players seen by name in that match that detail() uses. The
   * caller (src/riot/replay.js) removes every account ID before anything is
   * shown or saved. Shares detail()'s cache: a match whose scoreboard was
   * just opened is not read again.
   */
  async replaySource(matchId, opts = {}) {
    const id = String(matchId || '');
    if (!/^[0-9a-zA-Z-]{1,64}$/.test(id)) throw new RiotError('BAD_INPUT', 'That is not a valid match ID');
    const o = MatchBrowser.opts(opts);
    const selfId = await this.self(o);
    const raw = await this.rawDetails(id, { shard: MatchBrowser.shardOf(o) });
    if (!raw) throw new RiotError('NOT_FOUND', 'That match could not be found');
    return { raw, selfId, names: await this.namesFor(id, raw, MatchBrowser.shardOf(o)) };
  }
}

module.exports = { MatchBrowser, summarizeScoreboard, slim, listItem, isRemake, achievementsOf };
