'use strict';
// Phone companion: a small read-only web app served to your phone over your home network.
// Off by default. When on, it listens on this PC's private network address only, answers
// only private (home network) addresses, and shows nothing until a phone has been paired
// with the one-time QR code or 6-digit code from Settings. A paired phone holds a long random
// key (an HttpOnly cookie); the PC keeps only its SHA-256 hash.
//
// What reaches the phone is what the window shows, minus anything that identifies an account:
// no account IDs, match IDs, party IDs or tokens, and hidden players keep their agent name.
// There is no TLS on a home network without a certificate, which is why everything is read-only.

const http = require('node:http');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PAIR_MS = 5 * 60 * 1000;
const FAIL_WINDOW_MS = 10 * 60 * 1000;
const FAILS_PER_IP = 5;
const FAILS_TOTAL = 20; // then the code stops working; press Pair again for a new one
const MAX_DEVICES = 10;
const COOKIE = 'entry_device';
const SEEN_WRITE_MS = 10 * 60 * 1000;
const SESSION_MS = 6 * 60 * 60 * 1000;
const IMG_HOSTS = new Set(['media.valorant-api.com']);
const IMG_CACHE_MAX = 300;
const IMG_MAX_BYTES = 400 * 1024;

// ---------- Addresses ----------

function v4Parts(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const p = m.slice(1).map(Number);
  return p.every((n) => n <= 255) ? p : null;
}

/** A home-network (or this PC's own) address: 10/8, 172.16/12, 192.168/16, 169.254/16, 127/8, fc00::/7, fe80::/10, ::1. */
function isPrivateAddress(ip) {
  if (typeof ip !== 'string' || !ip) return false;
  let a = ip.trim().toLowerCase();
  if (a.startsWith('::ffff:')) a = a.slice(7);
  const p = v4Parts(a);
  if (p) {
    return p[0] === 10 || p[0] === 127 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168) || (p[0] === 169 && p[1] === 254);
  }
  if (!a.includes(':')) return false;
  a = a.split('%')[0];
  if (a === '::1') return true;
  const first = parseInt(a.split(':')[0] || '0', 16);
  if (!Number.isFinite(first)) return false;
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
}

/** This PC's address on the home network (a private IPv4 address), or null. Wi-Fi/Ethernet first, VPN-looking adapters last. */
function pickLanAddress(ifaces = os.networkInterfaces()) {
  const found = [];
  for (const [name, list] of Object.entries(ifaces || {})) {
    for (const x of list || []) {
      if (!x || x.internal || (x.family !== 'IPv4' && x.family !== 4)) continue;
      const p = v4Parts(x.address);
      if (!p || p[0] === 127 || (p[0] === 169 && p[1] === 254) || !isPrivateAddress(x.address)) continue;
      const vpnish = /vpn|virtual|vbox|vmware|hyper-v|vethernet|wsl|docker|tailscale|zerotier|hamachi|tap|tun/i.test(name);
      const rank = (vpnish ? 10 : 0) + (p[0] === 192 ? 0 : p[0] === 10 ? 1 : 2);
      found.push({ address: x.address, rank });
    }
  }
  found.sort((a, b) => a.rank - b.rank);
  return found.length ? found[0].address : null;
}

// ---------- What the phone may see ----------

const DROP_KEY = /^(id|ref|playerRef|puuid|subject|partyId|party_id|matchId|matchKey|accountId|gameId|sessionId|.*[Tt]oken|.*[Pp]assword|entitlements?|email|login|username|cookie|demo|demoPhase|syncOffer|tiers)$/;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const IMG_KEYS = new Set(['icon', 'large', 'image', 'art', 'card', 'splash']);

/** A player the desktop shows without a name: hidden in the match, or a scoreboard row with no shown name. */
function isHiddenPlayer(o) {
  return o.hidden === true || o.shownName === false;
}

/**
 * Deep copy for the phone: drops keys that could identify an account, any string that holds a
 * UUID, and web links; turns game pictures into this server's own /img links (imageRef), and
 * renames hidden players to their agent, exactly as the desktop shows them.
 */
