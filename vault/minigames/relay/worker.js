// Scoutboard duo minigames relay (Cloudflare Worker + Durable Object, WebSocket Hibernation API).
// It only forwards JSON text between the two players of a room. It stores nothing, logs nothing,
// and never sees a Riot id: the room name is a salted SHA-256 made by the app.
//   GET /room/<64 hex>  (Upgrade: websocket) → joins that room (max 2 players)
//   GET /               → "ok" (health check)
const ROOM_RE = /^\/room\/([a-f0-9]{64})$/;
const MAX_MSG = 16 * 1024;        // bytes per message
const MAX_RATE = 90;              // messages per second per socket (30 Hz snapshots fit easily)

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/') return new Response('ok', { headers: { 'content-type': 'text/plain' } });
    const m = url.pathname.match(ROOM_RE);
    if (!m) return new Response('not found', { status: 404 });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
    const stub = env.ROOMS.get(env.ROOMS.idFromName(m[1]));
    return stub.fetch(request);
  },
};

export class Room {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.rate = new Map(); // socket → { sec, n } (in memory only; resets if the object hibernates)
  }

  async fetch() {
    const socks = this.ctx.getWebSockets();
    if (socks.length >= 2) return new Response('room full', { status: 409 });
    const taken = new Set(socks.map((ws) => (ws.deserializeAttachment() || {}).role));
    const role = taken.has('host') ? 'guest' : 'host';
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ role });
    server.send(JSON.stringify({ t: 'welcome', role, peers: socks.length + 1 }));
    for (const ws of socks) ws.send(JSON.stringify({ t: 'peer', joined: true }));
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, message) {
    if (typeof message !== 'string' || message.length > MAX_MSG) return;
    const now = Math.floor(Date.now() / 1000);
    const r = this.rate.get(ws) || { sec: now, n: 0 };
    if (r.sec !== now) { r.sec = now; r.n = 0; }
    if (++r.n > MAX_RATE) return;
    this.rate.set(ws, r);
    for (const other of this.ctx.getWebSockets()) if (other !== ws) other.send(message);
  }

  webSocketClose(ws, code) {
    this.rate.delete(ws);
    for (const other of this.ctx.getWebSockets()) if (other !== ws) other.send(JSON.stringify({ t: 'peer', joined: false }));
    try { ws.close(1000, 'bye'); } catch (e) { /* already closed */ }
  }

  webSocketError(ws) { this.webSocketClose(ws, 1011); }
}
