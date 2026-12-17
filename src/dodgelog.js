'use strict';
// Dodge log: every time agent select ended without the match starting.
//
// Two ways an entry starts:
//   'button'             - you pressed Scoutboard's Dodge button and Riot accepted it;
//   'agent-select-ended' - agent select ended and the match never loaded (you closed
//                          the game, or someone else dodged). Riot doesn't say who.
// Your rating is read again afterwards: the first rating read within 10 minutes
// fills in the RR change, which is the best hint there is about who dodged.
//
// Remakes are logged too ('remake'): matches from your match history that ended by
// a remake vote. Each is logged once (by a short hash of the match, never its ID).
//
// Kept in dodge-log.json in the app's own folder, at most 200 entries. Nothing in
// here identifies an account beyond the "Name#TAG" you were signed in as.

const fs = require('node:fs');
const crypto = require('node:crypto');

const LIMIT = 200;
const SETTLE_MS = 10 * 60 * 1000; // a rating read later than this says nothing about the dodge
const BUTTON_GAP_MS = 15 * 1000; // agent select ending right after a button dodge is that same dodge
const HOWS = Object.freeze(['button', 'agent-select-ended', 'remake']);
const LAST_GAMES = 10;

const text = (v, max) =>
  typeof v === 'string'
    ? v
        .replace(/[\u0000-\u001f\u007f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)
    : '';
const intOrNull = (v, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : null);
const timeOrNull = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : null);

/**
 * Was it probably you? true for the Dodge button or when your RR dropped
 * without a game; false when it didn't move (in a ranked queue); null when
 * there is no telling (no rating read, an unrated queue, or RR went up).
 */
function likelyYou(entry) {
  if (!entry) return null;
  if (entry.how === 'remake') return null; // a remake is a vote: nobody "dodged"
  if (entry.how === 'button') return true;
  if (entry.queue && entry.queue !== 'competitive') return null; // no RR at stake: RR says nothing
  if (!Number.isInteger(entry.rrChange)) return null;
  if (entry.rrChange < 0) return true;
  if (entry.rrChange === 0) return false;
  return null;
}

/**
 * RR change between two readings. Across a rank change the tiers count 100
 * each, which is how the rating bar works; without both tiers only the RR is compared.
 */
function rrDelta(rrBefore, tierBefore, rrAfter, tierAfter) {
  if (!Number.isInteger(rrBefore) || !Number.isInteger(rrAfter)) return null;
  if (Number.isInteger(tierBefore) && Number.isInteger(tierAfter) && tierBefore !== tierAfter) {
    return (tierAfter - tierBefore) * 100 + rrAfter - rrBefore;
  }
  return rrAfter - rrBefore;
}

/** One stored entry, cleaned (also used for entries read back from the file). */
function cleanEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const how = HOWS.includes(raw.how) ? raw.how : null;
  const at = timeOrNull(raw.at);
  if (!how || !at) return null;
  return {
    id: typeof raw.id === 'string' && /^d[0-9a-f]{6,30}$/.test(raw.id) ? raw.id : null,
    at,
    how,
    map: text(raw.map, 40) || null,
    mode: text(raw.mode, 40) || null,
    queue: /^[a-z0-9_-]{1,30}$/.test(raw.queue || '') ? raw.queue : null,
    account: text(raw.account, 30) || null,
    rrBefore: intOrNull(raw.rrBefore, 0, 9999),
    tierBefore: intOrNull(raw.tierBefore, 0, 40),
    rrChange: intOrNull(raw.rrChange, -9999, 9999),
    settled: raw.settled === true || how === 'remake',
    // Remakes only: which match it was, as a short hash (so it is logged once).
    mk: how === 'remake' && typeof raw.mk === 'string' && /^[0-9a-f]{12,24}$/.test(raw.mk) ? raw.mk : null,
  };
}

