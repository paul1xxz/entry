'use strict';
// Saved accounts for the Accounts page.
//
// An account here is a name, a tag, a region, a rank, a level, your own note,
// your sign-in username and, if you choose, your password. Everything that comes
// from the window goes through a fixed list of fields; anything else is dropped
// before it can be stored.
//
// Passwords: encrypted with Electron's safeStorage (Windows DPAPI, tied to your
// Windows account) before they are kept, never stored as plain text (no
// encryption available: no password is saved at all), never part of any list
// the window gets (only `hasPassword`), never logged. The main process copies
// one to the clipboard (and clears it again 30 s later) or hands it to the
// window once for the eye button. Scoutboard never signs in with it.
//
// The account you are signed in to is filled in automatically from the app's
// own snapshot. To recognise it next time it is matched by a one-way hash of the
// Riot account ID; neither the ID nor the hash is ever returned by this module.

const fs = require('node:fs');
const crypto = require('node:crypto');

const ACCOUNT_LIMIT = 30;
const NAME_MAX = 16;
const TAG_MAX = 5;
const NOTE_MAX = 200;
const MAX_TIER = 27;
const HIDDEN_LIMIT = 50;
const USERNAME_MAX = 64;
const PASSWORD_MAX = 128;
const PENALTY_MAX = 120;
const CLIPBOARD_CLEAR_MS = 30 * 1000;
/** Exactly what an account looks like outside this module. */
const PUBLIC_FIELDS = Object.freeze([
  'id',
  'name',
  'tag',
  'region',
  'tier',
  'rr',
  'level',
  'note',
  'username',
  'hasPassword',
  'staySignedIn',
  'sessionExpiresAt',
  'penalty',
  'penaltyEndsAt',
  'hasMatches',
  'auto',
  'current',
  'updatedAt',
]);
/** The only fields the window can set. */
const INPUT_FIELDS = Object.freeze(['id', 'name', 'tag', 'region', 'tier', 'rr', 'level', 'note', 'username', 'password', 'clearPassword']);
/** Fields kept per account besides the password; what changes `updatedAt`. */
const EDIT_FIELDS = Object.freeze(['name', 'tag', 'region', 'tier', 'rr', 'level', 'note', 'username']);
const PW_RE = /^[A-Za-z0-9+/]{4,4000}={0,2}$/;
const PUUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ID_RE = /^[a-z0-9-]{1,40}$/;
const KEY_RE = /^[0-9a-f]{32}$/;

const fail = (code, message) => ({ ok: false, code, message });

function line(value, max) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}

function noteText(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, NOTE_MAX)
    .trim();
}

/** A whole number between min and max (numbers, or digits typed into a form), else null. */
function wholeOrNull(value, min, max) {
  let n = null;
  if (typeof value === 'number') n = value;
  else if (typeof value === 'string' && /^\d{1,6}$/.test(value.trim())) n = Number(value.trim());
  return n !== null && Number.isInteger(n) && n >= min && n <= max ? n : null;
}

/** Rank tier 0..27; anything else (and the two unused tiers) counts as unranked. */
function cleanTier(value) {
  const n = wholeOrNull(value, 0, MAX_TIER);
  return n === null || n === 1 || n === 2 ? 0 : n;
}

function cleanRegion(value) {
  const r = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return /^[a-z]{2,5}$/.test(r) ? r : '';
}

/**
 * Keep only the fields the window may set, each one cleaned up. Fields that
 * are missing stay missing, so an edit can change one thing. Everything else
 * (a password, a token, an account ID, ...) is simply not copied.
 * @returns {object|null} null when the input isn't an object at all
 */
function sanitizeInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const has = (k) => Object.prototype.hasOwnProperty.call(input, k) && input[k] !== undefined;
  const out = {};
  if (has('id') && input.id !== null && input.id !== '') out.id = typeof input.id === 'string' ? input.id : '?';
  if (has('name') || has('tag')) {
    let name = has('name') && typeof input.name === 'string' ? input.name : null;
    let tag = has('tag') && typeof input.tag === 'string' ? input.tag : null;
    // "Name#TAG" typed into the name box.
    if (name !== null && name.includes('#')) {
      const at = name.lastIndexOf('#');
      if (!line(tag || '', 40).replace(/^#+/, '')) tag = name.slice(at + 1);
      name = name.slice(0, at);
    }
    if (name !== null) out.name = line(name.replace(/#/g, ' '), NAME_MAX);
    if (tag !== null) out.tag = line(tag.replace(/#/g, ' '), 40).replace(/\s+/g, '').slice(0, TAG_MAX);
  }
  if (has('region')) out.region = cleanRegion(input.region);
  if (has('tier')) out.tier = cleanTier(input.tier);
  if (has('rr')) out.rr = wholeOrNull(input.rr, 0, 9999);
  if (has('level')) out.level = wholeOrNull(input.level, 1, 9999);
  if (has('note')) out.note = noteText(input.note);
  if (has('username')) out.username = line(input.username, USERNAME_MAX);
  // A password is kept exactly as typed (spaces count); it is checked and
  // encrypted by the store. Anything that isn't text is no password.
  if (has('password') && typeof input.password === 'string') out.password = input.password.slice(0, 1000);
  if (input.clearPassword === true) out.clearPassword = true;
  return out;
}

/** true / false, or null when it isn't known. */
const boolOrNull = (v) => (typeof v === 'boolean' ? v : null);
const timeOrNull = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : null);

/**
 * An account as the window may see it: the public fields and nothing else.
 * The encrypted password only ever shows up as `hasPassword`, the account ID
 * only as `hasMatches`; a penalty whose end has passed is left out.
 */
function toPublic(rec, current, now = Date.now()) {
  const r = rec && typeof rec === 'object' ? rec : {};
  const penaltyEndsAt = timeOrNull(r.penaltyEndsAt);
  const penaltyOn = !!line(r.penalty, PENALTY_MAX) && (penaltyEndsAt === null || penaltyEndsAt > now);
  return {
    id: typeof r.id === 'string' ? r.id : '',
    name: line(r.name, NAME_MAX),
    tag: line(r.tag, TAG_MAX),
    region: cleanRegion(r.region),
    tier: cleanTier(r.tier),
    rr: wholeOrNull(r.rr, 0, 9999),
    level: wholeOrNull(r.level, 1, 9999),
    note: noteText(r.note),
    username: line(r.username, USERNAME_MAX),
    hasPassword: typeof r.pw === 'string' ? r.pw.length > 0 : r.hasPassword === true,
    staySignedIn: boolOrNull(r.staySignedIn),
    sessionExpiresAt: timeOrNull(r.sessionExpiresAt),
    penalty: penaltyOn ? line(r.penalty, PENALTY_MAX) : null,
    penaltyEndsAt: penaltyOn ? penaltyEndsAt : null,
    hasMatches: typeof r.puuid === 'string' ? PUUID_RE.test(r.puuid) : r.hasMatches === true,
    auto: r.auto === true,
    current: current === undefined ? r.current === true : !!current,
    updatedAt: Number.isFinite(r.updatedAt) ? r.updatedAt : 0,
  };
}

const sameRiotId = (a, b) => `${a.name}#${a.tag}`.toLowerCase() === `${b.name}#${b.tag}`.toLowerCase();

const sha = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');

/**
 * Put `value` on the clipboard and take it off again after `ms` (30 s), but
 * only if the clipboard still holds it: anything you copied since stays. Only
 * a hash of the value is kept for that check.
 * @param {{ writeText(t: string): void, readText(): string, clear?(): void }} clipboard
 * @returns {*} the timer handle
 */
function copyWithClear(clipboard, value, { ms = CLIPBOARD_CLEAR_MS, timers = { setTimeout, clearTimeout } } = {}) {
  const digest = sha(value);
  clipboard.writeText(value);
  return timers.setTimeout(() => {
    const clearIfSame = (text) => {
      if (typeof text !== 'string' || sha(text) !== digest) return;
      if (typeof clipboard.clear === 'function') clipboard.clear();
      else clipboard.writeText('');
    };
    try {
      // Some Electron builds read the clipboard asynchronously: both are handled.
      const text = clipboard.readText();
      if (text && typeof text.then === 'function') text.then(clearIfSame, () => {}).catch(() => {});
      else clearIfSame(text);
    } catch {
      /* the clipboard is busy: nothing more to do */
    }
  }, ms);
}

/** Checks a typed password; returns an error message or null. */
function passwordProblem(pw) {
  if (pw.length > PASSWORD_MAX) return `Passwords can be up to ${PASSWORD_MAX} characters`;
  if (/[\u0000-\u001f\u007f]/.test(pw)) return 'The password has a character that cannot be typed';
  return null;
}

class Accounts {
  /**
   * @param {object} opts
   * @param {string} [opts.file]            accounts.json in the app's own folder (none: memory only)
   * @param {() => string|null} [opts.getCurrentId]  the signed-in Riot account ID, or null; never stored or returned
   * @param {number} [opts.limit]
   * @param {() => number} [opts.now]
   * @param {{ isEncryptionAvailable(): boolean, encryptString(s): Buffer, decryptString(b: Buffer): string }} [opts.safeStorage]
   *        Electron's safeStorage; without it (or without encryption) no password is ever saved
   * @param {(name: string, tag: string) => string|null} [opts.findPlayerId]
   *        the account ID of a player Scoutboard has met, by Riot ID (for typed accounts' match history)
   */
  constructor({ file = null, getCurrentId = () => null, limit = ACCOUNT_LIMIT, now = Date.now, safeStorage = null, findPlayerId = null } = {}) {
    this.file = file;
    this.safeStorage = safeStorage;
    this.findPlayerId = typeof findPlayerId === 'function' ? findPlayerId : () => null;
    this.getCurrentId = getCurrentId;
    this.limit = limit;
    this.now = now;
    this.items = []; // { id, key, name, tag, region, tier, rr, level, note, auto, updatedAt }
    this.hidden = []; // signed-in accounts you removed: not added again by themselves
    this.read();
  }

  /** One-way: the stored value can't be turned back into the account ID. */
  static keyFor(accountId) {
    if (typeof accountId !== 'string' || !accountId) return null;
    return crypto.createHash('sha256').update('scoutboard-account:' + accountId.toLowerCase()).digest('hex').slice(0, 32);
  }

  newId() {
    for (;;) {
      const id = 'a' + crypto.randomBytes(6).toString('hex');
      if (!this.items.some((r) => r.id === id)) return id;
    }
  }

  /** Load the file, keeping only known fields (a hand-edited file can't smuggle anything in). */
  read() {
    if (!this.file) return;
    let data = null;
    try {
      data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      return;
    }
    const list = data && Array.isArray(data.accounts) ? data.accounts : [];
    const ids = new Set();
    const keys = new Set();
    for (const raw of list) {
      if (this.items.length >= this.limit) break;
      if (!raw || typeof raw !== 'object') continue;
      const pub = toPublic(raw, false);
      if (!pub.name) continue;
      const key = typeof raw.key === 'string' && KEY_RE.test(raw.key) && !keys.has(raw.key) ? raw.key : null;
      let id = /^[a-z0-9]{6,40}$/.test(pub.id) && !ids.has(pub.id) ? pub.id : null;
      if (!id) {
        do id = 'a' + crypto.randomBytes(6).toString('hex');
        while (ids.has(id));
      }
      ids.add(id);
      if (key) keys.add(key);
      const pw = typeof raw.pw === 'string' && PW_RE.test(raw.pw) ? raw.pw : null;
      let puuid = typeof raw.puuid === 'string' && PUUID_RE.test(raw.puuid) ? raw.puuid.toLowerCase() : null;
      // An automatic account's ID must belong to its fingerprint; anything else is dropped.
      if (puuid && key && Accounts.keyFor(puuid) !== key) puuid = null;
      this.items.push({
        id,
        key,
        name: pub.name,
        tag: pub.tag,
        region: pub.region,
        tier: pub.tier,
        rr: pub.rr,
        level: pub.level,
        note: pub.note,
        username: pub.username,
        pw,
        puuid,
        staySignedIn: pub.staySignedIn,
        sessionExpiresAt: pub.sessionExpiresAt,
        penalty: line(raw.penalty, PENALTY_MAX) || null,
        penaltyEndsAt: timeOrNull(raw.penaltyEndsAt),
        auto: !!key && pub.auto,
        updatedAt: pub.updatedAt,
      });
    }
    const hidden = data && Array.isArray(data.hidden) ? data.hidden : [];
    this.hidden = [...new Set(hidden.filter((k) => typeof k === 'string' && KEY_RE.test(k)))].slice(-HIDDEN_LIMIT);
  }

  /** Temporary file first, then rename, so the list is never left half written. */
  write() {
    if (!this.file) return true;
    const tmp = this.file + '.tmp';
    try {
      fs.writeFileSync(tmp, JSON.stringify({ v: 1, accounts: this.items, hidden: this.hidden }));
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

  currentKey() {
    let id = null;
    try {
      id = this.getCurrentId();
    } catch {
      id = null;
    }
    return Accounts.keyFor(id);
  }

  view(rec, currentKey) {
    if (!rec.puuid && !rec.key) this.learnId(rec);
    return toPublic(rec, !!rec.key && rec.key === currentKey, this.now());
  }

  /**
   * A typed account whose Riot ID matches a player Scoutboard has met gets
   * that player's account ID, so its match history can be shown. Kept in this
   * process only. Returns whether it was found.
   */
  learnId(rec) {
    if (rec.puuid || !rec.name || !rec.tag) return !!rec.puuid;
    let id = null;
    try {
      id = this.findPlayerId(rec.name, rec.tag);
    } catch {
      id = null;
    }
    if (typeof id !== 'string' || !PUUID_RE.test(id)) return false;
    rec.puuid = id.toLowerCase();
    this.write();
    return true;
  }

  /**
   * The account ID to read an account's match history with, or null. For the
   * main process only: never returned to the window.
   */
  matchIdFor(id) {
    if (typeof id !== 'string' || !ID_RE.test(id)) return null;
    const rec = this.items.find((r) => r.id === id);
    if (!rec) return null;
    if (!rec.puuid) this.learnId(rec);
    return rec.puuid || null;
  }

  /** Whether passwords can be saved right now (Windows encryption is available). */
  canEncrypt() {
    try {
      return !!(this.safeStorage && this.safeStorage.isEncryptionAvailable());
    } catch {
      return false;
    }
  }

  /**
   * The password part of an edit: { pw } to store (encrypted, or null to remove),
   * {} to keep what is there, or { error }.
   */
  passwordChange(a) {
    if (a.clearPassword === true) return { pw: null };
    if (typeof a.password !== 'string' || a.password === '') return {};
    const problem = passwordProblem(a.password);
    if (problem) return { error: fail('BAD_INPUT', problem) };
    if (!this.canEncrypt()) {
      return {
        error: fail('NO_ENCRYPTION', "Windows can't encrypt passwords on this PC right now, so the password was not saved. Nothing was changed."),
      };
    }
    try {
      return { pw: this.safeStorage.encryptString(a.password).toString('base64') };
    } catch {
      return { error: fail('NO_ENCRYPTION', 'Could not encrypt the password, so it was not saved. Nothing was changed.') };
    }
  }

  /** Every saved account, the signed-in one first. `current` is worked out now, not stored. */
  list() {
    const key = this.currentKey();
    const accounts = this.items.map((r) => this.view(r, key));
    accounts.sort((a, b) => Number(b.current) - Number(a.current)); // stable: the rest keep their order
    return { ok: true, accounts };
  }

  /**
   * Add an account (no `id`) or change one (with `id`).
   * An account Scoutboard filled in itself only takes a new note; its other
   * fields follow the game.
   */
  save(input) {
    const a = sanitizeInput(input);
    if (!a) return fail('BAD_INPUT', 'Invalid account');
    const key = this.currentKey();

    if (a.id !== undefined) {
      if (!ID_RE.test(a.id)) return fail('BAD_INPUT', 'Invalid account');
      const rec = this.items.find((r) => r.id === a.id);
      if (!rec) return fail('NOT_FOUND', 'That account is no longer saved');
      const next = Object.assign({}, rec);
      const pass = this.passwordChange(a);
      if (pass.error) return pass.error;
      if (pass.pw !== undefined) next.pw = pass.pw;
      // Your own fields, also on an account Scoutboard filled in itself.
      for (const f of ['note', 'username']) if (a[f] !== undefined) next[f] = a[f];
      if (!rec.auto) {
        for (const f of ['name', 'tag', 'region', 'tier', 'rr', 'level']) {
          if (a[f] !== undefined) next[f] = a[f];
        }
        // A typed account renamed to someone else: the old match-history link no longer fits.
        if (!sameRiotId(next, rec)) next.puuid = null;
        if (!next.name) return fail('BAD_INPUT', 'Type the account name');
        if (this.items.some((r) => r !== rec && sameRiotId(r, next))) {
          return fail('DUPLICATE', 'That account is already saved');
        }
      }
      const changed = [...EDIT_FIELDS, 'pw', 'puuid'].some((f) => next[f] !== rec[f]);
      if (changed) {
        const before = Object.assign({}, rec);
        Object.assign(rec, next, { updatedAt: this.now() });
        if (!this.write()) {
          Object.assign(rec, before);
          return fail('WRITE', 'Could not save the account');
        }
      }
      return { ok: true, account: this.view(rec, key) };
    }

    if (!a.name) return fail('BAD_INPUT', 'Type the account name');
    const pass = this.passwordChange(a);
    if (pass.error) return pass.error;
    const rec = {
      id: this.newId(),
      key: null,
      name: a.name,
      tag: a.tag || '',
      region: a.region || '',
      tier: a.tier || 0,
      rr: a.rr === undefined ? null : a.rr,
      level: a.level === undefined ? null : a.level,
      note: a.note || '',
      username: a.username || '',
      pw: pass.pw || null,
      puuid: null,
      staySignedIn: null,
      sessionExpiresAt: null,
      penalty: null,
      penaltyEndsAt: null,
      auto: false,
      updatedAt: this.now(),
    };
    if (this.items.some((r) => sameRiotId(r, rec))) return fail('DUPLICATE', 'That account is already saved');
    if (this.items.length >= this.limit) return fail('LIMIT', `You can save up to ${this.limit} accounts`);
    this.items.push(rec);
    if (!this.write()) {
      this.items.pop();
      return fail('WRITE', 'Could not save the account');
    }
    return { ok: true, account: this.view(rec, key) };
  }

  /** Remove an account. Removing one that is already gone is fine. */
  remove(id) {
    if (typeof id !== 'string' || !ID_RE.test(id)) return fail('BAD_INPUT', 'Invalid account');
    const at = this.items.findIndex((r) => r.id === id);
    if (at < 0) return { ok: true };
    const [rec] = this.items.splice(at, 1);
    const hiddenBefore = this.hidden;
    // A removed signed-in account stays removed instead of coming back with the next update.
    if (rec.key) this.hidden = [...this.hidden.filter((k) => k !== rec.key), rec.key].slice(-HIDDEN_LIMIT);
    if (!this.write()) {
      this.items.splice(at, 0, rec);
      this.hidden = hiddenBefore;
      return fail('WRITE', 'Could not remove the account');
    }
    return { ok: true };
  }

  /**
   * Save or refresh the signed-in account from what the app already shows about
   * it. Writes only when something changed.
   * @param {string|null} accountId  the client's account ID (used for matching only)
   * @param {{ name, tag, region, level, rank: { tier, rr }|null }} info  snapshot.account
   * @returns {boolean} whether the list changed
   */
  upsertAuto(accountId, info) {
    const key = Accounts.keyFor(accountId);
    if (!key || !info || typeof info !== 'object') return false;
    const name = line(info.name, NAME_MAX);
    const tag = line(info.tag, TAG_MAX);
    if (!name || !tag) return false; // the name hasn't loaded yet
    const rank = info.rank && typeof info.rank === 'object' ? info.rank : null;
    const fresh = { name, tag };
    const region = cleanRegion(info.region);
    if (region) fresh.region = region;
    const level = wholeOrNull(info.level, 1, 9999);
    if (level !== null) fresh.level = level;
    if (rank) {
      fresh.tier = cleanTier(rank.tier);
      fresh.rr = wholeOrNull(rank.rr, 0, 9999);
    }

    const before = JSON.stringify([this.items, this.hidden]);
    let rec = this.items.find((r) => r.key === key);
    // You typed this account in by hand earlier: it becomes the automatic one (your note stays).
    const typed = this.items.find((r) => r !== rec && !r.key && sameRiotId(r, fresh));
    if (!rec && typed) {
      rec = typed;
      rec.key = key;
      this.hidden = this.hidden.filter((k) => k !== key);
    } else if (rec && typed) {
      if (!rec.note) rec.note = typed.note;
      if (!rec.username) rec.username = typed.username || '';
      if (!rec.pw) rec.pw = typed.pw || null;
      this.items.splice(this.items.indexOf(typed), 1);
    }
    if (!rec) {
      if (this.hidden.includes(key) || this.items.length >= this.limit) return false;
      rec = {
        id: this.newId(),
        key,
        name,
        tag,
        region: '',
        tier: 0,
        rr: null,
        level: null,
        note: '',
        username: '',
        pw: null,
        puuid: null,
        staySignedIn: null,
        sessionExpiresAt: null,
        penalty: null,
        penaltyEndsAt: null,
        auto: true,
        updatedAt: 0,
      };
      this.items.push(rec);
    }
    rec.auto = true;
    // Kept in this process and its own file only, for the account's match history.
    rec.puuid = String(accountId).toLowerCase();
    Object.assign(rec, fresh);
    if (JSON.stringify([this.items, this.hidden]) === before) return false;
    rec.updatedAt = this.now();
    if (!this.write()) {
      const [items, hidden] = JSON.parse(before);
      this.items = items;
      this.hidden = hidden;
      return false;
    }
    return true;
  }

  /** The same, straight from a snapshot. Sample data and half-loaded snapshots are ignored. */
  upsertFromSnapshot(snap, accountId) {
    if (!snap || snap.demo || snap.fixture || snap.status !== 'connected' || !snap.account) return false;
    return this.upsertAuto(accountId, snap.account);
  }

  /**
   * What is known about the signed-in account's saved sign-in and penalties:
   * { staySignedIn: bool|null, sessionExpiresAt: ms|null, penalty: text|null,
   *   penaltyEndsAt: ms|null }. Fields left out stay as they are. Kept with the
   * account (so the list still shows them after you switch), written only on a change.
   * @returns {boolean} whether anything changed
   */
  setSession(accountId, info) {
    const key = Accounts.keyFor(accountId);
    if (!key || !info || typeof info !== 'object') return false;
    const rec = this.items.find((r) => r.key === key);
    if (!rec) return false;
    const next = {};
    if (info.staySignedIn !== undefined) next.staySignedIn = boolOrNull(info.staySignedIn);
    if (info.sessionExpiresAt !== undefined) next.sessionExpiresAt = timeOrNull(info.sessionExpiresAt);
    if (info.penalty !== undefined) {
      next.penalty = line(info.penalty, PENALTY_MAX) || null;
      next.penaltyEndsAt = next.penalty ? timeOrNull(info.penaltyEndsAt) : null;
    }
    const before = {};
    for (const k of Object.keys(next)) before[k] = rec[k] === undefined ? null : rec[k];
    if (Object.keys(next).every((k) => next[k] === before[k])) return false;
    Object.assign(rec, next);
    if (!this.write()) {
      Object.assign(rec, before);
      return false;
    }
    return true;
  }

  /**
   * One sign-in field for the main process to put on the clipboard (never for a list).
   * @param {string} id
   * @param {'username'|'password'} field
   * @returns {{ ok: true, value: string } | { ok: false, code, message }}
   */
  loginField(id, field) {
    if (typeof id !== 'string' || !ID_RE.test(id)) return fail('BAD_INPUT', 'Invalid account');
    if (field !== 'username' && field !== 'password') return fail('BAD_INPUT', 'Invalid field');
    const rec = this.items.find((r) => r.id === id);
    if (!rec) return fail('NOT_FOUND', 'That account is no longer saved');
    if (field === 'username') {
      return rec.username ? { ok: true, value: rec.username } : fail('NO_USERNAME', 'No username saved for this account');
    }
    if (!rec.pw) return fail('NO_PASSWORD', 'No password saved for this account');
    if (!this.canEncrypt()) return fail('NO_ENCRYPTION', "Windows can't unlock saved passwords right now");
    try {
      const value = this.safeStorage.decryptString(Buffer.from(rec.pw, 'base64'));
      if (typeof value !== 'string' || !value) throw new Error('empty');
      return { ok: true, value };
    } catch {
      return fail('DECRYPT', 'The saved password could not be unlocked (was it saved under another Windows account?). Type it again to replace it.');
    }
  }

  /** The password once, for the eye button. */
  reveal(id) {
    const r = this.loginField(id, 'password');
    return r.ok ? { ok: true, password: r.value } : r;
  }
}

module.exports = {
  Accounts,
  sanitizeInput,
  toPublic,
  copyWithClear,
  ACCOUNT_LIMIT,
  PUBLIC_FIELDS,
  INPUT_FIELDS,
  NOTE_MAX,
  USERNAME_MAX,
  PASSWORD_MAX,
  CLIPBOARD_CLEAR_MS,
};
