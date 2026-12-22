'use strict';
// Talks to the Riot Client that is already running on this PC.
//
// 1. Reads the lockfile the Riot Client writes while it is open.
// 2. Asks the local client (127.0.0.1 only) for the signed-in session's tokens.
// 3. Uses those tokens for a fixed list of read-only requests to Riot's servers.
// 4. Reads your friends list and their presences from the local client (LOCAL_READS).
//
// Nothing here asks for, stores or sends a password, and the request allowlist
// below makes it impossible to queue, pick or lock an agent, chat, invite, or
// change a loadout.
//
// The exceptions are dedicated methods with their own fixed requests, so remote()
// below still refuses them:
//  - dodge(): leaves agent select, exactly like closing the game would (the usual
//    RR loss and queue timeout apply). Only after you hold the Dodge button down.
//  - getSettings() / putSettings(): read and write YOUR OWN game settings
//    (Ares.PlayerSettings on Riot's player-preferences server), for Settings
//    sync. Writing only ever happens on a button press, and the caller backs up
//    the current settings first.
//
// Riot-Client-only mode: when the Riot Client is open and signed in but
// VALORANT itself is not running, the region remembered from the last time the
// game ran is used, so the store, ranked history and match pages still work.
// The session tokens come from the same local read as always.

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const prefs = require('./prefs');

// Platform descriptor the game client itself sends (base64 of a small JSON blob).
const CLIENT_PLATFORM =
  'ew0KCSJwbGF0Zm9ybVR5cGUiOiAiUEMiLA0KCSJwbGF0Zm9ybU9TIjogIldpbmRvd3MiLA0KCSJwbGF0Zm9ybU9TVmVyc2lvbiI6ICIxMC4wLjE5MDQyLjEuMjU2LjY0Yml0IiwNCgkicGxhdGZvcm1DaGlwc2V0IjogIlVua25vd24iDQp9';

const SHARDS = { na: 'na', latam: 'na', br: 'na', eu: 'eu', ap: 'ap', kr: 'kr', pbe: 'pbe' };
const REGIONS = Object.keys(SHARDS); // every region VALORANT runs in

/** A region string we know, lower-cased; anything else gives null. */
function knownRegion(value) {
  if (typeof value !== 'string') return null;
  const r = value.trim().toLowerCase();
  return REGIONS.includes(r) ? r : null;
}

const ID = '[0-9a-fA-F-]{36}';

// The only paths this app reads from the local Riot Client (127.0.0.1). All GET.
// The three chat reads are for party grouping and the Friends page: your
// friends list, their presences and how many friend requests are waiting.
const LOCAL_READS = new Set([
  '/product-session/v1/external-sessions',
  '/entitlements/v1/token',
  // 1.3.4 fallbacks, only read when the usual reads above are not enough:
  // the signed-in access token (when the entitlements read fails) and the
  // account's region (when the game's launch arguments name none).
  '/rso-auth/v1/authorization/access-token',
  '/riotclient/region-locale',
  '/chat/v4/presences',
  '/chat/v4/friends',
  '/chat/v4/friendrequests',
]);
// The only remote requests this app is able to make. All of them read data.
// (The name lookup is a PUT and the newer storefront is a POST because that is
// how Riot's servers expose those reads; neither changes anything.)
const ALLOWED = [
  ['glz', 'GET', new RegExp(`^pregame/v1/players/${ID}$`)],
  ['glz', 'GET', new RegExp(`^pregame/v1/matches/${ID}$`)],
  ['glz', 'GET', new RegExp(`^core-game/v1/players/${ID}$`)],
  ['glz', 'GET', new RegExp(`^core-game/v1/matches/${ID}$`)],
  ['glz', 'GET', new RegExp(`^parties/v1/players/${ID}$`)],
  ['glz', 'GET', new RegExp(`^parties/v1/parties/${ID}$`)],
  ['pd', 'GET', new RegExp(`^mmr/v1/players/${ID}$`)],
  ['pd', 'GET', new RegExp(`^mmr/v1/players/${ID}/competitiveupdates$`)],
  ['pd', 'GET', new RegExp(`^account-xp/v1/players/${ID}$`)],
  ['pd', 'GET', new RegExp(`^store/v2/storefront/${ID}$`)],
  ['pd', 'GET', new RegExp(`^match-history/v1/history/${ID}$`)],
  ['pd', 'GET', new RegExp(`^match-details/v1/matches/${ID}$`)],
  ['pd', 'POST', new RegExp(`^store/v3/storefront/${ID}$`)],
  // 0.7.0, all reads: wallet balances, owned skins (for the account-worth estimate) and the store's price list.
  ['pd', 'GET', new RegExp(`^store/v1/wallet/${ID}$`)],
  ['pd', 'GET', new RegExp(`^store/v1/entitlements/${ID}/e7c63390-eda7-46e0-bb7a-a6abdacd2433$`)],
  ['pd', 'GET', /^store\/v1\/offers\/?$/],
  ['pd', 'PUT', /^name-service\/v2\/players$/],
  ['pd', 'GET', /^restrictions\/v3\/penalties$/],
  ['shared', 'GET', /^content-service\/v3\/content$/],
];

// Riot's player-preferences servers. Open-source settings tools use either the
// regional hosts or the older global one, and any of them serves every region;
// the nearest goes first and the others are fallbacks.
const PREFS_HOSTS = {
  usw2: 'https://player-preferences-usw2.pp.sgp.pvp.net',
  euc1: 'https://player-preferences-euc1.pp.sgp.pvp.net',
  global: 'https://playerpreferences.riotgames.com',
};
const PREFS_GET = 'playerPref/v3/getPreference/Ares.PlayerSettings';
const PREFS_PUT = 'playerPref/v3/savePreference';

