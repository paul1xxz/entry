'use strict';
// Past names: every Riot ID an account has gone by, from the matches HenrikDev's
// public VALORANT API has stored for it: the account is found first (GET /valorant/v1/account/{name}/{tag}),
// then its stored matches by account (GET /valorant/v1/by-puuid/stored-matches/{region}/{puuid}), so matches
// played under older names are included too.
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
const TIMEOUT_MS = 20000;
const MAX_NAME = 16;
const MAX_TAG = 5;
const PAGE_SIZE = 100; // matches per HenrikDev page
const MAX_PAGES = 120; // up to 12,000 stored matches
const MAX_WAIT_S = 600; // keep waiting out HenrikDev's limit for up to 10 minutes per lookup
const MAX_SAMPLE_WAIT_S = 1200; // and up to 20 more minutes while reading names month by month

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

class PastNames {
  /**
   * @param {object} [o]
   * @param {Function} [o.fetch] fetch(url, init) (the global one by default)
   * @param {() => string|null} [o.getKey] the user's HenrikDev key, or null
   * @param {() => number} [o.now]
   */
  constructor({ fetch: f = null, getKey = () => null, now = Date.now, sleep = null, debug = null, strategy = null } = {}) {
    // How an account's history is gone through (see byAccount). The defaults are v8's.
    //   bigPage:    ask HenrikDev for pages this big first (null: 100 a page)
    //   monthStep:  read one game every this many months (1: every month; Infinity: none, only
    //               the oldest and newest games and the narrowing between them)
    //   namesFirst: load the whole list first, find the names by narrowing from the oldest and
    //               newest games, then go back and read the months
    //   perMonth:   games read in each month, spread across it (1: v8)
    //   everyGames: also read one game in every this many (0: no)
    this.strategy = Object.assign({ bigPage: null, monthStep: 1, namesFirst: false, perMonth: 1, everyGames: 0 }, strategy || {});
    this.debug = typeof debug === 'function' ? debug : () => {}; // shapes and status codes only, for the log
    this.sleep = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.fetch = f || (typeof fetch === 'function' ? fetch : null);
    this.getKey = getKey;
    this.now = now;
    this.busyUntil = 0; // after a 429, wait until then
  }

  /**
   * Look up a Riot ID.
   * @returns {Promise<{ ok: true, id: {name, tag}, region, names, matches } | { ok: false, code, message, retryIn? }>}
   */
  async lookup(text, region, onProgress = null) {
    const tell = (p) => {
      try {
        if (typeof onProgress === 'function') onProgress(p);
      } catch {
        /* the window went away */
      }
    };
    const id = parseRiotId(text);
    if (!id) return { ok: false, code: 'BAD_ID', message: 'Type a Riot ID like name#tag.' };
    const reg = knownRegion(region) || 'na';
    const wait = this.busyUntil - this.now();
    if (wait > 0) return { ok: false, code: 'RATE_LIMITED', message: 'Too many lookups. Try again in a moment.', retryIn: Math.ceil(wait / 1000) };
    if (!this.fetch) return { ok: false, code: 'NO_NETWORK', message: 'Past names are not available in this version.' };

    const headers = { Accept: 'application/json', 'User-Agent': 'Entry (VALORANT companion)' };
    let key = null;
    try {
      key = this.getKey ? this.getKey() : null;
    } catch {
      key = null;
    }
    if (key) headers.Authorization = key;

    // Find the account first, then ask for its stored matches by account, not by name:
    // HenrikDev's by-name list only has the matches played under that exact name, so it
    // never shows older names. The account ID stays here in the main process.
    const byName = `${HOST}/valorant/v1/stored-matches/${reg}/${encodeURIComponent(id.name)}/${encodeURIComponent(id.tag)}`;
    let base = byName;
    let puuid = null;
    const acctUrl = `${HOST}/valorant/v1/account/${encodeURIComponent(id.name)}/${encodeURIComponent(id.tag)}`;
    let acct = await this.page(acctUrl, headers);
    for (let tries = 0; !acct.ok && acct.status === 429 && tries < 3; tries++) {
      const secs = Math.max(1, Math.ceil((this.busyUntil - this.now()) / 1000));
      if (secs > 120) break;
      tell({ checked: 0, total: null, waiting: secs });
      await this.sleep(secs * 1000);
      this.busyUntil = 0;
      acct = await this.page(acctUrl, headers);
    }
    this.debug({ step: 'account', status: acct.ok ? 200 : acct.status, keys: acct.ok ? keysOf(acct.body && acct.body.data) : '' });
    if (acct.ok) {
      const d = (acct.body && acct.body.data) || {};
      if (typeof d.puuid === 'string' && /^[0-9a-f-]{20,80}$/i.test(d.puuid)) {
        puuid = d.puuid.toLowerCase();
        base = `${HOST}/valorant/v1/by-puuid/stored-matches/${reg}/${encodeURIComponent(d.puuid)}`;
      }
    } else if (acct.status === 404) {
      return acct.fail(key);
    } else if (acct.status === 401 || acct.status === 403 || acct.status === 429 || acct.status === 0) {
      return acct.fail(key);
    } // any other answer: fall back to the by-name list

    let got;
    let names = [];
    let matches = 0;
    let partial = false;
    if (puuid) {
      // By account: read the list from its oldest page backwards and, as each page comes
      // in, open one full match for every new month to read the name used then. The list
      // itself labels every match with the CURRENT name, so its names aren't used.
      const r = await this.byAccount(base, puuid, reg, headers, tell);
      if (r.fail) return r.fail(key);
      got = r;
      names = r.names;
      matches = r.all.length;
      partial = r.partial;
      if (!names.length) ({ names } = groupNames(r.all)); // no full match could be read: the list's names
    } else {
      got = await this.collect(base, headers, tell);
      if (got.fail) return got.fail(key);
      ({ names, matches } = groupNames(got.all));
      partial = got.partial;
    }
    if (!names.length && base !== byName) {
      // no names in the account's list (an older HenrikDev answer): use the by-name list
      got = await this.collect(byName, headers, tell);
      if (got.fail) return got.fail(key);
      ({ names, matches } = groupNames(got.all));
      partial = got.partial;
    }
    const value = names.length
      ? { ok: true, id, region: reg, names, matches, partial }
      : { ok: false, code: 'NO_MATCHES', message: 'HenrikDev has no stored matches for this player yet.' };
    return value;
  }

