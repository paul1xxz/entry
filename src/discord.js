'use strict';
// Discord status ("Rich Presence") for Entry, without any library.
//
// Discord's desktop app listens on a local pipe: \\?\pipe\discord-ipc-0 .. 9 on Windows,
// $XDG_RUNTIME_DIR/discord-ipc-N (or $TMPDIR, /tmp) elsewhere. Each message is a frame:
// int32 LE opcode, int32 LE byte length, then that many bytes of JSON.
//   opcode 0 HANDSHAKE  { v: 1, client_id }        -> Discord answers with a READY dispatch
//   opcode 1 FRAME      { cmd: 'SET_ACTIVITY', args: { pid, activity }, nonce }
//   opcode 2 CLOSE      Discord closing (for example code 4000: invalid client id)
//   opcode 3 PING / 4 PONG
//
// It only ever sends your own rank and where you are (menus, agent select, in a match and the
// map). Never a name, tag, or anything about other players. Off unless the user turns it on.

const net = require('node:net');
const path = require('node:path');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };
const MAX_FRAME = 64 * 1024; // Discord's frames are small; anything bigger is not Discord
const STATUSES = ['off', 'connecting', 'connected', 'no-discord', 'bad-id', 'error'];
const BACKOFF_MS = [30e3, 60e3, 120e3, 240e3, 300e3]; // then every 5 minutes
const MIN_INTERVAL_MS = 15e3; // at most one status change per 15 s
const HANDSHAKE_TIMEOUT_MS = 8e3;

function encodeFrame(op, payload) {
  const json = Buffer.from(JSON.stringify(payload), 'utf8');
  const out = Buffer.alloc(8 + json.length);
  out.writeInt32LE(op, 0);
  out.writeInt32LE(json.length, 4);
  json.copy(out, 8);
  return out;
}

/** Collects bytes from the pipe and hands back whole frames: [{ op, data }]. */
class FrameReader {
  constructor() {
    this.buf = Buffer.alloc(0);
  }
  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : Buffer.from(chunk);
    const out = [];
    while (this.buf.length >= 8) {
      const op = this.buf.readInt32LE(0);
      const len = this.buf.readInt32LE(4);
      if (len < 0 || len > MAX_FRAME) throw new Error('bad frame');
      if (this.buf.length < 8 + len) break;
      const body = this.buf.subarray(8, 8 + len).toString('utf8');
      this.buf = this.buf.subarray(8 + len);
      let data = null;
      try {
        data = JSON.parse(body);
      } catch {
        data = null;
      }
      out.push({ op, data });
    }
    return out;
  }
}

/** Where Discord's pipe number n lives on this computer. */
function pipePath(n, env = process.env, platform = process.platform) {
  if (platform === 'win32') return `\\\\?\\pipe\\discord-ipc-${n}`;
  const base = env.XDG_RUNTIME_DIR || env.TMPDIR || env.TMP || env.TEMP || '/tmp';
  return path.join(base, `discord-ipc-${n}`);
}

/** A Discord Application ID is a number of 17 to 20 digits. */
function isValidAppId(id) {
  return typeof id === 'string' && /^\d{17,20}$/.test(id.trim());
}

