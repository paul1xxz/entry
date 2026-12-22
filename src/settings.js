'use strict';
// Small settings file in the app's own folder. Nothing secret is kept here:
// Entry uses no API keys (an old saved key is removed on start).
const fs = require('node:fs');
const crypto = require('node:crypto');

const ALERT_DEFAULTS = Object.freeze({ enabled: true, popup: true });
const RECENT_LIMIT = 5;
const RECENT_MAX_CHARS = 40;
const THEMES = Object.freeze(['light', 'dark', 'system']);
const DISCORD_DEFAULTS = Object.freeze({ enabled: false, appId: '', showRank: true, showMatch: true });
const DISMISS_LIMIT = 100;
// Tabs that can be turned off in Settings → Tabs. Live match and Settings are always there.
const TAB_IDS = Object.freeze(['games', 'friends', 'store', 'sync', 'dodgelog', 'reaction', 'crosshair', 'aimroutines', 'board', 'replays', 'autopause', 'pastnames']);
// Everything is on unless turned off (none of these tabs is experimental-by-default).
const TAB_DEFAULTS = Object.freeze(Object.fromEntries(TAB_IDS.map((t) => [t, true])));
const AUTOPAUSE_WHEN = Object.freeze(['found', 'loads']);
const AUTOPAUSE_DEFAULTS = Object.freeze({ enabled: false, when: 'loads', resume: false, skip: Object.freeze([]) });
const SKIP_LIMIT = 50;

/**
 * A Discord Application ID as stored: only its digits (a pasted link or spaces
 * fall away), at most 25 of them, or ''. Whether it is a real ID is checked by
 * `validAppId` and, in the end, by Discord.
 */
function cleanAppId(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/\D+/g, '').slice(0, 25);
}

/** Discord Application IDs are 17 to 20 digit numbers. */
function validAppId(id) {
  return typeof id === 'string' && /^\d{17,20}$/.test(id);
}

/**
 * The Discord Application ID to use: your own, if you typed one (a typed ID that
 * doesn't look right gives '', never a silent switch to another app); otherwise
 * the one built into Entry (package.json scoutboard.discordAppId); else ''.
 */
function discordAppIdFor(d, builtIn) {
  const own = d && typeof d === 'object' ? cleanAppId(d.appId) : '';
  if (own !== '') return validAppId(own) ? own : '';
  const base = cleanAppId(builtIn);
  return validAppId(base) ? base : '';
}

/** The Discord Application ID built into Entry (package.json scoutboard.discordAppId), or ''. */
function discordIdFromPackage(pkg) {
  const sb = pkg && typeof pkg === 'object' ? pkg.scoutboard : null;
  const id = sb && typeof sb === 'object' ? cleanAppId(sb.discordAppId) : '';
  return validAppId(id) ? id : '';
}

/**
 * "Name#TAG" from a visible name and tag, or null. Both parts are needed: a hidden
 * player has no tag in anything the window gets, so one can never be named here.
 */
function riotIdText(name, tag) {
  const clean = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, '').trim() : '').slice(0, max + 1);
  const n = clean(name, 32);
  const t = clean(tag, 10).replace(/^#/, '');
  if (!n || !t || n.length > 32 || t.length > 10 || n.includes('#') || t.includes('#')) return null;
  return `${n}#${t}`;
}

/** name and tag from "Name#TAG" (the tag is what follows the last #), or null. */
function splitRiotId(text) {
  if (typeof text !== 'string') return null;
  const i = text.lastIndexOf('#');
  if (i <= 0) return null;
  const id = riotIdText(text.slice(0, i), text.slice(i + 1));
  return id ? { name: id.slice(0, id.lastIndexOf('#')), tag: id.slice(id.lastIndexOf('#') + 1) } : null;
}

/** The only page Entry opens for a player: their tracker.gg profile. null when there is no Name#TAG. */
function trackerUrl(name, tag) {
  const id = riotIdText(name, tag);
  return id ? `https://tracker.gg/valorant/profile/riot/${encodeURIComponent(id)}/overview` : null;
}

/** The full tab map from a stored one: unknown keys dropped, missing ones on. */
function cleanTabs(stored) {
  const t = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  const out = {};
  for (const id of TAB_IDS) out[id] = typeof t[id] === 'boolean' ? t[id] : TAB_DEFAULTS[id];
  return out;
}

