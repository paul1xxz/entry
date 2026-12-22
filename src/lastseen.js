'use strict';
// What Entry last showed for your account (1.3.6): rank, Career and store, kept in
// last-seen.json so they are still there while VALORANT is closed.
//
// Only what the window already shows is stored, and only on this PC: no account IDs,
// tokens or passwords. One account at a time: signing in to another replaces it.

const fs = require('node:fs');

const GAP_MS = 60 * 1000; // written at most this often while things change
const MAX_GAMES = 60;
const MAX_DETAILS = 30;
const MAX_BYTES = 4 * 1024 * 1024;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const labelOf = (a) => (isObj(a) && a.name ? `${a.name}#${a.tag || ''}` : null);

class LastSeen {
  constructor({ file = null, now = Date.now } = {}) {
    this.file = file;
    this.now = now;
    this.data = null; // { label, at, account, matches, store, career: { items, at }, details: [[id, match]] }
    this.dirty = false;
    this.writtenAt = 0;
    this.timer = null;
    this.read();
  }

  read() {
    if (!this.file) return;
    try {
      if (fs.statSync(this.file).size > MAX_BYTES) return;
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!isObj(d) || d.v !== 1 || !labelOf(d.account) || !Number.isFinite(d.at)) return;
      this.data = {
        label: labelOf(d.account),
        at: d.at,
        account: d.account,
        matches: isObj(d.matches) ? d.matches : null,
        store: isObj(d.store) ? d.store : null,
        career: isObj(d.career) && Array.isArray(d.career.items) ? d.career : null,
        details: Array.isArray(d.details) ? d.details.filter((x) => Array.isArray(x) && typeof x[0] === 'string' && isObj(x[1])).slice(-MAX_DETAILS) : [],
      };
    } catch {
      this.data = null;
    }
  }

  /** Write what changed (at most once a minute, unless `force`: the app is closing). */
  save(force = false) {
    if (!this.dirty || !this.data) return;
    const wait = this.writtenAt + GAP_MS - this.now();
    if (!force && wait > 0) {
      if (!this.timer) {
        this.timer = setTimeout(() => {
          this.timer = null;
          this.save();
        }, wait);
        if (this.timer.unref) this.timer.unref();
      }
      return;
    }
    clearTimeout(this.timer);
    this.timer = null;
    this.dirty = false;
    this.writtenAt = this.now();
    if (!this.file) return;
    const tmp = this.file + '.tmp';
    try {
      const { account, at, matches, store, career, details } = this.data;
      fs.writeFileSync(tmp, JSON.stringify({ v: 1, at, account, matches, store, career, details }));
      fs.renameSync(tmp, this.file);
    } catch {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        /* the next change tries again */
      }
    }
  }

  /** The record for this account, started afresh when it's another one. */
  mine(account) {
    const label = labelOf(account);
    if (!label) return null;
    if (!this.data || this.data.label !== label) this.data = { label, at: this.now(), account, matches: null, store: null, career: null, details: [] };
    return this.data;
  }

  /** A connected snapshot: keep its rank, rated games and store. */
  note(snap) {
    if (!snap || snap.status !== 'connected') return;
    const d = this.mine(snap.account);
    if (!d) return;
    const next = { account: snap.account, matches: snap.matches || d.matches, store: snap.store || d.store };
    const sig = JSON.stringify(next);
    d.at = this.now();
    if (sig === this.sig) return;
    this.sig = sig;
    Object.assign(d, next);
    this.dirty = true;
    this.save();
  }

  /** The Career list as it was read (page 0 replaces the newest games, later pages add to the end). */
  noteCareer(account, page, items) {
    const d = this.mine(account);
    if (!d || !Array.isArray(items) || !items.length) return;
    const old = d.career ? d.career.items : [];
    const ids = new Set(items.map((m) => m && m.id));
    const rest = old.filter((m) => m && !ids.has(m.id));
    const all = page === 0 ? items.concat(rest) : rest.concat(items);
    d.career = { at: this.now(), items: all.filter((m) => m && m.id).sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, MAX_GAMES) };
    this.dirty = true;
    this.save();
  }

  /** A scoreboard you opened. */
  noteDetail(account, id, match) {
    const d = this.mine(account);
    if (!d || typeof id !== 'string' || !isObj(match)) return;
    d.details = d.details.filter((x) => x[0] !== id).concat([[id, match]]).slice(-MAX_DETAILS);
    this.dirty = true;
    this.save();
  }

  /** For the window while the game is closed: { account, matches, store, at } or null. */
  view() {
    const d = this.data;
    return d ? { account: d.account, matches: d.matches, store: d.store, at: d.at } : null;
  }

  /** The saved Career list ({ items, at }) or null. */
  career() {
    return this.data && this.data.career && this.data.career.items.length ? this.data.career : null;
  }

  /** A saved scoreboard, or null. */
  detail(id) {
    const hit = this.data && this.data.details.find((x) => x[0] === id);
    return hit ? hit[1] : null;
  }

  /** Whether this account has saved data of its own to clear. */
  clear() {
    this.data = null;
    this.sig = null;
    this.dirty = false;
    try {
      if (this.file) fs.rmSync(this.file, { force: true });
    } catch {
      /* nothing to remove */
    }
  }
}

module.exports = { LastSeen, MAX_GAMES, MAX_DETAILS };
