'use strict';
// Past names: every Riot ID an account has gone by, from the matches HenrikDev's
// public VALORANT API has stored for it: the account is found first (GET /valorant/v1/account/{name}/{tag}),
// then its stored matches by account (GET /valorant/v1/by-puuid/stored-matches/{region}/{puuid}), so matches
// played under older names are included too.
// The list labels every match with the name used today, so the older names are read from full
// matches (GET /valorant/v4/match/{region}/{id}), which keep the names of the day. A key only
// allows so many requests a minute (30 for a free one), so the matches most likely to show another
// name are opened first, then one for every day the account played: see names().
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
const TIMEOUT_MS = 20000;
const MAX_NAME = 16;
const MAX_TAG = 5;
const BIG_PAGE = 1000; // matches asked for at once; HenrikDev may send fewer
const PAGE_SIZE = 100; // and what is asked for if it won't take that
const MAX_MATCHES = 12000; // stored matches gone through per account
const MAX_WAIT_S = 7200; // keep waiting out HenrikDev's limit for up to 2 hours per lookup (Stop ends it any time)
const AT_ONCE = 8; // requests on their way at the same time

// How often a Riot ID can normally be changed: every 30 days until 20 November 2023, every 90 days
// since (riotgames.com, "Reworking the Riot ID transition plan"); that day everyone got a free change.
// Real accounts don't always follow it (names held for days or weeks turn up in the middle of another
// one), so it only says where to look first. It never says that the search is finished.
const HOUR = 3600000;
const DAY = 24 * HOUR;
const NEW_RULE = Date.UTC(2023, 10, 20);
const soonest = (at) => (at < NEW_RULE ? 30 : 90) * DAY;
// Matches that start within this time of the first one count as one day of play: one of them says its name.
const ONE_DAY = 18 * HOUR;
const LONG = 30 * DAY; // stretches between two reads that are longer than this come before exact dates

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

/** A stored match's id and start time, whichever field names HenrikDev used. */
function matchIdOf(m) {
  const meta = (m && m.meta) || {};
  const v = meta.id || meta.match_id || meta.matchid || (m && (m.match_id || m.id));
  return typeof v === 'string' && v ? v : null;
}
function startOf(m) {
  const meta = (m && m.meta) || {};
  for (const v of [meta.started_at, meta.game_start, meta.game_start_patched, m && m.started_at]) {
    if (typeof v === 'number' && v > 0) return v < 1e11 ? v * 1000 : v;
    if (typeof v === 'string' && v) {
      const t = Date.parse(v);
      if (Number.isFinite(t)) return t;
    }
  }
  return NaN;
}
function seasonOf(m) {
  const meta = (m && m.meta) || {};
  return (meta.season && (meta.season.short || meta.season.name)) || null;
}
/** The name and tag a stored match records for the player, if it has them. */
function nameOf(st) {
  if (!st) return null;
  const name = st.name || st.game_name || (st.player && st.player.name);
  const tag = st.tag || st.tag_line || (st.player && st.player.tag);
  return typeof name === 'string' && typeof tag === 'string' && name && tag ? { name, tag } : null;
}
const keysOf = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.keys(o).slice(0, 25).join(',') : Array.isArray(o) ? `array(${o.length})` : typeof o);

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
    const nt = nameOf(m && m.stats);
    if (!nt) continue;
    const st = nt;
    const at = startOf(m);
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
      const a = actOf(seasonOf(m));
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

/** One name as the window gets it. sure: its dates are final; counted: so is its number of matches. */
const row = (n, o) => Object.assign({ name: n.name, tag: n.tag, current: false, lastSeen: null, firstSeen: null, act: null, matches: 0, sure: true, counted: true }, o);
const stopped = (signal) => !!(signal && signal.aborted);
const whenStopped = (signal) =>
  new Promise((r) => {
    if (stopped(signal)) r();
    else if (signal) signal.addEventListener('abort', r, { once: true });
  });

class PastNames {
  /**
   * @param {object} [o]
   * @param {Function} [o.fetch] fetch(url, init) (the global one by default)
   * @param {() => string|null} [o.getKey] the user's HenrikDev key, or null
   * @param {() => number} [o.now]
   */
  constructor({ fetch: f = null, getKey = () => null, now = Date.now, sleep = null, debug = null } = {}) {
    this.debug = typeof debug === 'function' ? debug : () => {}; // shapes, counts and status codes only, for the log
    this.sleep = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.fetch = f || (typeof fetch === 'function' ? fetch : null);
    this.getKey = getKey;
    this.now = now;
    this.busyUntil = 0; // after a 429, wait until then
    // what HenrikDev says is left of this minute's requests (left: null until it has said)
    this.quota = { limit: null, left: null, resetAt: 0 };
    this.sent = 0; // requests so far
    this.open = 0; // and how many are on their way
  }

