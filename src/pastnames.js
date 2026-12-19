'use strict';
// Past names: every Riot ID an account has gone by, from the matches HenrikDev's
// public VALORANT API has stored for it (GET /valorant/v1/stored-matches/{region}/{name}/{tag}).
// Each stored match records the name the player had in that match, so the names are
// grouped and each gets the date and act it was last seen in.
//
// Only what the user types is looked up: a name#tag they already know. Nothing is
// looked up on its own, and hidden (streamer-mode) players are never looked up.
// Account IDs in the answer stay in the main process; the window gets names, dates,
// acts and counts only.
//
// A HenrikDev API key is optional: the lookup is tried without one, and if HenrikDev
// asks for a key the page says so. A key the user adds is kept encrypted with
// Electron's safeStorage (see main.js) and is only ever sent to api.henrikdev.xyz.

const HOST = 'https://api.henrikdev.xyz';
const REGIONS = ['na', 'eu', 'ap', 'kr', 'latam', 'br'];
const CACHE_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 20000;
const MAX_NAME = 16;
const MAX_TAG = 5;

/** "name#tag" → { name, tag }, or null. Riot IDs: 3–16 character names, 3–5 character tags. */
function parseRiotId(text) {
  const s = String(text == null ? '' : text).trim().replace(/\s*#\s*/, '#');
  const i = s.lastIndexOf('#');
  if (i <= 0 || i === s.length - 1) return null;
  const name = s.slice(0, i).trim();
  const tag = s.slice(i + 1).trim();
  if (!name || !tag || [...name].length > MAX_NAME || [...tag].length > MAX_TAG) return null;
  if (/[#\u0000-\u001f\/\\?%]/.test(name) || /[#\u0000-\u001f\/\\?%\s]/.test(tag)) return null;
  return { name, tag };
}

function knownRegion(r) {
  const v = String(r || '').toLowerCase();
  return REGIONS.includes(v) ? v : null;
}

/** "e10a6" → { episode: 10, act: 6 }; other shapes → { raw }. */
function actOf(short) {
  const s = String(short || '').toLowerCase();
  const m = /^e(\d{1,2})a(\d)$/.exec(s);
  if (m) return { episode: Number(m[1]), act: Number(m[2]) };
  const v = /^v(\d{2,4})a(\d)$/.exec(s);
  if (v) return { season: Number(v[1]), act: Number(v[2]) };
  return s ? { raw: s } : null;
}

const idKey = (name, tag) => `${String(name).toLowerCase()}#${String(tag).toLowerCase()}`;

/**
 * Group stored matches into names. The newest name is the current one.
 * @param {Array} data HenrikDev's data array
 * @returns {{ names: Array<{name, tag, current, lastSeen, firstSeen, act, matches}>, matches: number }}
 */
function groupNames(data) {
  const by = new Map();
  let count = 0;
  for (const m of Array.isArray(data) ? data : []) {
    const st = m && m.stats;
    const meta = (m && m.meta) || {};
    if (!st || typeof st.name !== 'string' || typeof st.tag !== 'string' || !st.name || !st.tag) continue;
    const at = Date.parse(meta.started_at || '');
    if (!Number.isFinite(at)) continue;
    count++;
    const k = idKey(st.name, st.tag);
    let g = by.get(k);
    if (!g) {
      g = { name: st.name, tag: st.tag, lastSeen: at, firstSeen: at, act: null, lastAct: -Infinity, matches: 0 };
      by.set(k, g);
    }
    g.matches++;
    if (at >= g.lastSeen) {
      g.lastSeen = at;
      g.name = st.name; // the spelling it had most recently
      g.tag = st.tag;
    }
    if (at < g.firstSeen) g.firstSeen = at;
    if (at >= g.lastAct) {
      const a = actOf(meta.season && meta.season.short);
      if (a) {
        g.act = a;
        g.lastAct = at;
      }
    }
  }
  const names = [...by.values()]
    .sort((a, b) => b.lastSeen - a.lastSeen)
    .map((g, i) => ({ name: g.name, tag: g.tag, current: i === 0, lastSeen: g.lastSeen, firstSeen: g.firstSeen, act: g.act, matches: g.matches }));
  return { names, matches: count };
}

class PastNames {
  /**
   * @param {object} [o]
   * @param {Function} [o.fetch] fetch(url, init) (the global one by default)
   * @param {() => string|null} [o.getKey] the user's HenrikDev key, or null
   * @param {() => number} [o.now]
   */
  constructor({ fetch: f = null, getKey = () => null, now = Date.now } = {}) {
    this.fetch = f || (typeof fetch === 'function' ? fetch : null);
    this.getKey = getKey;
    this.now = now;
    this.cache = new Map();
    this.busyUntil = 0; // after a 429, wait until then
  }

  /**
   * Look up a Riot ID.
   * @returns {Promise<{ ok: true, id: {name, tag}, region, names, matches } | { ok: false, code, message, retryIn? }>}
   */
  async lookup(text, region) {
    const id = parseRiotId(text);
    if (!id) return { ok: false, code: 'BAD_ID', message: 'Type a Riot ID like name#tag.' };
    const reg = knownRegion(region) || 'na';
    const ck = `${reg}:${idKey(id.name, id.tag)}`;
    const hit = this.cache.get(ck);
    if (hit && this.now() - hit.at < CACHE_MS) return hit.value;
    const wait = this.busyUntil - this.now();
    if (wait > 0) return { ok: false, code: 'RATE_LIMITED', message: 'Too many lookups. Try again in a moment.', retryIn: Math.ceil(wait / 1000) };
    if (!this.fetch) return { ok: false, code: 'NO_NETWORK', message: 'Past names are not available in this version.' };

    const url = `${HOST}/valorant/v1/stored-matches/${reg}/${encodeURIComponent(id.name)}/${encodeURIComponent(id.tag)}`;
    const headers = { Accept: 'application/json', 'User-Agent': 'Entry (VALORANT companion)' };
    let key = null;
    try {
      key = this.getKey ? this.getKey() : null;
    } catch {
      key = null;
    }
    if (key) headers.Authorization = key;

    let res;
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), TIMEOUT_MS) : null;
    try {
      res = await this.fetch(url, { headers, signal: ctl ? ctl.signal : undefined });
    } catch {
      return { ok: false, code: 'NETWORK', message: 'Could not reach HenrikDev. Check your connection and try again.' };
    } finally {
      if (timer) clearTimeout(timer);
    }

    const status = res.status;
    if (status === 429) {
      const ra = Number((res.headers && res.headers.get && (res.headers.get('retry-after') || res.headers.get('x-ratelimit-reset'))) || 60);
      const secs = Number.isFinite(ra) && ra > 0 ? Math.min(ra, 600) : 60;
      this.busyUntil = this.now() + secs * 1000;
      return { ok: false, code: 'RATE_LIMITED', message: 'Too many lookups. Try again in a moment.', retryIn: secs };
    }
    if (status === 401 || status === 403) {
      return { ok: false, code: key ? 'BAD_KEY' : 'NEEDS_KEY', message: key ? 'HenrikDev did not accept your API key.' : 'HenrikDev needs a free API key for this.' };
    }
    if (status === 404) return { ok: false, code: 'NOT_FOUND', message: 'No account with that Riot ID in this region.' };
    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (status < 200 || status >= 300 || !body) {
      return { ok: false, code: 'HENRIK_ERROR', message: `HenrikDev answered ${status}. Try again later.` };
    }
    const { names, matches } = groupNames(body.data);
    const value = names.length
      ? { ok: true, id, region: reg, names, matches }
      : { ok: false, code: 'NO_MATCHES', message: 'HenrikDev has no stored matches for this player yet.' };
    this.cache.set(ck, { at: this.now(), value });
    if (this.cache.size > 100) this.cache.delete(this.cache.keys().next().value);
    return value;
  }
}

module.exports = { PastNames, parseRiotId, groupNames, actOf, knownRegion, REGIONS };
