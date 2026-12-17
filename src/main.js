'use strict';
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, nativeTheme, safeStorage, shell, Tray } = require('electron');
const { RiotClient } = require('./riot/client');
const { Assets } = require('./riot/assets');
const { Service } = require('./riot/service');
const { History } = require('./riot/history');
const { MatchBrowser } = require('./riot/matches');
const {
  Settings, addRecent, resolveTheme, THEMES, OFFLINE_MODES, loginItemFor, friendRef, scrub,
  discordAppIdFor, discordIdFromPackage, riotIdText, splitRiotId, trackerUrl, queueDelaysFrom, alwaysSkippedApp, autoPauseStep,
} = require('./settings');
const { UpdateCheck, repoFromPackage } = require('./updates');
const { decideEffects, EffectState, bringToFront, decideSyncOffer } = require('./effects');
const { Accounts, sanitizeInput, toPublic, copyWithClear } = require('./accounts');
const { DodgeLog } = require('./dodgelog');

// Keep the app light, so the game keeps the PC to itself. These must be set before the app is ready.
if (!app.isReady()) {
  // Draw the window on the CPU: no video memory or GPU time is taken from VALORANT.
  app.disableHardwareAcceleration();
  // No background downloads of browser components this app never uses.
  app.commandLine.appendSwitch('disable-component-update');
  // No spare page process waiting for a second page (there is only ever one), and none of the
  // browser's media-key and "now playing" helpers.
  app.commandLine.appendSwitch(
    'disable-features',
    'SpareRendererForSitePerProcess,HardwareMediaKeyHandling,MediaSessionService,GlobalMediaControls'
  );
  // No menu bar to build or keep (it was hidden anyway).
  Menu.setApplicationMenu(null);
}

// Test fixtures: made-up data from test/fixtures, for development only. Never in
// the built app (nothing under test/ is packed, and a packaged app never looks).
const FIXTURES = !app.isPackaged && process.env.SCOUTBOARD_FIXTURES === '1';
const PHASES = ['menus', 'pregame', 'ingame'];
const fixtureState = {
  on: FIXTURES,
  phase: PHASES.includes(process.env.SCOUTBOARD_FIXTURE_PHASE) ? process.env.SCOUTBOARD_FIXTURE_PHASE : 'ingame',
};
const fixtureCache = {};
let fixtureDir = null; // test runs: saved boards and replays go to a throwaway folder
/** One fixture module (sample, sample-search, sample-accounts, sample-v4), or null outside fixture mode. */
function fixture(name) {
  if (!FIXTURES) return null;
  if (!(name in fixtureCache)) {
    try {
      fixtureCache[name] = require(path.join(__dirname, '..', 'test', 'fixtures', name));
    } catch {
      fixtureCache[name] = null;
    }
  }
  return fixtureCache[name];
}

/** Optional modules from other parts of the app: missing or broken means the feature is off. */
function optional(rel) {
  try {
    return require(rel);
  } catch {
    return null;
  }
}

const BG = { light: '#ffffff', dark: '#121014' };
const MIN = 60 * 1000;
const SESSION_EVERY_MS = 10 * MIN; // saved sign-in and penalties: read at most this often

let win = null;
let service = null;
let assets = null;
let settings = null;
let accounts = null;
let dodgeLog = null;
let sync = null; // SettingsSync, when src/settings-sync.js is there
let riot = null; // the RiotClient; its account ID is only ever used inside this file and accounts.js
const effects = new EffectState();
let onTopTimer = null;
let lastSent = null;

/**
 * A one-way fingerprint of the signed-in account for settings sync (never the
 * ID, never sent to the window). The same sha256 as SettingsSync and the Service use.
 */
function syncFp(accountId) {
  if (typeof accountId !== 'string' || !accountId) return null;
  return crypto.createHash('sha256').update(String(accountId)).digest('hex');
}

/** "Name#TAG" of the signed-in account, or null. */
function accountLabel(snap) {
  const a = snap && snap.account;
  if (!a || typeof a.name !== 'string' || !a.name || !a.tag) return null;
  return `${a.name}#${a.tag}`;
}

// ---------- Settings sync: the one-button offer ----------

const offerState = { fp: null, offer: null, version: 0, busy: false };

/** Work out the offer again (after a sign-in change or any change to saved settings). */
async function refreshOffer() {
  if (FIXTURES || !sync || !service || !riot || !tabOn('sync')) return;
  const snap = service.snapshot;
  const label = accountLabel(snap);
  const fp = snap && snap.status === 'connected' && label ? syncFp(riot.puuid) : null;
  const version = ++offerState.version;
  let offer = null;
  if (fp) {
    try {
      // The default profile, if it came from another account and was not copied here yet.
      const o = typeof sync.offerFor === 'function' ? await sync.offerFor(fp, label) : null;
      offer = o
        ? decideSyncOffer({
            account: label,
            fp,
            profile: { id: o.profileId, name: o.profileName, kind: 'saved' },
            applied: null,
            dismissed: settings.isSyncDismissed(fp, o.profileId),
          })
        : null;
    } catch {
      offer = null;
    }
  }
  if (version !== offerState.version) return; // a newer check is on its way
  const changed = JSON.stringify(offer) !== JSON.stringify(offerState.offer);
  offerState.fp = fp;
  offerState.offer = offer;
  if (changed) push();
}

/** Whether a tab is on in Settings → Tabs (a tab that is off does no work here either). */
function tabOn(id) {
  return settings ? settings.tabOn(id) : true;
}

function currentOffer() {
  if (!tabOn('sync')) return null;
  if (FIXTURES) {
    const v4 = fixture('sample-v4');
    return v4 && typeof v4.syncOffer === 'function' ? v4.syncOffer() : null;
  }
  return offerState.offer;
}

/** The snapshot the window sees, with rank icons and the settings-sync offer added. */
function current() {
  let base;
  if (FIXTURES) {
    const sample = fixture('sample');
    // eslint-disable-next-line no-unused-vars
    const { demo, demoPhase, ...rest } = sample ? sample.snapshot(fixtureState.phase) : {};
    base = rest;
  } else {
    // eslint-disable-next-line no-unused-vars
    const { demo, ...rest } = service.snapshot || {};
    base = rest;
  }
  return Object.assign({}, base, { tiers: assets ? assets.tiers() : {}, syncOffer: currentOffer() });
}

// ---------- Saved sign-in, penalties and Discord, fed by snapshots ----------

const sessionState = { fp: null, at: 0, penaltiesStale: false };
const sessionInfo = optional('./riot/session-info');

/** Active penalties from the Service, cut down to plain display fields. */
function cleanPenalties(list) {
  if (!Array.isArray(list)) return [];
  const kinds = ['queue', 'ranked', 'rr', 'other'];
  return list
    .filter((p) => p && typeof p === 'object')
    .slice(0, 10)
    .map((p) => ({
      kind: kinds.includes(p.kind) ? p.kind : 'other',
      endsAt: Number.isFinite(p.endsAt) ? p.endsAt : null,
      gamesLeft: Number.isInteger(p.gamesLeft) ? p.gamesLeft : null,
      text: typeof p.text === 'string' ? p.text.slice(0, 120) : 'Penalty',
    }));
}

/** Active penalties, or null when they could not be read (not signed in, Riot unreachable). */
async function readPenalties() {
  if (!service || typeof service.penalties !== 'function') return null;
  try {
    return cleanPenalties(await service.penalties());
  } catch {
    return null;
  }
}

/** The penalty line for the Accounts page: the first one still running, or null. */
function activePenalty(list, now = Date.now()) {
  return list.find((p) => (p.endsAt === null ? true : p.endsAt > now) || (p.gamesLeft || 0) > 0) || null;
}

/**
 * Store "Stay signed in", its expiry and any penalty on the signed-in account.
 * Read when the account changes and then at most every 10 minutes.
 */
function updateSession(snap) {
  if (FIXTURES || !accounts || !riot || !snap || snap.status !== 'connected' || !snap.account) return;
  const id = riot.puuid;
  const fp = Accounts.keyFor(id);
  if (!fp) return;
  const now = Date.now();
  if (fp === sessionState.fp && now - sessionState.at < SESSION_EVERY_MS && !sessionState.penaltiesStale) return;
  const full = fp !== sessionState.fp || now - sessionState.at >= SESSION_EVERY_MS;
  sessionState.fp = fp;
  sessionState.penaltiesStale = false;
  if (full) {
    sessionState.at = now;
    if (sessionInfo && typeof sessionInfo.readSessionInfo === 'function') {
      try {
        const s = sessionInfo.readSessionInfo({ now }) || {};
        accounts.setSession(id, {
          staySignedIn: typeof s.staySignedIn === 'boolean' ? s.staySignedIn : null,
          sessionExpiresAt: Number.isFinite(s.expiresAt) ? s.expiresAt : null,
        });
      } catch {
        /* unknown stays unknown */
      }
    }
  }
  readPenalties().then((list) => {
    if (!list) return; // not read: what is stored stays
    const p = activePenalty(list);
    try {
      accounts.setSession(id, { penalty: p ? p.text : null, penaltyEndsAt: p ? p.endsAt : null });
    } catch {
      /* a convenience only */
    }
  });
}

const discordMod = optional('./discord');
const discord = { presence: null, appId: null, status: 'off' };

function setDiscordStatus(status) {
  if (discord.status === status) return;
  discord.status = status;
  if (win && !win.isDestroyed()) win.webContents.send('discord:status', status);
}

function stopDiscord() {
  if (discord.presence) {
    try {
      discord.presence.stop();
    } catch {
      /* already gone */
    }
  }
  discord.presence = null;
  discord.appId = null;
}

const DISCORD_STATUSES = ['off', 'connecting', 'connected', 'no-discord', 'bad-id', 'error'];
// Test runs never talk to a real Discord: the status is made up (SCOUTBOARD_FIXTURE_DISCORD, default connected).
const FIXTURE_DISCORD = DISCORD_STATUSES.includes(process.env.SCOUTBOARD_FIXTURE_DISCORD) ? process.env.SCOUTBOARD_FIXTURE_DISCORD : 'connected';

/** The ID built into Scoutboard (package.json scoutboard.discordAppId), or ''. */
function builtInDiscordId() {
  if (FIXTURES) return process.env.SCOUTBOARD_FIXTURE_DISCORD_BUILTIN === '1' ? '100000000000000000' : '';
  return discordIdFromPackage(pkgInfo);
}

/** The Application ID in use: your own if you typed one, else the built-in one, else ''. */
function discordId() {
  return discordAppIdFor(settings.getDiscord(), builtInDiscordId());
}

/** Start, restart or fully stop the Discord status after a settings change. */
function applyDiscord() {
  const d = settings.getDiscord();
  if (!d.enabled) {
    stopDiscord();
    setDiscordStatus('off');
    return;
  }
  const appId = discordId();
  if (!appId) {
    stopDiscord();
    setDiscordStatus('bad-id');
    return;
  }
  if (FIXTURES) {
    setDiscordStatus(FIXTURE_DISCORD === 'off' ? 'connected' : FIXTURE_DISCORD);
    return;
  }
  if (!discordMod || typeof discordMod.Presence !== 'function') {
    stopDiscord();
    setDiscordStatus('error');
    return;
  }
  if (!discord.presence || discord.appId !== appId) {
    stopDiscord();
    try {
      const p = new discordMod.Presence({ clientId: appId });
      if (typeof p.on === 'function') p.on('status', (s) => setDiscordStatus(typeof s === 'string' ? s : 'error'));
      discord.presence = p;
      discord.appId = appId;
      setDiscordStatus('connecting');
    } catch {
      setDiscordStatus('error');
      return;
    }
  }
  feedDiscord(current());
}

const DISCORD_TEST_TEXT = {
  connected: 'Connected to Discord.',
  'no-discord': 'Discord isn’t running on this PC. Open Discord, then press Test again.',
  'bad-id': 'Discord didn’t accept this Application ID. Check the number and try again.',
  error: 'Couldn’t reach Discord. Try again in a moment.',
  connecting: 'Discord didn’t answer in time. Try again in a moment.',
};

/** The Test button: one connection attempt, reported in plain words. Shows nothing on your profile. */
async function testDiscord() {
  const answer = (status) => ({ ok: status === 'connected', status, message: DISCORD_TEST_TEXT[status] || DISCORD_TEST_TEXT.error });
  const appId = discordId();
  if (!appId) return { ok: false, status: 'bad-id', message: settings.getDiscord().appId ? 'An Application ID is a number of 17 to 20 digits.' : 'No Application ID is set up yet. Add your own below.' };
  if (FIXTURES) return answer(FIXTURE_DISCORD === 'off' ? 'connected' : FIXTURE_DISCORD);
  if (!discordMod || typeof discordMod.Presence !== 'function') return answer('error');
  const settled = (st) => st !== 'connecting' && st !== 'off';
  const waitFor = (p, own) =>
    new Promise((resolve) => {
      const done = (st) => {
        clearTimeout(timer);
        if (typeof p.removeListener === 'function') p.removeListener('status', onStatus);
        if (own) {
          try {
            p.stop();
          } catch {
            /* already closed */
          }
        }
        resolve(answer(st));
      };
      const onStatus = (st) => {
        if (settled(st)) done(st);
      };
      const timer = setTimeout(() => done('connecting'), 6000);
      p.on('status', onStatus);
      if (own) p.start();
      else if (settled(p.status)) done(p.status);
    });
  try {
    // Already running with this ID: say how that connection is doing.
    if (discord.presence && discord.appId === appId) return await waitFor(discord.presence, false);
    return await waitFor(new discordMod.Presence({ clientId: appId }), true);
  } catch {
    return answer('error');
  }
}