function redact(node, imageRef = () => null, depth = 0) {
  if (depth > 10) return null;
  if (Array.isArray(node)) return node.slice(0, 500).map((x) => redact(x, imageRef, depth + 1));
  if (!node || typeof node !== 'object') {
    if (typeof node === 'string' && UUID.test(node)) return null;
    return node;
  }
  const out = {};
  for (const [k, v] of Object.entries(node)) {
    if (DROP_KEY.test(k)) continue;
    if (typeof v === 'string') {
      if (UUID.test(v) && !IMG_KEYS.has(k)) continue;
      if (/^(https?:|file:|blob:)/i.test(v)) {
        if (IMG_KEYS.has(k)) {
          const r = imageRef(v);
          if (r) out[k] = r;
        }
        continue;
      }
      if (/^data:/i.test(v) && !(IMG_KEYS.has(k) && /^data:image\/(png|jpeg|webp|gif);/i.test(v) && v.length < 300000)) continue;
    }
    const c = redact(v, imageRef, depth + 1);
    if (c !== undefined) out[k] = c;
  }
  if (isHiddenPlayer(node)) {
    const agent = node.agent && typeof node.agent === 'object' && typeof node.agent.name === 'string' ? node.agent.name : typeof node.agent === 'string' ? node.agent : null;
    out.name = agent || 'Hidden player';
    out.tag = '';
    out.hidden = true;
    delete out.shownName;
  }
  return out;
}

/** Ranked wins and losses of the last 6 hours (the same rule as the desktop's Session chip). */
function sessionRecord(items, now = Date.now()) {
  let wins = 0;
  let losses = 0;
  for (const m of Array.isArray(items) ? items : []) {
    if (!m || !m.at || m.at < now - SESSION_MS) continue;
    const won = typeof m.won === 'boolean' ? m.won : m.result === 'win' ? true : m.result === 'loss' ? false : null;
    if (won === true || (won === null && m.rrEarned > 0)) wins++;
    else if (won === false || (won === null && m.rrEarned < 0)) losses++;
  }
  return { wins, losses };
}

function tierInfo(t, tiers) {
  const known = tiers && typeof tiers === 'object' ? tiers[t] : null;
  return known && typeof known === 'object' ? known : null;
}