  /** A page of stored matches, waiting out HenrikDev's limit → { ok, body } | { ok: false, status, fail } | { gaveUp: true }. */
  async pageWaiting(url, headers, budget, tell, progress) {
    for (;;) {
      const got = await this.page(url, headers);
      if (got.ok || got.status !== 429) return got;
      const secs = Math.max(1, Math.ceil((this.busyUntil - this.now()) / 1000));
      if (budget.used + secs > budget.max) return { gaveUp: true, secs };
      tell(Object.assign({}, progress(), { waiting: secs }));
      await this.sleep(secs * 1000);
      budget.used += secs;
      this.busyUntil = 0;
    }
  }

  /**
   * The account's stored matches, oldest page first. The name used at each point is read
   * from full matches as the pages come in: first one match per month, then, wherever two
   * reads disagree, the match halfway between them, again and again, until the exact match
   * where the name changed is found. Any name used in between turns up on the way.
   * → { all, names, partial } | { fail }
   */
  async byAccount(base, puuid, reg, headers, tell) {
    const budget = { used: 0, max: MAX_WAIT_S + MAX_SAMPLE_WAIT_S };
    const all = [];
    const seen = new Set();
    const months = new Map(); // 'YYYY-MM' → { picks: [ids], tried }
    const nameAt = new Map(); // match id → { name, tag } | null (couldn't be read)
    const settled = new Set(); // gaps between two reads that can't be narrowed further
    let total = NaN;
    let partial = false;
    let pagesDone = false;
    let refining = false;
    let logged = 0;

    // the matches in time order, oldest first
    let chronCache = null;
    const chron = () => {
      if (chronCache) return chronCache;
      chronCache = all
        .map((m) => ({ id: matchIdOf(m), at: startOf(m), season: seasonOf(m) }))
        .filter((x) => x.id && Number.isFinite(x.at))
        .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
      return chronCache;
    };

    // every match gets the name read nearest before it (before the first read: the first read)
    const view = () => {
      const list = chron();
      const groups = new Map();
      let cur = null;
      const firstKnown = list.find((x) => nameAt.get(x.id));
      if (!firstKnown) return [];
      cur = nameAt.get(firstKnown.id);
      let newestKey = null;
      for (const x of list) {
        const n = nameAt.get(x.id);
        if (n) cur = n;
        const k = idKey(cur.name, cur.tag);
        let g = groups.get(k);
        if (!g) groups.set(k, (g = { name: cur.name, tag: cur.tag, lastSeen: -Infinity, firstSeen: Infinity, act: null, matches: 0 }));
        g.matches++;
        if (x.at >= g.lastSeen) {
          g.lastSeen = x.at;
          const a = actOf(x.season);
          if (a) g.act = a;
        }
        if (x.at < g.firstSeen) g.firstSeen = x.at;
        newestKey = k;
      }
      return [...groups.entries()]
        .sort((a, b) => b[1].lastSeen - a[1].lastSeen)
        .map(([k, g]) => ({ name: g.name, tag: g.tag, current: pagesDone && k === newestKey, lastSeen: g.lastSeen, firstSeen: g.firstSeen, act: g.act, matches: g.matches }));
    };
    const monthsLeft = () => [...months.values()].filter((m) => !m.tried).length;
    const progress = () => ({ checked: all.length, total: Number.isFinite(total) ? total : null, waiting: 0, monthsLeft: pagesDone ? monthsLeft() : null, refining, names: view() });

    const addPage = (data) => {
      for (const m of data) {
        const mid = matchIdOf(m);
        if (mid && seen.has(mid)) continue;
        if (mid) seen.add(mid);
        all.push(m);
        const at = startOf(m);
        if (!Number.isFinite(at) || !mid) continue;
        const k = new Date(at).toISOString().slice(0, 7);
        let mo = months.get(k);
        if (!mo) months.set(k, (mo = { picks: [], tried: false, games: [] }));
        if (mo.picks.length < 3) mo.picks.push(mid);
        mo.games.push({ id: mid, at });
      }
      chronCache = null;
    };

    // the name in one full match, waiting out HenrikDev's limit; false when out of patience
    const readName = async (id) => {
      if (nameAt.has(id)) return nameAt.get(id);
      let got = await this.match(id, reg, headers);
      while (got && got.limited) {
        const secs = Math.max(1, Math.ceil((this.busyUntil - this.now()) / 1000));
        if (budget.used + secs > budget.max) return false;
        tell(Object.assign({}, progress(), { waiting: secs }));
        await this.sleep(secs * 1000);
        budget.used += secs;
        this.busyUntil = 0;
        got = await this.match(id, reg, headers);
      }
      const p = got && got.players ? got.players.find((x) => x.puuid === puuid) : null;
      if (logged < 4) {
        logged++;
        this.debug({ step: 'match', tries: got && got.tries, players: got && got.players ? got.players.length : 0, found: !!p });
      }
      const v = p ? { name: p.name, tag: p.tag } : null;
      nameAt.set(id, v);
      return v;
    };

    // one match per month not read yet, oldest month first
    const readMonths = async () => {
      // the very oldest match (the oldest page comes first) and, once every page is in, the
      // newest: with those, any name sits between two reads and the narrowing finds it
      const list = chron();
      if (list.length && (await readName(list[0].id)) === false) return false;
      const step = this.strategy.monthStep;
      for (const k of [...months.keys()].sort()) {
        const mo = months.get(k);
        if (mo.tried) continue;
        mo.tried = true;
        // every step-th calendar month (counted from year 0, so the choice doesn't depend on
        // which pages have arrived)
        const idx = Number(k.slice(0, 4)) * 12 + Number(k.slice(5, 7)) - 1;
        if (!(step === 1 || (Number.isFinite(step) && step > 1 && idx % step === 0))) continue;
        const per = Math.max(1, Math.floor(this.strategy.perMonth) || 1);
        if (per === 1) {
          for (const id of mo.picks) {
            const v = await readName(id);
            if (v === false) return false;
            if (v) break;
          }
        } else {
          // per games spread evenly across the month (newest first among equals); a game that
          // can't be read is replaced by the next one
          const g = mo.games.slice().sort((a, b) => b.at - a.at);
          for (let q = 0; q < per && q < g.length; q++) {
            for (let at = Math.floor((q * g.length) / per); at < g.length; at++) {
              const v = await readName(g[at].id);
              if (v === false) return false;
              if (v) break;
              if (at - Math.floor((q * g.length) / per) >= 2) break;
            }
          }
        }
        tell(progress());
      }
      // and one game in every everyGames, counted from the oldest (those positions don't move
      // as newer pages arrive)
      const every = Math.floor(this.strategy.everyGames) || 0;
      if (every > 1) {
        for (let i = every; i < list.length; i += every) {
          if (nameAt.has(list[i].id)) continue;
          let v = null;
          for (let k = 0; k < 3 && i + k < list.length && v === null; k++) {
            v = await readName(list[i + k].id);
            if (v === false) return false;
          }
        }
        tell(progress());
      }
      if (pagesDone && list.length && (await readName(list[list.length - 1].id)) === false) return false;
      return true;
    };

    // narrow every gap between two reads that disagree, oldest first
    const refine = async () => {
      refining = true;
      for (;;) {
        const list = chron();
        let gap = null;
        let prev = -1;
        for (let i = 0; i < list.length && !gap; i++) {
          const n = nameAt.get(list[i].id);
          if (!n) continue;
          if (prev >= 0) {
            const a = nameAt.get(list[prev].id);
            const key = list[prev].id + '|' + list[i].id;
            if (i - prev > 1 && idKey(a.name, a.tag) !== idKey(n.name, n.tag) && !settled.has(key)) gap = { lo: prev, hi: i, key };
          }
          prev = i;
        }
        if (!gap) break;
        // read the match halfway; if it can't be read, the next ones toward the newer end
        let hit = false;
        for (let m = Math.floor((gap.lo + gap.hi) / 2); m < gap.hi && m > gap.lo; m++) {
          if (nameAt.has(list[m].id) && nameAt.get(list[m].id) === null) continue;
          const v = await readName(list[m].id);
          if (v === false) {
            refining = false;
            return false;
          }
          if (v) {
            hit = true;
            break;
          }
        }
        if (!hit) settled.add(gap.key);
        tell(progress());
      }
      refining = false;
      return true;
    };

    // page 1 first: it says how many matches there are
    const big = Number.isFinite(this.strategy.bigPage) && this.strategy.bigPage > PAGE_SIZE ? this.strategy.bigPage : null;
    let size = big || PAGE_SIZE;
    const url = (n) => `${base}?page=${n}${size ? `&size=${size}` : ''}`;
    let first = await this.pageWaiting(url(1), headers, budget, tell, progress);
    for (const smaller of big ? [PAGE_SIZE, 0] : [0]) {
      if (first.gaveUp || first.ok || first.status !== 400) break;
      size = smaller; // HenrikDev doesn't take that page size: a smaller one, then its own
      first = await this.pageWaiting(url(1), headers, budget, tell, progress);
    }
    if (first.gaveUp) return { fail: () => ({ ok: false, code: 'RATE_LIMITED', message: 'Too many lookups. Try again in a moment.', retryIn: Math.min(600, first.secs || 60) }) };
    if (!first.ok) return { fail: first.fail };
    const firstData = Array.isArray(first.body.data) ? first.body.data : [];
    const r = first.body.results || {};
    total = Number(r.total);
    // HenrikDev may send fewer per page than asked for: then ask for exactly that many, so
    // the pages line up
    if (Number.isFinite(total) && total > firstData.length && firstData.length && (!size || firstData.length < size)) size = firstData.length;
    const per = size || firstData.length || 1;
    const cap = Math.ceil((MAX_PAGES * PAGE_SIZE) / per);
    const pages = Number.isFinite(total) && total > firstData.length ? Math.min(cap, Math.ceil(total / per)) : 1;
    if (Number.isFinite(total) && Math.ceil(total / per) > cap) partial = true;
    this.debug({ step: 'pages', asked: big || PAGE_SIZE, got: firstData.length, per, pages });
    {
      const f = firstData[0] || null;
      this.debug({ step: 'stored', byAccount: true, total: Number.isFinite(total) ? total : -1, pages, item: keysOf(f), meta: keysOf(f && f.meta), stats: keysOf(f && f.stats), id: !!matchIdOf(f), start: Number.isFinite(startOf(f)) });
    }

    // then the oldest page back to page 2, reading names as each page arrives
    // (namesFirst: the whole list first, then the names)
    let ok = true;
    const namesFirst = this.strategy.namesFirst === true;
    for (let n = pages; n >= 2 && ok; n--) {
      const got = await this.pageWaiting(url(n), headers, budget, tell, progress);
      if (got.gaveUp || !got.ok) {
        partial = true;
        break;
      }
      addPage(Array.isArray(got.body.data) ? got.body.data : []);
      tell(progress());
      if (!namesFirst) ok = (await readMonths()) && (await refine());
    }
    addPage(firstData);
    pagesDone = true;
    tell(progress());
    if (ok && namesFirst) {
      // the oldest and newest games, then narrow: every name between them turns up quickly
      const list = chron();
      for (const x of [list[0], list[list.length - 1]].filter(Boolean)) if ((await readName(x.id)) === false) ok = false;
      if (ok) ok = await refine();
    }
    if (ok) ok = (await readMonths()) && (await refine());
    if (!ok) partial = true;
    return { all, names: view(), partial };
  }

