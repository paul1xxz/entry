'use strict';
// Settings sync: save a snapshot of your VALORANT game settings and copy it to
// whichever account is signed in, with one button.
//
// Profiles are JSON files in `dir` (userData/settings-profiles), one per file:
//   { id, name, kind: 'saved', fromAccount: 'Name#TAG'|null,
//     fromFp: sha256 of the account ID (never the ID), createdAt, summary, settings }
// plus `meta.json` with the default profile and which profile was last copied
// to which account (by fingerprint), and `undo.json`: the one hidden safety
// copy described below.
//
// Safety:
//  - Copying refuses while VALORANT itself is running (the game would write its
//    own settings back over ours when it closes).
//  - Before every copy the signed-in account's current settings are kept as the
//    single hidden undo copy (undo.json), replacing the previous one; if it
//    can't be saved, nothing is written to Riot. It is never listed: only the
//    Undo button shown right after a copy uses it (by the id apply() returns),
//    and a successful undo uses it up. Backups from older versions (profile
//    files of kind 'backup') are removed the first time the folder is read.
//  - The account is read fresh right before writing; if it is not the account
//    the window showed, nothing is written.
//  - Only `settings` of your own account are ever written. Passwords, tokens and
//    account IDs are never stored here; list() never returns settings or IDs.


const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const prefs = require('./riot/prefs');

const NAME_MAX = 40;
const ID_RE = /^[0-9a-f]{16}$/;
const META = 'meta.json';
const UNDO = 'undo.json';
const MAX_FILE = 4 * 1024 * 1024;

const MESSAGES = {
  NOT_SIGNED_IN: 'Open the Riot Client and sign in, then try again.',
  NOT_FOUND: 'Those saved settings are gone. They may have been deleted.',
  GAME_OPEN: 'Close VALORANT first (keep the Riot Client open), then press Copy settings again.',
  NETWORK: "Couldn't reach Riot's settings server. Check your connection and try again.",
  WRITE: "Riot didn't accept the settings, so nothing changed. Try again in a minute.",
  DISK: "Couldn't save on this PC, so nothing was changed in the game.",
  ACCOUNT_CHANGED: 'The signed-in account just changed. Check which account is signed in, then try again.',
  WRONG_ACCOUNT: 'This undo belongs to another account. Sign in to that account to undo.',
  NO_UNDO: 'There is nothing to undo any more: undo only works for the last copy.',
  BAD_NAME: 'Give the settings a name.',
  BUSY: 'Settings sync is still working on the last request.',
};

const fail = (code, message) => ({ ok: false, code: code === 'DISK' ? 'WRITE' : code, message: message || MESSAGES[code] });

/** sha256 of an account ID. The same as Service.accountFp(). */
function fingerprint(id) {
  return crypto.createHash('sha256').update(String(id)).digest('hex');
}

function cleanName(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, NAME_MAX)
    .trim();
}

function cleanLabel(value) {
  const s = cleanName(typeof value === 'string' ? value : '');
  return s || null;
}

function shortDate(ts) {
  return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** What the window may see of a profile: no settings, no fingerprints. */
function publicView(p, extra) {
  return Object.assign(
    {
      id: p.id,
      name: p.name,
      kind: p.kind,
      fromAccount: p.fromAccount || null,
      createdAt: p.createdAt,
      summary: Object.assign({}, p.summary),
    },
    extra || {}
  );
}

/** A profile file's contents, or null if it is damaged or not ours. */
function validProfile(p, fileId) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  if (p.id !== fileId || !ID_RE.test(p.id)) return null;
  if (typeof p.name !== 'string' || !p.name.trim()) return null;
  if (p.kind !== 'saved' && p.kind !== 'backup') return null;
  if (!Number.isFinite(p.createdAt)) return null;
  if (!prefs.isSettings(p.settings)) return null;
  if (p.fromFp !== null && p.fromFp !== undefined && !/^[0-9a-f]{64}$/.test(p.fromFp)) return null;
  return {
    id: p.id,
    name: cleanName(p.name) || 'Settings',
    kind: p.kind,
    fromAccount: typeof p.fromAccount === 'string' ? cleanLabel(p.fromAccount) : null,
    fromFp: p.fromFp || null,
    createdAt: p.createdAt,
    summary: prefs.summarize(p.settings),
    settings: p.settings,
  };
}