function prefsHostsFor(region) {
  const near = ['eu', 'ap', 'kr'].includes(region) ? 'euc1' : 'usw2';
  const far = near === 'euc1' ? 'usw2' : 'euc1';
  return [PREFS_HOSTS[near], PREFS_HOSTS[far], PREFS_HOSTS.global];
}

class RiotError extends Error {
  constructor(code, message, status) {
    super(message);
    this.name = 'RiotError';
    this.code = code;
    this.status = status;
  }
}

// Riot's entitlements service: turns an access token into an entitlements token.
// Only used when the local client's own entitlements read fails (1.3.4 fallback).
const ENTITLEMENTS_URL = 'https://entitlements.auth.riotgames.com/api/token/v1';

// The version the game itself reports, e.g. release-11.10-shipping-14-3456789.
const VERSION_RE = /^release-\d{2}\.\d{2}-shipping-[0-9a-z.-]+$/i;
const UUID_RE = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g;

// Rate limiting: wait at least Retry-After; without one, 30 s, doubling per repeat, at most 10 min.
// Full matches (match-details) have a limit of their own, by the minute: a full lobby's recent games
// used to go over it, and then nothing at all could be read for 60 s. Background reads stay under this.
const DETAILS_PER_MIN = 65;
const MINUTE = 60 * 1000;
const REPEAT_LOG_MS = 30 * MINUTE; // the same connection failure is written to the log at most this often
const COOL_BASE_MS = 30 * 1000;
const COOL_MAX_MS = 10 * 60 * 1000;
// Tokens last about an hour; read them again well before that.
const AUTH_MAX_AGE_MS = 30 * 60 * 1000;
// The game's version is read again this often (and whenever Riot refuses a request).
const VERSION_MAX_AGE_MS = 15 * 60 * 1000;

/**
 * The VALORANT session among the Riot Client's sessions, or null. Matches the
 * product id case-insensitively, the session's key, the launch arguments
 * (-ares-deployment, -product=valorant) or the executable path.
 */
function findGameSession(sessions) {
  if (!sessions || typeof sessions !== 'object') return null;
  const list = Array.isArray(sessions) ? sessions.map((v, i) => [String(i), v]) : Object.entries(sessions);
  const isGame = ([key, s]) => {
    if (!s || typeof s !== 'object') return false;
    const pid = String(s.productId || s.product || '').toLowerCase();
    if (pid === 'valorant') return true;
    if (pid && pid !== 'valorant' && pid !== '') return false; // another product (riot_client, league_of_legends, ...)
    if (/valorant/i.test(key)) return true;
    const lc = s.launchConfiguration || {};
    const args = Array.isArray(lc.arguments) ? lc.arguments : [];
    if (args.some((a) => typeof a === 'string' && (/^-ares-deployment=/i.test(a) || /^-product=valorant$/i.test(a)))) return true;
    return typeof lc.executable === 'string' && /valorant/i.test(lc.executable) && !/riotclient/i.test(lc.executable);
  };
  const hit = list.find(isGame);
  return hit ? hit[1] : null;
}

/** A region from launch arguments (-ares-deployment=eu, or the same as two arguments). */
function regionFromArgs(args) {
  if (!Array.isArray(args)) return null;
  for (let i = 0; i < args.length; i++) {
    const a = typeof args[i] === 'string' ? args[i].trim() : '';
    let m = /^-ares-deployment=(.+)$/i.exec(a);
    if (m) {
      const r = knownRegion(m[1]);
      if (r) return r;
    }
    if (/^-ares-deployment$/i.test(a) && knownRegion(args[i + 1])) return knownRegion(args[i + 1]);
  }
  return null;
}

/**
 * What the game's own log says: { version, region, shard }, any of them null.
 * The log has "CI server version: release-11.10-14-3456789" (no "shipping") and
 * request URLs such as https://glz-eu-1.eu.a.pvp.net. The last mention wins.
 */
function parseShooterLog(text) {
  const out = { version: null, region: null, shard: null };
  if (typeof text !== 'string' || !text) return out;
  let m;
  const vre = /CI server version:\s*(release-[0-9A-Za-z.\-]+)/g;
  while ((m = vre.exec(text))) out.version = m[1];
  if (out.version && !/-shipping-/i.test(out.version)) {
    const parts = out.version.split('-');
    parts.splice(2, 0, 'shipping');
    out.version = parts.join('-');
  }
  if (out.version && !VERSION_RE.test(out.version)) out.version = null;
  const gre = /https:\/\/glz-([a-z]+)-1\.([a-z]+)\.a\.pvp\.net/g;
  while ((m = gre.exec(text))) {
    if (knownRegion(m[1])) {
      out.region = m[1];
      out.shard = m[2];
    }
  }
  if (!out.shard) {
    const pre = /https:\/\/pd\.([a-z]+)\.a\.pvp\.net/g;
    while ((m = pre.exec(text))) out.shard = m[1];
  }
  return out;
}

/** The Riot Client's account region (/riotclient/region-locale) as a VALORANT region, or null. */
function regionFromLocale(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const raw = String(obj.region || obj.webRegion || '').trim().toLowerCase();
  if (!raw) return null;
  if (knownRegion(raw)) return raw;
  const MAP = {
    euw: 'eu', eune: 'eu', tr: 'eu', ru: 'eu', me: 'eu', me1: 'eu', eu1: 'eu',
    na1: 'na', oc: 'ap', oc1: 'ap', oce: 'ap', jp: 'ap', jp1: 'ap', sg: 'ap', sg2: 'ap', ph: 'ap', ph2: 'ap', th: 'ap', th2: 'ap', tw: 'ap', tw2: 'ap', vn: 'ap', vn2: 'ap',
    kr1: 'kr', br1: 'br', la1: 'latam', la2: 'latam', lan: 'latam', las: 'latam',
  };
  return MAP[raw] || null;
}

