'use strict';
// Dodge log (0.7.0): your dodges, per account.
//
// Two ways an entry starts:
//   'button'             - you pressed Scoutboard's Dodge button and Riot accepted it;
//   'agent-select-ended' - agent select ended and the match never loaded (you closed
//                          the game, or someone else dodged). Riot doesn't say who.
// Your rating is read again afterwards: the first rating read within 10 minutes
// fills in the RR change, which is the best hint there is about who dodged.
//
// Only dodges are stored: time, map, mode, how and RR change. Each entry carries a
// salted hash of the account it happened on (never the account ID or name), and the
// window only ever sees the signed-in account's entries. Entries older than 30 days
// are deleted. Remakes are not stored: the main process reads them from your match
// history each time (see remakesFrom).
//
// Kept in dodge-log.json in the app's own folder, at most 200 entries.

const fs = require('node:fs');
const crypto = require('node:crypto');

const LIMIT = 200;
const KEEP_MS = 30 * 24 * 60 * 60 * 1000; // entries older than this are deleted
const SETTLE_MS = 10 * 60 * 1000; // a rating read later than this says nothing about the dodge
const BUTTON_GAP_MS = 15 * 1000; // agent select ending right after a button dodge is that same dodge
const HOWS = Object.freeze(['button', 'agent-select-ended']);
const LAST_GAMES = 10;
const WARN_AT = 2; // last-10 counts turn yellow at 2 …
const BAD_AT = 3; // … and red at 3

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
const ACCT_RE = /^a[0-9a-f]{16}$/;

/** The salted, one-way tag for an account (never the ID itself), or null. */
function accountTag(salt, accountId) {
  if (typeof salt !== 'string' || !salt || typeof accountId !== 'string' || !accountId) return null;
  return 'a' + crypto.createHmac('sha256', salt).update('dodgelog:' + accountId.toLowerCase()).digest('hex').slice(0, 16);
}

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

/** One stored entry, cleaned (also used for entries read back from the file). Untagged or old-style entries are dropped. */
function cleanEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const how = HOWS.includes(raw.how) ? raw.how : null;
  const at = timeOrNull(raw.at);
  const acct = typeof raw.acct === 'string' && ACCT_RE.test(raw.acct) ? raw.acct : null;
  if (!how || !at || !acct) return null;
  return {
    id: typeof raw.id === 'string' && /^d[0-9a-f]{6,30}$/.test(raw.id) ? raw.id : null,
    acct,
    at,
    how,
    map: text(raw.map, 40) || null,
    mode: text(raw.mode, 40) || null,
    queue: /^[a-z0-9_-]{1,30}$/.test(raw.queue || '') ? raw.queue : null,
    rrBefore: intOrNull(raw.rrBefore, 0, 9999),
    tierBefore: intOrNull(raw.tierBefore, 0, 40),
    rrChange: intOrNull(raw.rrChange, -9999, 9999),
    settled: raw.settled === true,
  };
}

/** Remakes from your match list (newest first, items { id?, at, map, mode, remake }), as window items. Never stored. */
function remakesFrom(matches) {
  return (Array.isArray(matches) ? matches : [])
    .filter((m) => m && typeof m === 'object' && m.remake === true && Number.isFinite(m.at) && m.at > 0)
    .map((m) => ({ id: 'r' + crypto.createHash('sha256').update(String(m.id || m.at)).digest('hex').slice(0, 12), at: Math.round(m.at), how: 'remake', map: text(m.map, 40) || null, mode: text(m.mode, 40) || null, rrChange: null, likelyYou: null }));
}

/** 'ok', 'warn' (yellow, from 2) or 'bad' (red, from 3) for a last-10 count. */
function countLevel(n) {
  if (!Number.isInteger(n) || n < WARN_AT) return 'ok';
  return n >= BAD_AT ? 'bad' : 'warn';
}

/**
 * "In your last 10 games": how many were remakes, and how many dodges happened since
 * the oldest of them started. `matches` newest first ([{ at, remake }]); `entries` the
 * account's dodges. → { games, dodges, remakes, dodgeLevel, remakeLevel }, or null. Pure.
 */
function lastGames(matches, entries, n = LAST_GAMES) {
  const games = (Array.isArray(matches) ? matches : [])
    .filter((m) => m && typeof m === 'object' && Number.isFinite(m.at) && m.at > 0)
    .sort((a, b) => b.at - a.at)
    .slice(0, n);
  if (!games.length) return null;
  const since = games[games.length - 1].at;
  const dodges = (Array.isArray(entries) ? entries : []).filter((e) => e && e.how !== 'remake' && Number.isFinite(e.at) && e.at >= since).length;
  const remakes = games.filter((m) => m.remake === true).length;
  return { games: games.length, dodges, remakes, dodgeLevel: countLevel(dodges), remakeLevel: countLevel(remakes) };
}

/**
 * "Last dodge RR loss: −X RR, N games ago": the newest dodge that cost RR, and how many
 * games from your match list started after it. → { rr (negative), at, gamesAgo|null }, or null. Pure.
 */
function lastLoss(entries, matches) {
  const loss = (Array.isArray(entries) ? entries : []).filter((e) => e && Number.isInteger(e.rrChange) && e.rrChange < 0).sort((a, b) => b.at - a.at)[0];
  if (!loss) return null;
  const list = Array.isArray(matches) ? matches.filter((m) => m && Number.isFinite(m.at)) : null;
  return { rr: loss.rrChange, at: loss.at, gamesAgo: list ? list.filter((m) => m.at > loss.at).length : null };
}