/** Your rank and what you are doing, from a snapshot. Fixture data is never shown on Discord. */
function feedDiscord(snap) {
  const p = discord.presence;
  if (!p) return;
  try {
    if (FIXTURES || !snap || snap.status !== 'connected' || !snap.account) {
      p.clear();
      return;
    }
    const d = settings.getDiscord();
    const tiers = snap.tiers || (assets ? assets.tiers() : {});
    const opts = { showRank: d.showRank, showMatch: d.showMatch };
    if (typeof p.updateFromSnapshot === 'function') {
      p.updateFromSnapshot(snap, tiers, opts); // keeps the match timer
    } else if (typeof discordMod.activityFromSnapshot === 'function') {
      p.update(discordMod.activityFromSnapshot(snap, tiers, opts) || null);
    } else {
      p.clear();
    }
  } catch {
    /* Discord is a nicety: it never stops snapshots */
  }
}

/**
 * Side effects of a snapshot: bring the window forward for a suspicious-account
 * alert or (when that setting is on) for a match that was just found, keep the
 * signed-in account on the Accounts page up to date, and feed Discord.
 */
function onSnapshot(snap) {
  try {
    const switches = settings
      ? Object.assign(settings.getAlerts(), { tabInOnMatch: settings.getTabIn() })
      : { enabled: true, popup: true, tabInOnMatch: false };
    const d = decideEffects(effects, snap, switches);
    effects.apply(d.remember);
    if ((d.popup || d.tabIn) && win && !win.isDestroyed()) {
      if (onTopTimer) clearTimeout(onTopTimer);
      // An alert stays above other windows long enough to be read; a found match only needs the jump.
      onTopTimer = bringToFront(win, { ms: d.popup ? 8000 : 1500 });
    }
  } catch {
    /* an effect must never stop snapshots from reaching the window */
  }
  try {
    if (accounts && riot && !FIXTURES && tabOn('accounts')) accounts.upsertFromSnapshot(snap, riot.puuid);
  } catch {
    /* saving the account is a convenience, never a reason to fail */
  }
  try {
    if (tabOn('accounts')) updateSession(snap);
  } catch {
    /* the same */
  }
  try {
    watchPhase(snap);
  } catch {
    /* Auto-pause and Range in queue are niceties */
  }
  if (!FIXTURES && riot) {
    // A different account (or none): the settings-sync offer is worked out again.
    const label = accountLabel(snap);
    const fp = snap && snap.status === 'connected' && label ? syncFp(riot.puuid) : null;
    if (fp !== offerState.fp && tabOn('sync')) {
      offerState.fp = fp;
      refreshOffer();
    }
  }
  feedDiscord(snap);
}

/**
 * Send the snapshot to the window. Polling often finds nothing new; an identical
 * snapshot is not sent again, so an idle window has nothing to redraw.
 */
function push(force = false) {
  if (!win || win.isDestroyed()) return;
  const snap = current();
  onSnapshot(snap);
  let sig = null;
  try {
    sig = JSON.stringify(Object.assign({}, snap, { updatedAt: 0 }));
  } catch {
    sig = null;
  }
  if (!force && sig !== null && sig === lastSent) return;
  lastSent = sig;
  win.webContents.send('snapshot', snap);
}

// ---------- Theme ----------

let lastTheme = null;
function themeResolved() {
  return resolveTheme(settings ? settings.getTheme() : 'light', nativeTheme.shouldUseDarkColors);
}

/** Tell Chromium and the window frame which theme is wanted, and the window if it changed. */
function applyTheme() {
  const t = settings.getTheme();
  try {
    nativeTheme.themeSource = t === 'system' ? 'system' : t;
  } catch {
    /* older Electron: the page still follows */
  }
  const resolved = themeResolved();
  if (resolved === lastTheme) return;
  lastTheme = resolved;
  if (win && !win.isDestroyed()) {
    win.setBackgroundColor(BG[resolved]);
    win.webContents.send('theme', resolved);
  }
}

// ---------- Small adapters for the stores and modules of the board, replay and catalogue ----------

/** Test runs keep saved boards and replays in a throwaway folder, removed on quit. */
function fixtureFolder() {
  if (!fixtureDir) fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scoutboard-fixtures-'));
  return fixtureDir;
}

/** A store class from a module (first of `names` that exists, or the module itself), made for `dir`. */
function makeStore(mod, names, dir) {
  if (!mod) return null;
  const Cls = names.map((n) => mod[n]).find((c) => typeof c === 'function') || (typeof mod === 'function' ? mod : null);
  if (!Cls) return null;
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    /* the store reports its own write errors */
  }
  try {
    return new Cls({ dir });
  } catch {
    return null;
  }
}

/** Fixture boards or replays put into a fresh test store (sample data never reaches userData). */
function seedStore(store, fx, key) {
  if (!store || !fx) return;
  const items = typeof fx[key] === 'function' ? fx[key]() : Array.isArray(fx[key]) ? fx[key] : Array.isArray(fx) ? fx : [];
  for (const it of items || []) {
    try {
      const r = store.save(JSON.parse(JSON.stringify(it)));
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } catch {
      /* a broken sample is skipped */
    }
  }
}

/** Results from the stores as the window gets them: { ok, ... } with a code and message on failure. */
function normalizeResult(r) {
  if (r && typeof r === 'object' && !Array.isArray(r)) {
    if (r.ok === false) {
      const out = { ok: false, code: typeof r.code === 'string' ? r.code : 'ERROR', message: typeof r.message === 'string' ? r.message : 'Something went wrong' };
      if (typeof r.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(r.id)) out.id = r.id; // 'EXISTS': the saved one
      return out;
    }
    return r.ok === true ? r : Object.assign({ ok: true }, r);
  }
  if (Array.isArray(r)) return { ok: true, items: r };
  if (r === true || r === undefined) return { ok: true };
  if (r === false || r === null) return { ok: false, code: 'NOT_FOUND', message: 'Not found' };
  return { ok: true, value: r };
}

/** The raw match the replay fixture gives for a match ID (test runs only). */
async function fixtureReplaySource(f, matchId) {
  const fn = f.replaySource || f.source || f.matchDetails;
  if (typeof fn === 'function') return (await fn(matchId)) || null;
  if (f.raw) return { raw: f.raw, selfId: f.selfId || null, names: f.names || new Map() };
  return null;
}

/** Match details with the server line: `server` is always there (null when unknown). */
function withServer(match) {
  if (!match || typeof match !== 'object') return match;
  return 'server' in match ? match : Object.assign({}, match, { server: null });
}

// ---------- Start with Windows (off by default; only the built app registers) ----------

// Started by Windows with "Start minimised" on: the window opens minimised to the taskbar.
const START_MINIMIZED = process.argv.includes('--minimized');

/** Tell Windows whether to start Scoutboard at sign-in. Development runs never register. */
function applyLoginItem() {
  const item = loginItemFor(settings.getStartup(), {
    packaged: app.isPackaged,
    // The portable build runs from a copy unpacked to Temp; Windows must start the .exe the user keeps.
    exePath: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath,
  });
  if (!item) return false;
  try {
    app.setLoginItemSettings(item);
    return true;
  } catch {
    return false;
  }
}

// ---------- Update check (off by default; one request per app start) ----------

let pkgInfo = {};
try {
  pkgInfo = require('../package.json');
} catch {
  pkgInfo = {};
}
const updateCheck = new UpdateCheck({ repo: repoFromPackage(pkgInfo), current: app.getVersion() });
// Test runs can show the update note without asking GitHub: SCOUTBOARD_FIXTURE_UPDATE=0.6.0
const FIXTURE_UPDATE = FIXTURES && /^\d+\.\d+\.\d+$/.test(process.env.SCOUTBOARD_FIXTURE_UPDATE || '') ? process.env.SCOUTBOARD_FIXTURE_UPDATE : null;
let foundUpdate = null; // { version, url } once a newer release is known

function sendUpdate() {
  if (foundUpdate && win && !win.isDestroyed() && !win.webContents.isLoading()) win.webContents.send('update', foundUpdate);
}

/** Ask GitHub once, if the setting is on and an update source is set. Never downloads anything. */
function maybeCheckUpdates() {
  if (!settings || !settings.getCheckUpdates()) return;
  if (FIXTURE_UPDATE) {
    if (!foundUpdate) {
      foundUpdate = { version: FIXTURE_UPDATE, url: `https://github.com/example/scoutboard/releases/tag/v${FIXTURE_UPDATE}` };
      setTimeout(sendUpdate, 1500);
    }
    return;
  }
  if (FIXTURES || !updateCheck.available || updateCheck.started) return;
  updateCheck.run().then((u) => {
    if (!u) return;
    foundUpdate = { version: u.version, url: u.url };
    sendUpdate();
  });
}

// ---------- Appear offline: the chat proxy and the tray icon that keeps it running ----------

const offlineLauncher = optional('./offline/launcher');
const offlineState = {
  ctl: null, // the running controller from src/offline, while VALORANT runs through Scoutboard
  active: false,
  mode: null, // what friends see right now (null until a launch)
  fixtureTimer: null,
  starting: false,
  hiddenToTray: false, // the window was closed while chat ran through Scoutboard
};
let tray = null;
let quitting = false;

/** What the window and the tray see: never ports, hosts, certificates or chat. */
function offlineStatus() {
  const mode = OFFLINE_MODES.includes(offlineState.mode) ? offlineState.mode : settings ? settings.getOfflineMode() : 'offline';
  return { active: offlineState.active, mode, available: FIXTURES || (!!offlineLauncher && process.platform === 'win32') };
}

function setOfflineActive(active, mode) {
  const before = JSON.stringify(offlineStatus());
  offlineState.active = !!active;
  if (OFFLINE_MODES.includes(mode)) offlineState.mode = mode;
  if (!offlineState.active) offlineState.ctl = null;
  if (offlineState.active) ensureTray();
  else dropTray();
  updateTray();
  const now = offlineStatus();
  if (JSON.stringify(now) !== before && win && !win.isDestroyed()) win.webContents.send('offline:status', now);
  // Closed to the tray earlier and the proxy is no longer needed: closing means quitting again.
  if (!offlineState.active && offlineState.hiddenToTray && !quitting) {
    offlineState.hiddenToTray = false;
    quitting = true;
    app.quit();
  }
}

/** Pick a status string out of whatever the controller reports. */
function readControllerStatus(s) {
  if (typeof s === 'string') return { active: !['stopped', 'off', 'closed', 'error', 'idle'].includes(s), mode: null };
  if (s && typeof s === 'object') {
    const active = typeof s.active === 'boolean' ? s.active : typeof s.running === 'boolean' ? s.running : null;
    return { active, mode: OFFLINE_MODES.includes(s.mode) ? s.mode : null };
  }
  return { active: null, mode: null };
}

/** The tray icon: a small pink disc drawn here, so nothing outside src/ is needed. */
function trayImage() {
  const size = 32;
  const buf = Buffer.alloc(size * size * 4);
  const c = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c);
      const i = (y * size + x) * 4;
      const edge = Math.max(0, Math.min(1, 15.5 - d)); // soft outer edge
      const ring = d > 6 && d < 9.5 ? 1 : 0; // a white ring: "you, hidden"
      const [r, g, b] = ring ? [255, 255, 255] : [0xe8, 0x3e, 0x8c];
      buf[i] = b; // BGRA
      buf[i + 1] = g;
      buf[i + 2] = r;
      buf[i + 3] = Math.round(255 * edge);
    }
  }
  try {
    return nativeImage.createFromBitmap(buf, { width: size, height: size, scaleFactor: 2 });
  } catch {
    return nativeImage.createEmpty();
  }
}

const MODE_LABEL = { online: 'Showing online', offline: 'Appearing offline', mobile: 'Appearing on mobile' };

function showWindow() {
  if (!win || win.isDestroyed()) {
    createWindow();
    return;
  }
  if (win.isMinimized()) win.restore();
  offlineState.hiddenToTray = false;
  win.show();
  win.focus();
}