/** A short one-way stand-in for a match ID, or null. */
function matchKey(matchId) {
  if (typeof matchId !== 'string' || !/^[0-9a-zA-Z-]{1,64}$/.test(matchId)) return null;
  return crypto.createHash('sha256').update(matchId.toLowerCase()).digest('hex').slice(0, 16);
}

/**
 * "In your last 10 games": how many of them were remakes, and how many dodges
 * happened since the oldest of them started. `matches` is your match list, newest
 * first ([{ at, remake }]); `entries` the log. → { games, dodges, remakes }, or
 * null without any match to count from. Pure.
 */
function lastGames(matches, entries, n = LAST_GAMES) {
  const games = (Array.isArray(matches) ? matches : [])
    .filter((m) => m && typeof m === 'object' && Number.isFinite(m.at) && m.at > 0)
    .sort((a, b) => b.at - a.at)
    .slice(0, n);
  if (!games.length) return null;
  const since = games[games.length - 1].at;
  const dodges = (Array.isArray(entries) ? entries : []).filter((e) => e && e.how !== 'remake' && Number.isFinite(e.at) && e.at >= since).length;
  return { games: games.length, dodges, remakes: games.filter((m) => m.remake === true).length };
}

/** What the window gets for one entry. */
function toItem(e) {
  return {
    id: e.id,
    at: e.at,
    how: e.how,
    map: e.map,
    mode: e.mode,
    account: e.account,
    rrChange: e.rrChange,
    likelyYou: likelyYou(e),
  };
}

class DodgeLog {
  /**
   * @param {object} [opts]
   * @param {string|null} [opts.file]  dodge-log.json (none: memory only)
   * @param {() => number} [opts.now]
   * @param {number} [opts.limit]
   */
  constructor({ file = null, now = Date.now, limit = LIMIT } = {}) {
    this.file = file;
    this.now = now;
    this.limit = limit;
    this.items = []; // oldest first
    this.read();
  }

  newId() {
    for (;;) {
      const id = 'd' + crypto.randomBytes(6).toString('hex');
      if (!this.items.some((e) => e.id === id)) return id;
    }
  }

  read() {
    if (!this.file) return;
    let data = null;
    try {
      data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      return;
    }
    const list = data && Array.isArray(data.items) ? data.items : [];
    const ids = new Set();
    for (const raw of list) {
      const e = cleanEntry(raw);
      if (!e) continue;
      if (!e.id || ids.has(e.id)) e.id = this.newId();
      ids.add(e.id);
      this.items.push(e);
    }
    this.items.sort((a, b) => a.at - b.at);
    this.items = this.items.slice(-this.limit);
  }