/** What the window gets for one entry (no account tag). */
function toItem(e) {
  return { id: e.id, at: e.at, how: e.how, map: e.map, mode: e.mode, rrChange: e.rrChange, likelyYou: likelyYou(e) };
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
    this.items = []; // oldest first, every account
    this.account = null; // the signed-in account's tag (accountTag), or null
    this.read();
    if (this.prune()) this.write();
  }

  /** The signed-in account's tag (from accountTag), or null when nobody is signed in. */
  setAccount(tag) {
    this.account = typeof tag === 'string' && ACCT_RE.test(tag) ? tag : null;
  }

  mine() {
    return this.account ? this.items.filter((e) => e.acct === this.account) : [];
  }

  newId() {
    for (;;) {
      const id = 'd' + crypto.randomBytes(6).toString('hex');
      if (!this.items.some((e) => e.id === id)) return id;
    }
  }

  /** Delete entries older than 30 days. → whether any went. */
  prune() {
    const cut = this.now() - KEEP_MS;
    const before = this.items.length;
    this.items = this.items.filter((e) => e.at >= cut);
    return this.items.length !== before;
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
    let dropped = false;
    for (const raw of list) {
      const e = cleanEntry(raw);
      if (!e) {
        dropped = true; // remakes and entries from before 0.7.0 (no account tag) are not kept
        continue;
      }
      if (!e.id || ids.has(e.id)) e.id = this.newId();
      ids.add(e.id);
      this.items.push(e);
    }
    this.items.sort((a, b) => a.at - b.at);
    this.items = this.items.slice(-this.limit);
    if (dropped || data.v !== 2) this.write();
  }

  write() {
    if (!this.file) return true;
    const tmp = this.file + '.tmp';
    try {
      fs.writeFileSync(tmp, JSON.stringify({ v: 2, items: this.items }));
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
   * Add a dodge for the signed-in account. A button dodge and an 'agent-select-ended'
   * within 15 s of each other are the same dodge: it is logged once, as the button.
   * @param {{ how: 'button'|'agent-select-ended', at?: number, map?, mode?, queue?,
   *           rrBefore?: number|null, tierBefore?: number|null }} ev
   * @returns {object|null} the entry as the window sees it, or null when nothing was added
   */
  record(ev) {
    if (!this.account) return null;
    const e = cleanEntry(Object.assign({}, ev, { acct: this.account, at: timeOrNull(ev && ev.at) || this.now(), rrChange: null, settled: false, id: null }));
    if (!e) return null;
    const mine = this.mine();
    const near = (x) => Math.abs(e.at - x.at) <= BUTTON_GAP_MS;
    // One dodge can be reported more than once; within 15 s it is the same one.
    if (mine.some((x) => x.how === 'button' && near(x))) return null;
    if (e.how === 'button') {
      const same = mine.filter((x) => x.how === 'agent-select-ended' && near(x)).pop();
      if (same) {
        same.how = 'button';
        for (const k of ['map', 'mode', 'queue']) if (!same[k] && e[k]) same[k] = e[k];
        this.write();
        return toItem(same);
      }
    }
    e.id = this.newId();
    // A new entry closes the ones before it: a later rating read belongs to the new one.
    for (const x of mine) x.settled = true;
    this.items.push(e);
    this.items.sort((a, b) => a.at - b.at);
    this.prune();
    if (this.items.length > this.limit) this.items.splice(0, this.items.length - this.limit);
    this.write();
    return toItem(e);
  }

  /**
   * A rating was read for the signed-in account. Its latest entry still waiting gets its
   * RR change from it, if the entry is at most 10 minutes old. An unchanged rating is kept
   * as provisional (Riot can take a moment); a change closes the entry. Older entries close
   * without a change once their 10 minutes are up.
   * @returns {boolean} whether an entry has an RR change from this read
   */
  settle(rrAfter, tierAfter, at) {
    const when = timeOrNull(at) || this.now();
    const mine = this.mine();
    let changed = false;
    for (const e of mine) {
      if (!e.settled && when - e.at > SETTLE_MS) {
        e.settled = true;
        changed = true;
      }
    }
    let target = null;
    for (let i = mine.length - 1; i >= 0; i--) {
      const e = mine[i];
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

  /** The signed-in account's dodges, newest first, as the window sees them. */
  list() {
    if (this.prune()) this.write();
    return this.mine().slice().reverse().map(toItem);
  }

  /** Dodges and remakes in your last 10 games (see lastGames). */
  lastGames(matches, n = LAST_GAMES) {
    return lastGames(matches, this.mine(), n);
  }

  /** The last dodge that cost RR (see lastLoss). */
  lastLoss(matches) {
    return lastLoss(this.mine(), matches);
  }

  /** Clear the signed-in account's entries (others stay). */
  clear() {
    const before = this.items;
    this.items = this.account ? this.items.filter((e) => e.acct !== this.account) : this.items;
    if (!this.write()) {
      this.items = before;
      return false;
    }
    return true;
  }
}

module.exports = { DodgeLog, accountTag, likelyYou, rrDelta, cleanEntry, lastGames, lastLoss, remakesFrom, countLevel, LIMIT, KEEP_MS, SETTLE_MS, BUTTON_GAP_MS, LAST_GAMES, WARN_AT, BAD_AT };