/** The phone's Live page: your account and rank, the session W–L and the live match. */
function liveView(snap, imageRef, now = Date.now()) {
  const s = snap && typeof snap === 'object' ? snap : {};
  const tiers = {};
  for (const [k, v] of Object.entries(s.tiers || {})) {
    const t = tierInfo(k, s.tiers);
    if (t) tiers[k] = { name: typeof t.name === 'string' ? t.name : null, color: typeof t.color === 'string' && /^#?[0-9a-f]{6,8}$/i.test(t.color) ? t.color : null, icon: t.icon };
    void v;
  }
  return redact(
    {
      status: s.status || 'starting',
      message: typeof s.message === 'string' ? s.message : null,
      account: s.account || null,
      session: sessionRecord(s.matches && s.matches.items, now),
      live: s.live || null,
      history: s.matches && Array.isArray(s.matches.items) ? s.matches.items.slice(0, 20).map((m) => ({ at: m.at, map: m.map, tierAfter: m.tierAfter, rrAfter: m.rrAfter, rrEarned: m.rrEarned })) : [],
      tierNames: tiers,
      updatedAt: s.updatedAt || null,
    },
    imageRef
  );
}

// ---------- Small helpers ----------

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
function sameText(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function deviceName(ua) {
  const u = String(ua || '');
  if (/iPad/i.test(u)) return 'iPad';
  if (/iPhone/i.test(u)) return 'iPhone';
  if (/Android/i.test(u)) return /Mobile/i.test(u) ? 'Android phone' : 'Android tablet';
  if (/Mobile/i.test(u)) return 'Phone';
  return 'Browser';
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'X-Robots-Tag': 'noindex, nofollow',
};

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/i18n.js': ['../ui/i18n.js', 'text/javascript; charset=utf-8'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/icon-192.png': ['icon-192.png', 'image/png'],
  '/icon-512.png': ['icon-512.png', 'image/png'],
  '/fonts/inter.woff2': ['../ui/fonts/inter-latin-wght-normal.woff2', 'font/woff2'],
};

// ---------- The server ----------

class PhoneServer {
  /**
   * @param {object} o
   * @param {{ get(): object, set(obj): void }} o.store  saved { enabled, port, devices }
   * @param {object} o.providers  snapshot(), matches(page), match(id), dodgelog(), friends(), held(), tabOn(id)
   */
  constructor({ store, providers = {}, host = null, interfaces, fetchImpl = globalThis.fetch, now = Date.now, uiDir = path.join(__dirname, 'phone-ui'), onChange = () => {} } = {}) {
    this.store = store;
    this.p = providers;
    this.hostOverride = host;
    this.interfaces = interfaces;
    this.fetch = fetchImpl;
    this.now = now;
    this.uiDir = uiDir;
    this.onChange = onChange;
    this.server = null;
    this.address = null;
    this.port = null;
    this.error = null;
    this.pairing = null;
    this.fails = [];
    this.keySecret = crypto.randomBytes(32);
    this.matchKeys = new Map(); // phone key -> match ID (this run only)
    this.imgRefs = new Map(); // phone ref -> picture URL
    this.imgCache = new Map();
    this.cache = new Map(); // last answer per read, served while Game mode holds
    this.seenDirty = false;
    this.lastSeenWrite = 0;
    this.files = null;
  }

  saved() {
    const s = (this.store && this.store.get()) || {};
    return {
      enabled: s.enabled === true,
      port: Number.isInteger(s.port) && s.port >= 1024 && s.port <= 65535 ? s.port : null,
      devices: Array.isArray(s.devices) ? s.devices.filter((d) => d && typeof d.id === 'string' && typeof d.hash === 'string').slice(0, MAX_DEVICES) : [],
    };
  }

  save(patch) {
    this.store.set(Object.assign(this.saved(), patch));
  }

  get running() {
    return !!(this.server && this.server.listening);
  }

  get origin() {
    return this.running ? `http://${this.address}:${this.port}` : null;
  }

  /** Starts listening if Phone companion is on; stops if it is off. */
  async apply() {
    const s = this.saved();
    if (!s.enabled) {
      this.stop();
      return this.info();
    }
    if (this.running) return this.info();
    const host = this.hostOverride || pickLanAddress(this.interfaces ? this.interfaces() : undefined);
    if (!host || !isPrivateAddress(host)) {
      this.error = 'NO_NETWORK';
      return this.info();
    }
    this.loadFiles();
    const listen = (port) =>
      new Promise((resolve, reject) => {
        const srv = http.createServer((req, res) => this.handle(req, res));
        srv.headersTimeout = 10000;
        srv.requestTimeout = 15000;
        srv.keepAliveTimeout = 5000;
        srv.maxHeadersCount = 50;
        srv.once('error', reject);
        srv.listen({ host, port, exclusive: true }, () => {
          srv.removeListener('error', reject);
          srv.on('error', () => {});
          resolve(srv);
        });
      });
    try {
      let srv;
      try {
        srv = await listen(s.port || 0);
      } catch {
        srv = await listen(0);
      }
      this.server = srv;
      this.address = host;
      this.port = srv.address().port;
      this.error = null;
      if (this.port !== s.port) this.save({ port: this.port });
    } catch {
      this.error = 'LISTEN_FAILED';
      this.server = null;
    }
    return this.info();
  }

  stop() {
    if (this.server) {
      try {
        this.server.close();
        if (typeof this.server.closeAllConnections === 'function') this.server.closeAllConnections();
      } catch {
        /* already closed */
      }
    }
    this.server = null;
    this.pairing = null;
    this.cache.clear();
    this.imgCache.clear();
    this.flushSeen();
  }

  setEnabled(on) {
    this.save({ enabled: on === true });
    if (on !== true) this.error = null;
    return this.apply();
  }

  /** What Settings shows. The pairing secret is only in the QR text and never stored. */
  info() {
    const s = this.saved();
    const p = this.pairing && this.pairing.expiresAt > this.now() ? this.pairing : null;
    return {
      enabled: s.enabled,
      running: this.running,
      error: s.enabled ? this.error : null,
      url: this.origin,
      devices: s.devices.map((d) => ({ id: d.id, name: typeof d.name === 'string' ? d.name : 'Phone', addedAt: d.addedAt || null, lastSeen: d.lastSeen || null })),
      pairing: p ? { url: p.url, code: p.code, expiresAt: p.expiresAt } : null,
    };
  }

  /** A fresh one-time pairing: a QR link with a long secret, and a 6-digit code to type instead. */
  beginPairing() {
    if (!this.running) return null;
    if (this.saved().devices.length >= MAX_DEVICES) return { error: 'TOO_MANY' };
    const secret = b64url(crypto.randomBytes(24));
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    this.pairing = { secret, code, expiresAt: this.now() + PAIR_MS, url: `${this.origin}/#pair=${secret}` };
    this.fails = [];
    return this.info().pairing;
  }

  endPairing() {
    this.pairing = null;
  }

  removeDevice(id) {
    const s = this.saved();
    this.save({ devices: s.devices.filter((d) => d.id !== id) });
    return this.info();
  }

  removeAll() {
    this.save({ devices: [] });
  }

  loadFiles() {
    if (this.files) return;
    this.files = {};
    for (const [route, [file, type]] of Object.entries(STATIC)) {
      try {
        this.files[route] = { body: fs.readFileSync(path.join(this.uiDir, file)), type };
      } catch {
        /* missing file: 404 */
      }
    }
  }

  // ---------- Requests ----------

  send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    res.writeHead(status, Object.assign({}, SECURITY_HEADERS, { 'Content-Type': type, 'Content-Length': buf.length, 'Cache-Control': 'no-store' }, extra));
    res.end(res.req && res.req.method === 'HEAD' ? undefined : buf);
  }

  deviceFor(req) {
    const raw = parseCookies(req.headers.cookie)[COOKIE];
    if (!raw || raw.length > 200) return null;
    const dot = raw.indexOf('.');
    if (dot <= 0) return null;
    const id = raw.slice(0, dot);
    const token = raw.slice(dot + 1);
    const s = this.saved();
    const d = s.devices.find((x) => x.id === id);
    if (!d || !sameText(sha256(token), d.hash)) return null;
    return d;
  }

  noteSeen(d) {
    const s = this.saved();
    const row = s.devices.find((x) => x.id === d.id);
    if (!row) return;
    row.lastSeen = this.now();
    if (this.now() - this.lastSeenWrite > SEEN_WRITE_MS) {
      this.lastSeenWrite = this.now();
      this.save({ devices: s.devices });
    } else {
      this.seenPending = s.devices;
    }
  }

  flushSeen() {
    if (this.seenPending) {
      try {
        this.save({ devices: this.seenPending });
      } catch {
        /* best effort */
      }
      this.seenPending = null;
    }
  }

  failedPair(ip) {
    const now = this.now();
    this.fails = this.fails.filter((f) => now - f.at < FAIL_WINDOW_MS);
    this.fails.push({ ip, at: now });
    if (this.fails.length >= FAILS_TOTAL) this.pairing = null; // too many tries: a new code is needed
  }

  tooManyFails(ip) {
    const now = this.now();
    this.fails = this.fails.filter((f) => now - f.at < FAIL_WINDOW_MS);
    return this.fails.filter((f) => f.ip === ip).length >= FAILS_PER_IP;
  }

  async handle(req, res) {
    try {
      const ip = req.socket && req.socket.remoteAddress;
      if (!isPrivateAddress(ip)) {
        req.socket.destroy();
        return;
      }
      // DNS rebinding: only our own address is accepted as the Host.
      const host = String(req.headers.host || '').toLowerCase();
      if (host !== `${this.address}:${this.port}`) return this.send(res, 421, { ok: false, code: 'BAD_HOST' });
      const url = new URL(req.url || '/', 'http://x');
      const route = url.pathname;
      if (req.method === 'POST' && route === '/api/pair') return await this.pair(req, res, ip);
      if (req.method !== 'GET' && req.method !== 'HEAD') return this.send(res, 405, { ok: false, code: 'READ_ONLY' }, undefined, { Allow: 'GET, HEAD' });
      if (this.files && this.files[route]) {
        const f = this.files[route];
        return this.send(res, 200, f.body, f.type, { 'Cache-Control': route === '/' || route === '/index.html' ? 'no-store' : 'no-cache' });
      }
      if (route === '/api/me') {
        const d = this.deviceFor(req);
        return this.send(res, 200, { ok: true, paired: !!d, pairing: !!(this.pairing && this.pairing.expiresAt > this.now()) });
      }
      if (!route.startsWith('/api/') && !route.startsWith('/img/')) return this.send(res, 404, { ok: false, code: 'NOT_FOUND' });
      const d = this.deviceFor(req);
      if (!d) return this.send(res, 401, { ok: false, code: 'NOT_PAIRED', message: 'Pair this phone in Entry on your PC: Settings → Phone companion.' });
      this.noteSeen(d);
      if (route.startsWith('/img/')) return await this.image(res, route.slice(5));
      const out = await this.read(route, url.searchParams);
      return this.send(res, out ? 200 : 404, out || { ok: false, code: 'NOT_FOUND' });
    } catch {
      try {
        this.send(res, 500, { ok: false, code: 'ERROR' });
      } catch {
        /* the connection is gone */
      }
    }
  }

  async pair(req, res, ip) {
    const origin = req.headers.origin;
    if (origin && origin !== this.origin) return this.send(res, 403, { ok: false, code: 'BAD_ORIGIN' });
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return this.send(res, 415, { ok: false, code: 'BAD_INPUT' });
    if (this.tooManyFails(ip)) return this.send(res, 429, { ok: false, code: 'TOO_MANY', message: 'Too many tries. Wait a few minutes, then press Pair a phone in Entry again.' });
    const body = await new Promise((resolve) => {
      let n = 0;
      const parts = [];
      req.on('data', (c) => {
        n += c.length;
        if (n > 1024) {
          resolve(null);
          req.destroy();
        } else parts.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
      req.on('error', () => resolve(null));
    });
    let j = null;
    try {
      j = body ? JSON.parse(body) : null;
    } catch {
      j = null;
    }
    const p = this.pairing;
    const open = p && p.expiresAt > this.now();
    const secret = j && typeof j.secret === 'string' ? j.secret : null;
    const code = j && typeof j.code === 'string' ? j.code.replace(/\D/g, '') : null;
    const ok = open && ((secret && sameText(secret, p.secret)) || (code && code.length === 6 && sameText(code, p.code)));
    if (!ok) {
      this.failedPair(ip);
      return this.send(res, 403, { ok: false, code: open ? 'WRONG' : 'NO_PAIRING', message: open ? 'That code didn’t match. Check the code in Entry on your PC.' : 'Press Pair a phone in Entry on your PC (Settings → Phone companion) first.' });
    }
    this.pairing = null; // one time only
    const s = this.saved();
    if (s.devices.length >= MAX_DEVICES) return this.send(res, 403, { ok: false, code: 'TOO_MANY_DEVICES', message: 'Remove a phone in Entry first.' });
    const id = crypto.randomBytes(8).toString('hex');
    const token = b64url(crypto.randomBytes(32));
    s.devices.push({ id, name: deviceName(req.headers['user-agent']), hash: sha256(token), addedAt: this.now(), lastSeen: this.now() });
    this.save({ devices: s.devices });
    try {
      this.onChange(this.info());
    } catch {
      /* Settings refresh is a nicety */
    }
    return this.send(res, 200, { ok: true }, undefined, { 'Set-Cookie': `${COOKIE}=${id}.${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000` });
  }

  imageRef(url) {
    let u;
    try {
      u = new URL(url);
    } catch {
      return null;
    }
    if (u.protocol !== 'https:' || !IMG_HOSTS.has(u.hostname)) return null;
    const ref = crypto.createHmac('sha256', this.keySecret).update('img:' + u.href).digest('hex').slice(0, 24);
    if (!this.imgRefs.has(ref)) {
      if (this.imgRefs.size > 2000) this.imgRefs.clear();
      this.imgRefs.set(ref, u.href);
    }
    return '/img/' + ref;
  }

  async image(res, ref) {
    const hit = this.imgCache.get(ref);
    if (hit) return this.send(res, 200, hit.body, hit.type, { 'Cache-Control': 'private, max-age=86400' });
    const url = /^[0-9a-f]{24}$/.test(ref) ? this.imgRefs.get(ref) : null;
    // Pictures not fetched yet wait while you play (Game mode).
    if (!url || this.held() || typeof this.fetch !== 'function') return this.send(res, 404, { ok: false, code: 'NOT_FOUND' });
    try {
      const r = await this.fetch(url, { signal: AbortSignal.timeout(8000), redirect: 'error' });
      const type = String(r.headers.get('content-type') || '');
      if (!r.ok || !/^image\/(png|jpeg|webp|gif)$/i.test(type.split(';')[0].trim())) return this.send(res, 404, { ok: false, code: 'NOT_FOUND' });
      const body = Buffer.from(await r.arrayBuffer());
      if (body.length > IMG_MAX_BYTES) return this.send(res, 404, { ok: false, code: 'NOT_FOUND' });
      if (this.imgCache.size >= IMG_CACHE_MAX) this.imgCache.delete(this.imgCache.keys().next().value);
      this.imgCache.set(ref, { body, type });
      return this.send(res, 200, body, type, { 'Cache-Control': 'private, max-age=86400' });
    } catch {
      return this.send(res, 404, { ok: false, code: 'NOT_FOUND' });
    }
  }

  held() {
    try {
      return !!(this.p.held && this.p.held());
    } catch {
      return false;
    }
  }

  tabOn(id) {
    try {
      return this.p.tabOn ? this.p.tabOn(id) !== false : true;
    } catch {
      return true;
    }
  }

  matchKey(id) {
    if (typeof id !== 'string' || !id) return null;
    const key = crypto.createHmac('sha256', this.keySecret).update('match:' + id).digest('hex').slice(0, 20);
    if (!this.matchKeys.has(key)) {
      if (this.matchKeys.size > 5000) this.matchKeys.clear();
      this.matchKeys.set(key, id);
    }
    return key;
  }

  /** A read that talks to the game: fresh normally, the last answer while Game mode holds. */
  async cached(key, fn) {
    if (this.held()) {
      const hit = this.cache.get(key);
      return hit ? Object.assign({}, hit, { paused: true }) : { ok: false, code: 'GAME_MODE', message: 'Paused while you play (Game mode). It loads after the match.' };
    }
    const r = await fn();
    if (r && r.ok) {
      if (this.cache.size > 60) this.cache.delete(this.cache.keys().next().value);
      this.cache.set(key, r);
    }
    return r;
  }

  async read(route, q) {
    const img = (u) => this.imageRef(u);
    const off = (name) => ({ ok: false, code: 'TAB_OFF', message: `The ${name} tab is turned off in Entry on your PC.` });
    switch (route) {
      case '/api/live':
        return Object.assign({ ok: true }, liveView(await this.p.snapshot(), img, this.now()));
      case '/api/store': {
        if (!this.tabOn('store')) return off('Store');
        const s = (await this.p.snapshot()) || {};
        return { ok: true, status: s.status || 'starting', store: redact(s.store || null, img) };
      }
      case '/api/matches': {
        if (!this.tabOn('matches')) return off('Ranked');
        const page = Number(q.get('page') || 0);
        if (!Number.isInteger(page) || page < 0 || page > 200) return { ok: false, code: 'BAD_INPUT' };
        const r = await this.cached('matches:' + page, () => this.p.matches(page));
        if (!r || !r.ok) return redact(r || { ok: false, code: 'ERROR' });
        const items = (r.items || []).map((m) => Object.assign(redact(m, img), { key: this.matchKey(m && m.id) }));
        return { ok: true, items, hasMore: !!r.hasMore, paused: r.paused === true };
      }
      case '/api/match': {
        if (!this.tabOn('matches')) return off('Ranked');
        const key = q.get('key') || '';
        const id = /^[0-9a-f]{20}$/.test(key) ? this.matchKeys.get(key) : null;
        if (!id) return { ok: false, code: 'NOT_FOUND', message: 'Open the match list again.' };
        const r = await this.cached('match:' + key, () => this.p.match(id));
        return redact(r || { ok: false, code: 'ERROR' }, img);
      }
      case '/api/dodgelog': {
        if (!this.tabOn('dodgelog')) return off('Dodge log');
        const r = await this.cached('dodgelog', () => this.p.dodgelog());
        return redact(r || { ok: false, code: 'ERROR' }, img);
      }
      case '/api/friends': {
        if (!this.tabOn('friends')) return off('Friends');
        const r = await this.cached('friends', () => this.p.friends());
        if (!r || !r.ok) return redact(r || { ok: false, code: 'ERROR' });
        const friends = (r.friends || []).filter((f) => f && f.status && f.status !== 'offline').map((f) => {
          const row = redact(f, img);
          delete row.note;
          delete row.together;
          return row;
        });
        return { ok: true, friends, checkedAt: r.checkedAt || null, paused: r.paused === true };
      }
      default:
        return null;
    }
  }
}

module.exports = { PhoneServer, isPrivateAddress, pickLanAddress, redact, liveView, sessionRecord, deviceName, parseCookies, SECURITY_HEADERS, COOKIE, PAIR_MS };
