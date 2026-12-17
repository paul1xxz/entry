'use strict';
// Appear offline: the local client-config proxy. The Riot Client is started with
// --client-config-url=http://127.0.0.1:{port}, so it asks this server for its
// configuration. Each request is passed to Riot's real config service; in the answer the
// chat server's address is swapped for Scoutboard's local chat proxy, and the real chat
// server is remembered so the chat proxy knows where to connect. Nothing else changes.
// Listens on 127.0.0.1 only, on a free port picked by the system.
//
// Written for Scoutboard from Deceive's publicly documented approach; no Deceive code.

const http = require('node:http');

const CONFIG_BASE = 'https://clientconfig.rpg.riotgames.com';
const PAS_URL = 'https://riot-geo.pas.si.riotgames.com/pas/v1/service/chat';
const FORWARD_HEADERS = ['user-agent', 'authorization', 'x-riot-entitlements-jwt'];
const DEFAULT_CHAT_PORT = 5223; // Riot's chat port, used only if the config never names one

/**
 * Rewrites one client-config JSON object. Pure.
 * Returns { config, chat } where chat is null when the object holds no chat settings, else
 * { host, port, affinities, affinityEnabled } with the ORIGINAL values.
 */
function rewriteClientConfig(cfg, { host = '127.0.0.1', port } = {}) {
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return { config: cfg, chat: null };
  const hasChat = 'chat.host' in cfg || 'chat.port' in cfg || 'chat.affinities' in cfg;
  if (!hasChat) return { config: cfg, chat: null };
  const config = Object.assign({}, cfg);
  const chat = {
    host: typeof cfg['chat.host'] === 'string' ? cfg['chat.host'] : null,
    port: Number.isFinite(Number(cfg['chat.port'])) && cfg['chat.port'] !== null && cfg['chat.port'] !== '' ? Number(cfg['chat.port']) : null,
    affinities: cfg['chat.affinities'] && typeof cfg['chat.affinities'] === 'object' && !Array.isArray(cfg['chat.affinities']) ? Object.assign({}, cfg['chat.affinities']) : null,
    affinityEnabled: cfg['chat.affinity.enabled'] === true,
  };
  if ('chat.host' in cfg) config['chat.host'] = host;
  // the port is set even when Riot's answer leaves it out (the client would then try its
  // default port on 127.0.0.1, where nothing listens)
  if (port != null) config['chat.port'] = typeof cfg['chat.port'] === 'string' ? String(port) : port;
  if (chat.affinities) {
    const aff = {};
    for (const k of Object.keys(chat.affinities)) aff[k] = host;
    config['chat.affinities'] = aff;
  }
  // older Riot Clients only accept a certificate they can't verify when this is on
  config['chat.allow_bad_cert.enabled'] = true;
  return { config, chat };
}

/** The real chat server for this player: the affinity's host if known, else chat.host. Pure. */
function pickChatHost(chat, affinity) {
  if (!chat) return null;
  if (chat.affinityEnabled && affinity && chat.affinities && typeof chat.affinities[affinity] === 'string') return chat.affinities[affinity];
  return chat.host || null;
}

/**
 * Riot answers in pieces (a public config before sign-in, a player config after), and a
 * piece may hold only some of the chat settings. This folds a new piece into what is
 * already known; a setting the new piece leaves out keeps its earlier value. Pure.
 */
function mergeChat(known, chat) {
  const base = known || { host: null, port: null, affinities: null, affinityEnabled: false };
  if (!chat) return base;
  return {
    host: chat.host || base.host,
    port: chat.port || base.port,
    affinities: chat.affinities ? Object.assign({}, base.affinities, chat.affinities) : base.affinities,
    affinityEnabled: chat.affinityEnabled || base.affinityEnabled,
  };
}

/** A chat server name as Riot's config gives it: a plain host name, nothing else. Pure. */
function validHost(h) {
  return typeof h === 'string' && h.length <= 253 && /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(h) && !h.includes('..');
}
const validPort = (p) => Number.isInteger(p) && p > 0 && p < 65536;

/**
 * The upstream address for one request: only a plain path on Riot's config service.
 * Anything else (another host, user@host tricks, an absolute address) gives null. Pure.
 */
function upstreamUrl(configBase, reqUrl) {
  const path = String(reqUrl || '');
  if (path[0] !== '/' || path[1] === '/' || path.includes('\\') || /[\s@]/.test(path.split('?')[0])) return null;
  let base;
  let url;
  try {
    base = new URL(configBase);
    url = new URL(base.origin + path);
  } catch {
    return null;
  }
  return url.origin === base.origin ? url.href : null;
}