  /**
   * Look up a Riot ID.
   * @param {AbortSignal} [signal] ends the lookup early: it answers with the names found so far
   * @returns {Promise<{ ok: true, id: {name, tag}, region, names, matches, partial, stopped, limit } | { ok: false, code, message, retryIn? }>}
   */
  async lookup(text, region, onProgress = null, signal = null) {
    const id = parseRiotId(text);
    if (!id) return { ok: false, code: 'BAD_ID', message: 'Type a Riot ID like name#tag.' };
    if (!this.fetch) return { ok: false, code: 'NO_NETWORK', message: 'Past names are not available in this version.' };

    const headers = { Accept: 'application/json', 'User-Agent': 'Entry (VALORANT companion)' };
    let key = null;
    try {
      key = this.getKey ? this.getKey() : null;
    } catch {
      key = null;
    }
    if (key) headers.Authorization = key;

    // one lookup's state: how far it is, and how long it has waited
    const job = { headers, signal, waited: 0, began: this.now(), sent: 0, cost: 1.3, state: { stage: 'list', checked: 0, total: null, waiting: 0, read: 0, left: null, days: null, complete: false, secsLeft: null, names: [] } };
    job.tell = (patch) => {
      Object.assign(job.state, { waiting: 0 }, patch);
      try {
        if (typeof onProgress === 'function') onProgress(Object.assign({}, job.state));
      } catch {
        /* the window went away */
      }
    };
    const stoppedNow = () => ({ ok: false, code: 'STOPPED', message: 'Stopped.' });

    // Find the account first, then ask for its stored matches by account, not by name:
    // HenrikDev's by-name list only has the matches played under that exact name, so it
    // never shows older names. The account ID stays here in the main process.
    let reg = knownRegion(region) || 'na';
    const byName = `${HOST}/valorant/v1/stored-matches/${reg}/${encodeURIComponent(id.name)}/${encodeURIComponent(id.tag)}`;
    const acct = await this.send(`${HOST}/valorant/v1/account/${encodeURIComponent(id.name)}/${encodeURIComponent(id.tag)}`, job);
    if (acct.stopped) return stoppedNow();
    this.debug({ step: 'account', status: acct.ok ? 200 : acct.status, keys: acct.ok ? keysOf(acct.body && acct.body.data) : '' });
    if (!acct.ok && [0, 401, 403, 404, 429].includes(acct.status)) return acct.fail(key);
    const d = (acct.ok && acct.body && acct.body.data) || {};
    const puuid = typeof d.puuid === 'string' && /^[0-9a-f-]{20,80}$/i.test(d.puuid) ? d.puuid.toLowerCase() : null;

    let out = null;
    if (puuid) {
      // the name the account has right now, known before any match is opened
      const at0 = Number(d.last_update_raw);
      const now = typeof d.name === 'string' && typeof d.tag === 'string' && d.name && d.tag ? { name: d.name, tag: d.tag, at: at0 > 0 ? (at0 < 1e11 ? at0 * 1000 : at0) : null } : null;
      if (now) job.tell({ names: [row(now, { current: true })] });
      const at = (r) => `${HOST}/valorant/v1/by-puuid/stored-matches/${r}/${encodeURIComponent(d.puuid)}`;
      let list = await this.list(at(reg), job);
      const home = knownRegion(d.region);
      if (!list.fail && !list.all.length && home && home !== reg && !stopped(signal)) {
        reg = home; // nothing in the region that was picked: the account plays in another one
        list = await this.list(at(reg), job);
      }
      if (list.stopped && !list.all.length) return stoppedNow();
      if (list.fail) return list.fail(key);
      const r = await this.names(list.all, puuid, reg, now, job);
      // no full match could be read: the list's own names
      out = { names: r.names.length ? r.names : groupNames(list.all).names, matches: list.all.length, partial: list.partial || r.partial, stopped: r.stopped || !!list.stopped };
      this.debug({ step: 'done', requests: job.sent, reads: r.reads, unread: r.unread, days: r.days, names: out.names.length, namesIn: r.namesIn, matches: out.matches, seconds: Math.round((this.now() - job.began) / 1000), waited: job.waited, limit: this.quota.limit, partial: out.partial, stopped: out.stopped });
    }
    if (!out || !out.names.length) {
      // the account couldn't be found first, or its list has no names (an older HenrikDev
      // answer): use the by-name list, which has them
      const got = await this.list(byName, job, (all) => groupNames(all).names);
      if (got.stopped && !got.all.length) return stoppedNow();
      if (got.fail) return got.fail(key);
      out = Object.assign(groupNames(got.all), { partial: got.partial, stopped: !!got.stopped });
    }
    if (!out.names.length) return { ok: false, code: 'NO_MATCHES', message: 'HenrikDev has no stored matches for this player yet.' };
    return { ok: true, id, region: reg, names: out.names, matches: out.matches, partial: out.partial, stopped: out.stopped, limit: this.quota.limit, waited: job.waited };
  }