/** Quit from the tray: chat goes through Scoutboard, so this asks first. */
async function quitFromTray() {
  if (offlineState.active) {
    const opts = {
      type: 'warning',
      buttons: ['Quit', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
      title: 'Quit Scoutboard?',
      message: 'Quit Scoutboard?',
      detail: 'VALORANT chat goes through Scoutboard while you appear offline. If you quit, chat disconnects: friends, party invites and messages stop working until you restart the Riot Client.',
    };
    let r;
    try {
      r = win && !win.isDestroyed() && win.isVisible() ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
    } catch {
      return;
    }
    if (!r || r.response !== 0) return;
  }
  quitting = true;
  app.quit();
}

function trayMenu() {
  const st = offlineStatus();
  return Menu.buildFromTemplate([
    { label: st.active ? MODE_LABEL[st.mode] || 'Appear offline' : 'Appear offline is off', enabled: false },
    { type: 'separator' },
    ...OFFLINE_MODES.map((m) => ({
      label: m === 'online' ? 'Online' : m === 'offline' ? 'Offline' : 'Mobile',
      type: 'radio',
      checked: st.mode === m,
      enabled: st.active,
      click: () => switchOfflineMode(m),
    })),
    { type: 'separator' },
    { label: 'Show Scoutboard', click: showWindow },
    { label: 'Quit Scoutboard…', click: () => quitFromTray() },
  ]);
}

function ensureTray() {
  if (tray) return;
  try {
    tray = new Tray(trayImage());
    tray.on('click', showWindow);
    tray.on('double-click', showWindow);
    updateTray();
  } catch {
    tray = null; // no tray on this desktop: closing the window then quits as usual (see 'close')
  }
}

function updateTray() {
  if (!tray) return;
  try {
    const st = offlineStatus();
    tray.setToolTip(`Scoutboard · ${MODE_LABEL[st.mode] || 'Appear offline'}`);
    tray.setContextMenu(trayMenu());
  } catch {
    /* the tray is a convenience */
  }
}

function dropTray() {
  if (!tray) return;
  try {
    tray.destroy();
  } catch {
    /* already gone */
  }
  tray = null;
}

/** Change what friends see. Saved as the choice for next time; the running proxy re-sends your presence. */
async function switchOfflineMode(mode) {
  if (!OFFLINE_MODES.includes(mode)) return { ok: false, code: 'BAD_INPUT', message: 'Pick Online, Offline or Mobile.' };
  settings.setOfflineMode(mode);
  const ctl = offlineState.ctl;
  if (offlineState.active && ctl && !FIXTURES) {
    try {
      const fn = ctl.setMode || ctl.mode;
      if (typeof fn === 'function') await fn.call(ctl, mode);
    } catch {
      return Object.assign({ ok: false, code: 'ERROR', message: 'Couldn’t switch right now. Try again in a moment.' }, offlineStatus());
    }
  }
  if (offlineState.active || offlineState.mode) setOfflineActive(offlineState.active, mode);
  else if (win && !win.isDestroyed()) win.webContents.send('offline:status', offlineStatus());
  updateTray();
  return Object.assign({ ok: true }, offlineStatus());
}

/** Start the Riot Client through Scoutboard's chat proxy (src/offline), so friends see `mode`. */
async function launchOffline(mode) {
  const unavailable = { ok: false, code: 'UNAVAILABLE', message: 'Appear offline is not available in this version.' };
  if (!offlineLauncher || typeof offlineLauncher.launch !== 'function') return unavailable;
  if (offlineState.starting) return { ok: false, code: 'BUSY', message: 'VALORANT is already starting.' };
  offlineState.starting = true;
  try {
    const ctl = await offlineLauncher.launch({ mode });
    if (!ctl || ctl.ok === false || typeof ctl.on !== 'function') {
      return {
        ok: false,
        code: ctl && typeof ctl.code === 'string' ? ctl.code : 'ERROR',
        message: ctl && typeof ctl.message === 'string' ? ctl.message : 'Couldn’t start VALORANT through Scoutboard. Try again, or start it the normal way.',
      };
    }
    offlineState.ctl = ctl;
    const ended = () => {
      if (offlineState.ctl !== ctl) return;
      setOfflineActive(false);
    };
    // Only "running or not" and the mode are read from the controller: never hosts, ports or chat.
    ctl.on('status', (st) => {
      if (offlineState.ctl !== ctl) return;
      const r = readControllerStatus(st);
      if (r.active === false) ended();
      else setOfflineActive(true, r.mode || undefined);
    });
    ctl.on('exit', ended);
    ctl.on('error', () => {});
    setOfflineActive(true, mode);
    return Object.assign({ ok: true }, offlineStatus(), { status: offlineStatus() });
  } catch {
    return { ok: false, code: 'ERROR', message: 'Couldn’t start VALORANT through Scoutboard. Try again, or start it the normal way.' };
  } finally {
    offlineState.starting = false;
  }
}

async function stopOffline() {
  const ctl = offlineState.ctl;
  offlineState.ctl = null;
  if (offlineState.fixtureTimer) clearTimeout(offlineState.fixtureTimer);
  if (ctl && typeof ctl.stop === 'function') {
    try {
      await ctl.stop();
    } catch {
      /* closing anyway */
    }
  }
}

// ---------- Friends (read-only). Account IDs stay here; the window gets opaque refs. ----------

const friendIds = new Map(); // ref -> account ID (main process only)
const friendsState = { on: false, timer: null, last: null, lastAt: 0, reading: null };
const FRIENDS_EVERY_MS = 15000;

/** Whether the window can be seen at all (polling stops while it is hidden or minimised). */
function windowVisible() {
  return !!(win && !win.isDestroyed() && win.isVisible() && !win.isMinimized());
}

function stopFriendsTimer() {
  if (friendsState.timer) clearInterval(friendsState.timer);
  friendsState.timer = null;
}

/** Poll every 15 s while the Friends page is open and the window can be seen, nothing otherwise. */
function syncFriendsTimer() {
  if (!friendsState.on || !windowVisible()) {
    stopFriendsTimer();
    return;
  }
  if (friendsState.timer) return;
  friendsState.timer = setInterval(() => pushFriends(), FRIENDS_EVERY_MS);
}

let readFriendsImpl = async () => ({ ok: false, code: 'UNAVAILABLE', message: 'Friends are not available in this version.' });

/** One read of the friends list (shared by callers that ask at the same moment). */
function readFriends() {
  if (friendsState.reading) return friendsState.reading;
  friendsState.reading = (async () => {
    try {
      const r = await readFriendsImpl();
      friendsState.last = r;
      friendsState.lastAt = Date.now();
      return r;
    } catch (err) {
      return { ok: false, code: (err && err.code) || 'ERROR', message: 'Could not read your friends list.' };
    } finally {
      friendsState.reading = null;
    }
  })();
  return friendsState.reading;
}

async function pushFriends() {
  if (!friendsState.on || !windowVisible()) {
    syncFriendsTimer();
    return;
  }
  const r = await readFriends();
  if (friendsState.on && win && !win.isDestroyed()) win.webContents.send('friends', r);
}

// ---------- Auto-pause and Range in queue: both off unless switched on, both stop with their tab ----------

const autopauseMod = optional('./autopause');
const pauseState = { phase: null, account: null, paused: [], last: null, apps: [], busy: false };

/** Why Auto-pause can't work here, or null when it can. */
function autoPauseBlock() {
  if (!autopauseMod || typeof autopauseMod.listSessions !== 'function' || typeof autopauseMod.pauseSessions !== 'function') return 'Auto-pause is not available in this version.';
  let supported = process.platform === 'win32';
  let why = null;
  try {
    if (typeof autopauseMod.isSupported === 'function') supported = !!autopauseMod.isSupported();
    if (!supported && typeof autopauseMod.supportReason === 'function') why = autopauseMod.supportReason();
  } catch {
    supported = false;
  }
  return supported ? null : typeof why === 'string' && why ? why : 'Auto-pause uses Windows’ media controls, so it works on Windows 10 and 11 only.';
}

/** Media apps Windows knows about right now: [{ id, name, playing, alwaysSkipped }]. Discord is always left alone. */
async function readMediaApps() {
  const list = await autopauseMod.listSessions();
  const seen = new Set();
  const apps = [];
  for (const x of Array.isArray(list) ? list : []) {
    if (!x || typeof x !== 'object') continue;
    const id = typeof x.key === 'string' ? x.key.trim().slice(0, 200) : typeof x.id === 'string' ? x.id.trim().slice(0, 200) : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = typeof x.name === 'string' && x.name.trim() ? x.name.trim().slice(0, 80) : id.slice(0, 80);
    apps.push({ id, name, playing: x.playing === true, alwaysSkipped: alwaysSkippedApp(id, name) });
    if (apps.length >= 30) break;
  }
  pauseState.apps = apps;
  return apps;
}

function autoPauseView() {
  const reason = autoPauseBlock();
  const out = { ok: true, available: !reason, settings: settings.getAutoPause(), apps: reason ? [] : pauseState.apps.slice() };
  if (reason) out.reason = reason;
  if (pauseState.last) out.last = Object.assign({}, pauseState.last, { paused: pauseState.last.paused.slice() });
  return out;
}

function sendAutoPause() {
  if (win && !win.isDestroyed()) win.webContents.send('autopause', autoPauseView());
}

/** Pause what is playing (never Discord, never an app on your skip list), or resume what was paused here. */
async function autoPauseAct(step) {
  if (pauseState.busy || autoPauseBlock()) return;
  const cfg = settings.getAutoPause();
  pauseState.busy = true;
  try {
    if (step === 'pause') {
      const apps = await readMediaApps();
      const targets = apps.filter((a) => a.playing && !a.alwaysSkipped && !cfg.skip.includes(a.id));
      if (!targets.length) return;
      const r = await autopauseMod.pauseSessions(targets.map((a) => a.id));
      const done = r && Array.isArray(r.paused) ? targets.filter((a) => r.paused.includes(a.id)) : targets;
      pauseState.paused = done.map((a) => a.id);
      pauseState.last = { at: Date.now(), paused: done.map((a) => a.name), resumed: false };
      for (const a of pauseState.apps) if (pauseState.paused.includes(a.id)) a.playing = false;
    } else if (step === 'resume') {
      const keys = pauseState.paused;
      pauseState.paused = [];
      if (!cfg.resume || !keys.length || typeof autopauseMod.resumeSessions !== 'function') return;
      await autopauseMod.resumeSessions(keys);
      if (pauseState.last) pauseState.last.resumed = true;
    }
    sendAutoPause();
  } catch {
    /* music keeps playing: nothing else is affected */
  } finally {
    pauseState.busy = false;
  }
}

// Range in queue: only through a request of the Riot Client's own (never keys or clicks in the game).
const RANGE_NO_REQUEST = 'VALORANT has no way for apps to enter The Range for you. Use the in-game Range button while you queue.';
const rangeState = { state: 'off', lastAt: null, message: null, queueing: false, busy: false };

/** The Riot Client's own request for The Range while queueing, when src/riot has one. */
function rangeRequest() {
  for (const owner of [service, riot]) {
    if (owner && typeof owner.enterRangeWhileQueued === 'function') return () => owner.enterRangeWhileQueued();
  }
  return null;
}

function rangeView() {
  const available = !!rangeRequest();
  const on = available && settings.getRangeQueue().enabled && tabOn('rangequeue');
  const out = { ok: true, available, enabled: on, state: !available ? 'unavailable' : !on ? 'off' : rangeState.state === 'off' ? 'waiting' : rangeState.state };
  if (!available) out.reason = RANGE_NO_REQUEST;
  if (rangeState.lastAt) out.lastAt = rangeState.lastAt;
  if (on && rangeState.message) out.message = rangeState.message;
  return out;
}

function sendRange() {
  if (win && !win.isDestroyed()) win.webContents.send('rangequeue', rangeView());
}

/** Whether the snapshot says you are waiting in a matchmaking queue. */
function inQueue(snap) {
  const live = snap && snap.live;
  if (!snap || snap.status !== 'connected' || !live || live.phase !== 'menus') return false;
  return live.queueing === true || live.inQueue === true || (live.queue && typeof live.queue === 'object' && live.queue.active === true);
}

async function rangeStep(snap) {
  const request = rangeRequest();
  if (!request || !settings.getRangeQueue().enabled || !tabOn('rangequeue')) {
    rangeState.queueing = false;
    rangeState.state = 'off';
    return;
  }
  const queueing = inQueue(snap);
  const was = rangeState.queueing;
  rangeState.queueing = queueing;
  if (!queueing) {
    if (rangeState.state !== 'waiting') {
      rangeState.state = 'waiting';
      rangeState.message = null;
      sendRange();
    }
    return;
  }
  if (was || rangeState.busy) return; // one request per queue
  rangeState.busy = true;
  rangeState.state = 'entering';
  sendRange();
  try {
    const r = await request();
    if (r && r.ok === false) throw Object.assign(new Error('refused'), { shown: typeof r.message === 'string' ? r.message : null });
    rangeState.state = 'in-range';
    rangeState.lastAt = Date.now();
    rangeState.message = null;
  } catch (err) {
    rangeState.state = 'error';
    rangeState.message = (err && err.shown) || 'VALORANT didn’t accept the request. Enter The Range from the game instead.';
  } finally {
    rangeState.busy = false;
    sendRange();
  }
}

/** Follows the match phase from real snapshots: Auto-pause on a found or loading match, Range in queue while queueing. */
function watchPhase(snap) {
  if (FIXTURES || !settings) return;
  const phase = snap && snap.status === 'connected' && snap.live && typeof snap.live.phase === 'string' ? snap.live.phase : null;
  const prev = pauseState.phase;
  pauseState.phase = phase;
  if (phase && prev && tabOn('autopause')) {
    const cfg = settings.getAutoPause();
    const step = autoPauseStep(prev, phase, cfg.when);
    if (step === 'pause' && cfg.enabled) autoPauseAct('pause');
    else if (step === 'resume') autoPauseAct('resume');
  }
  rangeStep(snap).catch(() => {});
}

/** Reads the Service does only for a tab are swapped for no-ops while that tab is off. */
function applyServiceTabs() {
  if (!service || FIXTURES) return;
  const tabs = settings.getTabs();
  if (typeof service.setTabs === 'function') {
    try {
      service.setTabs(tabs);
      return;
    } catch {
      /* fall through to the switches below */
    }
  }
  const gate = (method, on, clear, stamp) => {
    if (typeof Service.prototype[method] !== 'function') return;
    const off = Object.prototype.hasOwnProperty.call(service, method);
    if (!on && !off) {
      service[method] = async () => {
        service[clear] = null;
        service[stamp] = Date.now();
      };
      service[clear] = null;
    } else if (on && off) {
      delete service[method];
      service[stamp] = 0;
    }
  };
  gate('loadStore', tabs.store, 'store', 'storeAt'); // Store: the storefront read
  gate('loadMatches', tabs.matches, 'matches', 'matchesAt'); // Ranked history: the rating-changes read
}

/** A change in Settings → Tabs: whatever a turned-off tab was doing stops now. */
function applyTabs() {
  const tabs = settings.getTabs();
  friendsState.last = null; // an answer from before the change is not reused
  if (!tabs.friends) {
    friendsState.on = false;
    stopFriendsTimer();
  }
  if (!tabs.sync) offerState.offer = null;
  else if (!FIXTURES) refreshOffer();
  if (!tabs.autopause) pauseState.paused = [];
  if (!tabs.rangequeue) {
    rangeState.state = 'off';
    rangeState.queueing = false;
  }
  applyServiceTabs();
  if (service && !FIXTURES && typeof service.soon === 'function') service.soon();
  push(true);
}

function createWindow({ minimized = false } = {}) {
  const theme = themeResolved();
  lastTheme = theme;
  win = new BrowserWindow({
    // Started by Windows with "Start minimised": shown minimised once the page is ready.
    show: !minimized,
    width: 1200,
    height: 800,
    minWidth: 1120,
    minHeight: 600,
    // The same colour as the page, so there is no white flash in the dark theme.
    backgroundColor: BG[theme],
    autoHideMenuBar: true,
    title: 'Scoutboard',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // The theme is known before the first paint; the fixture switch exists only in test runs.
      additionalArguments: ['--sb-theme=' + theme, ...(FIXTURES ? ['--sb-fixtures'] : [])],
      // Light: nothing the page doesn't use, and timers slow down while the window is in the background.
      spellcheck: false,
      backgroundThrottling: true,
      webgl: false,
      enableWebSQL: false,
      plugins: false,
      devTools: !app.isPackaged,
    },
  });
  // While developing (never in the built app) F12 opens the developer tools; there is no menu for it.
  if (!app.isPackaged) {
    win.webContents.on('before-input-event', (_e, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools();
    });
  }
  // The window only ever shows its own bundled page.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  // A reloaded page starts empty, so the next snapshot is always sent.
  win.webContents.on('did-start-loading', () => {
    lastSent = null;
  });
  // An update found before the page was listening is sent once it is.
  win.webContents.on('did-finish-load', () => sendUpdate());
  if (minimized) {
    const w = win;
    let shown = false;
    const showMin = () => {
      if (shown || w.isDestroyed()) return;
      shown = true;
      w.minimize();
    };
    w.once('ready-to-show', showMin);
    setTimeout(showMin, 5000);
  }
  // While VALORANT chat runs through Scoutboard, closing the window hides it to the tray.
  win.on('close', (e) => {
    if (offlineState.active && !quitting && tray) {
      e.preventDefault();
      offlineState.hiddenToTray = true;
      win.hide();
    }
  });
  // Friends are only read while their page can be seen.
  for (const ev of ['hide', 'minimize', 'show', 'restore']) {
    win.on(ev, () => {
      syncFriendsTimer();
      if ((ev === 'show' || ev === 'restore') && friendsState.on) pushFriends();
    });
  }
  win.on('closed', () => {
    win = null;
    lastSent = null;
    friendsState.on = false;
    stopFriendsTimer();
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) showWindow();
  });

  app.whenReady().then(() => {
    const userData = app.getPath('userData');
    assets = new Assets({ cacheFile: path.join(userData, 'assets-cache.json') });
    settings = new Settings(path.join(userData, 'settings.json'));
    const client = new RiotClient({
      getClientVersion: async () => {
        await assets.load();
        return assets.version;
      },
      // With the game closed, the Riot Client alone is enough once the region is known.
      getSavedRegion: () => settings.getRegion(),
      onRegion: (region) => {
        settings.setRegion(region);
      },
    });
    riot = client;
    const history = new History({ file: path.join(userData, 'players-met.json') });
    const browser = new MatchBrowser({ client, assets, history });
    // Friends are named by a keyed hash of their account ID: the same ref after a restart, never the ID.
    const salt = settings.friendSalt();
    service = new Service({ client, assets, history, matchBrowser: browser, friendRef: (id) => friendRef(salt, id) });
    // "Signed in right now" means the app is connected at this moment, not just that it once was.
    accounts = new Accounts({
      file: path.join(userData, 'accounts.json'),
      safeStorage,
      getCurrentId: () => (!FIXTURES && service.snapshot && service.snapshot.status === 'connected' ? client.puuid : null),
      // A typed account whose Riot ID is a player you have met can show that player's matches.
      findPlayerId: (name, tag) => (typeof history.findByCurrentName === 'function' ? history.findByCurrentName(name, tag) : null),
    });
    dodgeLog = new DodgeLog({ file: path.join(userData, 'dodge-log.json') });

    const syncMod = optional('./settings-sync');
    if (syncMod && typeof syncMod.SettingsSync === 'function') {
      try {
        // Whether VALORANT itself is open is asked of the Riot Client by SettingsSync.
        sync = new syncMod.SettingsSync({ dir: path.join(userData, 'settings-profiles'), client, now: Date.now });
      } catch {
        sync = null;
      }
    }

    service.on('update', () => {
      if (!FIXTURES) push();
    });
    // Dodge log: agent select ended without the match starting, and rating reads to settle it.
    service.on('agentSelectEnded', (ev) => {
      try {
        if (!tabOn('dodgelog')) return;
        const e = ev && typeof ev === 'object' ? ev : {};
        const snap = service.snapshot;
        const rank = snap && snap.account && snap.account.rank;
        dodgeLog.record({
          how: e.byButton === true ? 'button' : 'agent-select-ended',
          at: e.at,
          map: e.map,
          mode: e.mode,
          queue: e.queue,
          rrBefore: Number.isInteger(e.rrBefore) ? e.rrBefore : rank ? rank.rr : null,
          tierBefore: Number.isInteger(e.tierBefore) ? e.tierBefore : rank ? rank.tier : null,
          account: accountLabel(snap),
        });
        sessionState.penaltiesStale = true;
      } catch {
        /* the log is a convenience */
      }
    });
    service.on('rankRead', (ev) => {
      try {
        if (ev && typeof ev === 'object' && tabOn('dodgelog')) dodgeLog.settle(ev.rr, ev.tier, ev.at);
      } catch {
        /* the same */
      }
    });
    // Rank icons arrive with the other assets; resend once they are in.
    assets.load().then(() => push(true));

    ipcMain.handle('snapshot:get', () => {
      const snap = current();
      // First load of the window: an alert already present still brings it forward.
      setImmediate(() => onSnapshot(snap));
      return snap;
    });
    ipcMain.handle('refresh', async (_e, what) => {
      if (FIXTURES) return current();
      const allowed = ['store', 'matches', 'all'];
      await service.refresh(allowed.includes(what) ? what : 'all');
      return current();
    });
    ipcMain.handle('search', (_e, q) => {
      const query = typeof q === 'string' ? q.slice(0, 40) : '';
      if (FIXTURES) {
        const sample = fixture('sample');
        return sample ? sample.search(query) : { results: [], total: 0 };
      }
      return { results: service.search(query), total: history.count };
    });
    // Past matches: your list (page by page) and one match's scoreboard.
    const failed = (err) => ({
      ok: false,
      code: (err && err.code) || 'ERROR',
      message: (err && err.message) || String(err),
    });
    const noFixture = { ok: false, code: 'NOT_FOUND', message: 'No matches' };
    const validPage = (page) => Number.isInteger(page) && page >= 0 && page <= 200;
    const validMatchId = (id) => typeof id === 'string' && /^[0-9a-zA-Z-]{1,64}$/.test(id);
    const fixtureList = async (page) => {
      const sample = fixture('sample');
      if (!sample || typeof sample.matchList !== 'function') return noFixture;
      const r = (await sample.matchList(page)) || {};
      return { ok: true, items: r.items || [], hasMore: !!r.hasMore };
    };
    const fixtureMatch = async (id) => {
      const sample = fixture('sample');
      if (!sample || typeof sample.matchDetail !== 'function') return noFixture;
      // sample.matchDetail already answers { ok, match } or { ok: false, ... }
      const r = await sample.matchDetail(id);
      if (r && r.ok && r.match) return { ok: true, match: withServer(r.match) };
      return { ok: false, code: 'NOT_FOUND', message: 'Match not found' };
    };
    // Your newest matches, kept for the Dodge log (remakes, "in your last 10 games"). Main process only.
    const recentGames = { at: 0, items: null, loading: null, account: null };
    const noteRecentGames = (items) => {
      if (!Array.isArray(items) || !tabOn('dodgelog')) return;
      recentGames.at = Date.now();
      recentGames.account = accountLabel(service.snapshot);
      recentGames.items = items.map((m) => ({ at: m && m.at, remake: !!(m && m.remake === true) }));
      try {
        dodgeLog.noteMatches(items, recentGames.account);
      } catch {
        /* the log is a convenience */
      }
    };
    ipcMain.handle('matches', async (_e, page) => {
      if (!validPage(page)) return { ok: false, code: 'BAD_INPUT', message: 'Invalid page' };
      try {
        if (FIXTURES) return await fixtureList(page);
        const r = await browser.list(page);
        if (page === 0) noteRecentGames(r.items);
        return { ok: true, items: r.items, hasMore: !!r.hasMore };
      } catch (err) {
        return failed(err);
      }
    });
    ipcMain.handle('match', async (_e, id) => {
      if (!validMatchId(id)) return { ok: false, code: 'BAD_INPUT', message: 'Invalid match ID' };
      try {
        if (FIXTURES) return await fixtureMatch(id);
        return { ok: true, match: withServer(await browser.detail(id)) };
      } catch (err) {
        return failed(err);
      }
    });
    // Copy a Riot ID / open a tracker.gg profile. The player is named by an opaque ref (a friend
    // or a player you have met) or by the Name#TAG the window already shows; a hidden player has
    // neither, so one can never be copied or opened.
    const visibleIn = (node, ref, depth = 0) => {
      if (!node || typeof node !== 'object' || depth > 6) return null;
      if (Array.isArray(node)) {
        for (const x of node.slice(0, 200)) {
          const r = visibleIn(x, ref, depth + 1);
          if (r) return r;
        }
        return null;
      }
      if (node.ref === ref && typeof node.name === 'string') return node;
      for (const v of Object.values(node)) {
        const r = v && typeof v === 'object' ? visibleIn(v, ref, depth + 1) : null;
        if (r) return r;
      }
      return null;
    };
    const playerFor = async (arg) => {
      const a = typeof arg === 'string' ? (arg.includes('#') ? splitRiotId(arg) || {} : { ref: arg }) : arg && typeof arg === 'object' ? arg : {};
      const ref = [a.ref, a.playerRef].find((r) => typeof r === 'string' && /^[a-z0-9-]{1,40}$/.test(r)) || null;
      if (a.hidden === true) return null;
      if (ref) {
        const live = visibleIn(current().live, ref);
        if (live) return live.hidden === true ? null : live;
        const fr = friendsState.last && friendsState.last.ok && Array.isArray(friendsState.last.friends) ? friendsState.last.friends.find((f) => f && (f.ref === ref || f.playerRef === ref)) : null;
        if (fr) return fr;
        try {
          if (FIXTURES) {
            const f = fixture('sample-friends');
            const row = f && typeof f.list === 'function' ? (f.list().friends || []).find((x) => x.ref === ref || x.playerRef === ref) : null;
            if (row) return row;
            const sp = fixture('sample-search');
            const prof = sp && typeof sp.profile === 'function' ? await sp.profile(ref) : null;
            if (prof) return prof;
          } else {
            const d = history.details(ref);
            if (d) return d;
          }
        } catch {
          /* unknown ref */
        }
      }
      return typeof a.name === 'string' && typeof a.tag === 'string' ? a : null;
    };
    const noPlayer = { ok: false, code: 'NOT_FOUND', message: 'That player’s Riot ID isn’t known.' };
    ipcMain.handle('player:copyId', async (_e, arg) => {
      const pl = await playerFor(arg);
      const text = pl ? riotIdText(pl.name, pl.tag) : null;
      if (!text) return noPlayer;
      clipboard.writeText(text);
      return { ok: true };
    });
    ipcMain.handle('player:tracker', async (_e, arg) => {
      const pl = await playerFor(arg);
      const url = pl ? trackerUrl(pl.name, pl.tag) : null;
      if (!url || !/^https:\/\/tracker\.gg\/valorant\/profile\/riot\/[^/?#]+\/overview$/.test(url)) return noPlayer;
      if (FIXTURES) return { ok: true, opened: false, url }; // test runs never open a browser
      shell.openExternal(url);
      return { ok: true };
    });
    const settingsView = () => ({
      playersMet: history.count,
      alerts: settings.getAlerts(),
      tabInOnMatch: settings.getTabIn(),
      dodgeButton: settings.getDodge(),
      region: settings.getRegion(),
      theme: settings.getTheme(),
      themeResolved: themeResolved(),
      // discord.appId is your own ID ('' = the one built into Scoutboard, if there is one).
      discord: settings.getDiscord(),
      discordStatus: discord.status,
      discordBuiltIn: !!builtInDiscordId(),
      // Settings → Tabs: every tab that can be turned off.
      tabs: settings.getTabs(),
      // Start with Windows: only the built app can register.
      startup: Object.assign(settings.getStartup(), { available: app.isPackaged }),
      startWithWindows: settings.getStartup().startWithWindows,
      startMinimized: settings.getStartup().startMinimized,
      updateRepo: updateCheck.available ? repoFromPackage(pkgInfo) : FIXTURE_UPDATE ? 'example/scoutboard' : '',
      // Update check: off by default; disabled while no update source is set up.
      checkUpdates: settings.getCheckUpdates(),
      updates: { checkUpdates: settings.getCheckUpdates(), available: updateCheck.available || !!FIXTURE_UPDATE, version: app.getVersion() },
      version: app.getVersion(),
      // Appear offline: the mode for the next launch and whether it is running now.
      offlineMode: settings.getOfflineMode(),
      offline: offlineStatus(),
    });
    ipcMain.handle('settings:get', () => settingsView());
    // Bring Scoutboard to the front when a match is found (off unless switched on).
    ipcMain.handle('settings:tabIn', (_e, on) => {
      if (typeof on === 'boolean') settings.setTabIn(on);
      return settingsView();
    });
    ipcMain.handle('settings:dodge', (_e, on) => {
      if (typeof on === 'boolean') settings.setDodge(on);
      return settingsView();
    });
    // Light, dark or match Windows.
    ipcMain.handle('settings:theme', (_e, t) => {
      if (THEMES.includes(t)) {
        settings.setTheme(t);
        applyTheme();
      }
      return settingsView();
    });
    // Discord status (off by default). Turning it off stops the connection completely.
    ipcMain.handle('settings:discord', (_e, obj) => {
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        settings.setDiscord(obj);
        applyDiscord();
      }
      return settingsView();
    });
    ipcMain.handle('discord:test', () => testDiscord());
    // Settings → Tabs: a tab that is turned off stops whatever it was doing in the background.
    ipcMain.handle('settings:tabs', (_e, patch) => {
      if (patch && typeof patch === 'object' && !Array.isArray(patch)) {
        const before = JSON.stringify(settings.getTabs());
        settings.setTabs(patch);
        if (JSON.stringify(settings.getTabs()) !== before) applyTabs();
      }
      return settingsView();
    });

    // ---------- Range in queue and Auto-pause ----------
    const tabOff = { ok: false, code: 'TAB_OFF', message: 'This tab is turned off in Settings.' };
    const v4call = (name, args, fallback) => {
      const f = fixture('sample-v4');
      return f && typeof f[name] === 'function' ? f[name](...args) : fallback;
    };
    const fixturePause = () => ({ ok: true, available: false, reason: 'Auto-pause is not available in this test run.', settings: settings.getAutoPause(), apps: [] });
    // No request exists for this, so test runs say the same as the real app: not available.
    ipcMain.handle('rangequeue:status', () => rangeView());
    ipcMain.handle('rangequeue:set', (_e, on) => {
      if (typeof on === 'boolean' && rangeRequest()) {
        settings.setRangeQueue(on);
        rangeState.state = on ? 'waiting' : 'off';
        rangeState.queueing = false;
        rangeState.message = null;
        if (on) rangeStep(service.snapshot).catch(() => {});
      }
      return rangeView();
    });
    ipcMain.handle('autopause:status', async () => {
      if (FIXTURES) return v4call('autoPauseStatus', [], fixturePause());
      if (!tabOn('autopause')) return tabOff;
      if (!autoPauseBlock() && !pauseState.apps.length) await readMediaApps().catch(() => {});
      return autoPauseView();
    });
    ipcMain.handle('autopause:set', async (_e, partial) => {
      const ok = partial && typeof partial === 'object' && !Array.isArray(partial);
      if (FIXTURES) return v4call('setAutoPause', [ok ? partial : {}], fixturePause());
      if (ok) settings.setAutoPause(partial);
      return autoPauseView();
    });
    // "Look again": which media apps Windows knows about right now.
    ipcMain.handle('autopause:apps', async () => {
      if (FIXTURES) return v4call('autoPauseApps', [], v4call('autoPauseStatus', [], fixturePause()));
      if (!tabOn('autopause')) return tabOff;
      if (!autoPauseBlock()) await readMediaApps().catch(() => {});
      return autoPauseView();
    });

    // Dodge: leave agent select. Only when the setting is on, and the window only
    // asks after the button has been held down. The usual dodge penalty applies.
    let lastDodge = 0;
    ipcMain.handle('live:dodge', async () => {
      if (!settings.getDodge()) return { ok: false, code: 'OFF', message: 'The Dodge button is turned off in Settings.' };
      const now = Date.now();
      if (now - lastDodge < 3000) return { ok: false, code: 'BUSY', message: 'Already leaving agent select.' };
      lastDodge = now;
      if (FIXTURES) {
        if (fixtureState.phase !== 'pregame') return { ok: false, code: 'NOT_IN_AGENT_SELECT', message: 'You are not in agent select.' };
        fixtureState.phase = 'menus';
        setTimeout(() => push(true), 300);
        return { ok: true };
      }
      // What the log needs, read before the match is forgotten.
      const before = service.snapshot || {};
      const live = before.live || {};
      const rank = before.account && before.account.rank;
      const queue = service.matchQueue || null;
      try {
        await service.dodge();
        // Usually already logged from the Service's own report; the log keeps one entry per dodge.
        try {
          if (tabOn('dodgelog')) dodgeLog.record({
            how: 'button',
            at: Date.now(),
            map: live.map,
            mode: live.mode,
            queue,
            rrBefore: rank ? rank.rr : null,
            tierBefore: rank ? rank.tier : null,
            account: accountLabel(before),
          });
          sessionState.penaltiesStale = true;
        } catch {
          /* the dodge itself worked */
        }
        return { ok: true };
      } catch (err) {
        const code = (err && err.code) || 'ERROR';
        const messages = {
          NOT_IN_AGENT_SELECT: 'You are not in agent select any more.',
          NO_GAME: 'VALORANT is not running.',
          NETWORK: 'Could not reach Riot. Nothing changed.',
          BUSY: 'Already leaving agent select.',
        };
        return { ok: false, code, message: messages[code] || 'Riot did not accept the dodge. Close the game to leave instead.' };
      }
    });
    ipcMain.handle('settings:alerts', (_e, arg) => {
      const next = {};
      if (arg && typeof arg === 'object') {
        if (typeof arg.enabled === 'boolean') next.enabled = arg.enabled;
        if (typeof arg.popup === 'boolean') next.popup = arg.popup;
      }
      settings.setAlerts(next);
      return settingsView();
    });

    // ---------- Dodge log ----------
    /** Matchmaking queue delays only: [{ queue: 'all'|'competitive', endsAt, text }], or undefined when unreadable. */
    const readQueueDelays = async (penalties) => {
      if (typeof service.queueDelays === 'function') {
        try {
          const r = await service.queueDelays();
          const list = Array.isArray(r) ? r : r && Array.isArray(r.queueDelays) ? r.queueDelays : r && Array.isArray(r.delays) ? r.delays : null;
          if (list) return queueDelaysFrom(list.map((d) => Object.assign({ kind: 'queue' }, d))).map((d) => ({ queue: d.queue, endsAt: d.endsAt, text: d.text }));
        } catch {
          /* fall back to the penalties list */
        }
      }
      return penalties ? queueDelaysFrom(penalties).map((d) => ({ queue: d.queue, endsAt: d.endsAt, text: d.text })) : undefined;
    };
    /** Your newest 15 matches for "in your last 10 games" (read at most every 2 minutes; waits 4 s at most). */
    const loadRecentGames = async () => {
      const label = accountLabel(service.snapshot);
      if (recentGames.account !== label) recentGames.items = null;
      if (recentGames.items && Date.now() - recentGames.at < 2 * MIN) return;
      if (!recentGames.loading) {
        recentGames.loading = browser
          .list(0)
          .then((r) => noteRecentGames(r.items))
          .catch(() => {})
          .finally(() => {
            recentGames.loading = null;
          });
      }
      await Promise.race([recentGames.loading, new Promise((resolve) => setTimeout(resolve, 4000))]);
    };
    ipcMain.handle('dodgelog:get', async () => {
      if (FIXTURES) {
        const v4 = fixture('sample-v4');
        return v4 && typeof v4.dodgeLog === 'function' ? v4.dodgeLog() : { ok: true, items: [], penalties: [], queueDelays: [], last10: null, checkedAt: Date.now() };
      }
      const s = service.snapshot;
      const connected = !!(s && s.status === 'connected');
      const penalties = connected ? await readPenalties() : null;
      const queueDelays = connected ? await readQueueDelays(penalties) : undefined;
      if (connected && tabOn('dodgelog')) await loadRecentGames();
      // Dodges and remakes in your last 10 games: { games, dodges, remakes }, or null when your matches aren't known.
      const last10 = recentGames.items && recentGames.account === accountLabel(s) ? dodgeLog.lastGames(recentGames.items) : null;
      const out = { ok: true, items: dodgeLog.list(), penalties: penalties || [], queueDelays, last10, checkedAt: penalties || queueDelays ? Date.now() : null };
      // No projected next penalty: there is no recent, credible public description of the escalation.
      return out;
    });
    ipcMain.handle('dodgelog:clear', () => {
      if (FIXTURES) {
        const v4 = fixture('sample-v4');
        return v4 ? v4.clearDodgeLog() : { ok: true };
      }
      return dodgeLog.clear() ? { ok: true } : { ok: false, code: 'WRITE', message: 'Could not clear the dodge log' };
    });

    // ---------- Settings sync ----------
    const badInput = (message) => ({ ok: false, code: 'BAD_INPUT', message });
    const validProfileId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id);
    const validName = (n) => typeof n === 'string' && n.trim().length > 0 && n.length <= 60;
    const notSignedIn = { ok: false, code: 'NOT_SIGNED_IN', message: 'Open the Riot Client and sign in first.' };
    const noSync = { ok: false, code: 'UNAVAILABLE', message: 'Settings sync is not available in this version.' };
    /** A profile as the window may see it: no settings, no account fingerprint. */
    const publicProfile = (p, fp) => {
      if (!p || typeof p !== 'object') return null;
      const s = p.summary && typeof p.summary === 'object' ? p.summary : {};
      const num = (v) => (Number.isFinite(v) ? v : null);
      return {
        id: String(p.id || ''),
        name: typeof p.name === 'string' ? p.name : '',
        kind: p.kind === 'backup' ? 'backup' : 'saved',
        fromAccount: typeof p.fromAccount === 'string' ? p.fromAccount : null,
        fromThisAccount: p.fromThisAccount === true || !!(fp && p.fromFp && p.fromFp === fp),
        isDefault: p.isDefault === true,
        appliedHere: p.appliedHere === true,
        createdAt: num(p.createdAt),
        summary: {
          sensitivity: num(s.sensitivity),
          adsSensitivity: num(s.adsSensitivity),
          scopedSensitivity: num(s.scopedSensitivity),
          crosshairCode: typeof s.crosshairCode === 'string' ? s.crosshairCode.slice(0, 400) : null,
          keybindCount: num(s.keybindCount),
          settingCount: num(s.settingCount),
        },
      };
    };
    /** A result from SettingsSync with any profile in it made public. */
    const syncResult = (r, fp) => {
      if (!r || typeof r !== 'object') return { ok: false, code: 'ERROR', message: 'Something went wrong' };
      if (r.ok === false) return { ok: false, code: typeof r.code === 'string' ? r.code : 'ERROR', message: typeof r.message === 'string' ? r.message : 'Something went wrong' };
      const out = { ok: true };
      for (const k of ['backupId', 'defaultId']) if (k in r) out[k] = r[k] == null ? null : String(r[k]);
      if (typeof r.verified === 'boolean') out.verified = r.verified;
      if (r.profile) out.profile = publicProfile(r.profile, fp);
      return out;
    };
    /** Who is signed in, for settings sync: { label, fp } or null. */
    const signedIn = () => {
      const s = service.snapshot;
      const label = accountLabel(s);
      if (!s || s.status !== 'connected' || !label || !client.puuid) return null;
      return { label, fp: syncFp(client.puuid) };
    };
    const syncCall = async (fn) => {
      try {
        return await fn();
      } catch (err) {
        return failed(err);
      } finally {
        // The offer bar follows: gone after a copy, back after a new default.
        if (FIXTURES) push(true);
        else refreshOffer();
      }
    };
    const v4 = () => fixture('sample-v4');

    ipcMain.handle('sync:list', () =>
      syncCall(async () => {
        if (FIXTURES) return v4() ? v4().syncList() : noSync;
        if (!sync) return noSync;
        const who = signedIn();
        const fp = who ? who.fp : null;
        const list = await sync.list(fp);
        const defaultId = typeof sync.defaultId === 'function' ? sync.defaultId() : null;
        let st = { canApply: false, reason: 'Open the Riot Client and sign in to copy settings.' };
        if (who && typeof sync.status === 'function') st = (await sync.status()) || st;
        return {
          ok: true,
          // Saved settings only: the one hidden undo copy is never listed.
          profiles: (Array.isArray(list) ? list : []).map((p) => publicProfile(p, fp)).filter((p) => p && p.kind === 'saved'),
          defaultId,
          current: { account: who ? who.label : null, canApply: !!st.canApply, reason: st.canApply ? null : st.reason || null },
        };
      })
    );
    const withPush = (p) =>
      Promise.resolve(p).then((r) => {
        push(true);
        return r;
      });
    ipcMain.handle('sync:save', (_e, name) => {
      if (!validName(name)) return badInput('Give these settings a name');
      return syncCall(async () => {
        if (FIXTURES) return v4() ? v4().syncSave(name) : noSync;
        if (!sync) return noSync;
        const who = signedIn();
        if (!who) return notSignedIn;
        return syncResult(await sync.saveCurrent(name.trim(), who.label, who.fp), who.fp);
      });
    });
    ipcMain.handle('sync:apply', (_e, id) => {
      if (!validProfileId(id)) return badInput('Invalid saved settings');
      // the Copy settings bar follows: push a fresh snapshot afterwards
      return withPush(syncCall(async () => {
        if (FIXTURES) return v4() ? v4().syncApply(id) : noSync;
        if (!sync) return noSync;
        const who = signedIn();
        if (!who) return notSignedIn;
        return syncResult(await sync.apply(id, who.label, who.fp), who.fp);
      }));
    });
    ipcMain.handle('sync:undo', (_e, backupId) => {
      if (!validProfileId(backupId)) return badInput('Invalid backup');
      // the Copy settings bar follows: push a fresh snapshot afterwards
      return withPush(syncCall(async () => {
        if (FIXTURES) return v4() ? v4().syncUndo(backupId) : noSync;
        if (!sync) return noSync;
        const who = signedIn();
        if (!who) return notSignedIn;
        // undo(backupId) is apply(backup); the signed-in account is passed for its own backup.
        return syncResult(await sync.undo(backupId, who.label, who.fp), who.fp);
      }));
    });
    ipcMain.handle('sync:rename', (_e, id, name) => {
      if (!validProfileId(id)) return badInput('Invalid saved settings');
      if (!validName(name)) return badInput('Give these settings a name');
      return syncCall(async () => {
        if (FIXTURES) return v4() ? v4().syncRename(id, name) : noSync;
        if (!sync) return noSync;
        const who = signedIn();
        return syncResult(await sync.rename(id, name.trim()), who && who.fp);
      });
    });
    ipcMain.handle('sync:remove', (_e, id) => {
      if (!validProfileId(id)) return badInput('Invalid saved settings');
      return syncCall(async () => {
        if (FIXTURES) return v4() ? v4().syncRemove(id) : noSync;
        if (!sync) return noSync;
        return syncResult(await sync.remove(id));
      });
    });
    ipcMain.handle('sync:setDefault', (_e, id) => {
      if (id !== null && !validProfileId(id)) return badInput('Invalid saved settings');
      // the Copy settings bar follows: push a fresh snapshot afterwards
      return withPush(syncCall(async () => {
        if (FIXTURES) return v4() ? v4().syncSetDefault(id) : noSync;
        if (!sync) return noSync;
        const r = syncResult(await sync.setDefault(id));
        if (r.ok && !('defaultId' in r)) r.defaultId = id;
        return r;
      }));
    });
    // "Not now" on the bar: not offered again for this account and this default profile.
    ipcMain.handle('sync:dismiss', () =>
      syncCall(async () => {
        if (FIXTURES) {
          const r = v4() ? v4().syncDismiss() : { ok: true };
          push(true);
          return r;
        }
        const who = signedIn();
        const offer = offerState.offer;
        if (who && offer) settings.dismissSync(who.fp, offer.profileId);
        offerState.offer = null;
        push(true);
        return { ok: true };
      })
    );

    // ---------- Player search and profiles. Players are only ever named by an opaque ref. ----------
    let profiles = null;
    const getProfiles = () => {
      if (!profiles) {
        const { Profiles } = require('./riot/profiles');
        profiles = new Profiles({ client, history, service });
      }
      return profiles;
    };
    const players = () => (FIXTURES && fixture('sample-search') ? fixture('sample-search') : getProfiles());
    const validRef = (ref) => typeof ref === 'string' && /^[a-z0-9-]{1,40}$/.test(ref);

    ipcMain.handle('players:search', async (_e, q) => {
      if (q != null && typeof q !== 'string') return badInput('Invalid search');
      const query = (q || '').slice(0, 40);
      try {
        const r = (await players().search(query)) || {};
        return { ok: true, results: Array.isArray(r.results) ? r.results : [], total: Number(r.total) || 0 };
      } catch (err) {
        return failed(err);
      }
    });
    ipcMain.handle('players:profile', async (_e, ref) => {
      if (!validRef(ref)) return badInput('Invalid player');
      try {
        const profile = await players().profile(ref);
        if (!profile) return { ok: false, code: 'NOT_FOUND', message: 'Player not found' };
        return { ok: true, profile };
      } catch (err) {
        return failed(err);
      }
    });
    ipcMain.handle('players:tags', async (_e, ref, tags) => {
      if (!validRef(ref)) return badInput('Invalid player');
      if (!Array.isArray(tags) || tags.length > 8 || !tags.every((t) => typeof t === 'string' && t.length <= 20)) {
        return badInput('Up to 8 tags of up to 20 characters');
      }
      const clean = [...new Set(tags.map((t) => t.trim()).filter(Boolean))];
      try {
        await players().setTags(ref, clean);
        return { ok: true };
      } catch (err) {
        return failed(err);
      }
    });
    // The last five player searches. Fixture-mode searches are kept apart and forgotten on exit.
    let fixtureSearches = [];
    const searchesView = () => ({ items: FIXTURES ? fixtureSearches.slice() : settings.getSearches() });
    ipcMain.handle('searches:get', () => searchesView());
    ipcMain.handle('searches:add', (_e, text) => {
      if (typeof text === 'string' && text.length <= 200) {
        if (FIXTURES) fixtureSearches = addRecent(fixtureSearches, text);
        else settings.addSearch(text);
      }
      return searchesView();
    });
    ipcMain.handle('searches:clear', () => {
      if (FIXTURES) fixtureSearches = [];
      else settings.clearSearches();
      return searchesView();
    });

    // ---------- Saved accounts ----------
    // Whatever the window sends is cut down to the known fields before anything else sees it.
    // Passwords never leave this process in a list; only copyLogin and reveal touch one.
    const accountStore = () => (FIXTURES ? fixture('sample-accounts') : accounts);
    const noAccounts = { ok: false, code: 'ERROR', message: 'Could not load your accounts' };
    const accountFailure = (r, fallback) => ({
      ok: false,
      code: r && typeof r.code === 'string' ? r.code : 'ERROR',
      message: r && typeof r.message === 'string' ? r.message : fallback,
    });
    const withAccounts = async (fn) => {
      const store = accountStore();
      if (!store) return noAccounts;
      try {
        return await fn(store);
      } catch (err) {
        return failed(err);
      }
    };
    const validAccountId = (id) => typeof id === 'string' && /^[a-z0-9-]{1,40}$/.test(id);
    // Fixture accounts with a match history (the fixture's own matches); the third has none.
    const FIXTURE_HISTORY = ['demo-acc-1', 'demo-acc-2'];
    const listed = (a) => {
      const pub = toPublic(a);
      if (FIXTURES) pub.hasMatches = FIXTURE_HISTORY.includes(pub.id);
      return pub;
    };
    ipcMain.handle('accounts:list', () =>
      withAccounts(async (store) => {
        const r = await store.list();
        if (!r || !r.ok) return accountFailure(r, 'Could not load your accounts');
        const list = Array.isArray(r.accounts) ? r.accounts.slice(0, 100) : [];
        return { ok: true, accounts: list.map(listed) };
      })
    );
    ipcMain.handle('accounts:save', (_e, input) => {
      const clean = sanitizeInput(input);
      if (!clean) return badInput('Invalid account');
      if (clean.id !== undefined && !validAccountId(clean.id)) return badInput('Invalid account');
      if (FIXTURES) {
        // Fixture accounts never hold a password, not even in memory.
        delete clean.password;
        delete clean.clearPassword;
      }
      return withAccounts(async (store) => {
        const r = await store.save(clean);
        if (!r || !r.ok || !r.account) return accountFailure(r, 'Could not save the account');
        return { ok: true, account: listed(r.account) };
      });
    });
    ipcMain.handle('accounts:remove', (_e, id) => {
      if (!validAccountId(id)) return badInput('Invalid account');
      return withAccounts(async (store) => {
        const r = await store.remove(id);
        if (!r || !r.ok) return accountFailure(r, 'Could not remove the account');
        return { ok: true };
      });
    });
    // Copy a username or password: done here, and the clipboard is cleared again
    // after 30 seconds if it still holds that value. The value never goes to the window.
    ipcMain.handle('accounts:copyLogin', (_e, arg) => {
      const id = arg && typeof arg === 'object' ? arg.id : null;
      const field = arg && typeof arg === 'object' ? arg.field : null;
      if (!validAccountId(id) || (field !== 'username' && field !== 'password')) return badInput('Invalid account');
      return withAccounts(async (store) => {
        const get = typeof store.loginField === 'function' ? store.loginField.bind(store) : store.login;
        if (typeof get !== 'function') return accountFailure(null, 'Nothing to copy');
        const r = await get(id, field);
        if (!r || !r.ok || typeof r.value !== 'string' || !r.value) return accountFailure(r, 'Nothing to copy');
        copyWithClear(clipboard, r.value);
        return { ok: true, field, clearsInMs: 30000 };
      });
    });
    // The eye button: the password once, for this click only.
    ipcMain.handle('accounts:reveal', (_e, id) => {
      if (!validAccountId(id)) return badInput('Invalid account');
      return withAccounts(async (store) => {
        if (typeof store.reveal !== 'function') return accountFailure(null, 'No password saved for this account');
        const r = await store.reveal(id);
        if (!r || !r.ok || typeof r.password !== 'string') return accountFailure(r, 'No password saved for this account');
        return { ok: true, password: r.password };
      });
    });
    // An account's match history: the same list and scoreboards as the Matches page.
    const unknownAccount = {
      ok: false,
      code: 'UNKNOWN_ACCOUNT',
      message: 'Sign in to this account once with Scoutboard open, and its matches show here.',
    };
    /** The account ID to read with (main process only), or null. */
    const historyIdFor = (id) => (accounts ? accounts.matchIdFor(id) : null);
    const SHARD_OF = { na: 'na', latam: 'na', br: 'na', eu: 'eu', ap: 'ap', kr: 'kr' };
    /** Options for MatchBrowser: the account and, when its region is known, its shard. */
    const historyOpts = (id, puuid) => {
      let region = '';
      try {
        const a = accounts.list().accounts.find((x) => x.id === id);
        region = a ? a.region : '';
      } catch {
        region = '';
      }
      return SHARD_OF[region] ? { accountId: puuid, shard: SHARD_OF[region] } : { accountId: puuid };
    };
    ipcMain.handle('accounts:matches', async (_e, arg) => {
      const id = arg && typeof arg === 'object' ? arg.id : null;
      const page = arg && typeof arg === 'object' ? arg.page : null;
      if (!validAccountId(id)) return badInput('Invalid account');
      if (!validPage(page)) return badInput('Invalid page');
      try {
        if (FIXTURES) return FIXTURE_HISTORY.includes(id) ? await fixtureList(page) : unknownAccount;
        const puuid = historyIdFor(id);
        if (!puuid) return unknownAccount;
        const r = puuid === String(client.puuid || '').toLowerCase() ? await browser.list(page) : await browser.list(page, historyOpts(id, puuid));
        return { ok: true, items: r.items, hasMore: !!r.hasMore };
      } catch (err) {
        return failed(err);
      }
    });
    ipcMain.handle('accounts:match', async (_e, arg) => {
      const id = arg && typeof arg === 'object' ? arg.id : null;
      const matchId = arg && typeof arg === 'object' ? arg.matchId : null;
      if (!validAccountId(id)) return badInput('Invalid account');
      if (!validMatchId(matchId)) return { ok: false, code: 'BAD_INPUT', message: 'Invalid match ID' };
      try {
        if (FIXTURES) return FIXTURE_HISTORY.includes(id) ? await fixtureMatch(matchId) : unknownAccount;
        const puuid = historyIdFor(id);
        if (!puuid) return unknownAccount;
        const match = puuid === String(client.puuid || '').toLowerCase() ? await browser.detail(matchId) : await browser.detail(matchId, historyOpts(id, puuid));
        return { ok: true, match: withServer(match) };
      } catch (err) {
        return failed(err);
      }
    });

    // ---------- Start with Windows and the update check ----------
    ipcMain.handle('settings:startup', (_e, obj) => {
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        settings.setStartup(obj);
        applyLoginItem();
      }
      return settingsView();
    });
    ipcMain.handle('settings:updates', (_e, on) => {
      if (typeof on === 'boolean') {
        settings.setCheckUpdates(on);
        // Switched on during this run: the one check of this app start happens now.
        if (on) maybeCheckUpdates();
      }
      return settingsView();
    });
    ipcMain.handle('update:get', () => foundUpdate);
    // Opens the release page in the browser: only a page under this repo's releases.
    ipcMain.handle('update:open', (_e, url) => {
      if (!foundUpdate || url !== foundUpdate.url) return { ok: false, code: 'BAD_INPUT', message: 'Not a release page' };
      if (FIXTURES) return { ok: true, opened: false }; // test runs never open a browser
      if (!updateCheck.allows(url)) return { ok: false, code: 'BAD_INPUT', message: 'Not a release page' };
      shell.openExternal(url);
      return { ok: true };
    });

    // ---------- Appear offline ----------
    ipcMain.handle('offline:status', () => offlineStatus());
    ipcMain.handle('offline:mode', (_e, mode) => switchOfflineMode(mode));
    ipcMain.handle('offline:launch', async (_e, mode) => {
      const want = OFFLINE_MODES.includes(mode) ? mode : settings.getOfflineMode();
      settings.setOfflineMode(want);
      if (offlineState.active) return Object.assign({ ok: true }, offlineStatus(), { status: offlineStatus() });
      if (FIXTURES) {
        // Test runs: nothing is started; the status turns active as if the Riot Client came up.
        if (process.env.SCOUTBOARD_FIXTURE_RIOT_RUNNING === '1') {
          return { ok: false, code: 'RIOT_RUNNING', message: 'The Riot Client is open. Close it first, then press Launch VALORANT again.' };
        }
        setOfflineActive(true, want);
        return Object.assign({ ok: true }, offlineStatus(), { status: offlineStatus() });
      }
      return launchOffline(want);
    });
    // "Close the Riot Client": only from its clearly labelled button, which asks first in the window.
    ipcMain.handle('offline:closeRiot', async () => {
      if (FIXTURES) return { ok: true };
      const fn = offlineLauncher && (offlineLauncher.closeRiotClient || offlineLauncher.closeRiot);
      if (typeof fn !== 'function') return { ok: false, code: 'UNAVAILABLE', message: 'Close the Riot Client yourself (right-click its icon by the clock and pick Exit).' };
      try {
        const r = await fn.call(offlineLauncher);
        if (r && r.ok === false) return { ok: false, code: typeof r.code === 'string' ? r.code : 'ERROR', message: typeof r.message === 'string' ? r.message : 'Couldn’t close the Riot Client.' };
        return { ok: true };
      } catch (err) {
        return { ok: false, code: (err && err.code) || 'ERROR', message: 'Couldn’t close the Riot Client. Close it yourself, then press Launch VALORANT.' };
      }
    });

    // ---------- Friends ----------
    const validFriendRef = (ref) => typeof ref === 'string' && /^[a-z0-9-]{1,40}$/.test(ref);
    const notConnected = { ok: false, code: 'NOT_CONNECTED', message: 'Open the Riot Client and sign in to see your friends.' };
    const friendsUnavailable = { ok: false, code: 'UNAVAILABLE', message: 'Friends are not available in this version.' };
    const friendsOff = { ok: false, code: 'TAB_OFF', message: 'The Friends tab is turned off in Settings.' };
    const friendFixture = () => fixture('sample-friends');
    /** Every account ID that may appear in friend data: they are all scrubbed out. */
    const knownIds = () => [...friendIds.values(), client.puuid].filter(Boolean);
    const friendError = (err) => {
      const code = (err && err.code) || 'ERROR';
      if (['NO_CLIENT', 'NO_GAME', 'NOT_SIGNED_IN', 'NO_REGION', 'NO_LOCKFILE'].includes(code)) return notConnected;
      return { ok: false, code: 'ERROR', message: 'Could not read your friends list. Scoutboard tries again in a moment.' };
    };
    /** Games together from Scoutboard's own history: { games, wins|null }, or null. */
    const togetherWith = (id) => {
      try {
        const ref = history.refFor(id);
        const d = ref ? history.details(ref) : null;
        if (!d || !d.ally) return null;
        return { games: d.ally, wins: null };
      } catch {
        return null;
      }
    };
    readFriendsImpl = async () => {
      if (!tabOn('friends')) return friendsOff;
      if (FIXTURES) {
        const f = friendFixture();
        return f && typeof f.list === 'function' ? f.list() : friendsUnavailable;
      }
      if (!service || typeof service.friends !== 'function') return friendsUnavailable;
      let r;
      try {
        r = await service.friends();
      } catch (err) {
        return friendError(err);
      }
      if (!r || typeof r !== 'object') return friendError(null);
      if (r.ok === false) return r.code === 'NOT_CONNECTED' ? notConnected : friendError(r);
      const list = Array.isArray(r.friends) ? r.friends : Array.isArray(r) ? r : [];
      const rows = [];
      for (const f of list.slice(0, 1000)) {
        if (!f || typeof f !== 'object') continue;
        let id = [f.puuid, f.id, f.subject, f.accountId].find((x) => typeof x === 'string' && x.length >= 8) || null;
        // Rows the Service already gave a ref keep it (the same keyed hash); the ID is looked up, never sent.
        const ref = validFriendRef(f.ref) ? f.ref : id ? friendRef(salt, id) : null;
        if (!ref) continue;
        if (!id) id = friendId(ref);
        if (id) friendIds.set(ref, id);
        const together = f.together && typeof f.together === 'object' ? f.together : id ? togetherWith(id) : null;
        const row = Object.assign({}, f, { ref, playerRef: (id && history.refFor(id)) || f.playerRef || null, together: together || null });
        delete row.id;
        rows.push(row);
      }
      const req = r.requests && typeof r.requests === 'object' ? r.requests : {};
      const count = (v) => (Number.isInteger(v) && v >= 0 ? v : Array.isArray(v) ? v.length : 0);
      return {
        ok: true,
        friends: scrub(rows, knownIds()),
        requests: { incoming: count(req.incoming), outgoing: count(req.outgoing) },
        checkedAt: Date.now(),
      };
    };
    ipcMain.handle('friends:get', async () => {
      // A read from a moment ago is reused (the page may ask as it opens and as the watch starts).
      if (friendsState.last && Date.now() - friendsState.lastAt < 3000) return friendsState.last;
      return readFriends();
    });
    ipcMain.handle('friends:watch', (_e, on) => {
      friendsState.on = on === true && tabOn('friends');
      syncFriendsTimer();
      if (friendsState.on) pushFriends();
      return { ok: true, watching: friendsState.on };
    });
    /** The account ID behind a friend ref, or null (only refs from a read this run are known). */
    const friendId = (ref) => {
      if (!tabOn('friends')) return null;
      if (friendIds.has(ref)) return friendIds.get(ref);
      // The Service keeps its own ref → account ID map when it makes the refs.
      try {
        const id = typeof service.friendId === 'function' ? service.friendId(ref) : service.friendIds instanceof Map ? service.friendIds.get(ref) : null;
        return typeof id === 'string' && id ? id : null;
      } catch {
        return null;
      }
    };
    const unknownFriend = { ok: false, code: 'NOT_FOUND', message: 'That friend is not on your list any more. Refresh the list and try again.' };
    ipcMain.handle('friends:detail', async (_e, ref) => {
      if (!validFriendRef(ref)) return badInput('Invalid friend');
      if (FIXTURES) {
        const f = friendFixture();
        return f && typeof f.detail === 'function' ? f.detail(ref) : friendsUnavailable;
      }
      const id = friendId(ref);
      if (!id) return unknownFriend;
      const row = friendsState.last && friendsState.last.ok && Array.isArray(friendsState.last.friends) ? friendsState.last.friends.find((f) => f.ref === ref) : null;
      try {
        let extra = {};
        if (typeof service.friendDetail === 'function') {
          extra = (await service.friendDetail(id)) || {};
        } else {
          // One rating read on demand, the last 10 competitive games when the game is running,
          // and what Scoutboard remembers about playing together.
          const profs = getProfiles();
          const rank = await profs.rankOf(id).catch(() => null);
          let stats = null;
          const st = service.stats;
          if (st && typeof st.want === 'function') {
            try {
              st.want([id]);
              const got = st.get(id);
              stats = got ? got : { status: 'loading' };
            } catch {
              stats = null;
            }
          }
          const hRef = history.refFor(id);
          const d = hRef ? history.details(hRef) : null;
          extra = {
            rank: rank ? { tier: rank.tier, rr: rank.rr, peak: rank.peak } : row ? row.rank : null,
            stats,
            tags: d ? d.tags : [],
            together: d && d.ally ? { games: d.ally, wins: null, lastAt: d.lastAt || null, matches: (d.shared || []).filter((m) => m.side === 'ally').slice(0, 10).map((m) => ({ id: m.id, at: m.at, map: m.map, sameTeam: true })) } : null,
            hasMatches: true,
          };
        }
        const friend = Object.assign({}, row || {}, extra && typeof extra === 'object' ? extra : {}, { ref, playerRef: history.refFor(id) || null });
        return { ok: true, friend: scrub(friend, knownIds()) };
      } catch (err) {
        return friendError(err);
      }
    });
    ipcMain.handle('friends:matches', async (_e, arg) => {
      const ref = arg && typeof arg === 'object' ? arg.ref : null;
      const page = arg && typeof arg === 'object' ? arg.page : null;
      if (!validFriendRef(ref)) return badInput('Invalid friend');
      if (!validPage(page)) return badInput('Invalid page');
      try {
        if (FIXTURES) {
          const f = friendFixture();
          if (!f || typeof f.matches !== 'function') return friendsUnavailable;
          const r = (await f.matches(ref, page)) || {};
          if (r.ok === false) return r;
          return { ok: true, items: r.items || [], hasMore: !!r.hasMore };
        }
        const id = friendId(ref);
        if (!id) return unknownFriend;
        const r = await browser.list(page, { accountId: id, friend: true });
        return { ok: true, items: scrub(r.items, knownIds()), hasMore: !!r.hasMore };
      } catch (err) {
        if (err && err.code === 'HTTP') return { ok: false, code: 'UNAVAILABLE', message: 'This friend’s matches can’t be read right now.' };
        return failed(err);
      }
    });
    ipcMain.handle('friends:match', async (_e, arg) => {
      const ref = arg && typeof arg === 'object' ? arg.ref : null;
      const matchId = arg && typeof arg === 'object' ? arg.matchId : null;
      if (!validFriendRef(ref)) return badInput('Invalid friend');
      if (!validMatchId(matchId)) return { ok: false, code: 'BAD_INPUT', message: 'Invalid match ID' };
      try {
        if (FIXTURES) {
          const f = friendFixture();
          if (!f || typeof f.match !== 'function') return friendsUnavailable;
          const r = (await f.match(ref, matchId)) || {};
          return r.ok && r.match ? { ok: true, match: withServer(r.match) } : { ok: false, code: 'NOT_FOUND', message: 'Match not found' };
        }
        const id = friendId(ref);
        if (!id) return unknownFriend;
        return { ok: true, match: withServer(scrub(await browser.detail(matchId, { accountId: id, friend: true }), knownIds())) };
      } catch (err) {
        return failed(err);
      }
    });
    // Your tags for a friend you have played with (kept with Scoutboard's player history).
    ipcMain.handle('friends:tags', async (_e, ref, tags) => {
      if (!validFriendRef(ref)) return badInput('Invalid friend');
      if (!Array.isArray(tags) || tags.length > 8 || !tags.every((t) => typeof t === 'string' && t.length <= 20)) {
        return badInput('Up to 8 tags of up to 20 characters');
      }
      const clean = [...new Set(tags.map((t) => t.trim()).filter(Boolean))];
      if (FIXTURES) return { ok: true, tags: clean };
      const id = friendId(ref);
      if (!id) return unknownFriend;
      const hRef = history.refFor(id);
      if (!hRef) return { ok: false, code: 'NOT_MET', message: 'Tags can be added once you have played a match with this friend.' };
      try {
        await getProfiles().setTags(hRef, clean);
        return { ok: true, tags: clean };
      } catch (err) {
        return failed(err);
      }
    });

    // ---------- Game data for the Strategy board and Replays (maps and agents) ----------
    const catalogMod = optional('./riot/catalog');
    let catalog = null;
    const CATALOG_KINDS = ['maps', 'agents'];
    const catalogUnavailable = { ok: false, code: 'UNAVAILABLE', message: 'Map and agent pictures could not be loaded.' };
    ipcMain.handle('catalog', async (_e, kind) => {
      if (!CATALOG_KINDS.includes(kind)) return badInput('Unknown catalogue');
      try {
        if (!catalogMod || typeof catalogMod.Catalog !== 'function') return catalogUnavailable;
        if (!catalog) {
          // Test runs read the fixture answers instead of the network, and keep nothing on disk.
          catalog = FIXTURES
            ? new catalogMod.Catalog({ fixtures: { maps: fixture('catalog-maps'), agents: fixture('catalog-agents') } })
            : new catalogMod.Catalog({ dir: app.getPath('userData') });
        }
        const r = await catalog.get(kind);
        if (!r || r.ok === false || !Array.isArray(r.items)) return r && r.ok === false ? normalizeResult(r) : catalogUnavailable;
        return { ok: true, kind, items: r.items, stale: !!r.stale, source: typeof r.source === 'string' ? r.source : null, fetchedAt: Number.isFinite(r.fetchedAt) ? r.fetchedAt : null };
      } catch {
        return catalogUnavailable;
      }
    });

    // ---------- Strategy board: saved boards (JSON files in userData/boards) ----------
    const boardsMod = optional('./boards');
    let boards = null;
    const validDocId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id);
    const validDocName = (n) => typeof n === 'string' && n.trim().length > 0 && n.length <= 80;
    /** Anything the window sends to be saved: plain JSON, at most 2 MB. */
    const plainJson = (v, max = 2 * 1024 * 1024) => {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
      try {
        const text = JSON.stringify(v);
        return text.length <= max ? JSON.parse(text) : null;
      } catch {
        return null;
      }
    };
    const boardsUnavailable = { ok: false, code: 'UNAVAILABLE', message: 'Saved boards are not available in this version.' };
    const getBoards = () => {
      if (boards || !boardsMod) return boards;
      const dir = FIXTURES ? path.join(fixtureFolder(), 'boards') : path.join(app.getPath('userData'), 'boards');
      boards = makeStore(boardsMod, ['Boards', 'BoardStore', 'BoardsStore'], dir);
      if (boards && FIXTURES) seedStore(boards, fixture('sample-boards'), 'boards');
      return boards;
    };
    const storeCall = async (store, unavailable, method, args) => {
      if (!store) return unavailable;
      const fn = store[method];
      if (typeof fn !== 'function') return unavailable;
      try {
        return normalizeResult(await fn.apply(store, args));
      } catch (err) {
        return failed(err);
      }
    };
    ipcMain.handle('boards:list', () => storeCall(getBoards(), boardsUnavailable, 'list', []));
    ipcMain.handle('boards:get', (_e, id) => (validDocId(id) ? storeCall(getBoards(), boardsUnavailable, 'get', [id]) : badInput('Invalid board')));
    ipcMain.handle('boards:save', (_e, board) => {
      const clean = plainJson(board);
      if (!clean) return badInput('That board is too big to save');
      if (clean.id !== undefined && clean.id !== null && !validDocId(clean.id)) return badInput('Invalid board');
      return storeCall(getBoards(), boardsUnavailable, 'save', [clean]);
    });
    ipcMain.handle('boards:rename', (_e, id, name) => {
      if (!validDocId(id)) return badInput('Invalid board');
      if (!validDocName(name)) return badInput('Give the board a name');
      return storeCall(getBoards(), boardsUnavailable, 'rename', [id, name.trim()]);
    });
    ipcMain.handle('boards:duplicate', (_e, id) => (validDocId(id) ? storeCall(getBoards(), boardsUnavailable, 'duplicate', [id]) : badInput('Invalid board')));
    ipcMain.handle('boards:remove', (_e, id) => (validDocId(id) ? storeCall(getBoards(), boardsUnavailable, 'remove', [id]) : badInput('Invalid board')));

    // ---------- Replays: 2D replays built from match data, saved in userData/replays ----------
    const replayMod = optional('./riot/replay');
    const replaysMod = optional('./replays');
    let replays = null;
    const replaysUnavailable = { ok: false, code: 'UNAVAILABLE', message: 'Replays are not available in this version.' };
    const getReplays = () => {
      if (replays || !replaysMod) return replays;
      const dir = FIXTURES ? path.join(fixtureFolder(), 'replays') : path.join(app.getPath('userData'), 'replays');
      replays = makeStore(replaysMod, ['Replays', 'ReplayStore', 'ReplaysStore'], dir);
      return replays;
    };
    /**
     * Whose view of a match: yours (no extra), one of your saved accounts ({ account: id })
     * or a friend ({ friend: ref }). Returns MatchBrowser options, or an error result.
     */
    const sourceOpts = (arg) => {
      if (arg.account !== undefined && arg.account !== null) {
        if (!validAccountId(arg.account)) return badInput('Invalid account');
        if (FIXTURES) return {};
        const puuid = historyIdFor(arg.account);
        if (!puuid) return unknownAccount;
        return puuid === String(client.puuid || '').toLowerCase() ? {} : historyOpts(arg.account, puuid);
      }
      if (arg.friend !== undefined && arg.friend !== null) {
        if (!validFriendRef(arg.friend)) return badInput('Invalid friend');
        if (FIXTURES) return {};
        const id = friendId(arg.friend);
        return id ? { accountId: id, friend: true } : unknownFriend;
      }
      return {};
    };
    const sourceArg = (a, b) => (a && typeof a === 'object' ? a : { matchId: a, friend: b && typeof b === 'object' ? b.friend : undefined, account: b && typeof b === 'object' ? b.account : undefined });
    /** The 2D replay of one match, built here from the full match details; nothing ID-like leaves. */
    const buildReplay = async (matchId, opts) => {
      if (!replayMod || typeof replayMod.fromMatchDetails !== 'function') return replaysUnavailable;
      let src;
      if (FIXTURES) {
        const f = fixture('sample-replay');
        src = f ? await fixtureReplaySource(f, matchId) : null;
        if (!src) return { ok: false, code: 'NOT_FOUND', message: 'Match not found' };
      } else {
        if (typeof browser.replaySource !== 'function') return replaysUnavailable;
        src = await browser.replaySource(matchId, opts);
      }
      if (!src || !src.raw) return { ok: false, code: 'NOT_FOUND', message: 'That match could not be found' };
      const ids = new Set([src.selfId, client.puuid, ...friendIds.values()].filter(Boolean));
      for (const p of Array.isArray(src.raw.players) ? src.raw.players : []) if (p && typeof p.subject === 'string') ids.add(p.subject);
      const replay = replayMod.fromMatchDetails(src.raw, { selfId: src.selfId, namesInMatch: src.names instanceof Map ? src.names : new Map(), assets });
      if (!replay) return { ok: false, code: 'NO_DATA', message: 'This match has no positions to replay.' };
      if (replay.ok === false) return normalizeResult(replay);
      return { ok: true, replay: scrub(replay, [...ids]) };
    };
    ipcMain.handle('replays:source', async (_e, a, b) => {
      const arg = sourceArg(a, b);
      if (!validMatchId(arg.matchId)) return { ok: false, code: 'BAD_INPUT', message: 'Invalid match ID' };
      const opts = sourceOpts(arg);
      if (opts.ok === false) return opts;
      try {
        return await buildReplay(arg.matchId, opts);
      } catch (err) {
        return failed(err);
      }
    });
    ipcMain.handle('replays:list', () => storeCall(getReplays(), replaysUnavailable, 'list', []));
    ipcMain.handle('replays:get', (_e, id) => (validDocId(id) ? storeCall(getReplays(), replaysUnavailable, 'get', [id]) : badInput('Invalid replay')));
    // Save for later: a slim, ID-free copy of the match, from your matches, an account's or a friend's.
    ipcMain.handle('replays:save', async (_e, a, b) => {
      const arg = sourceArg(a, b);
      if (!validMatchId(arg.matchId)) return { ok: false, code: 'BAD_INPUT', message: 'Invalid match ID' };
      const store = getReplays();
      if (!store) return replaysUnavailable;
      const opts = sourceOpts(arg);
      if (opts.ok === false) return opts;
      try {
        if (typeof store.has === 'function' && (await store.has(arg.matchId))) {
          const id = typeof store.idFor === 'function' ? store.idFor(arg.matchId) : null;
          return Object.assign({ ok: false, code: 'EXISTS', message: 'This match is already saved in Replays.' }, id ? { id } : {});
        }
        const built = await buildReplay(arg.matchId, opts);
        if (!built.ok) return built;
        return storeCall(store, replaysUnavailable, 'save', [built.replay]);
      } catch (err) {
        return failed(err);
      }
    });
    ipcMain.handle('replays:rename', (_e, id, name) => {
      if (!validDocId(id)) return badInput('Invalid replay');
      if (!validDocName(name)) return badInput('Give the replay a name');
      return storeCall(getReplays(), replaysUnavailable, 'rename', [id, name.trim()]);
    });
    ipcMain.handle('replays:remove', (_e, id) => (validDocId(id) ? storeCall(getReplays(), replaysUnavailable, 'remove', [id]) : badInput('Invalid replay')));
    // Notes, drawings and moved dots: a separate layer, the match data itself never changes.
    ipcMain.handle('replays:saveEdits', (_e, id, edits) => {
      if (!validDocId(id)) return badInput('Invalid replay');
      const clean = plainJson(edits);
      if (!clean) return badInput('Those edits are too big to save');
      return storeCall(getReplays(), replaysUnavailable, 'saveEdits', [id, clean]);
    });

    ipcMain.handle('history:clear', () => {
      history.clear();
      return true;
    });
    // Test runs only: switch the fixture's match phase.
    if (FIXTURES) {
      // The Riot Client "closing": Appear offline ends, the tray goes, closing the window quits again.
      ipcMain.handle('fixtures:offlineEnd', () => {
        setOfflineActive(false);
        return offlineStatus();
      });
      ipcMain.handle('fixtures:phase', (_e, phase) => {
        if (PHASES.includes(phase)) fixtureState.phase = phase;
        push(true);
        return current();
      });
    }

    nativeTheme.on('updated', () => applyTheme());
    applyTheme();
    applyLoginItem();
    applyServiceTabs();
    createWindow({ minimized: START_MINIMIZED });
    applyDiscord();
    maybeCheckUpdates();
    if (!FIXTURES) service.start();
  });

  app.on('before-quit', () => {
    quitting = true;
  });

  app.on('window-all-closed', () => {
    if (service) service.stop();
    stopDiscord();
    if (service && service.history) service.history.flush();
    app.quit();
  });

  // The chat proxy and the tray go with the app; a fixture-mode folder is removed.
  app.on('will-quit', () => {
    stopFriendsTimer();
    stopOffline();
    dropTray();
    if (fixtureDir) {
      try {
        fs.rmSync(fixtureDir, { recursive: true, force: true });
      } catch {
        /* temp folder: the system cleans it */
      }
    }
  });
}