/** Retry-After (seconds or an HTTP date) in ms from now, or null. */
function parseRetryAfter(value, now = Date.now()) {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (Number.isFinite(n) && n >= 0) return Math.min(n * 1000, 60 * 60 * 1000);
  const at = Date.parse(String(value));
  if (Number.isFinite(at)) return Math.max(0, Math.min(at - now, 60 * 60 * 1000));
  return null;
}

/** The account ID ("sub") inside an access token, or null. The token is never kept for this. */
function jwtSubject(token) {
  try {
    const part = String(token).split('.')[1];
    if (!part) return null;
    const claims = JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    return claims && typeof claims.sub === 'string' ? claims.sub : null;
  } catch {
    return null;
  }
}

/** A request path with IDs and query values taken out, for the log: mmr/v1/players/{id}?queue=… */
function pathTemplate(suffix) {
  const [p, q] = String(suffix || '').split('?');
  const bare = p.replace(UUID_RE, '{id}');
  if (!q) return bare;
  const keys = q.split('&').map((kv) => kv.split('=')[0]).filter(Boolean);
  return bare + '?' + keys.map((k) => k + '=…').join('&');
}

/** Riot's error code from a response body (errorCode, or the httpStatus/message pair), or null. */
function riotErrorCode(text) {
  if (!text) return null;
  try {
    const j = JSON.parse(text);
    const c = j && (j.errorCode || j.error || j.code);
    return typeof c === 'string' && /^[A-Za-z0-9_.-]{1,60}$/.test(c) ? c : null;
  } catch {
    const m = /\b([A-Z][A-Z0-9_]{3,40})\b/.exec(String(text));
    return m ? m[1] : null;
  }
}

function defaultLockfilePath() {
  const base = process.env.LOCALAPPDATA || '';
  return path.join(base, 'Riot Games', 'Riot Client', 'Config', 'lockfile');
}

/** Where VALORANT writes its log (Windows), or null when there is no LOCALAPPDATA. */
function defaultShooterLogPath() {
  const base = process.env.LOCALAPPDATA;
  return base ? path.join(base, 'VALORANT', 'Saved', 'Logs', 'ShooterGame.log') : null;
}

function isAllowed(kind, method, suffix) {
  const bare = suffix.split('?')[0];
  return ALLOWED.some(([k, m, re]) => k === kind && m === method && re.test(bare));
}

class RiotClient {
  /**
   * @param {object} [opts]
   * @param {string} [opts.lockfilePath]  where the Riot Client lockfile lives
   * @param {object} [opts.urls]          {pd, glz, shared} base URLs (tests only)
   * @param {Function} [opts.fetch]       fetch implementation
   * @param {Function} [opts.getClientVersion] async () => version string
   * @param {() => (string|null)} [opts.getSavedRegion] region remembered from the last time the game ran
   * @param {(region: string) => void} [opts.onRegion]  told the region whenever the game is running
   */
  constructor(opts = {}) {
    this.lockfilePath = opts.lockfilePath || defaultLockfilePath();
    this.shooterLogPath = opts.shooterLogPath !== undefined ? opts.shooterLogPath : defaultShooterLogPath();
    this.urls = opts.urls || null;
    this.fetch = opts.fetch || globalThis.fetch.bind(globalThis);
    this.getClientVersion = opts.getClientVersion || (async () => null);
    this.getSavedRegion = typeof opts.getSavedRegion === 'function' ? opts.getSavedRegion : () => null;
    this.onRegion = typeof opts.onRegion === 'function' ? opts.onRegion : () => {};
    // Tests replace the loopback request: (pathname, lock, timeoutMs) => Promise<json>.
    this.localRequest = typeof opts.localRequest === 'function' ? opts.localRequest : null;
    // Diagnostics: told about every step and request, never tokens or IDs (see logEvent).
    this.logger = typeof opts.log === 'function' ? opts.log : null;
    this.now = typeof opts.now === 'function' ? opts.now : Date.now;
    this.wait = typeof opts.wait === 'function' ? opts.wait : (ms) => new Promise((r) => setTimeout(r, ms));
    this.reportedRegion = null; // last region handed to onRegion, so it is told once per change
    this.cool = {}; // kind -> { until, strikes }: Riot said "too many requests"
    this.lastFailure = null; // { step, code, message, at }: why the last connect() failed
    this.saidFailure = null; // the last failure written to the log
    this.detailsAt = []; // when the full matches of the last minute were asked for
    this.detailsMax = DETAILS_PER_MIN;
    this.reset();
  }

  reset() {
    this.lock = null;
    this.auth = null; // { accessToken, entitlement, puuid }
    this.authAt = 0;
    this.authSource = null; // 'entitlements' | 'access-token'
    this.region = null;
    this.regionSource = null; // 'launch-args' | 'game-log' | 'riot-client' | 'saved'
    this.shard = null;
    this.clientVersion = null;
    this.versionSource = null; // 'session' | 'game-log' | 'valorant-api' | 'session-raw'
    this.versionAt = 0;
    this.clientOnly = false; // true while running from the Riot Client without the game
    this.prefsAuth = null; // tokens for Settings sync, read fresh before each use
    this.gameSession = null;
    this.logCache = null; // { at, info } from ShooterGame.log
  }

  /** Hand a diagnostics event to the logger. Never includes tokens, passwords or account IDs. */
  logEvent(ev) {
    if (!this.logger) return;
    try {
      this.logger(ev);
    } catch {
      /* logging never breaks the app */
    }
  }

  /** Remember why connect() failed, log it, and throw the error. */
  fail(step, code, message) {
    const e = new RiotError(code, message);
    e.step = step;
    this.lastFailure = { step, code, message, at: this.now() };
    // with the game closed this happens every 10 s: once in the log is enough
    const said = this.saidFailure;
    if (!said || said.text !== step + code + message || this.now() - said.at > REPEAT_LOG_MS) {
      this.saidFailure = { text: step + code + message, at: this.now() };
      this.logEvent({ area: 'connect', step, code, message });
    }
    throw e;
  }