  /** One full match → { players: [{ puuid, name, tag }], tries }, { limited: true } after a 429, or { players: null, tries }. */
  async match(matchId, reg, headers) {
    const urls = [
      ['v4', `${HOST}/valorant/v4/match/${reg}/${encodeURIComponent(matchId)}`],
      ['v2', `${HOST}/valorant/v2/match/${encodeURIComponent(matchId)}`],
    ];
    const tries = [];
    for (const [kind, url] of urls) {
      const got = await this.page(url, headers);
      if (!got.ok && got.status === 429) return { limited: true };
      if (!got.ok) {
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
      if (players.length) return { players, tries: tries.join(' ') };
    }
    return { players: null, tries: tries.join(' ') };
  }

  /** Every page of stored matches at base → { all, partial } or { fail }. */
  async collect(base, headers, tell = () => {}) {
    // HenrikDev hands stored matches out a page at a time, newest first, so keep asking
    // for the next page until there are none left (or MAX_PAGES), to reach the oldest names.
    const all = [];
    const seen = new Set();
    let size = PAGE_SIZE;
    let partial = false;
    let waited = 0;
    let total = NaN;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const got = await this.page(`${base}?page=${page}${size ? `&size=${size}` : ''}`, headers);
      if (!got.ok && got.status === 429) {
        // HenrikDev wants Entry to slow down: wait it out and ask for the same page again
        const secs = Math.max(1, Math.ceil((this.busyUntil - this.now()) / 1000));
        if (waited + secs <= MAX_WAIT_S) {
          tell({ checked: all.length, total: Number.isFinite(total) ? total : null, waiting: secs, names: groupNames(all).names });
          await this.sleep(secs * 1000);
          waited += secs;
          this.busyUntil = 0;
          page--;
          continue;
        }
      }
      if (!got.ok && got.status === 400 && size && page === 1) {
        // this HenrikDev version doesn't take our page size: use its own
        size = 0;
        page = 0;
        continue;
      }
      if (!got.ok) {
        if (page === 1) return { fail: got.fail };
        partial = true; // keep the pages we already have
        break;
      }
      const data = Array.isArray(got.body.data) ? got.body.data : [];
      let fresh = 0;
      for (const m of data) {
        const mid = matchIdOf(m);
        if (mid && seen.has(mid)) continue;
        if (mid) seen.add(mid);
        all.push(m);
        fresh++;
      }
      const r = got.body.results || {};
      total = Number(r.total);
      tell({ checked: all.length, total: Number.isFinite(total) ? total : null, waiting: 0, names: groupNames(all).names });
      if (!data.length || !fresh) break;
      if (Number.isFinite(total) && all.length >= total) break;
      if (r.after === 0 || r.after === '0') break;
      if (!Number.isFinite(total) && r.after == null && size && data.length < size) break;
      if (page === MAX_PAGES) partial = true;
    }

    return { all, partial };
  }

