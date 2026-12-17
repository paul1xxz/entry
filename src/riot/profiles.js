'use strict';
// Player profiles for the Player search page: everything Scoutboard remembers
// about a player you met (names, matches together, your tags), plus their rank
// and last 10 competitive games when VALORANT is running.
//
// The window only ever gets the opaque `ref` from history.js; account IDs stay
// in this process. Only players whose names were visible are ever remembered,
// so nothing here can point at someone who hides their name.

const { RiotError } = require('./client');
const { rankFromMmr } = require('./service');

const RANK_TTL = 2 * 60 * 1000;
const SEARCH_LIMIT = 30;

class Profiles {
  /**
   * @param {object} opts
   * @param {import('./client').RiotClient} [opts.client]
   * @param {import('./history').History} opts.history
   * @param {import('./service').Service} [opts.service]
   */
  constructor({ client = null, history, service = null }) {
    this.history = history;
    this.service = service;
    this.client = client || (service && service.client) || null;
    this.ranks = new Map(); // puuid -> { at, rank }
  }

  /**
   * Remembered players matching part of a name or a tag. An empty box gives no
   * results (the page shows your recent searches instead).
   */
  search(q) {
    const h = this.history;
    const query = String(q == null ? '' : q).slice(0, 64);
    const total = h ? h.count : 0;
    if (!h || !query.trim()) return { results: [], total };
    return { results: h.search(query, SEARCH_LIMIT).map(pick), total };
  }

  /** One player's profile, or null if the ref is unknown (or was forgotten). */
  async profile(ref) {
    const h = this.history;
    const id = h ? h.idForRef(ref) : null;
    const base = id ? h.details(ref) : null;
    if (!base) return null;
    const out = Object.assign(base, { rank: null, stats: null, live: false });

    const client = this.client;
    if (!client) return out;
    try {
      await client.connect();
      out.live = true;
    } catch (e) {
      // NO_CLIENT / NO_GAME / NO_REGION: VALORANT isn't open, so there's nothing to read.
      return out;
    }

    out.rank = await this.rankOf(id).catch(() => null);
    const stats = this.service && this.service.stats;
    if (stats) {
      try {
        stats.want([id]);
        const st = stats.get(id);
        out.stats = st ? cleanStats(st) : null;
      } catch {
        out.stats = null;
      }
    }
    return out;
  }

  async rankOf(id) {
    const hit = this.ranks.get(id);
    if (hit && Date.now() - hit.at < RANK_TTL) return hit.rank;
    const svc = this.service || {};
    let mmr;
    try {
      mmr = await this.client.remote('pd', `mmr/v1/players/${id}`);
    } catch (e) {
      if (e instanceof RiotError && (e.code === 'NO_CLIENT' || e.code === 'NO_GAME')) throw e;
      return null;
    }
    const r = rankFromMmr(mmr, svc.seasonId || null, svc.oldSeasons || new Set());
    const rank = r ? { tier: r.tier, rr: r.rr, peak: r.peak, games: r.games, wins: r.wins } : null;
    this.ranks.set(id, { at: Date.now(), rank });
    if (this.ranks.size > 200) this.ranks.delete(this.ranks.keys().next().value);
    return rank;
  }

  setTags(ref, tags) {
    return !!(this.history && this.history.setTags(ref, tags));
  }
}

/** Search result fields the window gets. */
function pick(r) {
  return {
    ref: r.ref,
    name: r.name,
    tag: r.tag,
    past: r.past,
    met: r.met,
    ally: r.ally,
    enemy: r.enemy,
    lastAt: r.lastAt,
    firstSeen: r.firstSeen,
    recent: r.recent,
    tags: r.tags,
    hit: r.hit || 'name',
  };
}

/** Stats in the shape the window uses; match IDs are fine, nothing else about other players. */
function cleanStats(st) {
  if (st.status !== 'ready') return { status: st.status };
  return {
    status: 'ready',
    games: st.games || 0,
    wins: st.wins || 0,
    kd: st.kd != null ? st.kd : null,
    acs: st.acs != null ? st.acs : null,
    adr: st.adr != null ? st.adr : null,
    hs: st.hs != null ? st.hs : null,
    recent: (st.recent || []).map((g) => ({ id: g.id, at: g.at, map: g.map, agent: g.agent, kd: g.kd, acs: g.acs, adr: g.adr, won: g.won })),
  };
}

module.exports = { Profiles };
