'use strict';
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, nativeTheme, safeStorage, shell, Tray } = require('electron');
const { RiotClient } = require('./riot/client');
const { Assets } = require('./riot/assets');
const { Service } = require('./riot/service');
const { MatchBrowser } = require('./riot/matches');
const {
  Settings, resolveTheme, THEMES, loginItemFor, friendRef, scrub,
  discordAppIdFor, discordIdFromPackage, riotIdText, splitRiotId, trackerUrl, queueDelaysFrom, alwaysSkippedApp, autoPauseStep,
} = require('./settings');
const { UpdateCheck, repoFromPackage } = require('./updates');
const { copyKind, updaterMode, AutoUpdateState, installDecision, fixtureView, CHECK_EVERY_MS } = require('./autoupdate');
const { decideEffects, EffectState, bringToFront, decideSyncOffer } = require('./effects');
const { Accounts, sanitizeInput, toPublic, copyWithClear } = require('./accounts');
const { DodgeLog, accountTag, remakesFrom } = require('./dodgelog');
const { whatsNewFor } = require('./whatsnew');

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
/** One fixture module (sample, sample-accounts, sample-v4), or null outside fixture mode. */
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

// Troubleshooting log; a do-nothing stand-in until the app is ready.
let logger = { log() {}, tail: () => [] };
// Test runs only: SCOUTBOARD_FIXTURE_FAIL=rate|auth|no-tokens|no-region|no-valorant shows that failure.
let fixtureFail = FIXTURES ? process.env.SCOUTBOARD_FIXTURE_FAIL || null : null;

/** The fixture snapshot with a simulated failure laid over it (test runs only). */
function withFixtureFail(base) {
  if (!fixtureFail) return base;
  if (['no-tokens', 'no-region', 'no-valorant'].includes(fixtureFail)) {
    const msg = { 'no-tokens': 'Not signed in to VALORANT yet', 'no-region': 'Could not work out your VALORANT region', 'no-valorant': 'VALORANT is not running' }[fixtureFail];
    return Object.assign({}, base, { status: 'no-game', reason: fixtureFail, message: msg, account: null, live: { phase: 'menus' }, matches: null, store: null, errors: {} });
  }
  const retryAt = Date.now() + 45 * 1000;
  const err =
    fixtureFail === 'rate'
      ? { code: 'RATE_LIMITED', message: 'Riot is limiting requests.', status: 429, retryAt }
      : { code: 'AUTH', message: 'Riot answered 403 for pd', status: 403, riotCode: 'BAD_CLAIMS' };
  return Object.assign({}, base, {
    status: 'connected',
    message: fixtureFail === 'rate' ? 'Riot is limiting requests. Retrying in 45s.' : 'Store: Riot answered 403 for pd',
    live: { phase: 'menus' },
    store: null,
    matches: null,
    errors: { live: err, career: err, store: err },
    rateLimitedUntil: fixtureFail === 'rate' ? retryAt : null,
  });
}

/** Troubleshooting data for test runs. */
function fixtureDiagnostics() {
  const snap = current();
  const now = Date.now();
  return {
    status: snap.status,
    reason: snap.reason || null,
    message: snap.message || null,
    clientOnly: !!snap.clientOnly,
    phase: (snap.live && snap.live.phase) || null,
    errors: snap.errors || {},
    client: {
      lockfile: true,
      signedIn: fixtureFail !== 'no-tokens',
      tokenSource: fixtureFail === 'no-tokens' ? null : 'entitlements',
      tokenAgeMs: 12 * 60 * 1000,
      clientOnly: false,
      region: fixtureFail === 'no-region' ? null : 'eu',
      regionSource: fixtureFail === 'no-region' ? null : 'launch-args',
      shard: fixtureFail === 'no-region' ? null : 'eu',
      clientVersion: 'release-11.10-shipping-14-3456789',
      versionSource: 'session',
      rateLimitedUntil: snap.rateLimitedUntil || null,
      lastFailure: fixtureFail && fixtureFail.startsWith('no-') ? { step: fixtureFail === 'no-tokens' ? 'tokens' : fixtureFail === 'no-region' ? 'region' : 'sessions', code: 'NO_GAME', message: snap.message, at: now - 4000 } : null,
    },
    updatedAt: now,
    appVersion: app.getVersion(),
    logFolder: path.join(app.getPath('userData'), 'logs'),
  };
}

