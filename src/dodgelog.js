'use strict';
// Dodge log (0.7.0): your own dodges, per account. Someone else dodging is not shown or kept.
//
// Two ways an entry starts:
//   'button'             - you pressed Entry's Dodge button and Riot accepted it;
//   'agent-select-ended' - agent select ended and the match never loaded (you closed
//                          the game, or someone else dodged). Riot doesn't say who.
// Your rating is read again afterwards: the first rating read within 10 minutes
// fills in the RR change, which is the best hint there is about who dodged.
//
// Who dodged (see whoDodged) comes from what Riot does next: when someone else dodged you
// are put straight back in the queue; when you or your party did, you are not.
//
// Until it's known who dodged an entry waits unseen; one that turns out not to be yours is
// deleted. Stored: time, map, mode, how, RR change, the queue wait it cost, and the lineup of
// that agent select (agents and ranks, no names). Each entry carries a salted hash of the
// account it happened on (never the account ID or name), and the window only ever sees one
// account's entries: the signed-in one, or the last one while VALORANT is closed. Entries
// older than 30 days are deleted. Remakes aren't dodges, so they aren't here (Career shows them).
//
// Kept in dodge-log.json in the app's own folder, at most 200 entries.

const fs = require('node:fs');
const crypto = require('node:crypto');

const LIMIT = 200;
const KEEP_MS = 30 * 24 * 60 * 60 * 1000; // entries older than this are deleted
const SETTLE_MS = 10 * 60 * 1000; // a rating read later than this says nothing about the dodge
const BUTTON_GAP_MS = 15 * 1000; // agent select ending right after a button dodge is that same dodge
const HOWS = Object.freeze(['button', 'agent-select-ended']);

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
 * Who dodged: 'you', 'party' (someone you queued with), 'other', or null when there is no telling.
 *   - the Dodge button, a queue penalty of your own, or RR lost without a game: you;
 *   - back in the queue straight away: someone else;
 *   - not back in the queue: you or your party (you, when you were alone; the game closing is you);
 *   - no RR lost in a ranked queue, and nothing else known: someone else.
 */
function whoDodged(e) {
  if (!e || e.how === 'remake') return null;
  if (e.how === 'button' || e.waitMs > 0) return 'you';
  const ranked = !e.queue || e.queue === 'competitive';
  if (ranked && Number.isInteger(e.rrChange) && e.rrChange < 0) return 'you';
  if (e.requeued === true) return 'other';
  if (e.closed === true) return 'you';
  if (e.requeued === false) {
    if (!e.partySize || e.partySize < 2) return e.partySize === 1 ? 'you' : ranked && e.rrChange === 0 ? 'other' : null;
    return ranked && e.rrChange === 0 ? 'party' : null; // you or a friend: the RR says which
  }
  return ranked && e.rrChange === 0 ? 'other' : null;
}

/**
 * Was it probably you? true for the Dodge button or when your RR dropped
 * without a game; false when it didn't move (in a ranked queue); null when
 * there is no telling (no rating read, an unrated queue, or RR went up).
 */
function likelyYou(entry) {
  const who = whoDodged(entry);
  return who === 'you' ? true : who === 'other' || who === 'party' ? false : null;
}

/** The lineup of an agent select: [{ agent, tier, locked, self, party }], at most 5, no names. */
function cleanTeam(v) {
  return (Array.isArray(v) ? v : [])
    .filter((p) => p && typeof p === 'object')
    .slice(0, 5)
    .map((p) => ({ agent: text(p.agent, 24) || null, tier: intOrNull(p.tier, 3, 40), locked: p.locked === true, self: p.self === true, party: p.party === true }));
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
    team: cleanTeam(raw.team),
    side: text(raw.side, 30) || null,
    left: intOrNull(raw.left, 0, 600), // seconds left to lock in
    requeued: typeof raw.requeued === 'boolean' ? raw.requeued : null,
    partySize: intOrNull(raw.partySize, 1, 5),
    closed: raw.closed === true,
    waitMs: intOrNull(raw.waitMs, 1, 31 * 24 * 3600 * 1000), // the queue penalty it cost you
  };
}

/** What the window gets for one entry (no account tag). */
function toItem(e) {
  return { id: e.id, at: e.at, how: e.how, map: e.map, mode: e.mode, rrChange: e.rrChange, likelyYou: likelyYou(e), who: whoDodged(e), waitMs: e.waitMs, team: e.team, side: e.side, left: e.left };
}

/**
 * The numbers at the top of the page, from one account's entries. Pure.
 * { day, week, month } each { mine, rr (lost, 0 or more), waitMs };
 * last: your newest dodge { at, rr|null, waitMs|null } or null.
 */