/** The payload of a JWT (no signature check: it's only read for the chat affinity). Pure. */
function decodeJwtPayload(token) {
  const parts = String(token || '').trim().split('.');
  if (parts.length < 2) return null;
  try {
    const json = Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    const v = JSON.parse(json);
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}

/** Only the headers Riot's config service needs; everything else stays local. Pure. */
function forwardHeaders(reqHeaders) {
  const out = {};
  for (const k of FORWARD_HEADERS) {
    const v = reqHeaders && reqHeaders[k];
    if (typeof v === 'string' && v) out[k] = v;
  }
  if (!out['user-agent']) out['user-agent'] = 'RiotClient'; // the upstream refuses requests without one
  return out;
}

/**
 * ConfigProxy({ chatPort: () => number, onChatServer: ({ host, port }) => void, ... })
 *  .listen() → Promise<port>, .url, .port, .close()
 * Options for tests: fetch, configBase, pasUrl, host (what the Riot Client is told to use for chat).
 */
function ConfigProxy(opts = {}) {
  const doFetch = opts.fetch || globalThis.fetch;
  const configBase = String(opts.configBase || CONFIG_BASE).replace(/\/+$/, '');
  const pasUrl = opts.pasUrl || PAS_URL;
  const localChatHost = opts.host || '127.0.0.1';
  const onChatServer = typeof opts.onChatServer === 'function' ? opts.onChatServer : () => {};
  const onEvent = typeof opts.onEvent === 'function' ? opts.onEvent : () => {};
  const timeoutMs = opts.timeoutMs || 15000;
  let server = null;
  let port = null;
  let known = null; // the real chat settings seen so far (host names and a port; no tokens)

  async function affinityFor(authorization) {
    if (!authorization) return null;
    try {
      const r = await doFetch(pasUrl, { headers: { authorization, 'user-agent': 'RiotClient' }, signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) return null;
      const payload = decodeJwtPayload(await r.text());
      return payload && typeof payload.affinity === 'string' ? payload.affinity : null;
    } catch {
      return null;
    }
  }

  async function handle(req, res) {
    if (req.method !== 'GET') {
      res.writeHead(405, { 'content-type': 'text/plain' }).end();
      return;
    }
    const target = upstreamUrl(configBase, req.url);
    if (!target) {
      res.writeHead(400, { 'content-type': 'text/plain' }).end();
      return;
    }
    const headers = forwardHeaders(req.headers);
    let upstream;
    try {
      upstream = await doFetch(target, { headers, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      onEvent({ type: 'config-error' });
      res.writeHead(502, { 'content-type': 'text/plain' }).end();
      return;
    }
    const text = await upstream.text().catch(() => '');
    const type = upstream.headers.get('content-type') || 'application/json';
    if (!upstream.ok) {
      send(res, upstream.status, type, text);
      return;
    }
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      send(res, upstream.status, type, text);
      return;
    }
    const chatPort = typeof opts.chatPort === 'function' ? opts.chatPort() : opts.chatPort;
    const { config, chat } = rewriteClientConfig(json, { host: localChatHost, port: chatPort });
    if (chat) {
      known = mergeChat(known, chat);
      let host = known.host;
      if (known.affinityEnabled && known.affinities) {
        const aff = await affinityFor(headers.authorization);
        host = pickChatHost(known, aff);
      }
      const realPort = known.port || DEFAULT_CHAT_PORT;
      if (validHost(host) && validPort(realPort)) onChatServer({ host, port: realPort });
      onEvent({ type: 'config-rewritten' });
    }
    send(res, upstream.status, 'application/json', JSON.stringify(config));
  }

  function send(res, status, type, body) {
    const buf = Buffer.from(body, 'utf8');
    res.writeHead(status, { 'content-type': type, 'content-length': buf.length });
    res.end(buf);
  }

  return {
    listen() {
      return new Promise((resolve, reject) => {
        server = http.createServer((req, res) =>
          handle(req, res).catch(() => {
            if (!res.headersSent) res.writeHead(500).end();
            else res.destroy();
          })
        );
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
          port = server.address().port;
          resolve(port);
        });
      });
    },
    get port() {
      return port;
    },
    get url() {
      return port ? `http://127.0.0.1:${port}` : null;
    },
    address() {
      return server ? server.address() : null;
    },
    close() {
      return new Promise((resolve) => {
        if (!server) return resolve();
        const s = server;
        server = null;
        if (typeof s.closeAllConnections === 'function') s.closeAllConnections();
        s.close(() => resolve());
      });
    },
  };
}

module.exports = { ConfigProxy, rewriteClientConfig, pickChatHost, mergeChat, upstreamUrl, validHost, decodeJwtPayload, forwardHeaders, CONFIG_BASE, PAS_URL, DEFAULT_CHAT_PORT };