  /** ms until requests to this service may go out again (Riot rate limit), 0 if now. */
  cooldownLeft(kind) {
    const c = this.cool[kind];
    return c ? Math.max(0, c.until - this.now()) : 0;
  }

  /** ms until a background read of a full match keeps under Riot's limit for them, 0 if now. */
  detailsWait() {
    const t = this.now();
    while (this.detailsAt.length && this.detailsAt[0] <= t - MINUTE) this.detailsAt.shift();
    const over = this.detailsAt.length - this.detailsMax;
    return over < 0 ? 0 : this.detailsAt[over] + MINUTE - t;
  }

  /** The longest rate-limit wait across services: { kind, until } or null. */
  rateLimit() {
    let best = null;
    for (const [kind, c] of Object.entries(this.cool)) {
      if (c.until > this.now() && (!best || c.until > best.until)) best = { kind, until: c.until };
    }
    return best;
  }

  rateError(kind) {
    const until = this.cool[kind] ? this.cool[kind].until : this.now();
    const secs = Math.max(1, Math.ceil((until - this.now()) / 1000));
    const e = new RiotError('RATE_LIMITED', `Riot is limiting requests. Retrying in ${secs}s.`, 429);
    e.retryAt = until;
    return e;
  }

  /** Riot answered 429: wait Retry-After, or back off 30 s, 60 s, 120 s … up to 10 min. */
  noteRateLimit(kind, retryAfter, details = false) {
    const c = this.cool[kind] || { until: 0, strikes: 0 };
    c.strikes = Math.min(c.strikes + 1, 8);
    const backoff = Math.min(COOL_BASE_MS * 2 ** (c.strikes - 1), COOL_MAX_MS);
    const told = parseRetryAfter(retryAfter, this.now());
    c.until = this.now() + Math.max(told != null ? told : backoff, told != null ? 1000 : 0);
    this.cool[kind] = c;
    let sent;
    if (details) {
      // the limit is lower than thought: stay well under what was sent this time
      this.detailsWait();
      sent = this.detailsAt.length;
      this.detailsMax = Math.max(20, Math.min(this.detailsMax, Math.floor(sent * 0.8)));
    }
    this.logEvent({ area: 'rate-limit', kind, waitMs: c.until - this.now(), strikes: c.strikes, matchesLastMinute: sent });
  }

  /** What the Troubleshooting section shows. No tokens, no IDs. */
  info() {
    const rl = this.rateLimit();
    return {
      lockfile: !!this.readLockfile(),
      signedIn: !!this.auth,
      tokenSource: this.authSource,
      tokenAgeMs: this.authAt ? this.now() - this.authAt : null,
      clientOnly: this.clientOnly,
      region: this.region,
      regionSource: this.regionSource,
      shard: this.shard,
      clientVersion: this.clientVersion || null,
      versionSource: this.versionSource,
      rateLimitedUntil: rl ? rl.until : null,
      lastFailure: this.lastFailure,
    };
  }

  /**
   * Start over: forget the lockfile, tokens, region and version and read them all
   * again. Rate-limit waits are kept (Riot decides those), but their back-off resets.
   */
  async reconnect() {
    this.reset();
    for (const c of Object.values(this.cool)) c.strikes = 0;
    this.logEvent({ area: 'connect', step: 'reconnect' });
    await this.connect();
  }

  /** The remembered region, if it is one we know. Never throws. */
  savedRegion() {
    try {
      return knownRegion(this.getSavedRegion());
    } catch {
      return null;
    }
  }

  /** Hand the game's region to whoever remembers it. Only known regions, once per change. */
  reportRegion(region) {
    if (region === this.reportedRegion || !knownRegion(region)) return;
    this.reportedRegion = region;
    try {
      this.onRegion(region);
    } catch {
      /* remembering the region is a nicety */
    }
  }

  get puuid() {
    return this.auth ? this.auth.puuid : null;
  }

  readLockfile() {
    let raw;
    try {
      raw = fs.readFileSync(this.lockfilePath, 'utf8');
    } catch {
      return null;
    }
    // name:pid:port:password:protocol
    const parts = raw.trim().split(':');
    if (parts.length < 5) return null;
    const port = Number(parts[2]);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
    return { port, password: parts[3], protocol: parts[4] };
  }