  write() {
    if (!this.file) return true;
    const tmp = this.file + '.tmp';
    try {
      fs.writeFileSync(tmp, JSON.stringify({ v: 1, items: this.items }));
      fs.renameSync(tmp, this.file);
      return true;
    } catch {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        /* ignore */
      }
      return false;
    }
  }

  /**
   * Add an entry. A button dodge and an 'agent-select-ended' within 15 s of
   * each other are the same dodge: it is logged once, as the button.
   * @param {{ how: 'button'|'agent-select-ended', at?: number, map?, mode?, queue?,
   *           rrBefore?: number|null, tierBefore?: number|null, account?: string }} ev
   * @returns {object|null} the entry as the window sees it, or null when nothing was added
   */
  record(ev) {
    const e = cleanEntry(Object.assign({}, ev, { at: timeOrNull(ev && ev.at) || this.now(), rrChange: null, settled: false, id: null }));
    if (!e) return null;
    const near = (x) => Math.abs(e.at - x.at) <= BUTTON_GAP_MS;
    // One dodge can be reported more than once; within 15 s it is the same one.
    if (this.items.some((x) => x.how === 'button' && near(x))) return null;
    if (e.how === 'button') {
      // The same dodge was already logged as "agent select ended": it was the button.
      const same = this.items.filter((x) => x.how === 'agent-select-ended' && near(x)).pop();
      if (same) {
        same.how = 'button';
        for (const k of ['map', 'mode', 'queue', 'account']) if (!same[k] && e[k]) same[k] = e[k];
        this.write();
        return toItem(same);
      }
    }
    e.id = this.newId();
    // A new entry closes the ones before it: a later rating read belongs to the new one.
    for (const x of this.items) x.settled = true;
    this.items.push(e);
    this.items.sort((a, b) => a.at - b.at);
    if (this.items.length > this.limit) this.items.splice(0, this.items.length - this.limit);
    this.write();
    return toItem(e);
  }

  /**
   * Log a match that ended by a remake, once. Other entries are left as they are
   * (a remake has no RR change to wait for).
   * @param {{ matchId: string, at: number, map?, mode?, queue?, account? }} m
   * @returns {object|null} the entry as the window sees it, or null when nothing was added
   */
  recordRemake(m, write = true) {
    const mk = matchKey(m && m.matchId);
    const at = timeOrNull(m && m.at);
    if (!mk || !at) return null;
    if (this.items.some((x) => x.how === 'remake' && x.mk === mk)) return null;
    const e = cleanEntry({ how: 'remake', at, map: m.map, mode: m.mode, queue: m.queue, account: m.account, mk, settled: true });
    if (!e) return null;
    e.id = this.newId();
    this.items.push(e);
    this.items.sort((a, b) => a.at - b.at);
    if (this.items.length > this.limit) this.items.splice(0, this.items.length - this.limit);
    if (write) this.write();
    return toItem(e);
  }

  /**
   * Your match list (newest first; items { id, at, map, mode, queue, remake }): every
   * remake in it is logged. → how many were new.
   */
  noteMatches(matches, account) {
    let added = 0;
    for (const m of Array.isArray(matches) ? matches : []) {
      if (!m || typeof m !== 'object' || m.remake !== true) continue;
      if (this.recordRemake({ matchId: m.id, at: m.at, map: m.map, mode: m.mode, queue: m.queue, account }, false)) added++;
    }
    if (added) this.write();
    return added;
  }

  /** Dodges and remakes in your last 10 games (see lastGames). */
  lastGames(matches, n = LAST_GAMES) {
    return lastGames(matches, this.items, n);
  }

  /**
   * A rating was read. The latest entry still waiting gets its RR change from
   * it, if the entry is at most 10 minutes old. Riot can take a moment to apply
   * a dodge penalty, so an unchanged rating is kept as provisional and later
   * reads in those 10 minutes may still update it; a change closes the entry.
   * Older entries close without a change once their 10 minutes are up.
   * @returns {boolean} whether an entry has an RR change from this read
   */
  settle(rrAfter, tierAfter, at) {
    const when = timeOrNull(at) || this.now();
    let changed = false;
    for (const e of this.items) {
      if (!e.settled && when - e.at > SETTLE_MS) {
        e.settled = true;
        changed = true;
      }
    }
    let target = null;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const e = this.items[i];
      if (!e.settled && e.at <= when) {
        target = e;
        break;
      }
    }
    let filled = false;
    if (target && Number.isInteger(rrAfter) && target.rrBefore !== null) {
      const d = rrDelta(target.rrBefore, target.tierBefore, rrAfter, Number.isInteger(tierAfter) ? tierAfter : null);
      if (d !== null) {
        filled = true;
        if (d !== target.rrChange) {
          target.rrChange = d;
          changed = true;
        }
        if (d !== 0) {
          target.settled = true;
          changed = true;
        }
      }
    }
    if (changed) this.write();
    return filled;
  }

  /** Newest first, as the window sees them. */
  list() {
    return this.items
      .slice()
      .reverse()
      .map(toItem);
  }

  clear() {
    const before = this.items;
    this.items = [];
    if (!this.write()) {
      this.items = before;
      return false;
    }
    return true;
  }
}

module.exports = { DodgeLog, likelyYou, rrDelta, cleanEntry, lastGames, matchKey, LIMIT, SETTLE_MS, BUTTON_GAP_MS, LAST_GAMES };