/** A media app ID for the Auto-pause skip list: a single line of up to 200 characters, or ''. */
function cleanAppKey(v) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f]+/g, '').trim().slice(0, 200);
}

/** Discord (any build: stable, PTB, Canary) is never paused. */
function alwaysSkippedApp(id, name) {
  return /discord/i.test(String(id || '')) || /discord/i.test(String(name || ''));
}

/**
 * What Auto-pause should do when the match phase moves from `prev` to `phase`:
 * 'pause' (a match was found / is loading, per `when`), 'resume' (back in the
 * menus after a match or a dodge) or null. Phases: 'menus' | 'pregame' | 'ingame'.
 */
function autoPauseStep(prev, phase, when) {
  if (!prev || prev === phase) return null;
  const inMatch = (p) => p === 'pregame' || p === 'ingame';
  if (when === 'found' && phase === 'pregame') return 'pause';
  if (when === 'found' && phase === 'ingame' && !inMatch(prev)) return 'pause';
  if (when !== 'found' && phase === 'ingame') return 'pause';
  if (phase === 'menus' && inMatch(prev)) return 'resume';
  return null;
}

/**
 * Only matchmaking queue delays, for the Dodge log: [{ queue: 'all'|'competitive',
 * endsAt|null, gamesLeft|null, text }]. Rows the Service already tagged with a queue
 * keep it; otherwise 'queue' rows count for every queue and 'ranked' rows for
 * Competitive. Premier, game bans, RR penalties and the rest are left out. Pure.
 */
function queueDelaysFrom(list, now = Date.now()) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const p of list) {
    if (!p || typeof p !== 'object') continue;
    let queue = p.queue === 'all' || p.queue === 'competitive' ? p.queue : null;
    if (!queue && p.queue === undefined && p.kind === 'queue') queue = 'all';
    if (!queue && p.queue === undefined && p.kind === 'ranked') queue = 'competitive';
    if (!queue) continue;
    if (typeof p.text === 'string' && /premier/i.test(p.text)) continue;
    const endsAt = Number.isFinite(p.endsAt) ? p.endsAt : null;
    const gamesLeft = Number.isInteger(p.gamesLeft) && p.gamesLeft > 0 ? p.gamesLeft : null;
    if (endsAt !== null && endsAt <= now && gamesLeft === null) continue;
    const text = typeof p.text === 'string' && p.text.trim() ? p.text.trim().slice(0, 80) : queue === 'competitive' ? 'Competitive queue delay' : 'Queue delay';
    out.push({ kind: 'queue', queue, endsAt, gamesLeft, text });
    if (out.length >= 10) break;
  }
  return out;
}

/** 'light' | 'dark' from a theme setting and whether Windows is in dark mode. */
function resolveTheme(theme, systemDark) {
  if (theme === 'dark') return 'dark';
  if (theme === 'system') return systemDark ? 'dark' : 'light';
  return 'light';
}

/** One recent search as it is stored: a trimmed single line of up to 40 characters, or ''. */
function cleanSearch(text) {
  if (typeof text !== 'string') return '';
  return text
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, RECENT_MAX_CHARS)
    .trim();
}

/**
 * Recent searches with `text` added: newest first, at most five, and the same
 * text typed again (in any letter case) moves to the front instead of repeating.
 * Never changes `list`.
 */
function addRecent(list, text) {
  const items = [];
  const seen = new Set();
  for (const raw of [text, ...(Array.isArray(list) ? list : [])]) {
    const item = cleanSearch(raw);
    const key = item.toLowerCase();
    if (!item || seen.has(key)) continue;
    seen.add(key);
    items.push(item);
    if (items.length >= RECENT_LIMIT) break;
  }
  return items;
}

/**
 * What Windows is asked to do at sign-in (app.setLoginItemSettings), or null
 * when nothing may be changed (development runs: only the built app registers).
 * `exePath` is the file Windows should start; for the portable build that is the
 * .exe the user keeps (PORTABLE_EXECUTABLE_FILE), not the copy unpacked to Temp.
 */
function loginItemFor(startup, { packaged, exePath } = {}) {
  if (!packaged) return null;
  const s = startup && typeof startup === 'object' ? startup : {};
  const openAtLogin = s.startWithWindows === true;
  const out = { openAtLogin, args: openAtLogin && s.startMinimized === true ? ['--minimized'] : [] };
  if (typeof exePath === 'string' && exePath) out.path = exePath;
  return out;
}