  // ---------- HenrikDev's limit ----------

  /** Milliseconds until a request may go out (0: now). */
  wait() {
    const t = this.now();
    if (t < this.busyUntil) return this.busyUntil - t;
    const q = this.quota;
    if (q.left !== null && t >= q.resetAt) Object.assign(q, { left: q.limit, resetAt: t + 60000 }); // a new minute
    return q.left !== null && q.left <= 0 ? q.resetAt - t : 0;
  }
  /** What an answer says about this minute's requests. later: how many were sent after the one it's for. */
  learn(res, later = 0) {
    const num = (k) => {
      const v = res.headers && res.headers.get ? res.headers.get(k) : null;
      const n = v == null || v === '' ? NaN : Number(v);
      return Number.isFinite(n) && n >= 0 ? n : NaN;
    };
    const limit = num('x-ratelimit-limit');
    const left = num('x-ratelimit-remaining');
    let reset = num('x-ratelimit-reset');
    if (reset > 1e9) reset = Math.max(0, reset - this.now() / 1000); // a moment in time instead of a number of seconds
    if (!(limit > 0) || Number.isNaN(left) || !(reset <= 3600)) return;
    const q = this.quota;
    const resetAt = this.now() + reset * 1000;
    // It doesn't know about the ones still on their way to it, and answers come back in any order:
    // within one minute the lowest count is the latest. With nothing else on its way it's exact.
    if (q.left === null || resetAt > q.resetAt + 5000) Object.assign(q, { left: Math.max(0, left - later), resetAt });
    else q.left = this.open <= 1 ? left : Math.min(q.left, Math.max(0, left - later));
    q.limit = limit;
  }
  /** Waits until a request may go out, saying so. False: stopped, or out of patience. */
  async turn(job) {
    for (;;) {
      if (stopped(job.signal)) return false;
      const ms = this.wait();
      if (ms <= 0) return true;
      const secs = Math.max(1, Math.ceil(ms / 1000));
      if (job.waited + secs > MAX_WAIT_S) return false;
      job.tell({ waiting: secs });
      await Promise.race([this.sleep(secs * 1000 + 300), whenStopped(job.signal)]); // HenrikDev counts in whole seconds
      if (stopped(job.signal)) return false;
      job.waited += secs;
    }
  }
  /** One request, waiting out the limit and asking again after a 429 → page()'s answer | { ok: false, stopped: true }. */
  async send(url, job) {
    for (;;) {
      if (!(await this.turn(job))) {
        if (stopped(job.signal)) return { ok: false, stopped: true };
        const secs = Math.max(1, Math.ceil(this.wait() / 1000));
        return { ok: false, status: 429, fail: () => ({ ok: false, code: 'RATE_LIMITED', message: 'Too many lookups. Try again in a moment.', retryIn: Math.min(600, secs) }) };
      }
      const got = await this.page(url, job.headers, job);
      if (stopped(job.signal)) return { ok: false, stopped: true };
      if (got.ok || got.status !== 429) return got;
    }
  }

  // ---------- the list of matches ----------

