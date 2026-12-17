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

function defaultLockfilePath() {
  const base = process.env.LOCALAPPDATA || '';
  return path.join(base, 'Riot Games', 'Riot Client', 'Config', 'lockfile');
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
    this.urls = opts.urls || null;
    this.fetch = opts.fetch || globalThis.fetch.bind(globalThis);
    this.getClientVersion = opts.getClientVersion || (async () => null);
    this.getSavedRegion = typeof opts.getSavedRegion === 'function' ? opts.getSavedRegion : () => null;
    this.onRegion = typeof opts.onRegion === 'function' ? opts.onRegion : () => {};
    this.reportedRegion = null; // last region handed to onRegion, so it is told once per change
    this.reset();
  }

  reset() {
    this.lock = null;
    this.auth = null; // { accessToken, entitlement, puuid }
    this.region = null;
    this.shard = null;
    this.clientVersion = null;
    this.clientOnly = false; // true while running from the Riot Client without the game
    this.prefsAuth = null; // tokens for Settings sync, read fresh before each use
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
  local(pathname, lockOverride) {
    if (typeof pathname !== 'string' || !LOCAL_READS.has(pathname)) {
      return Promise.reject(new RiotError('BLOCKED', 'Local read not on the allowlist'));
    }
    const lock = lockOverride || this.lock;
    if (!lock) return Promise.reject(new RiotError('NO_CLIENT', 'Riot Client is not running'));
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
          timeout: 4000,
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

  /** Make sure we know the lockfile, the region and have fresh-enough tokens. */
  async connect() {
    const lock = this.readLockfile();
    if (!lock) {
      this.reset();
      throw new RiotError('NO_CLIENT', 'Riot Client is not running');
    }
    if (this.lock && (this.lock.port !== lock.port || this.lock.password !== lock.password)) this.reset();
    this.lock = lock;

    let sessions;
    try {
      sessions = await this.local('/product-session/v1/external-sessions');
    } catch (e) {
      this.reset(); // stale lockfile, or the client is still starting
      throw new RiotError('NO_CLIENT', 'Riot Client is not running');
    }
    const game = Object.values(sessions || {}).find((s) => s && s.productId === 'valorant');
    const wasClientOnly = this.clientOnly;
    let region;
    if (game) {
      const args = (game.launchConfiguration && game.launchConfiguration.arguments) || [];
      const dep = args.find((a) => typeof a === 'string' && a.startsWith('-ares-deployment='));
      region = dep ? dep.split('=')[1].toLowerCase() : null;
      if (!region || !/^[a-z]{2,5}$/.test(region)) {
        this.clientOnly = false;
        throw new RiotError('NO_REGION', 'Could not work out your VALORANT region');
      }
      this.reportRegion(region);
    } else {
      // Game closed: carry on only if we remember which region this PC plays in.
      region = this.savedRegion();
      if (!region) {
        this.auth = null;
        this.clientOnly = false;
        throw new RiotError('NO_GAME', 'VALORANT is not running');
      }
    }
    this.region = region;
    this.shard = SHARDS[region] || region;

    if (game) {
      // Coming back from client-only mode, read the tokens again: the game's
      // session is the one that counts from here on.
      if (!this.auth || wasClientOnly) await this.refreshAuth();
      this.clientOnly = false;
    } else {
      // Without the game, someone can sign out and in as another account while
      // this app keeps running, so the tokens are read again on every pass
      // (one loopback request). No tokens means not signed in: NO_GAME.
      try {
        await this.refreshAuth();
      } catch (e) {
        this.clientOnly = false;
        throw e;
      }
      this.clientOnly = true;
    }

    if (!this.clientVersion) {
      let v = null;
      try {
        v = await this.getClientVersion();
      } catch {
        v = null;
      }
      this.clientVersion = v || (game && game.version) || '';
    }
  }

  async refreshAuth() {
    let t;
    try {
      t = await this.local('/entitlements/v1/token');
    } catch (e) {
      this.auth = null;
      throw new RiotError('NO_GAME', 'Not signed in to VALORANT yet');
    }
    if (!t || !t.accessToken || !t.token || !t.subject) {
      this.auth = null;
      throw new RiotError('NO_GAME', 'Not signed in to VALORANT yet');
    }
    // Held in memory only. Never written to disk or logged.
    this.auth = { accessToken: t.accessToken, entitlement: t.token, puuid: t.subject };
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
    return Object.values(sessions || {}).some((x) => x && x.productId === 'valorant');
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
    if (!r.json || typeof r.json !== 'object') throw new RiotError('BAD_DATA', 'Riot sent settings Scoutboard could not read');
    if (r.json.data === undefined || r.json.data === null || r.json.data === '') return {};
    try {
      return prefs.decode(r.json);
    } catch (e) {
      throw new RiotError('BAD_DATA', 'Riot sent settings Scoutboard could not read');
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

  async send(kind, suffix, opts = {}, retried = false) {
    const method = opts.method || 'GET';
    if (!this.auth) throw new RiotError('NO_GAME', 'Not signed in to VALORANT yet');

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

    let res;
    try {
      const shard = opts.shard && /^[a-z]{2,5}$/.test(opts.shard) ? opts.shard : undefined;
      res = await this.fetch(this.base(kind, shard) + '/' + suffix, {
        method,
        headers,
        body,
        signal: AbortSignal.timeout(8000),
      });
    } catch (e) {
      throw new RiotError('NETWORK', 'Network problem reaching Riot: ' + (e && e.message ? e.message : e));
    }

    if (res.status === 404) return null;
    if ((res.status === 401 || res.status === 400) && !retried) {
      const text = await res.text().catch(() => '');
      if (res.status === 401 || /BAD_CLAIMS/.test(text)) {
        await this.refreshAuth(); // tokens last about an hour
        return this.send(kind, suffix, opts, true);
      }
      throw new RiotError('HTTP', `Riot answered 400 for ${kind}`, 400);
    }
    if (!res.ok) {
      const code = res.status === 429 ? 'RATE_LIMITED' : 'HTTP';
      throw new RiotError(code, `Riot answered ${res.status} for ${kind}`, res.status);
    }
    if (opts.empty) return true;
    return res.json();
  }
}

module.exports = { RiotClient, RiotError, isAllowed, defaultLockfilePath, REGIONS, prefsHostsFor, PREFS_HOSTS, LOCAL_READS };