  /** One page from HenrikDev → { ok: true, body } or { ok: false, status, fail(key) }. */
  async page(url, headers) {
    const fail = (status, make) => ({ ok: false, status, fail: make });
    let res;
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), TIMEOUT_MS) : null;
    try {
      res = await this.fetch(url, { headers, signal: ctl ? ctl.signal : undefined });
    } catch {
      return fail(0, () => ({ ok: false, code: 'NETWORK', message: 'Could not reach HenrikDev. Check your connection and try again.' }));
    } finally {
      if (timer) clearTimeout(timer);
    }
    const status = res.status;
    if (status === 429) {
      const ra = Number((res.headers && res.headers.get && (res.headers.get('retry-after') || res.headers.get('x-ratelimit-reset'))) || 60);
      const secs = Number.isFinite(ra) && ra > 0 ? Math.min(ra, 600) : 60;
      this.busyUntil = this.now() + secs * 1000;
      return fail(429, () => ({ ok: false, code: 'RATE_LIMITED', message: 'Too many lookups. Try again in a moment.', retryIn: secs }));
    }
    if (status === 401 || status === 403) {
      return fail(status, (key) => ({ ok: false, code: key ? 'BAD_KEY' : 'NEEDS_KEY', message: key ? 'HenrikDev did not accept your API key.' : 'HenrikDev needs a free API key for this.' }));
    }
    if (status === 404) return fail(404, () => ({ ok: false, code: 'NOT_FOUND', message: 'No account with that Riot ID in this region.' }));
    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (status < 200 || status >= 300 || !body) return fail(status, () => ({ ok: false, code: 'HENRIK_ERROR', message: `HenrikDev answered ${status}. Try again later.` }));
    return { ok: true, body };
  }
}

module.exports = { PastNames, parseRiotId, groupNames, actOf, knownRegion, REGIONS };