  /** Every stored match at base, all pages at once → { all, partial, stopped? } | { fail }. */
  async list(base, job, namesOf = null) {
    const all = [];
    const seen = new Set();
    let total = NaN;
    let partial = false;
    const add = (body) => {
      const data = Array.isArray(body && body.data) ? body.data : [];
      for (const m of data) {
        const mid = matchIdOf(m);
        if (mid && seen.has(mid)) continue;
        if (mid) seen.add(mid);
        all.push(m);
      }
      job.tell(Object.assign({ stage: 'list', checked: all.length, total: Number.isFinite(total) ? total : null }, namesOf ? { names: namesOf(all) } : {}));
      return data.length;
    };
    // page 1 says how many matches there are
    let first = null;
    let size = 0;
    for (size of [BIG_PAGE, PAGE_SIZE, 0]) {
      first = await this.send(`${base}?page=1${size ? `&size=${size}` : ''}`, job);
      if (first.ok || first.stopped || first.status !== 400) break; // 400: it doesn't take that page size
    }
    if (first.stopped) return { all, partial: true, stopped: true };
    if (!first.ok) return { fail: first.fail };
    const r = first.body.results || {};
    total = Number(r.total);
    const got = add(first.body);
    const f = (Array.isArray(first.body.data) && first.body.data[0]) || null;
    this.debug({ step: 'stored', asked: size, got, total: Number.isFinite(total) ? total : -1, item: keysOf(f), meta: keysOf(f && f.meta), stats: keysOf(f && f.stats), id: !!matchIdOf(f), start: Number.isFinite(startOf(f)) });
    if (!got) return { all, partial };
    if (Number.isFinite(total)) {
      if (total <= got) return { all, partial };
      // HenrikDev may send fewer than asked for: then ask for exactly that many, so the pages line up
      if (!size || got < size) size = got;
      const cap = Math.ceil(MAX_MATCHES / size);
      const pages = Math.min(cap, Math.ceil(total / size));
      if (Math.ceil(total / size) > cap) partial = true;
      const todo = Array.from({ length: pages - 1 }, (_, i) => i + 2);
      let halt = false;
      const worker = async () => {
        while (todo.length && !halt) {
          const n = todo.shift();
          let p = await this.send(`${base}?page=${n}&size=${size}`, job);
          if (!p.ok && !p.stopped && (p.status === 0 || p.status >= 500)) p = await this.send(`${base}?page=${n}&size=${size}`, job); // once more
          if (p.ok) add(p.body);
          else {
            partial = true; // keep the pages there are
            halt = true;
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(AT_ONCE, todo.length) }, worker));
      return { all, partial, stopped: stopped(job.signal) };
    }
    // no total: page after page until there is nothing new
    for (let n = 2; n <= Math.ceil(MAX_MATCHES / got); n++) {
      if ((size && got < size) || r.after === 0 || r.after === '0') break;
      const p = await this.send(`${base}?page=${n}${size ? `&size=${size}` : ''}`, job);
      if (!p.ok) {
        partial = true;
        break;
      }
      const before = all.length;
      const sent = add(p.body);
      const after = p.body.results && p.body.results.after;
      if (all.length === before || sent < got || after === 0 || after === '0') break;
    }
    return { all, partial, stopped: stopped(job.signal) };
  }

  // ---------- the names ----------