// ---------- what to show ----------
const DIVISIONS = ['Iron', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Ascendant', 'Immortal'];

/** "Gold 3", "Radiant" or "Unranked" for a competitive tier number. */
function rankName(tier, tiers) {
  const t = Number(tier);
  const data = tiers && Number.isInteger(t) && Object.prototype.hasOwnProperty.call(tiers, t) ? tiers[t] : null;
  if (!Number.isInteger(t) || t < 3) return 'Unranked';
  if (data && typeof data.name === 'string' && data.name.trim()) return data.name.trim();
  if (t >= 27) return 'Radiant';
  const d = DIVISIONS[Math.min(DIVISIONS.length - 1, Math.floor((t - 3) / 3))];
  return `${d} ${((t - 3) % 3) + 1}`;
}

/** Entry's logo, served by the download page, so no Discord art upload is needed. */
const ENTRY_ICON = 'https://paul1xxz.github.io/entry/logo-512.png';

function rankIcon(tier, tiers) {
  const data = tiers && Object.prototype.hasOwnProperty.call(tiers, tier) ? tiers[tier] : null;
  for (const src of data ? [data.large, data.icon] : []) {
    if (typeof src === 'string' && /^https:\/\/[^\s]+$/.test(src) && src.length <= 256) return src;
  }
  return null;
}

/** Discord wants 2 to 128 characters. */
function fit(text) {
  const t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  if (t.length < 2) return null;
  return t.length > 128 ? t.slice(0, 127) + '…' : t;
}

/**
 * The Discord activity for a snapshot, or null when nothing should show (not connected).
 * Only your own rank and the phase and map; never names, tags or other players.
 * @param {object} snap      the window's snapshot
 * @param {object} [tiers]   rank pictures and names by tier (snapshot.tiers)
 * @param {{ showRank?: boolean, showMatch?: boolean, matchStart?: number }} [opts]
 */
function activityFromSnapshot(snap, tiers, opts = {}) {
  if (!snap || snap.status !== 'connected' || snap.demo || snap.fixtures) return null;
  const showRank = opts.showRank !== false;
  const showMatch = opts.showMatch !== false;
  const act = {};
  const rank = snap.account && snap.account.rank;
  if (showRank && rank && Number.isInteger(Number(rank.tier))) {
    const tier = Number(rank.tier);
    const name = rankName(tier, tiers);
    const rr = Number(rank.rr);
    act.details = fit(tier >= 3 && Number.isFinite(rr) ? `${name} · ${Math.round(rr)} RR` : name);
    act.assets = { large_image: rankIcon(tier, tiers) || ENTRY_ICON, large_text: fit(name) || 'VALORANT' };
  } else {
    act.assets = { large_image: ENTRY_ICON, large_text: 'VALORANT' };
  }
  if (showMatch) {
    const live = snap.live || { phase: 'menus' };
    const map = typeof live.map === 'string' && live.map.trim() ? live.map.trim() : null;
    if (snap.clientOnly) act.state = 'Riot Client only';
    else if (live.phase === 'ingame') act.state = map ? `In a match · ${map}` : 'In a match';
    else if (live.phase === 'pregame') act.state = map ? `Agent select · ${map}` : 'Agent select';
    else act.state = 'In the menus';
    act.state = fit(act.state);
    // matchStart: given by the caller; else the snapshot's own; else when this module first
    // saw this match in progress (so a caller that passes nothing still gets a match timer).
    const given = 'matchStart' in opts ? opts.matchStart : live.startedAt != null ? live.startedAt : matchClock(snap, opts.now);
    const start = Number(given);
    if (live.phase === 'ingame' && !snap.clientOnly && Number.isFinite(start) && start > 0) act.timestamps = { start: Math.floor(start) };
  }
  if (!act.details && !act.state) act.details = 'Playing VALORANT';
  if (!act.details) delete act.details;
  if (!act.state) delete act.state;
  return act;
}

/** When the current match was first seen in progress (ms), remembered between calls. */
const clock = { key: null, start: null };
function matchClock(snap, now) {
  const live = (snap && snap.live) || {};
  if (!snap || snap.status !== 'connected' || live.phase !== 'ingame' || snap.clientOnly) {
    clock.key = clock.start = null;
    return null;
  }
  const key = live.matchKey || `${live.map || ''}|${live.mode || ''}`;
  if (clock.key !== key) {
    clock.key = key;
    clock.start = typeof now === 'number' ? now : Date.now();
  }
  return clock.start;
}

// ---------- the connection ----------
class Presence extends EventEmitter {
  /**
   * @param {object} opts
   * @param {string} opts.clientId               Discord Application ID
   * @param {(n: number) => import('node:net').Socket} [opts.connect]  opens pipe n (tests pass a fake)
   * @param {number} [opts.pid]
   * @param {{ setTimeout: Function, clearTimeout: Function }} [opts.timers]
   * @param {() => number} [opts.now]
   * @param {number[]} [opts.backoff]
   * @param {number} [opts.minInterval]
   */
  constructor(opts = {}) {
    super();
    this.clientId = String(opts.clientId || '').trim();
    this.connectPipe = opts.connect || ((n) => net.createConnection(pipePath(n)));
    this.pid = opts.pid || process.pid;
    this.timers = opts.timers || { setTimeout, clearTimeout };
    this.now = opts.now || Date.now;
    this.backoff = opts.backoff || BACKOFF_MS;
    this.minInterval = opts.minInterval != null ? opts.minInterval : MIN_INTERVAL_MS;
    this.handshakeTimeout = opts.handshakeTimeout || HANDSHAKE_TIMEOUT_MS;
    this._status = 'off';
    this.enabled = false;
    this.socket = null;
    this.wanted = null; // the activity we want Discord to show (null = nothing)
    this.sentKey = undefined; // what Discord shows now, as JSON (undefined = not sent on this connection)
    this.sentAt = -Infinity;
    this.retryTimer = null;
    this.flushTimer = null;
    this.handshakeTimer = null;
    this.attempt = 0;
    this.generation = 0; // bumps on every connect/stop so late events from an old socket are ignored
    this.match = { key: null, start: null };
  }

  get status() {
    return this._status;
  }

  setStatus(s) {
    if (!STATUSES.includes(s) || s === this._status) return;
    this._status = s;
    this.emit('status', s);
  }

  /** Start (if needed) and show this activity, or nothing for null. */
  update(activity) {
    this.wanted = activity || null;
    if (!this.enabled) this.start();
    else this.flush();
  }

  /** Show nothing (stays connected). */
  clear() {
    this.update(null);
  }

  /**
   * Convenience for the main process: work out the activity from a snapshot (keeping the
   * match start time) and show it.
   */
  updateFromSnapshot(snap, tiers, opts = {}) {
    const live = (snap && snap.live) || {};
    if (snap && snap.status === 'connected' && live.phase === 'ingame') {
      const key = live.matchKey || `${live.map || ''}|${live.mode || ''}`;
      if (this.match.key !== key) this.match = { key, start: this.now() };
    } else {
      this.match = { key: null, start: null };
    }
    const act = activityFromSnapshot(snap, tiers, Object.assign({}, opts, { matchStart: live.startedAt || this.match.start }));
    this.update(act);
  }

  /** Use another Application ID: reconnects if it was running. */
  setClientId(id) {
    const next = String(id || '').trim();
    if (next === this.clientId) return;
    const was = this.enabled;
    const wanted = this.wanted;
    this.stop();
    this.clientId = next;
    this.wanted = wanted;
    if (was) this.start();
  }

  start() {
    if (this.enabled) return;
    this.enabled = true;
    this.attempt = 0;
    if (!isValidAppId(this.clientId)) {
      this.setStatus('bad-id');
      return;
    }
    this._connect();
  }

  /** Turn it off completely: clear the status, close the pipe, cancel every timer. */
  stop() {
    this.enabled = false;
    this.generation++;
    this._cancel('retryTimer');
    this._cancel('flushTimer');
    this._cancel('handshakeTimer');
    const sock = this.socket;
    this.socket = null;
    if (sock) {
      try {
        if (this._status === 'connected' && this.sentKey !== undefined && this.sentKey !== 'null') {
          sock.write(encodeFrame(OP.FRAME, { cmd: 'SET_ACTIVITY', args: { pid: this.pid }, nonce: nonce() }));
        }
        sock.end();
      } catch {
        /* already gone */
      }
      setImmediateSafe(() => sock.destroy());
    }
    this.sentKey = undefined;
    this.setStatus('off');
  }

  _cancel(name) {
    if (this[name] !== null) this.timers.clearTimeout(this[name]);
    this[name] = null;
  }

  async _connect() {
    const gen = ++this.generation;
    this._cancel('retryTimer');
    this.setStatus('connecting');
    let sock = null;
    for (let n = 0; n < 10 && !sock; n++) {
      sock = await this._open(n);
      if (gen !== this.generation) {
        if (sock) sock.destroy();
        return;
      }
    }
    if (!sock) {
      this.setStatus('no-discord');
      this._retry();
      return;
    }
    this._handshake(sock, gen);
  }

  /** Open pipe n; resolves with the socket, or null if nothing listens there. */
  _open(n) {
    return new Promise((resolve) => {
      let sock;
      try {
        sock = this.connectPipe(n);
      } catch {
        resolve(null);
        return;
      }
      if (!sock) {
        resolve(null);
        return;
      }
      const done = (ok) => {
        sock.removeListener('connect', onConnect);
        sock.removeListener('error', onError);
        if (!ok) sock.destroy();
        resolve(ok ? sock : null);
      };
      const onConnect = () => done(true);
      const onError = () => done(false);
      sock.once('connect', onConnect);
      sock.once('error', onError);
    });
  }

  _handshake(sock, gen) {
    const reader = new FrameReader();
    let ready = false;
    let failed = false;
    this.socket = sock;
    this._cancel('handshakeTimer');
    this.handshakeTimer = this.timers.setTimeout(() => {
      this.handshakeTimer = null;
      fail('error');
    }, this.handshakeTimeout);
    const fail = (status) => {
      if (failed || gen !== this.generation) return;
      failed = true;
      this._cancel('handshakeTimer');
      this.socket = null;
      this.sentKey = undefined;
      try {
        sock.destroy();
      } catch {
        /* gone */
      }
      this.setStatus(status);
      if (status !== 'bad-id') this._retry();
    };
    sock.on('data', (chunk) => {
      if (gen !== this.generation) return;
      let frames;
      try {
        frames = reader.push(chunk);
      } catch {
        fail('error');
        return;
      }
      for (const { op, data } of frames) {
        if (op === OP.PING) {
          try {
            sock.write(encodeFrame(OP.PONG, data));
          } catch {
            /* closing */
          }
        } else if (op === OP.CLOSE) {
          fail(badId(data) ? 'bad-id' : ready ? 'no-discord' : 'error');
          return;
        } else if (op === OP.FRAME && data) {
          if (data.evt === 'READY' && !ready) {
            ready = true;
            this._cancel('handshakeTimer');
            this.attempt = 0;
            this.sentKey = undefined;
            this.sentAt = -Infinity;
            this.setStatus('connected');
            this.flush();
          } else if (data.evt === 'ERROR') {
            if (badId(data.data)) {
              fail('bad-id');
              return;
            }
            this.emit('activityError', (data.data && data.data.message) || 'Discord refused the status');
          }
        }
      }
    });
    sock.on('error', () => fail(ready ? 'no-discord' : 'error'));
    sock.on('close', () => fail(ready ? 'no-discord' : 'error'));
    try {
      sock.write(encodeFrame(OP.HANDSHAKE, { v: 1, client_id: this.clientId }));
    } catch {
      fail('error');
    }
  }

  _retry() {
    if (!this.enabled || this.retryTimer !== null) return;
    const delay = this.backoff[Math.min(this.attempt, this.backoff.length - 1)];
    this.attempt++;
    this.retryTimer = this.timers.setTimeout(() => {
      this.retryTimer = null;
      if (this.enabled) this._connect();
    }, delay);
  }

  /** Send the wanted activity if it changed, at most once per minInterval. */
  flush() {
    if (this._status !== 'connected' || !this.socket) return;
    const key = JSON.stringify(this.wanted);
    if (key === this.sentKey) {
      this._cancel('flushTimer');
      return;
    }
    const wait = this.sentAt + this.minInterval - this.now();
    if (wait > 0) {
      if (this.flushTimer === null) {
        this.flushTimer = this.timers.setTimeout(() => {
          this.flushTimer = null;
          this.flush();
        }, wait);
      }
      return;
    }
    this._cancel('flushTimer');
    const args = { pid: this.pid };
    if (this.wanted) args.activity = this.wanted;
    try {
      this.socket.write(encodeFrame(OP.FRAME, { cmd: 'SET_ACTIVITY', args, nonce: nonce() }));
      this.sentKey = key;
      this.sentAt = this.now();
    } catch {
      /* the close handler reconnects */
    }
  }
}

function badId(data) {
  if (!data) return false;
  return Number(data.code) === 4000 || /client.?id|application/i.test(String(data.message || ''));
}

function nonce() {
  return crypto.randomUUID();
}

function setImmediateSafe(fn) {
  try {
    setImmediate(fn);
  } catch {
    fn();
  }
}

module.exports = { Presence, activityFromSnapshot, rankName, encodeFrame, FrameReader, pipePath, isValidAppId, OP, STATUSES, BACKOFF_MS, MIN_INTERVAL_MS };
