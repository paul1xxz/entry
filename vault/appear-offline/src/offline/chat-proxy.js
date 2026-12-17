'use strict';
// Appear offline: the local chat proxy. The Riot Client connects here (TLS, 127.0.0.1 only,
// a certificate made at runtime by ./cert) instead of to Riot's chat server; each connection
// is joined to the real chat server (normal TLS checks). Bytes from Riot's server go to the
// Riot Client untouched. Bytes from the Riot Client go through PresenceScanner, which hands
// over only your own top-level <presence> stanzas; those are rewritten for the chosen mode
// (./presence) and everything else passes through untouched.
//
// Privacy: nothing is logged, stored or inspected except your own outgoing presence. The
// last one per connection is kept in memory only, so a mode switch can re-send it.
//
// Written for Scoutboard from Deceive's publicly documented approach; no Deceive code.

const tls = require('node:tls');
const { PresenceScanner, rewritePresence, isGlobalPresence, isMode } = require('./presence');

/**
 * ChatProxy({ cert, key, mode, upstreamTls, connectUpstream, waitForServerMs, onEvent })
 *  .listen() → Promise<port>   (127.0.0.1, free port picked by the system)
 *  .setServer({ host, port })  the real chat server (from the config proxy)
 *  .setMode(mode)              'online' | 'offline' | 'mobile'; re-sends your last presence
 *  .mode, .port, .connections, .close()
 * onEvent gets { type } only: 'chat-connected', 'chat-closed', 'chat-error' (Riot's chat
 * server couldn't be reached or checked), 'no-server' (the config proxy never learned the
 * real chat server), 'client-refused' (the Riot Client gave up on the TLS handshake, which
 * is what happens when it doesn't accept the local certificate).
 */
function ChatProxy(opts = {}) {
  if (!opts.cert || !opts.key) throw new Error('cert and key needed');
  let mode = isMode(opts.mode) ? opts.mode : 'offline';
  const onEvent = typeof opts.onEvent === 'function' ? opts.onEvent : () => {};
  const waitForServerMs = Number.isFinite(opts.waitForServerMs) ? opts.waitForServerMs : 30000;
  const upstreamTls = opts.upstreamTls || {};
  const connectUpstream =
    typeof opts.connectUpstream === 'function'
      ? opts.connectUpstream
      : ({ host, port }) => tls.connect(Object.assign({ host, port, servername: host }, upstreamTls));

  let server = null;
  let port = null;
  let chatServer = null;
  let waiters = [];
  const conns = new Set();

  function emit(type) {
    try {
      onEvent({ type });
    } catch {
      /* the caller's problem */
    }
  }

  function whenServerKnown() {
    if (chatServer) return Promise.resolve(chatServer);
    return new Promise((resolve) => {
      const w = { resolve, timer: null };
      w.timer = setTimeout(() => {
        waiters = waiters.filter((x) => x !== w);
        resolve(null);
      }, waitForServerMs);
      waiters.push(w);
    });
  }

  function handle(down) {
    const conn = { down, up: null, ready: false, scanner: null, last: null, closed: false, waitingDrain: false };
    conns.add(conn);
    down.pause();
    const pending = [];
    const kill = (sock) => {
      try {
        sock.destroy();
      } catch {
        /* gone */
      }
    };
    const close = () => {
      if (conn.closed) return;
      conn.closed = true;
      conn.last = null;
      conns.delete(conn);
      kill(down);
      const up = conn.up;
      if (up) {
        // let the last bytes the Riot Client sent (its sign-off) reach the server first
        if (conn.ready && !up.destroyed && up.writableLength > 0) {
          up.end();
          const t = setTimeout(() => kill(up), 2000);
          if (t.unref) t.unref();
          up.once('close', () => clearTimeout(t));
        } else kill(up);
      }
      emit('chat-closed');
    };
    // no error details anywhere: they could hold bytes from the stream
    down.on('error', close);
    down.on('close', close);

    conn.scanner = new PresenceScanner({
      onPresence(buf) {
        const stanza = buf.toString('utf8');
        if (isGlobalPresence(stanza)) conn.last = stanza;
        const out = rewritePresence(stanza, mode);
        return out == null ? null : Buffer.from(out, 'utf8');
      },
    });

    const writeUp = (bufs) => {
      if (conn.closed) return;
      if (!conn.ready) {
        pending.push(...bufs);
        return;
      }
      let full = false;
      for (const b of bufs) if (!conn.up.write(b)) full = true;
      if (full && !conn.waitingDrain) {
        conn.waitingDrain = true;
        down.pause();
        conn.up.once('drain', () => {
          conn.waitingDrain = false;
          if (!conn.closed) down.resume();
        });
      }
    };
    conn.write = writeUp;
    down.on('data', (chunk) => writeUp(conn.scanner.push(chunk)));
    down.on('end', () => {
      // the Riot Client finished sending: finish towards the server too, once everything is written
      if (conn.ready && conn.up && !conn.up.destroyed) conn.up.end();
    });

    whenServerKnown().then((target) => {
      if (conn.closed) return;
      if (!target) {
        emit('no-server');
        close();
        return;
      }
      let up;
      try {
        up = connectUpstream(target);
      } catch {
        emit('chat-error');
        close();
        return;
      }
      conn.up = up;
      up.on('error', () => {
        emit('chat-error');
        close();
      });
      up.on('close', close);
      const ready = () => {
        if (conn.closed) return;
        conn.ready = true;
        const queued = pending.splice(0);
        for (const b of queued) up.write(b);
        up.pipe(down);
        down.resume();
        emit('chat-connected');
      };
      up.once(up.encrypted ? 'secureConnect' : 'connect', ready);
    });
  }

  return {
    listen() {
      return new Promise((resolve, reject) => {
        server = tls.createServer({ cert: opts.cert, key: opts.key, minVersion: 'TLSv1.2' }, handle);
        // a client that gives up on the handshake (no details kept)
        server.on('tlsClientError', () => emit('client-refused'));
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
          port = server.address().port;
          resolve(port);
        });
      });
    },
    setServer(target) {
      if (!target || typeof target.host !== 'string' || !target.host || !Number.isInteger(Number(target.port))) return false;
      chatServer = { host: target.host, port: Number(target.port) };
      const ws = waiters;
      waiters = [];
      for (const w of ws) {
        clearTimeout(w.timer);
        w.resolve(chatServer);
      }
      return true;
    },
    /** Switch what friends see; your last presence is sent again with the new mode. */
    setMode(next) {
      if (!isMode(next)) return false;
      mode = next;
      for (const conn of conns) {
        if (!conn.last || conn.closed) continue;
        const out = rewritePresence(conn.last, mode);
        if (out != null) conn.write(conn.scanner.inject(Buffer.from(out, 'utf8')));
      }
      return true;
    },
    get mode() {
      return mode;
    },
    get port() {
      return port;
    },
    get connections() {
      return conns.size;
    },
    address() {
      return server ? server.address() : null;
    },
    close() {
      for (const w of waiters) {
        clearTimeout(w.timer);
        w.resolve(null);
      }
      waiters = [];
      for (const conn of [...conns]) {
        try {
          conn.down.destroy();
        } catch {
          /* gone */
        }
      }
      return new Promise((resolve) => {
        if (!server) return resolve();
        const s = server;
        server = null;
        s.close(() => resolve());
      });
    },
  };
}

module.exports = { ChatProxy };