/**
 * An opaque, stable handle for a friend: a short keyed hash of their account ID
 * with this install's own salt. The window only ever sees this; the ID stays here.
 */
function friendRef(salt, accountId) {
  if (typeof salt !== 'string' || !salt || typeof accountId !== 'string' || !accountId) return null;
  return 'f' + crypto.createHmac('sha256', salt).update(accountId.toLowerCase()).digest('hex').slice(0, 24);
}

const SECRET_KEYS = new Set(['puuid', 'subject', 'accountid', 'account_id', 'pid', 'partyid', 'party_id', 'token', 'accesstoken', 'entitlement', 'cookie', 'password', 'raw']);

/**
 * A copy of `value` that is safe for the window: keys that name account IDs,
 * party IDs or tokens are dropped, and any string containing one of `secrets`
 * (the account IDs known here) is dropped too. Depth and size are bounded.
 */
function scrub(value, secrets = [], depth = 0) {
  const list = (Array.isArray(secrets) ? secrets : [...(secrets || [])]).filter((x) => typeof x === 'string' && x.length >= 8).map((x) => x.toLowerCase());
  return scrubInner(value, list, depth);
}

function scrubInner(value, list, depth) {
  if (depth > 12) return null;
  if (typeof value === 'string') {
    const low = value.toLowerCase();
    return list.some((x) => low.includes(x)) ? undefined : value;
  }
  if (value === null || typeof value !== 'object') {
    return typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint' ? undefined : value;
  }
  if (Array.isArray(value)) {
    const out = [];
    for (const v of value.slice(0, 2000)) {
      const c = scrubInner(v, list, depth + 1);
      if (c !== undefined) out.push(c);
    }
    return out;
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (SECRET_KEYS.has(k.toLowerCase())) continue;
    const c = scrubInner(v, list, depth + 1);
    if (c !== undefined) out[k] = c;
  }
  return out;
}

class Settings {
  constructor(file) {
    this.file = file;
    this.data = {};
    try {
      const data = this.readFile();
      this.data = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
      // API keys are no longer used at all: an old saved key (HenrikDev or Riot) is removed.
      if (this.data.henrikKey !== undefined || this.data.riotKey !== undefined) {
        delete this.data.henrikKey;
        delete this.data.riotKey;
        this.write();
      }
    } catch {
      this.data = {};
    }
  }

  /**
   * The saved settings. If the file is damaged (a power cut, a disk problem), it is kept as
   * settings.json.bad and the last good copy (settings.json.bak) is used instead.
   */
  readFile() {
    let text = null;
    try {
      text = fs.readFileSync(this.file, 'utf8');
    } catch (e) {
      if (e && e.code === 'ENOENT' && !fs.existsSync(this.file + '.bak')) return {}; // first start
    }
    if (text !== null) {
      try {
        const data = JSON.parse(text);
        if (data && typeof data === 'object' && !Array.isArray(data)) return data;
      } catch {
        /* damaged: see below */
      }
      try {
        fs.copyFileSync(this.file, this.file + '.bad');
      } catch {
        /* the good copy still helps */
      }
    }
    return JSON.parse(fs.readFileSync(this.file + '.bak', 'utf8'));
  }

