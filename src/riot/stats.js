'use strict';
// Recent stats for the players in your match, like a tracker's in-game view:
// K/D, ACS, ADR, headshot % and recent win rate over their last 10 games of
// the mode being played (since 1.2.1; Competitive before). Modes without
// rounds (Deathmatch, Team Deathmatch, Escalation, ...) show the numbers that
// make sense there (see FIELDS). The per-match numbers (with each match's act, seasonId) also fed the
// suspect check, now in vault/suspect-alert.
//
// For each player we read their recent competitive match list, then open each
// match once (teammates often share matches, so each match is fetched one
// time only) and keep just the numbers we need. Loading runs in the
// background, a request at a time, so it never holds up the live view.
// Only each player's own numbers are kept; other names in those matches are
// never read or stored.

const { RiotError } = require('./client');

const GAMES = 10; // recent competitive games per player
const DELAY_MS = 200; // between requests; how many full matches a minute is up to client.detailsWait()
const MAX_PLAYERS = 40; // finished players kept in memory; older ones are dropped with their matches
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Queues the match history can be filtered by, as the game names them.
const MODE_NAMES = {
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
// What makes sense per mode. kd: kills per death, acs/adr: per round, hs: headshot %,
// kpg: kills per game, win: games won. Round-based modes get the full set.
const ROUND_FIELDS = Object.freeze(['kd', 'acs', 'adr', 'hs', 'win']);
const FIELDS = {
  deathmatch: Object.freeze(['kd', 'hs', 'kpg']), // free for all: no teams to win with, no rounds
  hurm: Object.freeze(['kd', 'hs', 'kpg', 'win']), // team deathmatch: no rounds, no spike
  ggteam: Object.freeze(['kd', 'hs', 'kpg', 'win']), // escalation: weapon levels, not real rounds
  snowball: Object.freeze(['kd', 'kpg', 'win']), // snowball launchers have no headshots worth counting
};

/**
 * The queue whose games a live match's stats come from: the match's own queue when
 * the history can be filtered by it, else Competitive (custom games, unknown queues).
 */
function statsQueue(queue) {
  const q = String(queue || '').toLowerCase();
  return Object.prototype.hasOwnProperty.call(MODE_NAMES, q) ? q : 'competitive';
}

/** { queue, label, fields } for a match's queue. */
function statsMode(queue) {
  const q = statsQueue(queue);
  return { queue: q, label: MODE_NAMES[q], fields: (FIELDS[q] || ROUND_FIELDS).slice(), games: GAMES };
}

/** Keep only per-player numbers from a match-details response. */
function summarizeMatch(m) {
  if (!m || !m.matchInfo || !Array.isArray(m.players)) return null;
  const won = {};
  for (const t of m.teams || []) won[t.teamId] = !!t.won;
  const shots = {};
  for (const round of m.roundResults || []) {
    for (const ps of round.playerStats || []) {
      const s = shots[ps.subject] || (shots[ps.subject] = { dmg: 0, hs: 0, bs: 0, ls: 0 });
      for (const d of ps.damage || []) {
        s.dmg += d.damage || 0;
        s.hs += d.headshots || 0;
        s.bs += d.bodyshots || 0;
        s.ls += d.legshots || 0;
      }
    }
  }
  const players = {};
  for (const p of m.players) {
    const st = p.stats || {};
    const sh = shots[p.subject] || { dmg: 0, hs: 0, bs: 0, ls: 0 };
    players[p.subject] = {
      agent: p.characterId || null,
      won: won[p.teamId] === true,
      draw: !Object.values(won).some(Boolean), // nobody won: a draw
      k: st.kills || 0,
      d: st.deaths || 0,
      score: st.score || 0,
      rounds: st.roundsPlayed || 0,
      dmg: sh.dmg,
      hs: sh.hs,
      bs: sh.bs,
      ls: sh.ls,
    };
  }
  return {
    map: m.matchInfo.mapId || null,
    at: m.matchInfo.gameStartMillis || null,
    seasonId: m.matchInfo.seasonId || null,
    players,
  };
}

/**
 * Totals for one player across the matches we read.
 * `matches` is a list of { id, summary }: the match ID and its summarizeMatch() result.
 */
function aggregate(id, matches, assets, queue = 'competitive') {
  const mode = statsMode(queue);
  const games = [];
  for (const { id: matchId, summary: m } of matches) {
    const p = m && m.players[id];
    if (p) games.push({ id: matchId, m, p });
  }
  if (!games.length) return { games: 0, queue: mode.queue, mode: mode.label, fields: mode.fields };
  const sum = (f) => games.reduce((a, g) => a + f(g.p), 0);
  const k = sum((p) => p.k);
  const d = sum((p) => p.d);
  const rounds = sum((p) => p.rounds);
  const shots = sum((p) => p.hs + p.bs + p.ls);
  return {
    games: games.length,
    queue: mode.queue,
    mode: mode.label,
    fields: mode.fields,
    kpg: k / games.length,
    wins: games.filter((g) => g.p.won).length,
    kd: d ? k / d : k,
    acs: rounds ? sum((p) => p.score) / rounds : 0,
    adr: rounds ? sum((p) => p.dmg) / rounds : 0,
    hs: shots ? sum((p) => p.hs) / shots : null,
    recent: games.map((g) => {
      const ag = assets.agent(g.p.agent);
      const map = assets.map(g.m.map);
      return {
        id: g.id,
        at: g.m.at,
        map: map ? map.name : 'Unknown map',
        agent: ag ? ag.name : 'Unknown',
        kd: g.p.d ? g.p.k / g.p.d : g.p.k,
        kills: g.p.k, // kills that game (modes without rounds show these instead of ACS/ADR)
        acs: g.p.rounds ? g.p.score / g.p.rounds : 0,
        adr: g.p.rounds ? g.p.dmg / g.p.rounds : 0,
        won: g.p.won,
      };
    }).sort((x, y) => (y.at || 0) - (x.at || 0)), // newest first
  };
}

/** byPlayer key: the queue and the player (stats differ per mode). */
const key = (q, id) => q + '|' + id;
const unkey = (k) => {
  const i = k.indexOf('|');
  return [k.slice(0, i), k.slice(i + 1)];
};

class StatsLoader {
  /**
   * @param {object} opts
   * @param {import('./client').RiotClient} opts.client
   * @param {import('./assets').Assets} opts.assets
   * @param {number} [opts.delayMs]
   * @param {() => void} [opts.onChange]
   */
  constructor({ client, assets, delayMs = DELAY_MS, onChange = () => {} }) {
    this.client = client;
    this.assets = assets;
    this.delayMs = delayMs;
    this.onChange = onChange;
    this.known = null; // (matchId) => a full match already read elsewhere, or null
    this.reset();
  }

  reset() {
    this.byPlayer = new Map(); // 'queue|puuid' -> { status: 'queued'|'loading'|'ready'|'failed', matchIds }
    this.matches = new Map(); // matchId -> summary (or null if unreadable)
    this.queue = [];
    this.gen = (this.gen || 0) + 1;
    this.running = false;
  }

  /**
   * Ask for stats for these players, from their games of `queue` (default Competitive); returns
   * immediately. `game` is the match you're in: in a new one, players loaded before are read
   * again (they may have played since), showing their old numbers until the new ones are in.
   */
  want(ids, queue, game = null) {
    const q = statsQueue(queue);
    let added = false;
    const keys = ids.map((id) => key(q, id));
    for (const k of keys) {
      const have = this.byPlayer.get(k);
      if (have) {
        // Still wanted: move to the back of the line, so trim() drops it last.
        this.byPlayer.delete(k);
        this.byPlayer.set(k, have);
        if (game && have.game !== game && (have.status === 'ready' || have.status === 'failed')) {
          have.game = game;
          have.extra = have.notGames = null; // a match Riot didn't have yet may be there now
          this.queue.push(k);
        }
        continue;
      }
      this.byPlayer.set(k, { status: 'queued', matchIds: [], view: null, game });
      this.queue.push(k);
      added = true;
    }
    if (added && this.byPlayer.size > MAX_PLAYERS) this.trim(keys);
    if (!this.running && this.queue.length) this.run();
  }

  /**
   * Keep memory flat over a long session: forget the oldest finished players
   * (never the ones just asked for, never one still loading) and the matches
   * nobody left refers to. A forgotten player is simply loaded again if asked for.
   */
  trim(keep) {
    const keepIds = new Set(keep);
    for (const [id, entry] of this.byPlayer) {
      if (this.byPlayer.size <= MAX_PLAYERS) break;
      if (keepIds.has(id) || (entry.status !== 'ready' && entry.status !== 'failed')) continue;
      this.byPlayer.delete(id);
    }
    const used = new Set();
    for (const entry of this.byPlayer.values()) for (const mid of entry.matchIds) used.add(mid);
    for (const mid of this.matches.keys()) if (!used.has(mid)) this.matches.delete(mid);
  }

  /**
   * Games Riot's rating list has for this player but their match list didn't (it can lag behind):
   * they are downloaded and added in front. One that doesn't exist as a match (an RR change
   * without a game) goes into notGames. Asked once per game.
   */
  alsoPlayed(id, gameIds) {
    const k = key('competitive', id);
    const s = this.byPlayer.get(k);
    if (!s || s.status !== 'ready') return;
    if (!s.extra) s.extra = new Set();
    const fresh = gameIds.filter((g) => g && !s.extra.has(g) && !s.matchIds.includes(g));
    if (!fresh.length) return;
    for (const g of fresh) s.extra.add(g);
    if (!this.queue.includes(k)) this.queue.push(k);
    if (!this.running) this.run();
  }

  /** Rating changes of this player that turned out not to be matches. */
  notGames(id) {
    const s = this.byPlayer.get(key('competitive', id));
    return (s && s.notGames) || new Set();
  }

  /** What to show for a player right now (their games of `queue`, default Competitive). */
  get(id, queue) {
    const q = statsQueue(queue);
    const s = this.byPlayer.get(key(q, id));
    if (!s) return null;
    if (s.status !== 'ready') return { status: s.status, queue: q, mode: MODE_NAMES[q] };
    // A finished player's numbers don't change, so they are worked out once.
    // The result is shared: treat it as read-only.
    if (!s.view) {
      s.view = Object.assign({ status: 'ready' }, aggregate(id, s.matchIds.map((mid) => ({ id: mid, summary: this.matches.get(mid) })).filter((x) => x.summary), this.assets, q));
    }
    return s.view;
  }

  /** True once this player's stats have finished loading, whether they worked or not. */
  done(id, queue) {
    const s = this.byPlayer.get(key(statsQueue(queue), id));
    return !!s && (s.status === 'ready' || s.status === 'failed');
  }

  /**
   * The player's own numbers per match, newest first (used by the vaulted suspect check):
   * [{ id, at, seasonId, k, d, rounds, dmg, won }]. Empty until ready.
   */
  matchesFor(id) {
    const s = this.byPlayer.get(key('competitive', id));
    if (!s || s.status !== 'ready') return [];
    const out = [];
    for (const mid of s.matchIds) {
      const m = this.matches.get(mid);
      const p = m && m.players[id];
      if (!p) continue;
      out.push({ id: mid, at: m.at, seasonId: m.seasonId || null, k: p.k, d: p.d, rounds: p.rounds, dmg: p.dmg, won: p.won, draw: p.draw === true });
    }
    return out.sort((x, y) => (y.at || 0) - (x.at || 0));
  }

  /**
   * Which loaded player a Live match "recent games" list belongs to: the player whose games
   * include matchId and every one of recentIds (the list the window shows). Returns
   * { id, withYou } (withYou: selfId played in that match too) or null. Main process only.
   */
  playerOf(matchId, recentIds, selfId) {
    const want = [matchId].concat(Array.isArray(recentIds) ? recentIds : []).filter((x) => typeof x === 'string');
    let found = null;
    for (const [k, entry] of this.byPlayer) {
      if (!entry || entry.status !== 'ready') continue;
      const ids = new Set(entry.matchIds);
      if (!want.every((x) => ids.has(x))) continue;
      const id = unkey(k)[1];
      // the list is that player's own: several players can share one game, not their whole list
      if (found && found !== id) return null;
      found = id;
    }
    if (!found) return null;
    const m = this.matches.get(matchId);
    const self = typeof selfId === 'string' ? selfId : '';
    return { id: found, withYou: !!(m && m.players && self && Object.keys(m.players).some((x) => x.toLowerCase() === self.toLowerCase())) };
  }

  /** Done when every requested player has finished (ready or failed). */
  idle() {
    return !this.running;
  }

  /** Wait while Riot is limiting requests to this service (at most 10 minutes, or until reset()). */
  async waitCooldown(kind, gen) {
    const left = () => (typeof this.client.cooldownLeft === 'function' ? this.client.cooldownLeft(kind) : 0);
    const until = Date.now() + 10 * 60 * 1000;
    while (left() > 0 && gen === this.gen && Date.now() < until) await wait(Math.min(left() + 250, 5000));
  }

  /** Wait until one more full match fits under Riot's limit for them (at most a minute or so). */
  async waitDetails(gen) {
    if (typeof this.client.detailsWait !== 'function') return;
    for (let left = this.client.detailsWait(); left > 0 && gen === this.gen; left = this.client.detailsWait()) await wait(Math.min(left + 50, 2000));
  }

  async call(kind, suffix) {
    const gen = this.gen;
    await wait(this.delayMs);
    if (suffix.startsWith('match-details/')) await this.waitDetails(gen);
    await this.waitCooldown(kind, gen); // never add to a rate limit: wait it out first
    try {
      return await this.client.remote(kind, suffix);
    } catch (e) {
      if (e instanceof RiotError && e.code === 'RATE_LIMITED' && gen === this.gen) {
        if (typeof this.client.cooldownLeft === 'function') await this.waitCooldown(kind, gen);
        else await wait(Math.max(this.delayMs * 40, 0));
        if (gen !== this.gen) throw e;
        return this.client.remote(kind, suffix); // one more try once the wait is over
      }
      throw e;
    }
  }

  async run() {
    this.running = true;
    const gen = this.gen;
    try {
      while (this.queue.length && gen === this.gen) {
        const k = this.queue.shift();
        const entry = this.byPlayer.get(k);
        if (!entry) continue;
        const [q, id] = unkey(k);
        const before = entry.status === 'ready' ? entry.matchIds : null; // read again: the old numbers stay up meanwhile
        if (!before) entry.status = 'loading';
        else this.get(id, q);
        try {
          const list = await this.call('pd', `match-history/v1/history/${id}?startIndex=0&endIndex=${GAMES}&queue=${q}`);
          if (gen !== this.gen) return;
          const history = ((list && list.History) || []).map((h) => h.MatchID).filter(Boolean);
          if (!entry.notGames) entry.notGames = new Set();
          const extra = [...(entry.extra || [])].filter((x) => !history.includes(x) && !entry.notGames.has(x));
          let matchIds = extra.concat(history).slice(0, GAMES);
          for (const mid of matchIds) {
            if (this.matches.has(mid)) continue;
            // Career has just read this one in full: use that instead of asking again
            const have = typeof this.known === 'function' ? this.known(mid) : null;
            if (have) {
              this.matches.set(mid, summarizeMatch(have));
              continue;
            }
            let summary = null;
            try {
              const raw = await this.call('pd', `match-details/v1/matches/${mid}`);
              if (raw === null && extra.includes(mid)) entry.notGames.add(mid); // Riot has no such match
              summary = summarizeMatch(raw);
            } catch (e) {
              if (e instanceof RiotError && (e.code === 'NO_CLIENT' || e.code === 'NO_GAME')) throw e;
            }
            if (gen !== this.gen) return;
            if (!entry.notGames.has(mid)) this.matches.set(mid, summary);
          }
          matchIds = matchIds.filter((x) => !entry.notGames.has(x));
          entry.matchIds = matchIds;
          entry.view = null;
          entry.status = 'ready';
        } catch (e) {
          if (gen !== this.gen) return;
          entry.status = before ? 'ready' : 'failed';
          if (e instanceof RiotError && (e.code === 'NO_CLIENT' || e.code === 'NO_GAME')) {
            this.queue = [];
          }
        }
        this.onChange();
      }
    } finally {
      if (gen === this.gen) this.running = false;
    }
  }
}

module.exports = { StatsLoader, summarizeMatch, aggregate, statsQueue, statsMode, GAMES, MAX_PLAYERS };