  /**
   * The names behind a list of matches, from as few full matches as will do. In this order:
   *   1. the names that kept to Riot's rule: the newest and the oldest match, then matches in
   *      between wherever such a name could still be, the widest stretches first. A name normally
   *      lasts at least 30 days (90 since November 2023), and so do the ones around it: see room();
   *   2. long stretches under one name are halved until none is over 30 days;
   *   3. exact dates: wherever two reads disagree, a match between them, again and again, until
   *      the exact match where the name changed. Names change between two evenings of playing,
   *      hardly ever in the middle of one, so that is where it looks first; what it finds is
   *      still checked match by match;
   *   4. every other day the account played, the widest stretches first, for names it had only for
   *      a short time. `days` says how many of them are done. Only when a match from every day has
   *      been read are all names there, and `complete` is set.
   * Several matches are read at once, and what to read next is worked out again after every answer.
   * → { names, reads, unread, days, partial, stopped }
   */
  async names(all, puuid, reg, now, job) {
    // the matches in time order, oldest first; ones that turn out unreadable are taken out
    let live = all
      .map((m) => ({ id: matchIdOf(m), at: startOf(m), season: seasonOf(m), name: null, busy: false, dead: false, tries: 0 }))
      .filter((x) => x.id && Number.isFinite(x.at))
      .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
    const whole = live;
    let reads = 0;
    let unread = 0;
    let lost = 0; // answers in a row that never came
    let partial = false;
    const same = (a, b) => idKey(a.name, a.tag) === idKey(b.name, b.tag);

    // The days it played, numbered. Counted again when unreadable matches are taken out.
    const number = () => {
      let day = -1;
      let from = -Infinity;
      for (const x of live) {
        if (x.at - from >= ONE_DAY) (day++, (from = x.at));
        x.day = day;
      }
    };
    number();
    /** Is there a whole day of play between a and b that nothing was read from? */
    const unseenDays = (run, a, b) => b.day - a.day > 1 && run.some((y) => !y.dead && y.day > a.day && y.day < b.day);

    /** The names so far, newest first. sure: no unread match could still move its dates; counted: or its count. */
    const view = (done) => {
      const groups = new Map();
      const of = (n) => {
        const k = idKey(n.name, n.tag);
        if (!groups.has(k)) groups.set(k, { name: n.name, tag: n.tag, lastSeen: -Infinity, firstSeen: Infinity, act: null, matches: 0, sure: true, counted: true });
        return groups.get(k);
      };
      const seen = (x, n) => {
        const g = of(n);
        if (x.at >= g.lastSeen) {
          g.lastSeen = x.at;
          g.name = n.name; // the spelling it had most recently
          g.tag = n.tag;
          const a = actOf(x.season);
          if (a) g.act = a;
        }
        if (x.at < g.firstSeen) g.firstSeen = x.at;
      };
      let prev = null; // the last read match before this one
      let run = []; // and the unread ones since
      for (const x of whole) {
        if (!x.name) {
          run.push(x);
          continue;
        }
        if (!prev || same(prev.name, x.name)) {
          for (const y of run) seen(y, x.name);
          of(x.name).matches += run.length;
          if (prev && unseenDays(run, prev, x)) of(x.name).counted = false; // another name could still be in there
        } else if (run.length) {
          // the name changed somewhere in here: half each until that's known, and no dates from it
          const half = Math.ceil(run.length / 2);
          of(prev.name).matches += half;
          of(x.name).matches += run.length - half;
          if (run.some((y) => !y.dead)) of(prev.name).sure = of(x.name).sure = of(prev.name).counted = of(x.name).counted = false;
        }
        of(x.name).matches++;
        seen(x, x.name);
        prev = x;
        run = [];
      }
      if (prev) {
        for (const y of run) seen(y, prev.name);
        of(prev.name).matches += run.length;
      }
      // Which one it has now: the account's own answer, unless that is older than the last match
      let cur = prev ? idKey(prev.name.name, prev.name.tag) : null;
      if (now) {
        const k = idKey(now.name, now.tag);
        if (!cur || !groups.has(k) || (now.at && prev && now.at > prev.at)) cur = k;
      }
      const rows = [...groups.entries()]
        .sort((a, b) => b[1].lastSeen - a[1].lastSeen)
        .map(([k, g]) => row(g, { current: k === cur, lastSeen: g.lastSeen, firstSeen: g.firstSeen, act: g.act, matches: g.matches, sure: done || g.sure, counted: done || g.counted }));
      if (now && cur && !groups.has(cur)) rows.unshift(row(now, { current: true, sure: done, counted: done })); // no match read (or played) under it yet
      return rows;
    };

    /** The last match no later than t, or the first one after lo. */
    const byTime = (t, lo, hi) => {
      let a = lo;
      let b = hi;
      while (b - a > 1) {
        const m = (a + b) >> 1;
        if (live[m].at <= t) a = m;
        else b = m;
      }
      return a > lo ? a : lo + 1;
    };
    /** Per match: when the last read one under another name before it was, and the first after it. */
    const others = () => {
      const n = live.length;
      const before = new Array(n).fill(-Infinity);
      const after = new Array(n).fill(Infinity);
      let last = null; // the last read match
      let cut = -Infinity;
      for (let i = 0; i < n; i++) {
        if (!live[i].name) continue;
        if (last && !same(last.name, live[i].name)) cut = last.at;
        before[i] = cut;
        last = live[i];
      }
      last = null;
      cut = Infinity;
      for (let i = n - 1; i >= 0; i--) {
        if (!live[i].name) continue;
        if (last && !same(last.name, live[i].name)) cut = last.at;
        after[i] = cut;
        last = live[i];
      }
      return { before, after };
    };
    /**
     * When a change can have happened between matches lo and hi: { from, to }. The name before it
     * must have lasted its time, and so must the one after it.
     */
    const span = (lo, hi, o) => {
      const from = o.before[lo] > -Infinity ? Math.max(live[lo].at, o.before[lo] + soonest(o.before[lo])) : live[lo].at;
      const end = o.after[hi];
      const least = end - 90 * DAY >= NEW_RULE ? 90 * DAY : 30 * DAY;
      const to = end < Infinity ? Math.min(live[hi].at, end - least) : live[hi].at;
      return { from, to };
    };
    /** Time to spare for one more name between lo and hi (0 or less: none fits). */
    const room = (lo, hi, o) => {
      if (hi - lo < 2) return 0;
      const { from, to } = span(lo, hi, o);
      return to - from - soonest(from) + 1;
    };
    /**
     * Where to read between two that differ: the `parts` - 1 places that split what is likely evenly.
     * A change is likely between two evenings, unlikely between two games in a row, and unlikely
     * outside the time it can normally have happened in.
     */
    const between = (lo, hi, parts, o) => {
      const { from, to } = span(lo, hi, o);
      const w = [];
      let sum = 0;
      for (let i = lo; i < hi; i++) {
        const gap = live[i + 1].at - live[i].at;
        let v = gap < HOUR ? 0.04 : gap < 4 * HOUR ? 0.2 : gap < 2 * DAY ? 1 : 1.5;
        if (live[i + 1].at < from || live[i].at > to) v *= 0.03;
        w.push((sum += v));
      }
      const out = [];
      for (let k = 1; k < parts; k++) {
        // reading match m tells whether the change came before it or after: the best m has as much on both sides
        const want = (sum * k) / parts;
        let m = lo + 1;
        while (m < hi - 1 && w[m - lo - 1] < want) m++;
        if (m > lo + 1 && Math.abs(w[m - lo - 2] - want) < Math.abs(w[m - lo - 1] - want)) m--;
        if (!out.includes(m)) out.push(m);
      }
      return out;
    };

    /** What to read next, best first; about how many reads are left; how many days are done; and whether every name is there. */
    const plan = () => {
      const n = live.length;
      if (!n) return { next: [], left: 0, days: { done: 0, of: 0 }, complete: true };
      const free = (i) => !live[i].busy && !live[i].name;
      const ends = [];
      if (free(n - 1)) ends.push(n - 1);
      if (n > 1 && free(0)) ends.push(0);
      const o = others();
      // The gaps between matches that are read or being read. For one that is only being read
      // nothing is known yet, so nothing is ruled out around it.
      const marks = [...new Set([0, ...live.map((x, i) => (x.name || x.busy ? i : -1)).filter((i) => i >= 0), n - 1])];
      const hide = []; // [how much room, match]: where a name could still hide
      const pin = []; // where only the date is missing
      let hidden = 0;
      let left = ends.length;
      const spare = this.quota.left === null ? 0 : this.quota.left / job.cost;
      const wide = []; // gaps to split further, before their ends are known
      for (let k = 1; k < marks.length; k++) {
        const lo = marks[k - 1];
        const hi = marks[k];
        if (hi - lo < 2) continue;
        const a = live[lo];
        const b = live[hi];
        const differ = !!a.name && !!b.name && !same(a.name, b.name);
        const r = room(lo, hi, o);
        if (differ) {
          left += Math.ceil(Math.log2(hi - lo));
          if (r > 0) hidden++;
          (r > 0 ? hide : pin).push([r > 0 ? r : b.at - a.at, lo, hi]);
        } else if (r > 0) wide.push([lo, hi, r]);
      }
      // widest first; each split leaves two smaller ones
      const cover = [];
      while (wide.length) {
        const [lo, hi, r] = wide.shift();
        const { from, to } = span(lo, hi, o);
        // so many even parts that no name fits in one, split in the middle of them
        const parts = Math.floor((to - from) / soonest(from)) + 1;
        const at = from + ((to - from) * (parts >> 1)) / parts;
        let m = byTime(at, lo, hi);
        if (m + 1 < hi && live[m + 1].at - at < at - live[m].at) m++; // the match nearest to it
        if (m <= lo || m >= hi) continue;
        cover.push([r, m]);
        for (const [x, y] of [[lo, m], [m, hi]]) {
          const q = room(x, y, o);
          if (q > 0) wide.push([x, y, q]);
        }
      }
      left += cover.length;
      hidden += cover.length;
      // the last match before everyone's free change on 20 November 2023, when a name could be short-lived
      const c = byTime(NEW_RULE - 1, 0, n - 1);
      if (n > 2 && live[0].at < NEW_RULE && live[n - 1].at > NEW_RULE && free(c) && !cover.some((x) => x[1] === c)) {
        cover.push([1, c]);
        left++;
        hidden++;
      }
      const inTheMiddle = live.some((x) => x.busy);
      // (a name hides more often between two different ones than in the middle of the same one)
      const first = [...cover, ...hide.map(([r, lo, hi]) => [r * 2, between(lo, hi, 2, o)[0]])].sort((x, y) => y[0] - x[0]).map((x) => x[1]);
      const next = [...new Set([...ends, ...first.filter(free)])];
      // Days nothing was read from yet, between two reads (or matches being read) that don't disagree.
      let undone = 0;
      const stretches = [];
      for (let k = 1; k < marks.length; k++) {
        const lo = marks[k - 1];
        const hi = marks[k];
        const whole = live[hi].day - live[lo].day - 1; // whole days in between
        if (whole < 1) continue;
        undone += whole;
        const a = live[lo].name;
        const b = live[hi].name;
        if (!(a && b && !same(a, b))) stretches.push([live[hi].at - live[lo].at, lo, hi]);
      }
      const hunt = [];
      stretches.sort((x, y) => y[0] - x[0]);
      while (stretches.length && hunt.length < AT_ONCE * 2) {
        const [wide, lo, hi] = stretches.shift();
        // the match nearest to the middle that isn't from the day at either end
        let m = byTime((live[lo].at + live[hi].at) / 2, lo, hi);
        while (m < hi - 1 && live[m].day === live[lo].day) m++;
        while (m > lo + 1 && live[m].day === live[hi].day) m--;
        if (live[m].day === live[lo].day || live[m].day === live[hi].day) continue;
        if (free(m)) hunt.push([wide, m]);
        for (const [x, y] of [[lo, m], [m, hi]]) {
          if (live[y].day - live[x].day < 2) continue;
          const g = live[y].at - live[x].at;
          let at = stretches.findIndex((z) => z[0] < g);
          if (at < 0) at = stretches.length;
          stretches.splice(at, 0, [g, x, y]);
        }
      }
      for (const [wide, m] of hunt) if (wide > LONG) next.push(m);
      // exact dates; with requests to spare, three places at once instead of one
      const fast = spare - left - undone > (pin.length + hide.length) * 6;
      for (const [, lo, hi] of pin) for (const m of between(lo, hi, fast && hi - lo > 4 ? 4 : 2, o)) if (free(m)) next.push(m);
      for (const [wide, m] of hunt) if (wide <= LONG) next.push(m);
      const of = live[n - 1].day + 1;
      const days = { done: Math.max(0, of - undone - ends.length), of };
      const complete = !ends.length && !hidden && !undone && !inTheMiddle && !!live[0].name && !!live[n - 1].name;
      return { next: [...new Set(next)], left: left - cover.length + Math.max(cover.length, undone), days, complete };
    };

    const secsLeft = (left) => {
      if (!left) return 0;
      const q = this.quota;
      const each = 0.6 / AT_ONCE;
      const lim = q.limit || 30;
      const have = q.left === null ? lim : Math.max(0, q.left);
      const units = left * job.cost; // a match HenrikDev has to fetch from Riot first counts twice
      if (units <= have) return Math.ceil(left * each + 1);
      return Math.max(0, (q.resetAt - this.now()) / 1000) + Math.floor((units - have - 1) / lim) * 60 + 4;
    };
    let found = 0;
    let foundAt = 0;
    let complete = false;
    let days = null;
    const say = (left, all = false, d = null) => {
      complete = complete || all;
      if (d) days = d;
      const names = view(false);
      if (names.length > found) (found = names.length), (foundAt = this.now());
      job.tell({ stage: 'names', read: reads, left, days, complete, secsLeft: Math.round(secsLeft(left)), names });
    };

    const flying = new Set();
    const read = async (x) => {
      x.busy = true;
      x.tries++;
      const got = await this.match(x.id, reg, job);
      x.busy = false;
      if (got.stopped) return;
      if (got.limited) return void x.tries--; // HenrikDev wants a pause: this one stays on the list
      const p = got.players ? got.players.find((y) => y.puuid === puuid) : null;
      if (reads + unread < 3) this.debug({ step: 'match', tries: got.tries, players: got.players ? got.players.length : 0, found: !!p });
      if (p) {
        x.name = { name: p.name, tag: p.tag };
        reads++;
        lost = 0;
        return;
      }
      lost = got.lost ? lost + 1 : 0;
      if (got.lost && x.tries < 3) return; // no answer: it can be asked for again
      unread++;
      x.dead = true;
      // three or more in a row that can't be read: skip as many again on both sides, so a long
      // stretch HenrikDev doesn't have in full costs a few requests, not one for each match
      const at = whole.indexOf(x);
      let a = at;
      let b = at;
      while (a > 0 && whole[a - 1].dead) a--;
      while (b < whole.length - 1 && whole[b + 1].dead) b++;
      if (b - a >= 2) for (let k = 1, n = b - a + 1; k <= n; k++) for (const y of [whole[a - k], whole[b + k]]) if (y && !y.name && !y.busy) y.dead = true;
      live = live.filter((y) => !y.dead);
      number();
    };

    say(null);
    for (;;) {
      if (stopped(job.signal)) break;
      if (lost >= 5 || (!reads && unread >= 25)) {
        partial = true; // HenrikDev stopped answering, or has none of these matches in full
        break;
      }
      const p = plan();
      const { next, left } = p;
      if (!next.length && !flying.size) break;
      let full = false;
      for (const i of next) {
        if (flying.size >= AT_ONCE) break;
        if (flying.size && this.quota.left !== null && this.quota.left <= flying.size) break; // one on its way may count twice: see what's left first
        if (this.wait() > 0) {
          full = true;
          break;
        }
        const x = live[i];
        const job1 = read(x).finally(() => flying.delete(job1));
        flying.add(job1);
      }
      if (flying.size) await Promise.race(flying);
      else if (full) {
        say(left, p.complete, p.days);
        if (!(await this.turn(job))) {
          partial = true;
          break;
        }
      }
      const then = plan();
      say(then.left, then.complete, then.days);
    }
    if (flying.size && !stopped(job.signal)) await Promise.all(flying);
    const ended = stopped(job.signal);
    return { names: view(!ended && !partial).filter((n) => reads || n.matches), reads, unread, days: days ? `${days.done}/${days.of}` : null, namesIn: Math.round((foundAt - job.began) / 100) / 10, partial: partial || ended, stopped: ended };
  }