  /** Write to a temporary file first so a crash can't leave half a settings file, then keep a second copy. */
  write() {
    const tmp = this.file + '.tmp';
    try {
      const text = JSON.stringify(this.data);
      const fd = fs.openSync(tmp, 'w');
      try {
        fs.writeSync(fd, text);
        fs.fsyncSync(fd); // on the disk before it replaces the old one
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmp, this.file);
      try {
        fs.writeFileSync(this.file + '.bak', text);
      } catch {
        /* a spare copy, never a reason to fail */
      }
    } catch {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        /* ignore */
      }
    }
  }

  /** Suspect alerts: { enabled, popup } (both on unless turned off). */
  getAlerts() {
    const a = this.data.alerts && typeof this.data.alerts === 'object' ? this.data.alerts : {};
    return {
      enabled: typeof a.enabled === 'boolean' ? a.enabled : ALERT_DEFAULTS.enabled,
      popup: typeof a.popup === 'boolean' ? a.popup : ALERT_DEFAULTS.popup,
    };
  }

  /** Change one or both switches; anything that isn't a boolean is ignored. */
  setAlerts(next) {
    const cur = this.getAlerts();
    if (next && typeof next === 'object') {
      if (typeof next.enabled === 'boolean') cur.enabled = next.enabled;
      if (typeof next.popup === 'boolean') cur.popup = next.popup;
    }
    this.data.alerts = cur;
    this.write();
    return this.getAlerts();
  }

  /** Bring Entry to the front when a match is found. Off unless you turn it on. */
  getTabIn() {
    return this.data.tabInOnMatch === true;
  }

  /** Only a real boolean changes the switch. */
  setTabIn(on) {
    if (typeof on === 'boolean' && on !== this.getTabIn()) {
      this.data.tabInOnMatch = on;
      this.write();
    }
    return this.getTabIn();
  }

  /**
   * Show the Dodge button in agent select. On by default again since 1.2.1; a user who
   * turned it off (dodgeButton: false saved) keeps it off.
   */
  getDodge() {
    return this.data.dodgeButton !== false;
  }

  setDodge(on) {
    if (typeof on === 'boolean' && on !== this.getDodge()) {
      this.data.dodgeButton = on;
      this.write();
    }
    return this.getDodge();
  }

  /**
   * The VALORANT region seen the last time the game ran (such as 'eu'), or null.
   * It lets the app work from the Riot Client alone while the game is closed.
   */
  getRegion() {
    const r = this.data.region;
    return typeof r === 'string' && /^[a-z]{2,5}$/.test(r) ? r : null;
  }

  /** Remember the region. Called on every connection, so it only writes on a change. */
  setRegion(region) {
    const r = typeof region === 'string' ? region.trim().toLowerCase() : '';
    if (/^[a-z]{2,5}$/.test(r) && r !== this.data.region) {
      this.data.region = r;
      this.write();
    }
    return this.getRegion();
  }

  /** The region remembered for one account (key: a salted hash of its ID, never the ID), or null. */
  getRegionFor(tag) {
    const map = this.data.regionByAccount;
    const r = map && typeof tag === 'string' ? map[tag] : null;
    return typeof r === 'string' && /^[a-z]{2,5}$/.test(r) ? r : null;
  }

  /** Remember an account's region (at most 20 accounts kept). Writes only on a change. */
  setRegionFor(tag, region) {
    const r = typeof region === 'string' ? region.trim().toLowerCase() : '';
    if (typeof tag !== 'string' || !/^[0-9a-f]{8,128}$/i.test(tag) || !/^[a-z]{2,5}$/.test(r)) return null;
    const map = this.data.regionByAccount && typeof this.data.regionByAccount === 'object' ? this.data.regionByAccount : {};
    if (map[tag] === r) return r;
    delete map[tag];
    map[tag] = r;
    const keys = Object.keys(map);
    while (keys.length > 20) delete map[keys.shift()];
    this.data.regionByAccount = map;
    this.write();
    return r;
  }

  /** Colour theme: 'light' (the default white and pink), 'dark' or 'system' (match Windows). */
  getTheme() {
    return THEMES.includes(this.data.theme) ? this.data.theme : 'light';
  }

  setTheme(theme) {
    if (THEMES.includes(theme) && theme !== this.getTheme()) {
      this.data.theme = theme;
      this.write();
    }
    return this.getTheme();
  }

  /**
   * Discord status: { enabled (off unless turned on), appId (your own Application
   * ID; '' = use the one built into Entry), showRank, showMatch }.
   */
  getDiscord() {
    const d = this.data.discord && typeof this.data.discord === 'object' ? this.data.discord : {};
    return {
      enabled: d.enabled === true,
      appId: cleanAppId(d.appId),
      showRank: typeof d.showRank === 'boolean' ? d.showRank : DISCORD_DEFAULTS.showRank,
      showMatch: typeof d.showMatch === 'boolean' ? d.showMatch : DISCORD_DEFAULTS.showMatch,
    };
  }

  /** Change any of the four; values of the wrong type are ignored. Writes only on a change. */
  setDiscord(next) {
    const cur = this.getDiscord();
    const out = Object.assign({}, cur);
    if (next && typeof next === 'object' && !Array.isArray(next)) {
      for (const k of ['enabled', 'showRank', 'showMatch']) if (typeof next[k] === 'boolean') out[k] = next[k];
      if (typeof next.appId === 'string' || typeof next.appId === 'number') out.appId = cleanAppId(next.appId);
    }
    if (JSON.stringify(out) !== JSON.stringify(cur)) {
      this.data.discord = out;
      this.write();
    }
    return this.getDiscord();
  }

  /**
   * "Not now" on the settings-sync bar: remembered per account fingerprint and
   * default profile, so a new default profile can still be offered later.
   */
  isSyncDismissed(fp, profileId) {
    if (typeof fp !== 'string' || !fp || typeof profileId !== 'string' || !profileId) return false;
    const list = Array.isArray(this.data.syncDismissed) ? this.data.syncDismissed : [];
    return list.includes(fp + ':' + profileId);
  }

  dismissSync(fp, profileId) {
    if (typeof fp !== 'string' || !/^[0-9a-f]{16,64}$/.test(fp)) return false;
    if (typeof profileId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(profileId)) return false;
    if (this.isSyncDismissed(fp, profileId)) return true;
    const list = Array.isArray(this.data.syncDismissed) ? this.data.syncDismissed.filter((x) => typeof x === 'string') : [];
    this.data.syncDismissed = [...list, fp + ':' + profileId].slice(-DISMISS_LIMIT);
    this.write();
    return true;
  }

  /**
   * Startup: { startWithWindows, startMinimized }, both off unless turned on.
   * "Start minimised" only means something while "Start with Windows" is on.
   */
  getStartup() {
    const s = this.data.startup && typeof this.data.startup === 'object' ? this.data.startup : {};
    return { startWithWindows: s.startWithWindows === true, startMinimized: s.startMinimized === true };
  }

  setStartup(next) {
    const cur = this.getStartup();
    const out = Object.assign({}, cur);
    if (next && typeof next === 'object' && !Array.isArray(next)) {
      for (const k of ['startWithWindows', 'startMinimized']) if (typeof next[k] === 'boolean') out[k] = next[k];
    }
    if (JSON.stringify(out) !== JSON.stringify(cur)) {
      this.data.startup = out;
      this.write();
    }
    return this.getStartup();
  }

  /** Look for a new version on GitHub when Entry opens. On unless turned off. */
  getCheckUpdates() {
    return this.data.checkUpdates !== false;
  }

  setCheckUpdates(on) {
    if (typeof on === 'boolean' && on !== this.getCheckUpdates()) {
      this.data.checkUpdates = on;
      this.write();
    }
    return this.getCheckUpdates();
  }

  /** Settings → Tabs: { [tab]: boolean } for every tab that can be turned off. */
  getTabs() {
    return cleanTabs(this.data.tabs);
  }

  /** Change any tabs; unknown tabs and non-booleans are ignored. Writes only on a change. */
  setTabs(next) {
    const cur = this.getTabs();
    const out = Object.assign({}, cur);
    if (next && typeof next === 'object' && !Array.isArray(next)) {
      for (const id of TAB_IDS) if (typeof next[id] === 'boolean') out[id] = next[id];
    }
    if (JSON.stringify(out) !== JSON.stringify(cur)) {
      this.data.tabs = out;
      this.write();
    }
    return this.getTabs();
  }

  /** Whether a tab is on (Live match, Settings and anything unknown always are). */
  tabOn(id) {
    return TAB_IDS.includes(id) ? this.getTabs()[id] : true;
  }

  /** "What's new": the version whose card was last dismissed (or null). */
  getSeenVersion() {
    return typeof this.data.seenVersion === 'string' ? this.data.seenVersion : null;
  }

  setSeenVersion(v) {
    if (typeof v === 'string' && /^\d+\.\d+\.\d+/.test(v) && v !== this.getSeenVersion()) {
      this.data.seenVersion = v.slice(0, 30);
      this.write();
    }
    return this.getSeenVersion();
  }

  /** Close to tray (on by default): the window's X hides Entry to the system tray instead of quitting. */
  getCloseToTray() {
    return this.data.closeToTray !== false;
  }

  setCloseToTray(on) {
    if (typeof on === 'boolean' && on !== this.getCloseToTray()) {
      this.data.closeToTray = on;
      this.write();
    }
    return this.getCloseToTray();
  }

  /** The one-time "still running in the tray" note: shown once, ever. */
  getTrayNoteShown() {
    return this.data.trayNoteShown === true;
  }

  markTrayNoteShown() {
    if (!this.getTrayNoteShown()) {
      this.data.trayNoteShown = true;
      this.write();
    }
    return true;
  }

  /** Game mode (on by default): while you are in a match, background work other than Live match pauses. */
  getGameMode() {
    return this.data.gameMode !== false;
  }

  setGameMode(on) {
    if (typeof on === 'boolean' && on !== this.getGameMode()) {
      this.data.gameMode = on;
      this.write();
    }
    return this.getGameMode();
  }

  /**
   * Auto-pause: { enabled (off), when: 'found'|'loads' (default 'loads'), resume (off),
   * skip: [app ID] }: apps left alone besides Discord, which is always left alone.
   */
  getAutoPause() {
    const a = this.data.autopause && typeof this.data.autopause === 'object' ? this.data.autopause : {};
    const skip = Array.isArray(a.skip) ? [...new Set(a.skip.map(cleanAppKey).filter(Boolean))].slice(0, SKIP_LIMIT) : [];
    return {
      enabled: a.enabled === true,
      when: AUTOPAUSE_WHEN.includes(a.when) ? a.when : AUTOPAUSE_DEFAULTS.when,
      resume: a.resume === true,
      skip,
    };
  }

  setAutoPause(next) {
    const cur = this.getAutoPause();
    const out = Object.assign({}, cur, { skip: cur.skip.slice() });
    if (next && typeof next === 'object' && !Array.isArray(next)) {
      for (const k of ['enabled', 'resume']) if (typeof next[k] === 'boolean') out[k] = next[k];
      if (AUTOPAUSE_WHEN.includes(next.when)) out.when = next.when;
      if (Array.isArray(next.skip)) out.skip = [...new Set(next.skip.map(cleanAppKey).filter(Boolean))].slice(0, SKIP_LIMIT);
    }
    if (JSON.stringify(out) !== JSON.stringify(cur)) {
      this.data.autopause = out;
      this.write();
    }
    return this.getAutoPause();
  }


  /** Past names: the user's HenrikDev key, encrypted by the caller (base64), or null. */
  getHenrikKeyBlob() {
    const p = this.data.pastnames && typeof this.data.pastnames === 'object' ? this.data.pastnames : {};
    return typeof p.key === 'string' && p.key.length > 0 && p.key.length < 4096 ? p.key : null;
  }

  setHenrikKeyBlob(blob) {
    const p = this.data.pastnames && typeof this.data.pastnames === 'object' ? Object.assign({}, this.data.pastnames) : {};
    if (typeof blob === 'string' && blob) p.key = blob;
    else delete p.key;
    this.data.pastnames = p;
    this.write();
  }

  /** This install's random salt for friend refs (made once, kept so refs stay the same). */
  friendSalt() {
    const s = this.data.friendSalt;
    if (typeof s === 'string' && /^[0-9a-f]{32,64}$/.test(s)) return s;
    this.data.friendSalt = crypto.randomBytes(16).toString('hex');
    this.write();
    return this.data.friendSalt;
  }

  /** The last five player searches, newest first. */
  getSearches() {
    return addRecent(this.data.searches, null);
  }

  addSearch(text) {
    if (cleanSearch(text)) {
      const next = addRecent(this.data.searches, text);
      const same = JSON.stringify(next) === JSON.stringify(this.data.searches);
      this.data.searches = next;
      if (!same) this.write();
    }
    return this.getSearches();
  }

  clearSearches() {
    if (this.data.searches !== undefined) {
      delete this.data.searches;
      this.write();
    }
    return [];
  }
}

module.exports = {
  Settings,
  ALERT_DEFAULTS,
  DISCORD_DEFAULTS,
  THEMES,
  TAB_IDS,
  TAB_DEFAULTS,
  AUTOPAUSE_WHEN,
  AUTOPAUSE_DEFAULTS,
  cleanTabs,
  discordAppIdFor,
  discordIdFromPackage,
  riotIdText,
  splitRiotId,
  trackerUrl,
  alwaysSkippedApp,
  autoPauseStep,
  queueDelaysFrom,
  addRecent,
  loginItemFor,
  friendRef,
  scrub,
  cleanAppId,
  validAppId,
  resolveTheme,
  RECENT_LIMIT,
  RECENT_MAX_CHARS,
};