function riotCode(e) {
  const code = e && e.code;
  if (code === 'NO_CLIENT' || code === 'NO_GAME' || code === 'NO_REGION') return 'NOT_SIGNED_IN';
  if (code === 'ACCOUNT_CHANGED') return 'ACCOUNT_CHANGED';
  return 'NETWORK';
}

class SettingsSync {
  /**
   * @param {object} opts
   * @param {string} opts.dir   folder for the profile files (created when needed)
   * @param {import('./riot/client').RiotClient} opts.client
   * @param {() => (boolean|Promise<boolean>)} [opts.isGameRunning]  defaults to asking the Riot Client
   * @param {() => number} [opts.now]
   */
  constructor({ dir, client, isGameRunning, now }) {
    this.dir = dir;
    this.client = client;
    this.isGameRunning = typeof isGameRunning === 'function' ? isGameRunning : () => client.isGameRunning();
    this.now = typeof now === 'function' ? now : Date.now;
    this.busy = false;
  }

  // ---------- files ----------

  file(id) {
    return path.join(this.dir, id + '.json');
  }

  writeJson(file, obj) {
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = file + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(obj));
    fs.renameSync(tmp, file);
  }

  readJson(file) {
    try {
      const st = fs.statSync(file);
      if (!st.isFile() || st.size > MAX_FILE) return null;
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return null;
    }
  }

  load(id) {
    if (typeof id !== 'string' || !ID_RE.test(id)) return null;
    return validProfile(this.readJson(this.file(id)), id);
  }

  /** Every readable saved profile, newest first. Damaged files are skipped. */
  all() {
    this.dropOldBackups();
    let names = [];
    try {
      names = fs.readdirSync(this.dir);
    } catch {
      return [];
    }
    const out = [];
    for (const n of names) {
      const m = /^([0-9a-f]{16})\.json$/.exec(n);
      if (!m) continue;
      const p = this.load(m[1]);
      if (p && p.kind === 'saved') out.push(p);
    }
    return out.sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1));
  }

  meta() {
    const m = this.readJson(path.join(this.dir, META));
    const out = { defaultId: null, applied: {} };
    if (m && typeof m === 'object' && !Array.isArray(m)) {
      if (typeof m.defaultId === 'string' && ID_RE.test(m.defaultId)) out.defaultId = m.defaultId;
      if (m.applied && typeof m.applied === 'object' && !Array.isArray(m.applied)) {
        for (const [fp, r] of Object.entries(m.applied)) {
          if (/^[0-9a-f]{64}$/.test(fp) && r && typeof r.profileId === 'string' && ID_RE.test(r.profileId) && Number.isFinite(r.at)) {
            out.applied[fp] = { profileId: r.profileId, at: r.at };
          }
        }
      }
    }
    return out;
  }

  saveMeta(m) {
    this.writeJson(path.join(this.dir, META), m);
  }

  newId() {
    let id;
    do id = crypto.randomBytes(8).toString('hex');
    while (fs.existsSync(this.file(id)));
    return id;
  }

  /** Write a new profile file. Returns the stored profile. Throws on disk errors. */
  store({ name, kind, fromAccount, fromFp, settings }) {
    const p = {
      id: this.newId(),
      name: cleanName(name) || 'Settings',
      kind,
      fromAccount: cleanLabel(fromAccount),
      fromFp: fromFp || null,
      createdAt: this.now(),
      summary: prefs.summarize(settings),
      settings,
    };
    this.writeJson(this.file(p.id), p);
    return p;
  }

  /**
   * Remove backup profiles left by older versions (once per instance). Only
   * the hidden undo copy is kept now.
   */
  dropOldBackups() {
    if (this.oldBackupsGone) return;
    this.oldBackupsGone = true;
    let names = [];
    try {
      names = fs.readdirSync(this.dir);
    } catch {
      return;
    }
    for (const n of names) {
      const m = /^([0-9a-f]{16})\.json$/.exec(n);
      if (!m) continue;
      const raw = this.readJson(this.file(m[1]));
      if (raw && typeof raw === 'object' && raw.kind === 'backup') {
        try {
          fs.rmSync(this.file(m[1]), { force: true });
        } catch {
          /* tried; it is never listed anyway */
        }
      }
    }
  }

  /** The hidden undo copy: { id, fromAccount, fromFp, createdAt, settings } or null. */
  loadUndo() {
    const u = this.readJson(path.join(this.dir, UNDO));
    if (!u || typeof u !== 'object' || Array.isArray(u)) return null;
    if (typeof u.id !== 'string' || !ID_RE.test(u.id) || !Number.isFinite(u.createdAt)) return null;
    if (!prefs.isSettings(u.settings)) return null;
    if (u.fromFp !== null && u.fromFp !== undefined && !/^[0-9a-f]{64}$/.test(u.fromFp)) return null;
    return { id: u.id, fromAccount: typeof u.fromAccount === 'string' ? cleanLabel(u.fromAccount) : null, fromFp: u.fromFp || null, createdAt: u.createdAt, settings: u.settings };
  }

  /** Replace the hidden undo copy. Returns its id. Throws on disk errors. */
  storeUndo({ fromAccount, fromFp, settings }) {
    const u = { id: crypto.randomBytes(8).toString('hex'), fromAccount: cleanLabel(fromAccount), fromFp: fromFp || null, createdAt: this.now(), settings };
    this.writeJson(path.join(this.dir, UNDO), u);
    return u.id;
  }

  dropUndo() {
    try {
      fs.rmSync(path.join(this.dir, UNDO), { force: true });
    } catch {
      /* tried */
    }
  }

  // ---------- reads for the window ----------

  /**
   * Saved settings, newest first, without the settings themselves
   * or any account fingerprint. With `currentFp`, each entry also says whether
   * it came from the signed-in account and whether it was copied to it.
   */
  list(currentFp) {
    const m = this.meta();
    const applied = currentFp && m.applied[currentFp] ? m.applied[currentFp].profileId : null;
    return this.all().map((p) =>
      publicView(p, {
        isDefault: p.id === m.defaultId,
        fromThisAccount: currentFp ? p.fromFp === currentFp : null,
        appliedHere: currentFp ? p.id === applied : null,
      })
    );
  }

  /** The default profile's id, if it still exists. */
  defaultId() {
    const id = this.meta().defaultId;
    return id && this.load(id) && this.load(id).kind === 'saved' ? id : null;
  }

  /** What was last copied to the account with this fingerprint: { profileId, at } or null. */
  appliedTo(fp) {
    const r = typeof fp === 'string' ? this.meta().applied[fp] : null;
    return r ? Object.assign({}, r) : null;
  }

  /**
   * The one-button offer for a freshly signed-in account: the default profile,
   * if it exists, did not come from this account and was not copied to it yet.
   * (Dismissals are remembered by the caller.) { profileId, profileName, account } or null.
   */
  offerFor(fp, accountLabel) {
    if (typeof fp !== 'string' || !fp) return null;
    const id = this.defaultId();
    if (!id) return null;
    const p = this.load(id);
    if (!p || p.fromFp === fp) return null;
    const done = this.appliedTo(fp);
    if (done && done.profileId === id) return null;
    return { profileId: p.id, profileName: p.name, account: cleanLabel(accountLabel) };
  }

  /** Fingerprint of the account signed in to the Riot Client right now, or null. */
  async currentFp() {
    try {
      return fingerprint(await this.client.prefsSession());
    } catch {
      return null;
    }
  }

  /** Can settings be copied right now? { canApply, code, reason } */
  async status() {
    let fp = null;
    try {
      fp = fingerprint(await this.client.prefsSession());
    } catch {
      return { canApply: false, code: 'NOT_SIGNED_IN', reason: MESSAGES.NOT_SIGNED_IN, fp: null };
    }
    let open = false;
    try {
      open = !!(await this.isGameRunning());
    } catch {
      open = false;
    }
    if (open) return { canApply: false, code: 'GAME_OPEN', reason: MESSAGES.GAME_OPEN, fp };
    return { canApply: true, code: null, reason: null, fp };
  }

  // ---------- actions ----------

  async exclusive(fn) {
    if (this.busy) return fail('BUSY');
    this.busy = true;
    try {
      return await fn();
    } finally {
      this.busy = false;
    }
  }

  /** The signed-in account, checked against what the window showed. { fp } or a failure. */
  async signedIn(accountFp) {
    let id;
    try {
      id = await this.client.prefsSession();
    } catch (e) {
      return { fail: fail(riotCode(e)) };
    }
    const fp = fingerprint(id);
    if (accountFp && accountFp !== fp) return { fail: fail('ACCOUNT_CHANGED') };
    return { fp, id: String(id) };
  }

  async readCurrent() {
    try {
      return { settings: await this.client.getSettings() };
    } catch (e) {
      return { fail: fail(riotCode(e)) };
    }
  }

  async gameOpen() {
    try {
      return !!(await this.isGameRunning());
    } catch {
      return false;
    }
  }

  /** Save the signed-in account's current settings under `name`. → { ok, profile } */
  saveCurrent(name, accountLabel, accountFp) {
    return this.exclusive(async () => {
      const who = await this.signedIn(accountFp);
      if (who.fail) return who.fail;
      const cur = await this.readCurrent();
      if (cur.fail) return cur.fail;
      const label = cleanLabel(accountLabel);
      const nm = cleanName(name) || (label ? `${label.split('#')[0]} · ${shortDate(this.now())}` : `Settings · ${shortDate(this.now())}`);
      let p;
      try {
        p = this.store({ name: nm, kind: 'saved', fromAccount: label, fromFp: who.fp, settings: cur.settings });
      } catch {
        return fail('DISK');
      }
      return { ok: true, profile: publicView(p, { isDefault: false }) };
    });
  }

  /**
   * Copy a saved profile to the signed-in account. Keeps that account's current
   * settings as the hidden undo copy first. → { ok, backupId, verified }
   * (backupId: the undo copy's id, for undo()).
   */
  apply(id, accountLabel, accountFp) {
    return this.exclusive(() => this.applyNow(id, accountLabel, accountFp));
  }

  /**
   * Put the account back the way it was before the last copy, from the hidden
   * undo copy with this id. Uses the copy up. → { ok, verified }
   */
  undo(backupId, accountLabel, accountFp) {
    return this.exclusive(() => this.undoNow(backupId, accountFp));
  }

  /** Write `target` to Riot and read it back. → { ok: true, verified } or a failure. */
  async write(target) {
    try {
      await this.client.putSettings(target);
    } catch (e) {
      const code = riotCode(e);
      return fail(code === 'NETWORK' && e && (e.code === 'HTTP' || e.code === 'BAD_INPUT') ? 'WRITE' : code);
    }
    let verified = false;
    try {
      const after = await this.client.getSettings();
      verified = prefs.sameSettings(after, target) || JSON.stringify(prefs.summarize(after)) === JSON.stringify(prefs.summarize(target));
    } catch {
      verified = false;
    }
    return { ok: true, verified };
  }

  async applyNow(id, accountLabel, accountFp) {
    const p = this.load(id);
    if (!p || p.kind !== 'saved') return fail('NOT_FOUND');
    if (await this.gameOpen()) return fail('GAME_OPEN');
    const who = await this.signedIn(accountFp);
    if (who.fail) return who.fail;
    const cur = await this.readCurrent();
    if (cur.fail) return cur.fail;

    // 1. Keep what the account has now as the one undo copy. No copy, no write.
    let undoId;
    try {
      undoId = this.storeUndo({ fromAccount: accountLabel, fromFp: who.fp, settings: cur.settings });
    } catch {
      return fail('DISK');
    }

    // 2. The game may have started while we read; check again right before writing.
    if (await this.gameOpen()) return fail('GAME_OPEN');
    let target;
    try {
      target = prefs.mergeForApply(p.settings, cur.settings);
    } catch {
      return fail('NOT_FOUND', 'Those saved settings are damaged and cannot be copied.');
    }
    // 3. Write, then read back what Riot now has.
    const w = await this.write(target);
    if (!w.ok) return w;

    try {
      const m = this.meta();
      m.applied[who.fp] = { profileId: p.id, at: this.now() };
      this.saveMeta(m);
    } catch {
      /* the copy itself worked; only the "already copied" note is missing */
    }
    return { ok: true, backupId: undoId, verified: w.verified };
  }

  async undoNow(undoId, accountFp) {
    if (typeof undoId !== 'string' || !ID_RE.test(undoId)) return fail('NO_UNDO');
    const u = this.loadUndo();
    if (!u || u.id !== undoId) return fail('NO_UNDO');
    if (await this.gameOpen()) return fail('GAME_OPEN');
    const who = await this.signedIn(accountFp);
    if (who.fail) return who.fail;
    if (u.fromFp && u.fromFp !== who.fp) {
      return fail('WRONG_ACCOUNT', u.fromAccount ? `This undo is for ${u.fromAccount}. Sign in to that account to undo.` : MESSAGES.WRONG_ACCOUNT);
    }
    const w = await this.write(u.settings);
    if (!w.ok) return w;
    this.dropUndo();
    // The account no longer has the copied settings.
    try {
      const m = this.meta();
      if (m.applied[who.fp]) {
        delete m.applied[who.fp];
        this.saveMeta(m);
      }
    } catch {
      /* only the "already copied" note */
    }
    return { ok: true, verified: w.verified };
  }

  /** → { ok, profile } */
  rename(id, name) {
    const p = this.load(id);
    if (!p) return fail('NOT_FOUND');
    const nm = cleanName(name);
    if (!nm) return fail('BAD_NAME');
    const raw = this.readJson(this.file(id));
    raw.name = nm;
    try {
      this.writeJson(this.file(id), raw);
    } catch {
      return fail('DISK');
    }
    return { ok: true, profile: publicView(Object.assign({}, p, { name: nm }), { isDefault: this.defaultId() === id }) };
  }

  /** → { ok } */
  remove(id) {
    if (!this.load(id)) return fail('NOT_FOUND');
    try {
      fs.rmSync(this.file(id), { force: true });
      const m = this.meta();
      if (m.defaultId === id) {
        m.defaultId = null;
        this.saveMeta(m);
      }
    } catch {
      return fail('DISK');
    }
    return { ok: true };
  }

  /** Make a saved profile the default for the one-button copy (null clears it). → { ok, defaultId } */
  setDefault(id) {
    if (id !== null && id !== undefined && id !== '') {
      const p = this.load(id);
      if (!p) return fail('NOT_FOUND');
      if (p.kind !== 'saved') return fail('NOT_FOUND');
    }
    const m = this.meta();
    m.defaultId = id || null;
    try {
      this.saveMeta(m);
    } catch {
      return fail('DISK');
    }
    return { ok: true, defaultId: m.defaultId };
  }
}

module.exports = { SettingsSync, fingerprint, MESSAGES };