  /** GET a path from the local Riot Client. Only ever connects to 127.0.0.1, only for LOCAL_READS. */
  local(pathname, lockOverride, timeoutMs = 4000) {
    if (typeof pathname !== 'string' || !LOCAL_READS.has(pathname)) {
      return Promise.reject(new RiotError('BLOCKED', 'Local read not on the allowlist'));
    }
    const lock = lockOverride || this.lock;
    if (!lock) return Promise.reject(new RiotError('NO_CLIENT', 'Riot Client is not running'));
    if (this.localRequest) return this.localRequest(pathname, lock, timeoutMs);
    return new Promise((resolve, reject) => {
      const req = https.request(
        {
          host: '127.0.0.1',
          port: lock.port,
          path: pathname,
          method: 'GET',
          headers: {
            Authorization: 'Basic ' + Buffer.from('riot:' + lock.password).toString('base64'),
            Accept: 'application/json',
          },
          // The local client uses a self-signed certificate. This relaxed check
          // applies to this one loopback connection and nothing else.
          rejectUnauthorized: false,
          timeout: timeoutMs,
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            if (res.statusCode < 200 || res.statusCode >= 300) {
              return reject(new RiotError('LOCAL_HTTP', `Local client answered ${res.statusCode}`, res.statusCode));
            }
            try {
              resolve(text ? JSON.parse(text) : null);
            } catch {
              reject(new RiotError('LOCAL_PARSE', 'Local client sent something unreadable'));
            }
          });
        }
      );
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', (e) => reject(new RiotError('LOCAL_DOWN', 'Could not reach the local client: ' + e.message)));
      req.end();
    });
  }

  /**
   * One of the chat reads (friends, presences, friend requests). Needs only the
   * Riot Client: no game, no region, no tokens. The lockfile is read fresh, so
   * this works before the polling has connected. NO_CLIENT if it isn't open.
   */
  async chat(pathname) {
    if (!/^\/chat\/v4\/(friends|presences|friendrequests)$/.test(String(pathname)) || !LOCAL_READS.has(pathname)) {
      throw new RiotError('BLOCKED', 'Local read not on the allowlist');
    }
    const lock = this.readLockfile();
    if (!lock) throw new RiotError('NO_CLIENT', 'Riot Client is not running');
    try {
      return await this.local(pathname, lock);
    } catch (e) {
      if (e instanceof RiotError && (e.code === 'LOCAL_DOWN' || e.status === 401)) throw new RiotError('NO_CLIENT', 'Riot Client is not running');
      throw e;
    }
  }

  /**
   * A local read that tolerates a busy Riot Client: on a timeout or a refused
   * connection the lockfile is read again (the client may have restarted on a
   * new port and password) and the read is tried once more with a longer wait.
   */
  async localRetry(pathname) {
    try {
      return await this.local(pathname);
    } catch (e) {
      if (!(e instanceof RiotError) || !(e.code === 'LOCAL_DOWN' || e.status === 401 || e.status === 403)) throw e;
      const lock = this.readLockfile();
      if (!lock) throw e;
      this.lock = lock;
      return this.local(pathname, lock, 8000);
    }
  }

  /** Make sure we know the lockfile, the region and have fresh-enough tokens. */
  async connect() {
    const lock = this.readLockfile();
    if (!lock) {
      this.reset();
      this.fail('lockfile', 'NO_CLIENT', 'Riot Client is not running');
    }
    if (this.lock && (this.lock.port !== lock.port || this.lock.password !== lock.password)) {
      this.logEvent({ area: 'connect', step: 'lockfile', note: 'lockfile changed' });
      this.reset();
    }
    this.lock = lock;

    let sessions;
    try {
      sessions = await this.localRetry('/product-session/v1/external-sessions');
    } catch (e) {
      this.reset(); // stale lockfile, or the client is still starting
      this.fail('sessions', 'NO_CLIENT', 'Riot Client is not running' + (e && e.message ? ` (${e.message})` : ''));
    }
    const game = findGameSession(sessions);
    this.gameSession = game;
    const wasClientOnly = this.clientOnly;

    if (!game) {
      // Game closed: carry on only if we remember which region this PC plays in.
      const region = this.savedRegion();
      if (!region) {
        this.auth = null;
        this.clientOnly = false;
        const e = new RiotError('NO_GAME', 'VALORANT is not running');
        e.reason = 'no-valorant';
        e.step = 'sessions';
        this.lastFailure = { step: 'sessions', code: 'NO_GAME', reason: 'no-valorant', message: e.message, at: this.now() };
        throw e;
      }
      // Without the game, someone can sign out and in as another account while
      // this app keeps running, so the tokens are read again on every pass
      // (one loopback request). No tokens means not signed in: NO_GAME.
      try {
        await this.refreshAuth({ fallback: false });
      } catch (e) {
        this.clientOnly = false;
        e.reason = 'no-valorant';
        throw e;
      }
      this.region = region;
      this.regionSource = 'saved';
      this.shard = SHARDS[region] || region;
      this.clientOnly = true;
    } else {
      // Coming back from client-only mode, read the tokens again: the game's
      // session is the one that counts from here on. Tokens are also read again
      // every 30 minutes, before Riot's one-hour expiry.
      if (!this.auth || wasClientOnly || this.now() - this.authAt > AUTH_MAX_AGE_MS) {
        try {
          await this.refreshAuth({ fallback: true });
        } catch (e) {
          e.reason = 'no-tokens';
          if (this.lastFailure) this.lastFailure.reason = 'no-tokens';
          throw e;
        }
      }
      this.clientOnly = false;
      if (!this.region || wasClientOnly || this.regionSource === 'saved') await this.detectRegion(game);
    }

    if (!this.clientVersion || this.now() - this.versionAt > VERSION_MAX_AGE_MS) await this.detectVersion(game);
    this.lastFailure = null;
    this.saidFailure = null;
  }

  /** The game's log, read at most every 30 s. { version, region, shard }. Never throws. */
  readShooterLog() {
    const now = this.now();
    if (this.logCache && now - this.logCache.at < 30 * 1000) return this.logCache.info;
    let info = { version: null, region: null, shard: null };
    if (this.shooterLogPath) {
      try {
        const st = fs.statSync(this.shooterLogPath);
        const max = 32 * 1024 * 1024;
        let text;
        if (st.size <= max) text = fs.readFileSync(this.shooterLogPath, 'utf8');
        else {
          // A huge log: its start (the version line) and its end (recent request URLs).
          const fd = fs.openSync(this.shooterLogPath, 'r');
          try {
            const head = Buffer.alloc(4 * 1024 * 1024);
            const tail = Buffer.alloc(8 * 1024 * 1024);
            fs.readSync(fd, head, 0, head.length, 0);
            fs.readSync(fd, tail, 0, tail.length, st.size - tail.length);
            text = head.toString('utf8') + '\n' + tail.toString('utf8');
          } finally {
            fs.closeSync(fd);
          }
        }
        info = parseShooterLog(text);
      } catch {
        /* no log (yet), or it is being rotated */
      }
    }
    this.logCache = { at: now, info };
    return info;
  }

  /**
   * Work out the region of the running game: its launch arguments, then the
   * game's log, then the Riot Client's account region, then the region
   * remembered for this account. NO_REGION if none of them says.
   */
  async detectRegion(game) {
    const args = (game && game.launchConfiguration && game.launchConfiguration.arguments) || [];
    let region = regionFromArgs(args);
    let source = region ? 'launch-args' : null;
    let shard = null;
    if (!region) {
      const log = this.readShooterLog();
      if (log.region) {
        region = log.region;
        shard = log.shard;
        source = 'game-log';
      }
    }
    if (!region) {
      try {
        region = regionFromLocale(await this.local('/riotclient/region-locale'));
        if (region) source = 'riot-client';
      } catch {
        region = null;
      }
    }
    if (!region) {
      region = this.savedRegion();
      if (region) source = 'saved';
    }
    if (!region) {
      const e = new RiotError('NO_REGION', 'Could not work out your VALORANT region');
      e.reason = 'no-region';
      e.step = 'region';
      this.lastFailure = { step: 'region', code: 'NO_REGION', reason: 'no-region', message: e.message, at: this.now() };
      this.logEvent({ area: 'connect', step: 'region', code: 'NO_REGION' });
      throw e;
    }
    if (source !== this.regionSource || region !== this.region) this.logEvent({ area: 'connect', step: 'region', region, source });
    this.region = region;
    this.regionSource = source;
    this.shard = shard && /^[a-z]{2,5}$/.test(shard) ? shard : SHARDS[region] || region;
    if (source !== 'saved') this.reportRegion(region);
  }

  /**
   * The version to send as X-Riot-ClientVersion: the running game's own (its
   * session, then its log), then valorant-api.com, then whatever the session says.
   */
  async detectVersion(game) {
    let v = null;
    let source = null;
    const sv = game && typeof game.version === 'string' ? game.version.trim() : '';
    if (VERSION_RE.test(sv)) {
      v = sv;
      source = 'session';
    }
    if (!v) {
      const log = this.readShooterLog();
      if (log.version) {
        v = log.version;
        source = 'game-log';
      }
    }
    if (!v) {
      try {
        v = await this.getClientVersion();
      } catch {
        v = null;
      }
      if (v) source = 'valorant-api';
    }
    if (!v && sv) {
      v = sv;
      source = 'session-raw';
    }
    if (v !== this.clientVersion) this.logEvent({ area: 'connect', step: 'version', version: v || null, source });
    this.clientVersion = v || '';
    this.versionSource = source;
    this.versionAt = this.now();
  }

  /**
   * Read the signed-in session's tokens. The usual way is the local
   * entitlements read; when it fails (or the answer is incomplete) and
   * `fallback` is on, it is tried again with a fresh lockfile, then the local
   * access token is turned into an entitlements token by Riot's entitlements
   * service (the same exchange the game does).
   */
  async refreshAuth({ fallback = true } = {}) {
    const take = (t) => {
      if (!t || typeof t !== 'object') return null;
      const accessToken = t.accessToken || t.access_token;
      const entitlement = t.token || t.entitlements_token || t.entitlementsToken;
      const puuid = t.subject || t.sub || (accessToken ? jwtSubject(accessToken) : null);
      return accessToken && entitlement && puuid ? { accessToken, entitlement, puuid } : null;
    };
    let why = 'no answer';
    try {
      const got = take(fallback ? await this.localRetry('/entitlements/v1/token') : await this.local('/entitlements/v1/token'));
      if (got) return this.setAuth(got, 'entitlements');
      why = 'incomplete answer';
    } catch (e) {
      why = e && e.status ? `local ${e.status}` : (e && e.code) || 'error';
    }
    this.logEvent({ area: 'connect', step: 'tokens', note: 'entitlements read failed', why });
    if (fallback) {
      try {
        const got = await this.tokensFromAccessToken();
        if (got) return this.setAuth(got, 'access-token');
      } catch (e) {
        why += `; fallback: ${(e && e.code) || 'error'}${e && e.status ? ' ' + e.status : ''}`;
      }
    }
    this.auth = null;
    this.authAt = 0;
    const e = new RiotError('NO_GAME', 'Not signed in to VALORANT yet');
    e.step = 'tokens';
    e.detail = why;
    this.lastFailure = { step: 'tokens', code: 'NO_GAME', message: 'Sign-in tokens unavailable (' + why + ')', at: this.now() };
    this.logEvent({ area: 'connect', step: 'tokens', code: 'NO_GAME', why });
    throw e;
  }

  setAuth(got, source) {
    // Held in memory only. Never written to disk or logged.
    this.auth = got;
    this.authAt = this.now();
    if (source !== this.authSource) this.logEvent({ area: 'connect', step: 'tokens', source });
    this.authSource = source;
  }

  /** Fallback: the local access token, exchanged for an entitlements token. */
  async tokensFromAccessToken() {
    const t = await this.localRetry('/rso-auth/v1/authorization/access-token');
    const accessToken = t && (t.token || t.accessToken || t.access_token);
    if (!accessToken) throw new RiotError('NO_GAME', 'No access token');
    const puuid = jwtSubject(accessToken);
    if (!puuid) throw new RiotError('NO_GAME', 'Access token without an account');
    const url = (this.urls && this.urls.entitlements) || ENTITLEMENTS_URL;
    let res;
    try {
      res = await this.fetch(url, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
        body: '{}',
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      throw new RiotError('NETWORK', "Couldn't reach Riot's entitlements service");
    }
    this.logEvent({ area: 'request', kind: 'entitlements', method: 'POST', path: 'api/token/v1', status: res.status });
    if (!res.ok) throw new RiotError('HTTP', `Entitlements service answered ${res.status}`, res.status);
    const j = await res.json().catch(() => null);
    const entitlement = j && (j.entitlements_token || j.token);
    if (!entitlement) throw new RiotError('NO_GAME', 'No entitlements token');
    return { accessToken, entitlement, puuid };
  }

  base(kind, shard) {
    if (this.urls) return this.urls[kind];
    if (kind === 'pd') return `https://pd.${shard || this.shard}.a.pvp.net`;
    if (kind === 'shared') return `https://shared.${this.shard}.a.pvp.net`;
    if (kind === 'glz') return `https://glz-${this.region}-1.${this.shard}.a.pvp.net`;
    throw new RiotError('BAD_KIND', 'Unknown service ' + kind);
  }

  /**
   * One read-only request to Riot's servers. Returns parsed JSON, or null on 404
   * (which is how the servers say "you are not in that phase right now").
   */
  async remote(kind, suffix, opts = {}) {
    const method = (opts.method || 'GET').toUpperCase();
    if (!isAllowed(kind, method, suffix)) {
      throw new RiotError('BLOCKED', `Request not on the read-only allowlist: ${method} ${kind}/${suffix.split('?')[0]}`);
    }
    return this.send(kind, suffix, Object.assign({}, opts, { method }));
  }

  /**
   * Leave agent select (dodge). Only this exact request, for the match you are
   * in; the caller checks you are really in agent select first. Returns true.
   */
  async dodge(matchId) {
    if (typeof matchId !== 'string' || !new RegExp(`^${ID}$`).test(matchId)) {
      throw new RiotError('BAD_INPUT', 'Not a match ID');
    }
    const r = await this.send('glz', `pregame/v1/matches/${matchId}/quit`, { method: 'POST', empty: true });
    if (r === null) throw new RiotError('NOT_IN_AGENT_SELECT', 'You are no longer in agent select');
    return true;
  }

  /**
   * Is VALORANT itself running right now? One fresh loopback read of the Riot
   * Client's sessions. No Riot Client means no game: false.
   */
  async isGameRunning() {
    const lock = this.readLockfile();
    if (!lock) return false;
    let sessions;
    try {
      sessions = await this.local('/product-session/v1/external-sessions', lock);
    } catch {
      return false;
    }
    return !!findGameSession(sessions);
  }

  /**
   * The account signed in to the Riot Client right now, read fresh (someone may
   * have switched accounts a moment ago). Works with the game closed and does
   * not need a region. Its tokens are kept apart from the ones the polling uses.
   * Returns the account ID (main process only; never sent to the window).
   */
  async prefsSession() {
    const lock = this.readLockfile();
    if (!lock) {
      this.prefsAuth = null;
      throw new RiotError('NO_CLIENT', 'Riot Client is not running');
    }
    let t;
    try {
      t = await this.local('/entitlements/v1/token', lock);
    } catch {
      this.prefsAuth = null;
      throw new RiotError('NO_GAME', 'Not signed in to the Riot Client');
    }
    if (!t || !t.accessToken || !t.token || !t.subject) {
      this.prefsAuth = null;
      throw new RiotError('NO_GAME', 'Not signed in to the Riot Client');
    }
    // Held in memory only. Never written to disk or logged.
    this.prefsAuth = { accessToken: t.accessToken, entitlement: t.token, puuid: t.subject };
    return t.subject;
  }

  prefsHosts() {
    if (this.urls && this.urls.prefs) return [].concat(this.urls.prefs);
    return prefsHostsFor(this.region || this.savedRegion() || 'na');
  }

  /** One request to the preferences server, trying each host in turn. */
  async prefsRequest(method, suffix, body) {
    if (!this.prefsAuth) await this.prefsSession();
    const who = this.prefsAuth.puuid;
    if (!this.clientVersion) {
      try {
        this.clientVersion = (await this.getClientVersion()) || '';
      } catch {
        /* the preferences server does not need it */
      }
    }
    let lastError = null;
    for (const host of this.prefsHosts()) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const a = this.prefsAuth;
        const headers = {
          Authorization: 'Bearer ' + a.accessToken,
          'X-Riot-Entitlements-JWT': a.entitlement,
          'X-Riot-ClientPlatform': CLIENT_PLATFORM,
          'X-Riot-ClientVersion': this.clientVersion || '',
          Accept: 'application/json',
        };
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        let res;
        try {
          res = await this.fetch(host + '/' + suffix, {
            method,
            headers,
            body: body === undefined ? undefined : JSON.stringify(body),
            signal: AbortSignal.timeout(10000),
          });
        } catch (e) {
          lastError = new RiotError('NETWORK', "Couldn't reach Riot's settings server");
          break; // next host
        }
        if ((res.status === 401 || res.status === 403) && attempt === 0) {
          await this.prefsSession(); // tokens last about an hour
          if (this.prefsAuth.puuid !== who) throw new RiotError('ACCOUNT_CHANGED', 'The signed-in account changed');
          continue;
        }
        if (res.status === 404 && method === 'GET') return { status: 404, json: null };
        if (res.status >= 500 || res.status === 404 || res.status === 429) {
          lastError = new RiotError(res.status === 429 ? 'RATE_LIMITED' : 'HTTP', `Riot's settings server answered ${res.status}`, res.status);
          break; // next host
        }
        if (!res.ok) throw new RiotError('HTTP', `Riot's settings server answered ${res.status}`, res.status);
        let json = null;
        try {
          json = await res.json();
        } catch {
          json = null;
        }
        return { status: res.status, json };
      }
    }
    throw lastError || new RiotError('NETWORK', "Couldn't reach Riot's settings server");
  }

  /**
   * Your current game settings (the decoded Ares.PlayerSettings document) for
   * the account signed in right now. An account that never saved any settings
   * gives {} (all defaults). Call prefsSession() first to learn whose they are.
   */
  async getSettings() {
    const r = await this.prefsRequest('GET', PREFS_GET);
    if (r.status === 404) return {}; // never saved any settings
    if (!r.json || typeof r.json !== 'object') throw new RiotError('BAD_DATA', 'Riot sent settings Entry could not read');
    if (r.json.data === undefined || r.json.data === null || r.json.data === '') return {};
    try {
      return prefs.decode(r.json);
    } catch (e) {
      throw new RiotError('BAD_DATA', 'Riot sent settings Entry could not read');
    }
  }

  /**
   * Replace the signed-in account's game settings. Only this exact request,
   * only with a whole, valid settings document. Returns true.
   */
  async putSettings(obj) {
    let data;
    try {
      data = prefs.encode(obj);
    } catch {
      throw new RiotError('BAD_INPUT', 'Not a settings document');
    }
    const r = await this.prefsRequest('PUT', PREFS_PUT, { type: prefs.TYPE, data });
    if (!r.json || typeof r.json.data !== 'string') throw new RiotError('HTTP', "Riot's settings server did not confirm the change");
    return true;
  }

  /**
   * Riot refused the tokens or the version: read the lockfile, the tokens and
   * the game's version again before the one retry.
   */
  async recover(status, riotCode) {
    this.logEvent({ area: 'recover', status, code: riotCode || null });
    const lock = this.readLockfile();
    if (lock) this.lock = lock;
    await this.refreshAuth({ fallback: !this.clientOnly });
    this.logCache = null;
    await this.detectVersion(this.gameSession);
  }

  async send(kind, suffix, opts = {}, retried = false) {
    const method = opts.method || 'GET';
    if (!this.auth) throw new RiotError('NO_GAME', 'Not signed in to VALORANT yet');
    if (this.cooldownLeft(kind) > 0) throw this.rateError(kind);

    const headers = {
      Authorization: 'Bearer ' + this.auth.accessToken,
      'X-Riot-Entitlements-JWT': this.auth.entitlement,
      'X-Riot-ClientPlatform': CLIENT_PLATFORM,
      'X-Riot-ClientVersion': this.clientVersion || '',
      Accept: 'application/json',
    };
    let body;
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.body);
    }

    const isDetails = kind === 'pd' && suffix.startsWith('match-details/');
    if (isDetails) this.detailsAt.push(this.now());
    // Riot's match servers answer in about 0.1 s. A read with no answer after 4 s is lost: it is asked
    // again at once, so one dropped answer doesn't leave Live match behind or show a warning.
    const quick = kind === 'glz' && method === 'GET' && !opts.lastTry;
    const started = this.now();
    const where = { area: 'request', kind, method, path: pathTemplate(suffix) };
    let res;
    try {
      const shard = opts.shard && /^[a-z]{2,5}$/.test(opts.shard) ? opts.shard : undefined;
      res = await this.fetch(this.base(kind, shard) + '/' + suffix, {
        method,
        headers,
        body,
        signal: AbortSignal.timeout(quick ? 4000 : 8000),
      });
    } catch (e) {
      const timeout = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
      this.logEvent(Object.assign({}, where, { status: 0, code: timeout ? 'TIMEOUT' : 'NETWORK', ms: this.now() - started }));
      if (quick && timeout) return this.send(kind, suffix, Object.assign({}, opts, { lastTry: true }), retried);
      throw new RiotError('NETWORK', timeout ? 'Riot did not answer in time' : 'Network problem reaching Riot: ' + (e && e.message ? e.message : e));
    }
    const ms = this.now() - started;

    if (res.status === 404) {
      // "not in a match" is the normal answer every few seconds: logging it pushed real events out of the log
      const routine = method === 'GET' && /^(pregame|core-game)\/v1\/players\//.test(suffix);
      if (!routine) this.logEvent(Object.assign({}, where, { status: 404, ms }));
      return null;
    }
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      const text = await res.text().catch(() => '');
      const riotCode = riotErrorCode(text);
      this.logEvent(Object.assign({}, where, { status: res.status, code: riotCode, ms }));
      // A clear "no" to a button press (such as QUEUE_RESTRICTED) isn't a sign-in problem: don't send it again.
      const refused = method === 'POST' && riotCode && !/CLAIM|TOKEN|AUTH|ENTITLE|VERSION/i.test(riotCode);
      if (!retried && !refused) {
        // Expired or refused tokens (401, 403, 400 BAD_CLAIMS) or a version Riot no
        // longer accepts: read everything again and try once more.
        await this.recover(res.status, riotCode);
        return this.send(kind, suffix, opts, true);
      }
      const code = res.status === 400 ? 'HTTP' : 'AUTH';
      const err = new RiotError(code, `Riot answered ${res.status}${riotCode ? ' ' + riotCode : ''} for ${kind}`, res.status);
      err.riotCode = riotCode;
      throw err;
    }
    if (res.status === 429) {
      const ra = res.headers && typeof res.headers.get === 'function' ? res.headers.get('retry-after') : null;
      this.noteRateLimit(kind, ra, isDetails);
      this.logEvent(Object.assign({}, where, { status: 429, ms }));
      throw this.rateError(kind);
    }
    if (!res.ok) {
      this.logEvent(Object.assign({}, where, { status: res.status, ms }));
      throw new RiotError('HTTP', `Riot answered ${res.status} for ${kind}`, res.status);
    }
    if (this.cool[kind]) this.cool[kind].strikes = 0;
    if (method === 'POST' && kind === 'glz') this.logEvent(Object.assign({}, where, { status: res.status, ms })); // buttons that worked
    if (opts.empty) return true;
    try {
      return await res.json();
    } catch {
      this.logEvent(Object.assign({}, where, { status: res.status, code: 'BAD_JSON', ms }));
      throw new RiotError('BAD_DATA', 'Riot sent something Entry could not read');
    }
  }
}

module.exports = {
  RiotClient,
  RiotError,
  isAllowed,
  defaultLockfilePath,
  REGIONS,
  prefsHostsFor,
  PREFS_HOSTS,
  LOCAL_READS,
  findGameSession,
  regionFromArgs,
  regionFromLocale,
  parseShooterLog,
  parseRetryAfter,
  pathTemplate,
  riotErrorCode,
  jwtSubject,
};