  /** One full match → { players: [{ puuid, name, tag }], tries }, { limited: true } after a 429, { stopped: true }, or { players: null, tries, lost }. */
  async match(matchId, reg, job) {
    const urls = [
      ['v4', `${HOST}/valorant/v4/match/${reg}/${encodeURIComponent(matchId)}`],
      ['v2', `${HOST}/valorant/v2/match/${encodeURIComponent(matchId)}`],
    ];
    const tries = [];
    let lost = false;
    for (const [kind, url] of urls) {
      if (kind === 'v2' && (job.v4 || lost)) break; // the newer kind works: the older one won't have more
      const got = await this.page(url, job.headers, job);
      if (stopped(job.signal)) return { stopped: true };
      if (!got.ok && got.status === 429) return { limited: true };
      if (!got.ok) {
        lost = got.status === 0 || got.status >= 500;
        tries.push(`${kind}:${got.status}`);
        continue;
      }
      const d = (got.body && got.body.data) || {};
      let raw = [];
      if (Array.isArray(d.players)) raw = d.players;
      else if (d.players && Array.isArray(d.players.all_players)) raw = d.players.all_players;
      else if (d.players && typeof d.players === 'object') for (const v of Object.values(d.players)) if (Array.isArray(v)) raw.push(...v);
      const players = [];
      for (const x of raw) {
        const pu = x && (x.puuid || x.subject);
        const nt = nameOf(x);
        if (typeof pu === 'string' && nt) players.push({ puuid: pu.toLowerCase(), name: nt.name, tag: nt.tag });
      }
      tries.push(`${kind}:200:${keysOf(d)}|players=${keysOf(d.players)}|p0=${keysOf(raw[0])}`);
      if (players.length) {
        if (kind === 'v4') job.v4 = true;
        return { players, tries: tries.join(' ') };
      }
    }
    return { players: null, tries: tries.join(' '), lost };
  }