function summary(entries, now = Date.now()) {
  const list = (Array.isArray(entries) ? entries : []).filter((e) => e && Number.isFinite(e.at) && whoDodged(e) === 'you');
  const span = (ms) => {
    const out = { mine: 0, rr: 0, waitMs: 0 };
    for (const e of list) {
      if (now - e.at > ms) continue;
      out.mine++;
      if (Number.isInteger(e.rrChange) && e.rrChange < 0) out.rr -= e.rrChange;
      out.waitMs += e.waitMs || 0;
    }
    return out;
  };
  const mine = list.slice().sort((a, b) => b.at - a.at)[0];
  const DAY = 24 * 60 * 60 * 1000;
  return {
    day: span(DAY),
    week: span(7 * DAY),
    month: span(30 * DAY),
    last: mine ? { at: mine.at, rr: Number.isInteger(mine.rrChange) && mine.rrChange < 0 ? mine.rrChange : null, waitMs: mine.waitMs || null } : null,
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
    this.items = []; // oldest first, every account
    this.account = null; // the tag (accountTag) of the account shown and written to, or null
    this.read();
    if (this.prune()) this.write();
  }

  /**
   * Whose log this is now: the signed-in account's tag (from accountTag). It is remembered, so
   * with VALORANT closed the last account's dodges are still there after a restart.
   */
  setAccount(tag) {
    const next = typeof tag === 'string' && ACCT_RE.test(tag) ? tag : null;
    if (next === this.account) return;
    this.account = next;
    if (next) this.write();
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

  /** Delete entries older than 30 days, and the ones that turned out not to be yours. → whether any went. */
  prune() {
    const now = this.now();
    const before = this.items.length;
    this.items = this.items.filter((e) => {
      if (e.at < now - KEEP_MS) return false;
      const who = whoDodged(e);
      return !(who === 'other' || who === 'party') || (!e.settled && now - e.at <= SETTLE_MS);
    });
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
    if (data && typeof data.last === 'string' && ACCT_RE.test(data.last)) this.account = data.last;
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
      fs.writeFileSync(tmp, JSON.stringify({ v: 2, last: this.account, items: this.items }));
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
   * Add a dodge for `acct` (the account whose agent select it was; the current one when left
   * out). Someone else's dodge is not added. A button dodge and an 'agent-select-ended'
   * within 15 s of each other are the same dodge: it is logged once, as the button.
   * @param {{ how: 'button'|'agent-select-ended', at?: number, map?, mode?, queue?,
   *           rrBefore?: number|null, tierBefore?: number|null }} ev
   * @returns {object|null} the entry as the window sees it, or null when nothing was added
   */
  record(ev, acct = this.account) {
    if (!acct) return null;
    const e = cleanEntry(Object.assign({}, ev, { acct, at: timeOrNull(ev && ev.at) || this.now(), rrChange: null, settled: false, id: null }));
    if (!e || whoDodged(e) === 'other') return null;
    const mine = this.items.filter((x) => x.acct === acct);
    const near = (x) => Math.abs(e.at - x.at) <= BUTTON_GAP_MS;
    // One dodge can be reported more than once; within 15 s it is the same one.
    if (mine.some((x) => x.how === 'button' && near(x))) return null;
    if (e.how === 'button') {
      const same = mine.filter((x) => x.how === 'agent-select-ended' && near(x)).pop();
      if (same) {
        same.how = 'button';
        for (const k of ['map', 'mode', 'queue', 'side', 'left', 'partySize']) if (same[k] == null && e[k] != null) same[k] = e[k];
        if (!same.team.length) same.team = e.team;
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

  /**
   * Your queue penalty was read: the newest dodge of the last 10 minutes gets the wait it cost.
   * `endsAt` is when you can queue again. A penalty that was already running doesn't count.
   * @returns {boolean} whether an entry changed
   */
  penalty(endsAt, at) {
    const when = timeOrNull(at) || this.now();
    const e = this.mine().pop();
    if (!e || !Number.isFinite(endsAt) || when - e.at > SETTLE_MS || e.at > when || e.requeued === true) return false;
    const waitMs = Math.round((endsAt - e.at) / 1000) * 1000;
    if (waitMs < 30 * 1000 || e.waitMs || this.mine().some((x) => x !== e && x.waitMs && Math.abs(x.at + x.waitMs - endsAt) < 5000)) return false;
    e.waitMs = waitMs;
    this.write();
    return true;
  }

  /** Is the newest dodge still missing the queue wait it cost? (Yours, or not known yet.) */
  needsWait() {
    const e = this.mine().pop();
    const age = e ? this.now() - e.at : Infinity;
    return age >= 0 && age <= SETTLE_MS && !e.waitMs && [null, 'you'].includes(whoDodged(e));
  }

  /** The numbers at the top of the page (see summary). */
  summary() {
    return summary(this.mine(), this.now());
  }

  /** This account's own dodges, newest first, as the window sees them. */
  list() {
    if (this.prune()) this.write();
    return this.mine().filter((e) => whoDodged(e) === 'you').reverse().map(toItem);
  }

  /** Clear this account's entries (other accounts' stay). */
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

module.exports = { DodgeLog, accountTag, likelyYou, whoDodged, summary, rrDelta, cleanEntry, LIMIT, KEEP_MS, SETTLE_MS, BUTTON_GAP_MS };