/** "Copy diagnostics": plain text, no tokens or IDs (the log lines are redacted already). */
function diagnosticsText(d, lines) {
  const { redact } = require('./logger');
  const c = d.client || {};
  const when = (ms) => (ms ? new Date(ms).toISOString() : '-');
  const out = [
    `Entry ${d.appVersion || ''} diagnostics (${new Date().toISOString()})`,
    `Status: ${d.status}${d.reason ? ' (' + d.reason + ')' : ''}${d.clientOnly ? ', Riot Client only' : ''}`,
    `Message: ${d.message || '-'}`,
    `Riot Client lockfile: ${c.lockfile ? 'found' : 'not found'}`,
    `Signed in: ${c.signedIn ? 'yes' : 'no'}${c.tokenSource ? ' (via ' + c.tokenSource + ')' : ''}${c.tokenAgeMs != null ? ', tokens ' + Math.round(c.tokenAgeMs / 60000) + ' min old' : ''}`,
    `Region / shard: ${c.region || '-'} / ${c.shard || '-'}${c.regionSource ? ' (from ' + c.regionSource + ')' : ''}`,
    `Client version: ${c.clientVersion || '-'}${c.versionSource ? ' (from ' + c.versionSource + ')' : ''}`,
    `Rate limited until: ${when(c.rateLimitedUntil)}`,
    `Last connect failure: ${c.lastFailure ? `${c.lastFailure.step} ${c.lastFailure.code} ${c.lastFailure.message || ''}` : '-'}`,
  ];
  for (const area of ['live', 'career', 'store']) {
    const e = d.errors && d.errors[area];
    out.push(`Last error, ${area}: ${e ? `${e.code}${e.status ? ' ' + e.status : ''}${e.riotCode ? ' ' + e.riotCode : ''} ${e.message || ''}` : '-'}`);
  }
  if (lines && lines.length) out.push('', 'Recent log lines:', ...lines);
  return redact(out.join('\n'));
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
let tagDodgeAccount = () => {};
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
  if (FIXTURES || !sync || !service || !riot || !tabOn('sync') || gameHeld) return;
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
    base = withFixtureFail(rest);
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

/** The ID built into Entry (package.json scoutboard.discordAppId), or ''. */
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
 * Side effects of a snapshot: bring the window forward (when that setting is on)
 * for a match that was just found, keep the
 * signed-in account on the Accounts page up to date, and feed Discord.
 */
function onSnapshot(snap) {
  try {
    const d = decideEffects(effects, snap, { tabInOnMatch: settings ? settings.getTabIn() : false });
    effects.apply(d.remember);
    if (d.tabIn && win && !win.isDestroyed()) {
      if (onTopTimer) clearTimeout(onTopTimer);
      onTopTimer = bringToFront(win, { ms: 1500 });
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
    // Game mode: pause the friends reads while you play, and pick up where things were after.
    const held = gameModeHolds(snap);
    if (held !== gameHeld) {
      gameHeld = held;
      syncFriendsTimer();
      if (!held) {
        if (friendsState.on && windowVisible()) pushFriends();
        if (!FIXTURES && tabOn('sync')) refreshOffer();
      }
    }
  } catch {
    /* never stops a snapshot */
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
  if (!win.isVisible() && !win.isMinimized() && tray) return; // hidden in the tray: nothing to redraw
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

/** Tell Windows whether to start Entry at sign-in. Development runs never register. */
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

// ---------- Updates (on by default) ----------
// Installed copy (Entry-Setup.exe): electron-updater downloads new versions from GitHub
// releases (Paul1xxz/entry, set by the build's publish config) and installs them when Entry
// restarts or quits; the sha512 in latest.yml is checked. Portable and development copies:
// one look at GitHub's releases per app start and a note that links to the release page.
// Never a Windows notification: only the card in the window.

let pkgInfo = {};
try {
  pkgInfo = require('../package.json');
} catch {
  pkgInfo = {};
}
const updateCheck = new UpdateCheck({ repo: repoFromPackage(pkgInfo), current: app.getVersion() });
// Test runs can show the update card without asking GitHub: SCOUTBOARD_FIXTURE_UPDATE=0.6.0,
// plus SCOUTBOARD_FIXTURE_UPDATE_STATE=downloading|ready for the installed copy's states.
const FIXTURE_UPDATE = FIXTURES && /^\d+\.\d+\.\d+$/.test(process.env.SCOUTBOARD_FIXTURE_UPDATE || '') ? process.env.SCOUTBOARD_FIXTURE_UPDATE : null;
const FIXTURE_UPDATE_STATE = FIXTURE_UPDATE ? fixtureView(process.env.SCOUTBOARD_FIXTURE_UPDATE_STATE, FIXTURE_UPDATE) : null;
const COPY_KIND = copyKind({ packaged: app.isPackaged, portableDir: process.env.PORTABLE_EXECUTABLE_DIR, platform: process.platform });
let foundUpdate = null; // { version, url } (note) or { kind: 'auto', phase, version, percent? }
const autoState = new AutoUpdateState();
let autoUpdater = null; // electron-updater, set up once for the installed copy
let autoTimer = null;
let autoFailed = false; // after an error the note path is used instead

function sendUpdate() {
  if (foundUpdate && win && !win.isDestroyed() && !win.webContents.isLoading()) win.webContents.send('update', foundUpdate);
}

function logUpdateError(err) {
  try {
    console.warn('[update]', err && err.message ? String(err.message).slice(0, 300) : 'failed');
  } catch {
    /* nothing to do */
  }
}

/** The portable/development path: ask GitHub once and show a note. Never downloads anything. */
function noteCheck() {
  if (FIXTURES || !updateCheck.available || updateCheck.started) return;
  updateCheck.run().then((u) => {
    if (!u || (foundUpdate && foundUpdate.kind === 'auto')) return;
    foundUpdate = { version: u.version, url: u.url };
    sendUpdate();
  });
}

function autoChanged() {
  const v = autoState.view();
  if (v) {
    foundUpdate = v;
    sendUpdate();
  }
}

/** The installed copy: set up electron-updater once, check now and every 6 hours. */
function startAutoUpdates() {
  if (!autoUpdater) {
    try {
      ({ autoUpdater } = require('electron-updater'));
    } catch (err) {
      logUpdateError(err);
      autoFailed = true;
      noteCheck();
      return;
    }
    autoUpdater.logger = { info() {}, warn() {}, debug() {}, error: logUpdateError };
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowPrerelease = false;
    autoUpdater.allowDowngrade = false;
    autoUpdater.on('checking-for-update', () => autoState.checking());
    autoUpdater.on('update-available', (info) => {
      autoState.available(info);
      autoChanged();
    });
    autoUpdater.on('update-not-available', () => autoState.notAvailable());
    autoUpdater.on('download-progress', (p) => {
      const before = autoState.percent;
      autoState.progress(p);
      if (autoState.percent !== before) autoChanged();
    });
    autoUpdater.on('update-downloaded', (info) => {
      autoState.downloaded(info);
      autoChanged();
    });
    autoUpdater.on('error', (err) => {
      logUpdateError(err);
      autoState.error();
      if (autoState.phase === 'ready') return;
      // Fall back to the note: the release page in the browser.
      if (foundUpdate && foundUpdate.kind === 'auto') foundUpdate = null;
      autoFailed = true;
      noteCheck();
    });
  }
  const check = () => {
    if (!settings || !settings.getCheckUpdates() || autoState.phase === 'ready' || autoState.phase === 'downloading') return;
    autoUpdater.checkForUpdates().catch(logUpdateError);
  };
  check();
  if (!autoTimer) {
    autoTimer = setInterval(check, CHECK_EVERY_MS);
    if (autoTimer.unref) autoTimer.unref();
  }
}

/** Start whichever update path fits this copy, if the setting is on. */
function maybeCheckUpdates() {
  if (!settings || !settings.getCheckUpdates()) return;
  if (FIXTURE_UPDATE) {
    if (!foundUpdate) {
      foundUpdate = FIXTURE_UPDATE_STATE || { version: FIXTURE_UPDATE, url: `https://github.com/example/scoutboard/releases/tag/v${FIXTURE_UPDATE}` };
      if (FIXTURE_UPDATE_STATE && FIXTURE_UPDATE_STATE.phase === 'ready') autoState.downloaded({ version: FIXTURE_UPDATE });
      setTimeout(sendUpdate, 1500);
    }
    return;
  }
  const mode = updaterMode({ enabled: true, packaged: app.isPackaged, portableDir: process.env.PORTABLE_EXECUTABLE_DIR, platform: process.platform, fixtures: FIXTURES });
  if (mode === 'auto' && !autoFailed) startAutoUpdates();
  else if (mode === 'note' || autoFailed) noteCheck();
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
/** Game mode (on by default): in agent select or a match, background work other than Live match waits. */
function gameModeHolds(snap = service ? current() : null) {
  if (!settings || !settings.getGameMode()) return false;
  const phase = snap && snap.status === 'connected' && snap.live ? snap.live.phase : null;
  return phase === 'pregame' || phase === 'ingame';
}
let gameHeld = false;

function syncFriendsTimer() {
  if (!friendsState.on || !windowVisible() || gameHeld) {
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

// ---------- Auto-pause: off unless switched on, stops with its tab ----------

const autopauseMod = optional('./autopause');
const pastNamesMod = optional('./pastnames');
let pastNames = null;
/** The user's HenrikDev key, decrypted, or null. Never sent to the window or the log. */
function henrikKey() {
  try {
    const blob = settings && settings.getHenrikKeyBlob();
    if (!blob || !safeStorage.isEncryptionAvailable()) return null;
    const k = safeStorage.decryptString(Buffer.from(blob, 'base64')).trim();
    return k || null;
  } catch {
    return null;
  }
}
/** The past-names lookup. Nothing is saved: every search asks HenrikDev again. */
function pastNamesFor() {
  if (pastNames) return pastNames;
  const fx = fixture('sample-pastnames'); // test runs: a fake HenrikDev answer, no network
  const strat = optional('./pastnames-strategy'); // test builds: which way to go through an account's history
  // P5: big pages, names found first by narrowing, then two games read in every month
  pastNames = new pastNamesMod.PastNames({ getKey: henrikKey, strategy: (strat && strat.strategy) || { bigPage: 1000, namesFirst: true, perMonth: 2 }, debug: (d) => logger.log(Object.assign({ area: 'pastnames' }, d)), fetch: FIXTURES ? (fx && fx.fetch) || (async () => ({ status: 404, headers: { get: () => null }, json: async () => ({}) })) : null });
  return pastNames;
}
function pastNamesView() {
  let canSave = false;
  try {
    canSave = safeStorage.isEncryptionAvailable();
  } catch {
    canSave = false;
  }
  const reg = riot && riot.region ? String(riot.region).toLowerCase() : null;
  const strat = optional('./pastnames-strategy');
  return { ok: true, build: strat && typeof strat.label === 'string' ? strat.label : null, hasKey: !!(settings && settings.getHenrikKeyBlob()), canSaveKey: canSave, region: pastNamesMod && pastNamesMod.knownRegion(reg) ? reg : 'na', regions: pastNamesMod ? pastNamesMod.REGIONS : [] };
}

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

/** Follows the match phase from real snapshots: Auto-pause on a found or loading match. */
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
  // (Ranked history was removed in 1.1.0; its rating-changes read stays on: the top bar's session W–L uses it.)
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
  applyServiceTabs();
  if (service && !FIXTURES && typeof service.soon === 'function') service.soon();
  push(true);
}


// ---------- Close to tray ----------
// With "Close to tray" on (the default), the window's X hides Entry to the system tray.
// The tray menu has Show Entry and Quit; clicking the icon shows the window. While hidden,
// nothing is sent to the window (so it has nothing to redraw); Game mode rules still apply.
let tray = null;
let quitting = false;

/** The tray picture: the app's icon (build/icon.ico, packaged with the app), else a drawn pink disc. */
function trayIcon() {
  try {
    const img = nativeImage.createFromPath(path.join(__dirname, '..', 'build', 'icon.ico'));
    if (img && !img.isEmpty()) return img.resize({ width: 16, height: 16 });
  } catch {
    /* fall back to the drawn disc */
  }
  const size = 32;
  const buf = Buffer.alloc(size * size * 4);
  const c = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c);
      const i = (y * size + x) * 4;
      buf[i] = 0x8c; // BGRA
      buf[i + 1] = 0x3e;
      buf[i + 2] = 0xe8;
      buf[i + 3] = Math.round(255 * Math.max(0, Math.min(1, 15.5 - d)));
    }
  }
  try {
    return nativeImage.createFromBitmap(buf, { width: size, height: size, scaleFactor: 2 });
  } catch {
    return nativeImage.createEmpty();
  }
}

function showWindow() {
  if (!win || win.isDestroyed()) {
    createWindow();
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  push(true); // nothing was sent while hidden
}

function quitApp() {
  quitting = true;
  app.quit();
}

function ensureTray() {
  if (tray) return true;
  try {
    tray = new Tray(trayIcon());
    tray.setToolTip('Entry');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Show Entry', click: () => showWindow() },
        { type: 'separator' },
        { label: 'Quit', click: () => quitApp() },
      ])
    );
    tray.on('click', () => showWindow());
    tray.on('double-click', () => showWindow());
    return true;
  } catch {
    tray = null; // no tray on this desktop: the X then quits as usual
    return false;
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

/** The tray follows the setting: there while Close to tray is on. */
function applyTray() {
  if (settings && settings.getCloseToTray()) ensureTray();
  else dropTray();
}

/** The window's X: hide to the tray (and say so once), or close as usual. */
function onWindowClose(e) {
  if (quitting || !settings || !settings.getCloseToTray() || !ensureTray()) return;
  e.preventDefault();
  win.hide();
  if (!settings.getTrayNoteShown()) {
    settings.markTrayNoteShown();
    trayNotePending = true; // shown in the window the next time it opens
  }
}
let trayNotePending = false;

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
    title: 'Entry',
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
  // Friends are only read while their page can be seen.
  for (const ev of ['hide', 'minimize', 'show', 'restore']) {
    win.on(ev, () => {
      syncFriendsTimer();
      if ((ev === 'show' || ev === 'restore') && friendsState.on) pushFriends();
    });
  }
  win.on('close', onWindowClose);
  win.on('show', () => {
    if (trayNotePending && win && !win.isDestroyed()) {
      trayNotePending = false;
      win.webContents.send('tray-note');
    }
  });
  win.on('closed', () => {
    win = null;
    lastSent = null;
    friendsState.on = false;
    stopFriendsTimer();
  });
}

// Scoutboard is now Entry: bring the old app folder's data across once (before anything
// writes to the new folder). Test runs with fixtures have their own folder and skip this.
if (!FIXTURES) {
  try {
    const { migrateUserData } = require('./migrate');
    migrateUserData({ from: path.join(app.getPath('appData'), 'Scoutboard'), to: app.getPath('userData') });
  } catch {
    /* the app still starts; settings just begin fresh */
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Opening Entry again shows the running one (also when it is hidden in the tray).
  app.on('second-instance', () => showWindow());
  app.on('before-quit', () => {
    quitting = true;
  });

  app.whenReady().then(() => {
    const userData = app.getPath('userData');
    assets = new Assets({ cacheFile: path.join(userData, 'assets-cache.json') });
    settings = new Settings(path.join(userData, 'settings.json'));
    // Troubleshooting log (1.3.4): %AppData%\Entry\logs\entry.log, redacted, rotated at ~1 MB × 3.
    const { Logger } = require('./logger');
    logger = new Logger({ dir: path.join(userData, 'logs') });
    logger.log({ area: 'app', event: 'start', version: app.getVersion(), platform: process.platform, fixtures: FIXTURES || null });
    // The region is remembered per account (by a salted hash, never the ID) and for this PC.
    let regionAccount = null;
    const client = new RiotClient({
      getClientVersion: async () => {
        await assets.load();
        return assets.version;
      },
      // With the game closed, the Riot Client alone is enough once the region is known.
      getSavedRegion: () => (regionAccount && settings.getRegionFor(regionAccount)) || settings.getRegion(),
      onRegion: (region) => {
        settings.setRegion(region);
        if (client.puuid) settings.setRegionFor(accountTag(settings.friendSalt(), client.puuid), region);
      },
      log: (ev) => logger.log(ev),
    });
    const connectRaw = client.connect.bind(client);
    client.connect = async () => {
      // After a pass, the account seen is the one whose region is looked up next time.
      try {
        return await connectRaw();
      } finally {
        regionAccount = client.puuid ? accountTag(settings.friendSalt(), client.puuid) : regionAccount;
      }
    };
    riot = client;
    const browser = new MatchBrowser({ client, assets });
    // Friends are named by a keyed hash of their account ID: the same ref after a restart, never the ID.
    const salt = settings.friendSalt();
    service = new Service({ client, assets, matchBrowser: browser, friendRef: (id) => friendRef(salt, id) });
    // "Signed in right now" means the app is connected at this moment, not just that it once was.
    accounts = new Accounts({
      file: path.join(userData, 'accounts.json'),
      safeStorage,
      getCurrentId: () => (!FIXTURES && service.snapshot && service.snapshot.status === 'connected' ? client.puuid : null),
    });
    dodgeLog = new DodgeLog({ file: path.join(userData, 'dodge-log.json') });
    // The log only shows the signed-in account's dodges, tagged by a salted hash (never the ID).
    tagDodgeAccount = () => {
      const snap = service && service.snapshot;
      dodgeLog.setAccount(snap && snap.status === 'connected' && client.puuid ? accountTag(settings.friendSalt(), client.puuid) : null);
    };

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
    // The log notes each change of connection state and each new per-page error.
    let lastLogged = '';
    service.on('update', (snap) => {
      const key = [snap.status, snap.reason, snap.clientOnly, snap.live && snap.live.phase].join('|');
      if (key !== lastLogged) {
        lastLogged = key;
        logger.log({ area: 'status', status: snap.status, reason: snap.reason, clientOnly: snap.clientOnly, phase: snap.live && snap.live.phase, message: snap.message });
      }
    });
    service.on('areaError', (ev) => logger.log(Object.assign({ area: 'page-error' }, ev, { area: 'page-error', page: ev.area })));
    // Dodge log: agent select ended without the match starting, and rating reads to settle it.
    service.on('agentSelectEnded', (ev) => {
      try {
        if (!tabOn('dodgelog')) return;
        tagDodgeAccount();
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
        });
        sessionState.penaltiesStale = true;
      } catch {
        /* the log is a convenience */
      }
    });
    service.on('rankRead', (ev) => {
      try {
        if (ev && typeof ev === 'object' && tabOn('dodgelog')) {
          tagDodgeAccount();
          dodgeLog.settle(ev.rr, ev.tier, ev.at);
        }
      } catch {
        /* the same */
      }
    });
    // Rank icons arrive with the other assets; resend once they are in.
    assets.load().then(() => push(true));

    ipcMain.handle('snapshot:get', () => {
      const snap = current();
      // First load of the window: a match already found still counts as handled.
      setImmediate(() => onSnapshot(snap));
      return snap;
    });
    // Store: what your skins are worth (an estimate; read on request, kept 10 minutes in the Service).
    ipcMain.handle('store:worth', async () => {
      if (FIXTURES) return { ok: true, worth: { vp: 44875, skins: 31, fromStore: 27, unpriced: 4, at: Date.now() } };
      if (!tabOn('store')) return { ok: false, code: 'TAB_OFF', message: 'The Store tab is turned off in Settings.' };
      if (gameHeld) return { ok: false, code: 'GAME_MODE', message: 'Paused while you play (Game mode). It loads after the match.' };
      try {
        return { ok: true, worth: await service.accountWorth() };
      } catch (err) {
        return { ok: false, code: (err && err.code) || 'ERROR', message: 'Couldn’t read your skins right now. Try again in a moment.' };
      }
    });
    // Settings → Troubleshooting (1.3.4).
    const diagnostics = () => {
      if (FIXTURES) return fixtureDiagnostics();
      const d = service.diagnostics();
      d.appVersion = app.getVersion();
      d.logFolder = path.join(app.getPath('userData'), 'logs');
      return d;
    };
    ipcMain.handle('diag:get', () => diagnostics());
    ipcMain.handle('diag:reconnect', async () => {
      logger.log({ area: 'app', event: 'reconnect pressed' });
      if (FIXTURES) {
        fixtureFail = null;
        push(true);
        return diagnostics();
      }
      await service.reconnect();
      push(true);
      return diagnostics();
    });
    ipcMain.handle('diag:openLogs', async () => {
      const dir = path.join(app.getPath('userData'), 'logs');
      try {
        fs.mkdirSync(dir, { recursive: true });
        const err = await shell.openPath(dir);
        return { ok: !err, message: err || null };
      } catch (e) {
        return { ok: false, message: 'Could not open the log folder.' };
      }
    });
    ipcMain.handle('diag:copy', () => {
      const text = diagnosticsText(diagnostics(), logger.tail(40));
      clipboard.writeText(text);
      return { ok: true, text };
    });
    ipcMain.handle('refresh', async (_e, what) => {
      if (FIXTURES) return current();
      const allowed = ['store', 'matches', 'all'];
      await service.refresh(allowed.includes(what) ? what : 'all');
      return current();
    });
    // Past matches: your list (page by page) and one match's scoreboard.
    const failed = (err) => {
      logger.log({ area: 'page-error', page: 'career', code: (err && err.code) || 'ERROR', status: (err && err.status) || null, riotCode: (err && err.riotCode) || null });
      return {
        ok: false,
        code: (err && err.code) || 'ERROR',
        message: (err && err.message) || String(err),
        status: (err && err.status) || null,
        retryAt: (err && err.retryAt) || null,
        riotCode: (err && err.riotCode) || null,
      };
    };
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
      // Remakes are read from here every time; they are never stored.
      recentGames.items = items.filter((m) => m && typeof m === 'object').map((m) => ({ id: m.id, at: m.at, map: m.map, mode: m.mode, remake: m.remake === true }));
    };
    const matchesRead = async (page) => {
      if (!validPage(page)) return { ok: false, code: 'BAD_INPUT', message: 'Invalid page' };
      try {
        if (FIXTURES && (fixtureFail === 'rate' || fixtureFail === 'auth')) {
          const e = withFixtureFail({}).errors.career;
          return { ok: false, code: e.code, message: e.message, status: e.status, retryAt: e.retryAt || null, riotCode: e.riotCode || null };
        }
        if (FIXTURES) return await fixtureList(page);
        const r = await browser.list(page);
        if (page === 0) noteRecentGames(r.items);
        return { ok: true, items: r.items, hasMore: !!r.hasMore };
      } catch (err) {
        return failed(err);
      }
    };
    ipcMain.handle('matches', (_e, page) => matchesRead(page));
    const matchRead = async (id) => {
      if (!validMatchId(id)) return { ok: false, code: 'BAD_INPUT', message: 'Invalid match ID' };
      try {
        if (FIXTURES) return await fixtureMatch(id);
        return { ok: true, match: withServer(await browser.detail(id)) };
      } catch (err) {
        return failed(err);
      }
    };
    ipcMain.handle('match', (_e, id) => matchRead(id));
    // A game from a Live match player's recent games: the scoreboard seen from that player's
    // side (their team, their result, rounds), like Career shows your own games. The window
    // names the player only by the match IDs it was shown for them; names of players who hide
    // theirs stay hidden. A game you played yourself opens as in Career.
    ipcMain.handle('live:match', async (_e, arg) => {
      const id = arg && typeof arg === 'object' ? arg.matchId : null;
      const recent = arg && typeof arg === 'object' && Array.isArray(arg.recent) ? arg.recent.slice(0, 30).filter(validMatchId) : [];
      if (!validMatchId(id)) return { ok: false, code: 'BAD_INPUT', message: 'Invalid match ID' };
      try {
        if (FIXTURES) return await fixtureMatch(id);
        let who = typeof service.livePlayerFor === 'function' ? service.livePlayerFor(id, recent) : null;
        if (!who && typeof service.livePlayerFor === 'function') {
          const raw = await browser.details(id).catch(() => null);
          who = service.livePlayerFor(id, recent, raw);
        }
        const hideIds = service.hiddenIds instanceof Set ? [...service.hiddenIds] : [];
        if (!who || who.withYou) return { ok: true, match: withServer(await browser.detail(id, { hideIds })) };
        const match = await browser.detail(id, { accountId: who.id, asOther: true, hideIds });
        return { ok: true, match: withServer(Object.assign(match, { asOther: true })) };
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
      gameMode: settings.getGameMode(),
      closeToTray: settings.getCloseToTray(),
      tabInOnMatch: settings.getTabIn(),
      dodgeButton: settings.getDodge(),
      region: settings.getRegion(),
      theme: settings.getTheme(),
      themeResolved: themeResolved(),
      // discord.appId is your own ID ('' = the one built into Entry, if there is one).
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
      updates: { checkUpdates: settings.getCheckUpdates(), available: updateCheck.available || !!FIXTURE_UPDATE, version: app.getVersion(), kind: FIXTURE_UPDATE_STATE ? 'installed' : COPY_KIND },
      version: app.getVersion(),
    });
    ipcMain.handle('settings:get', () => settingsView());
    // Game mode (on by default): the switch on the Live match page.
    ipcMain.handle('settings:gameMode', (_e, on) => {
      if (typeof on === 'boolean') settings.setGameMode(on);
      if (service && typeof service.setGameMode === 'function') service.setGameMode(settings.getGameMode());
      push(true);
      return settingsView();
    });
    // Close to tray (on by default).
    ipcMain.handle('settings:closeToTray', (_e, on) => {
      if (typeof on === 'boolean') settings.setCloseToTray(on);
      applyTray();
      return settingsView();
    });
    // Bring Entry to the front when a match is found (off unless switched on).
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
    // Past names: look up a Riot ID the user typed (HenrikDev's stored matches).
    ipcMain.handle('pastnames:status', () => {
      if (!tabOn('pastnames')) return { ok: false, code: 'TAB_OFF', message: 'This tab is turned off in Settings.' };
      if (!pastNamesMod) return { ok: false, code: 'UNAVAILABLE', message: 'Past names are not available in this version.' };
      return pastNamesView();
    });
    ipcMain.handle('pastnames:lookup', async (e, text, region) => {
      if (!tabOn('pastnames')) return { ok: false, code: 'TAB_OFF', message: 'This tab is turned off in Settings.' };
      if (!pastNamesMod) return { ok: false, code: 'UNAVAILABLE', message: 'Past names are not available in this version.' };
      if (typeof text !== 'string' || text.length > 40) return { ok: false, code: 'BAD_ID', message: 'Type a Riot ID like name#tag.' };
      const pn = pastNamesFor();
      try {
        // progress while it pages through stored matches: counts and wait seconds only
        const progress = (p) => {
          if (e.sender.isDestroyed()) return;
          const names = Array.isArray(p.names) ? p.names.slice(0, 200).map((n) => ({ name: n.name, tag: n.tag, current: !!n.current, lastSeen: n.lastSeen, act: n.act, matches: n.matches })) : [];
          e.sender.send('pastnames:progress', { checked: Number(p.checked) || 0, total: Number.isFinite(p.total) ? p.total : null, waiting: Number(p.waiting) || 0, monthsLeft: Number.isFinite(p.monthsLeft) ? p.monthsLeft : null, refining: p.refining === true, names });
        };
        return await pn.lookup(text, typeof region === 'string' ? region : null, progress);
      } catch (err) {
        logger.log({ area: 'pastnames', event: 'error', message: String((err && err.message) || err) });
        return { ok: false, code: 'ERROR', message: 'The lookup ran into a problem. Try again.' };
      }
    });
    ipcMain.handle('pastnames:openDashboard', () => {
      if (FIXTURES) return { ok: true, opened: false };
      shell.openExternal('https://api.henrikdev.xyz/dashboard/');
      return { ok: true };
    });
    ipcMain.handle('pastnames:setKey', (_e, key) => {
      if (!pastNamesMod) return { ok: false, code: 'UNAVAILABLE', message: 'Past names are not available in this version.' };
      const k = typeof key === 'string' ? key.trim() : '';
      if (!k) {
        settings.setHenrikKeyBlob(null);
        return pastNamesView();
      }
      if (k.length > 200 || /[\s\u0000-\u001f]/.test(k)) return Object.assign(pastNamesView(), { ok: false, code: 'BAD_KEY', message: 'That doesn’t look like an API key.' });
      let canSave = false;
      try {
        canSave = safeStorage.isEncryptionAvailable();
      } catch {
        canSave = false;
      }
      if (!canSave) return Object.assign(pastNamesView(), { ok: false, code: 'NO_ENCRYPTION', message: 'Windows can’t encrypt the key on this PC, so it wasn’t saved.' });
      settings.setHenrikKeyBlob(safeStorage.encryptString(k).toString('base64'));
      return pastNamesView();
    });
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
          if (tabOn('dodgelog')) tagDodgeAccount();
          if (tabOn('dodgelog')) dodgeLog.record({
            how: 'button',
            at: Date.now(),
            map: live.map,
            mode: live.mode,
            queue,
            rrBefore: rank ? rank.rr : null,
            tierBefore: rank ? rank.tier : null,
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
    const dodgeLogRead = async () => {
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
      tagDodgeAccount();
      const games = recentGames.items && recentGames.account === accountLabel(s) ? recentGames.items : null;
      const last10 = games ? dodgeLog.lastGames(games) : null;
      const items = dodgeLog.list().concat(remakesFrom(games)).sort((a, b) => b.at - a.at);
      const lastLoss = dodgeLog.lastLoss(games);
      const out = { ok: true, items, penalties: penalties || [], queueDelays, last10, lastLoss, checkedAt: penalties || queueDelays ? Date.now() : null };
      // No projected next penalty: there is no recent, credible public description of the escalation.
      return out;
    };
    ipcMain.handle('dodgelog:get', () => dodgeLogRead());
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
      message: 'Sign in to this account once with Entry open, and its matches show here.',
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
    // What's new: the card for this version until it is dismissed.
    ipcMain.handle('whatsnew:get', () => whatsNewFor(app.getVersion(), settings.getSeenVersion()));
    ipcMain.handle('whatsnew:dismiss', () => {
      settings.setSeenVersion(app.getVersion());
      return { ok: true };
    });
    // Restart and install: only once an update was downloaded. Takes nothing from the window.
    ipcMain.handle('update:install', () => {
      const d = installDecision(autoState, { fixtures: FIXTURES });
      if (!d.ok || !d.installing) return d;
      if (!autoUpdater) return { ok: false, code: 'NOT_READY', message: 'No update has been downloaded.' };
      quitting = true; // past Close to tray
      setImmediate(() => {
        try {
          autoUpdater.quitAndInstall(true, true);
        } catch (err) {
          logUpdateError(err);
        }
      });
      return d;
    });
    ipcMain.handle('update:open', (_e, url) => {
      if (!foundUpdate || foundUpdate.kind === 'auto' || url !== foundUpdate.url) return { ok: false, code: 'BAD_INPUT', message: 'Not a release page' };
      if (FIXTURES) return { ok: true, opened: false }; // test runs never open a browser
      if (!updateCheck.allows(url)) return { ok: false, code: 'BAD_INPUT', message: 'Not a release page' };
      shell.openExternal(url);
      return { ok: true };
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
      return { ok: false, code: 'ERROR', message: 'Could not read your friends list. Entry tries again in a moment.' };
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
        const row = Object.assign({}, f, { ref });
        delete row.together;
        delete row.playerRef;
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
        if (typeof service.friendDetail === 'function') extra = (await service.friendDetail(id)) || {};
        else extra = { rank: row ? row.rank : null, stats: null, hasMatches: true };
        const friend = Object.assign({}, row || {}, extra && typeof extra === 'object' ? extra : {}, { ref });
        delete friend.together;
        delete friend.tags;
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
    // A .scoutreplay file someone shared: the id-free source and their notes, checked again by the store.
    ipcMain.handle('replays:import', (_e, doc) => {
      if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return badInput('That file is not a replay.');
      const size = (() => {
        try {
          return JSON.stringify(doc).length;
        } catch {
          return Infinity;
        }
      })();
      if (size > 4 * 1024 * 1024) return badInput('That replay file is too big.');
      const source = doc.source && typeof doc.source === 'object' ? Object.assign({}, doc.source, { matchId: null }) : null;
      return storeCall(getReplays(), replaysUnavailable, 'save', [{ replay: source, name: typeof doc.name === 'string' ? doc.name : '', edits: doc.edits }]);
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

    // Test runs only: switch the fixture's match phase.
    if (FIXTURES) {
      ipcMain.handle('fixtures:phase', (_e, phase) => {
        if (PHASES.includes(phase)) fixtureState.phase = phase;
        push(true);
        return current();
      });
      ipcMain.handle('fixtures:fail', (_e, kind) => {
        fixtureFail = ['rate', 'auth', 'no-tokens', 'no-region', 'no-valorant'].includes(kind) ? kind : null;
        push(true);
        return current();
      });
    }

    nativeTheme.on('updated', () => applyTheme());
    applyTheme();
    applyLoginItem();
    applyServiceTabs();
    if (service && typeof service.setGameMode === 'function') service.setGameMode(settings.getGameMode());
    createWindow({ minimized: START_MINIMIZED });
    applyTray();
    applyDiscord();
    maybeCheckUpdates();
    if (!FIXTURES) service.start();
  });

  app.on('window-all-closed', () => {
    dropTray();
    if (service) service.stop();
    stopDiscord();
    app.quit();
  });

  // A fixture-mode folder is removed.
  app.on('will-quit', () => {
    stopFriendsTimer();
    if (fixtureDir) {
      try {
        fs.rmSync(fixtureDir, { recursive: true, force: true });
      } catch {
        /* temp folder: the system cleans it */
      }
    }
  });
}