  /** One page from HenrikDev → { ok: true, body } or { ok: false, status, fail(key) }. */
  async page(url, headers, job = null) {
    const fail = (status, make) => ({ ok: false, status, fail: make });
    const down = () => fail(0, () => ({ ok: false, code: 'NETWORK', message: 'Could not reach HenrikDev. Check your connection and try again.' }));
    let res;
    let body = null;
    // the time limit covers the whole answer, so one that hangs half-way can't hold a lookup up
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    const end = () => ctl.abort();
    const signal = job && job.signal;
    if (stopped(signal)) end();
    else if (signal) signal.addEventListener('abort', end, { once: true });
    if (job) job.sent++;
    if (this.quota.left !== null) this.quota.left--;
    const no = ++this.sent;
    this.open++;
    try {
      res = await this.fetch(url, { headers, signal: ctl.signal });
      this.learn(res, this.sent - no);
      if (res.status >= 200 && res.status < 300) {
        try {
          body = await res.json();
        } catch {
          if (ctl.signal.aborted) return down();
          body = null;
        }
      }
    } catch {
      return down();
    } finally {
      this.open--;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', end);
    }
    const status = res.status;
    if (status === 429) {
      const ra = Number((res.headers && res.headers.get && (res.headers.get('retry-after') || res.headers.get('x-ratelimit-reset'))) || 60);
      const secs = Number.isFinite(ra) && ra > 0 ? Math.min(ra, 600) : 60;
      this.busyUntil = Math.max(this.busyUntil, this.now() + secs * 1000);
      return fail(429, () => ({ ok: false, code: 'RATE_LIMITED', message: 'Too many lookups. Try again in a moment.', retryIn: secs }));
    }
    if (status === 401 || status === 403) {
      return fail(status, (key) => ({ ok: false, code: key ? 'BAD_KEY' : 'NEEDS_KEY', message: key ? 'HenrikDev did not accept your API key.' : 'HenrikDev needs a free API key for this.' }));
    }
    if (status === 404) return fail(404, () => ({ ok: false, code: 'NOT_FOUND', message: 'No account with that Riot ID in this region.' }));
    if (status < 200 || status >= 300 || !body) return fail(status, () => ({ ok: false, code: 'HENRIK_ERROR', message: `HenrikDev answered ${status}. Try again later.` }));
    return { ok: true, body };
  }
}

module.exports = { PastNames, parseRiotId, groupNames, actOf, knownRegion, REGIONS };
