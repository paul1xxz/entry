'use strict';
// Pluggable transports for duo minigames. Every transport has the same shape:
//   connect(room) -> Promise<{ role: 'host' | 'guest' }>
//   send(msg)            msg is a plain JSON-able object
//   onMessage(fn)        fn(msg) for every message from the other player
//   onStatus(fn)         fn({ peer: true|false } | { closed: true, reason })
//   close()
// Moves never go through Riot chat: only through one of these.
(function () {
  const MAX_BYTES = 16 * 1024;
  const ROOM_RE = /^[a-f0-9]{64}$/;

  /** Two linked ends in one window (local test / hotseat / bot). `latency` in ms simulates a network. */
  function localPair(opts = {}) {
    const latency = opts.latency || 0;
    const ends = [0, 1].map((k) => ({
      k, handlers: [], status: [], open: false, peer: null,
      connect() { this.open = true; const role = k === 0 ? 'host' : 'guest'; setTimeout(() => { if (this.peer.open) { this.status.forEach((f) => f({ peer: true })); this.peer.status.forEach((f) => f({ peer: true })); } }, 0); return Promise.resolve({ role }); },
      send(msg) {
        if (!this.open) return false;
        const text = JSON.stringify(msg); // same copy semantics as a socket
        if (text.length > MAX_BYTES) throw new Error('message too large');
        const to = this.peer;
        const deliver = () => { if (to.open) to.handlers.forEach((f) => f(JSON.parse(text))); };
        if (latency) setTimeout(deliver, latency); else Promise.resolve().then(deliver);
        return true;
      },
      onMessage(fn) { this.handlers.push(fn); },
      onStatus(fn) { this.status.push(fn); },
      close() { this.open = false; this.peer.status.forEach((f) => f({ peer: false })); },
    }));
    ends[0].peer = ends[1]; ends[1].peer = ends[0];
    return ends;
  }

  /**
   * WebSocket client for the Cloudflare Worker relay in ../relay (a Durable Object per room).
   * `url` is the deployed workers.dev address (https:// or wss://). The room id is the salted
   * SHA-256 of the party id, computed in the main process; the raw party id never gets here.
   */
  function relayTransport(url, opts = {}) {
    const WS = opts.WebSocket || (typeof WebSocket !== 'undefined' ? WebSocket : null);
    const handlers = [], status = [];
    let ws = null;
    return {
      connect(room) {
        if (!url) return Promise.reject(new Error('relay not configured'));
        if (!ROOM_RE.test(room || '')) return Promise.reject(new Error('bad room id'));
        if (!WS) return Promise.reject(new Error('no WebSocket'));
        const base = String(url).replace(/^http/, 'ws').replace(/\/+$/, '');
        return new Promise((resolve, reject) => {
          let welcomed = false;
          ws = new WS(`${base}/room/${room}?v=1`);
          const timer = setTimeout(() => { if (!welcomed) { reject(new Error('relay timeout')); try { ws.close(); } catch (e) { /* ignore */ } } }, opts.timeout || 8000);
          ws.onmessage = (ev) => {
            let msg;
            try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ''); } catch (e) { return; }
            if (!msg || typeof msg !== 'object') return;
            if (msg.t === 'welcome' && !welcomed) { welcomed = true; clearTimeout(timer); resolve({ role: msg.role === 'host' ? 'host' : 'guest' }); if (msg.peers >= 2) status.forEach((f) => f({ peer: true })); return; }
            if (msg.t === 'peer') { status.forEach((f) => f({ peer: !!msg.joined })); return; }
            handlers.forEach((f) => f(msg));
          };
          ws.onclose = (ev) => { clearTimeout(timer); if (!welcomed) reject(new Error('relay closed ' + (ev && ev.code))); status.forEach((f) => f({ closed: true, reason: ev && ev.code })); };
          ws.onerror = () => {};
        });
      },
      send(msg) {
        if (!ws || ws.readyState !== 1) return false;
        const text = JSON.stringify(msg);
        if (text.length > MAX_BYTES) throw new Error('message too large');
        ws.send(text);
        return true;
      },
      onMessage(fn) { handlers.push(fn); },
      onStatus(fn) { status.push(fn); },
      close() { if (ws) try { ws.close(1000, 'bye'); } catch (e) { /* ignore */ } },
    };
  }

  const api = { localPair, relayTransport, MAX_BYTES, ROOM_RE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else self.MGNet = Object.assign(self.MGNet || {}, api);
})();
