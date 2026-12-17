'use strict';
// Standalone checks for the Duo minigames transports, the host-authoritative session and the
// main-process room id (vault, not in npm test).
//   node vault/minigames/test/net.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const MG = require('../logic/index');
const { localPair, relayTransport } = require('../net/transport');
const { createSession } = require('../net/session');
const { roomIdFor, duoInfo } = require('../main-parts');

let failed = false;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const flush = () => new Promise((r) => setTimeout(r, 5));

test('room id: salted SHA-256 hex, stable, never contains the party id', () => {
  const party = '3f2a1b9c-aaaa-bbbb-cccc-1234567890ab';
  const a = roomIdFor(party), b = roomIdFor(party.toUpperCase());
  assert.match(a, /^[a-f0-9]{64}$/);
  assert.equal(a, b, 'case-insensitive so both duo players agree');
  assert.ok(!a.includes('3f2a1b9c'));
  assert.notEqual(a, require('node:crypto').createHash('sha256').update(party).digest('hex'), 'salted');
  assert.notEqual(roomIdFor(party, 'other salt'), a);
  assert.equal(roomIdFor(''), null);
  assert.equal(roomIdFor(undefined), null);
});

test('duo info: only for a party of two, no ids for the renderer', () => {
  const party = { ID: 'party-1', Members: [{ Subject: 'me-puuid' }, { Subject: 'them-puuid' }] };
  const d = duoInfo(party, 'me-puuid', (id) => (id === 'them-puuid' ? 'Duo#TAG' : null));
  assert.equal(d.duo, true);
  assert.equal(d.partner, 'Duo#TAG');
  const text = JSON.stringify(d);
  for (const secret of ['party-1', 'me-puuid', 'them-puuid']) assert.ok(!text.includes(secret), secret);
  assert.equal(duoInfo({ ID: 'x', Members: [{ Subject: 'a' }, { Subject: 'b' }, { Subject: 'c' }] }, 'a').duo, false);
  assert.equal(duoInfo(null).duo, false);
});

test('local transport: roles, JSON copies, delivery to the other end only', async () => {
  const [a, b] = localPair();
  assert.equal((await a.connect('r')).role, 'host');
  assert.equal((await b.connect('r')).role, 'guest');
  const got = [], self = [];
  b.onMessage((m) => got.push(m)); a.onMessage((m) => self.push(m));
  const msg = { t: 'x', n: [1, 2] };
  a.send(msg); msg.n.push(3);
  await flush();
  assert.deepEqual(got, [{ t: 'x', n: [1, 2] }]);
  assert.deepEqual(self, []);
  assert.throws(() => a.send({ big: 'x'.repeat(20000) }), /too large/);
});

test('session: guest moves go to the host, host is the authority', async () => {
  const [ta, tb] = localPair();
  const host = createSession({ transport: ta, role: 'host' }), guest = createSession({ transport: tb, role: 'guest' });
  await ta.connect('r'); await tb.connect('r');
  host.start('ttt', 2); // seed even: player 0 starts
  await flush();
  assert.equal(guest.game, 'ttt');
  assert.equal(guest.move({ i: 4 }), true, 'sent');
  await flush();
  assert.equal(host.state.board[4], null, 'out-of-turn guest move rejected by the host');
  host.move({ i: 0 });
  await flush();
  guest.move({ i: 4 });
  await flush();
  assert.equal(host.state.board[4], 1);
  assert.equal(guest.view.board[4], 1, 'guest sees the host state');
});

test('session: hidden information stays hidden from the guest', async () => {
  const [ta, tb] = localPair();
  const host = createSession({ transport: ta, role: 'host' }), guest = createSession({ transport: tb, role: 'guest' });
  await ta.connect('r'); await tb.connect('r');
  host.start('battleship', 4);
  await flush();
  assert.ok(guest.view.ships[0].every((s) => s === -1), 'host fleet not sent to the guest');
  host.start('rps', 1);
  host.move({ pick: 'r' });
  await flush();
  assert.equal(guest.view.picks[0], 'hidden');
});

test('session: real-time input messages only on change; host steps, guest renders snapshots', async () => {
  const [ta, tb] = localPair();
  const sent = [];
  const origSend = tb.send.bind(tb);
  tb.send = (m) => { sent.push(m); return origSend(m); };
  const host = createSession({ transport: ta, role: 'host' }), guest = createSession({ transport: tb, role: 'guest' });
  await ta.connect('r'); await tb.connect('r');
  host.start('pong', 3);
  await flush();
  const y0 = host.state.pad[1];
  for (let k = 0; k < 5; k++) guest.setInput({ d: true });
  assert.equal(sent.filter((m) => m.t === 'input').length, 1);
  await flush();
  for (let k = 0; k < 20; k++) host.tick();
  await flush();
  assert.ok(host.state.pad[1] > y0, 'guest paddle moved by its input on the host');
  assert.equal(guest.view.pad[1], host.state.pad[1], 'snapshot reached the guest');
  guest.setInput({ d: true, junk: 'x', a: 'yes' });
  assert.equal(sent.filter((m) => m.t === 'input').length, 1, 'non-boolean values are dropped');
});

test('session: pause stops the host clock on both sides; rematch from the guest', async () => {
  const [ta, tb] = localPair();
  const host = createSession({ transport: ta, role: 'host' }), guest = createSession({ transport: tb, role: 'guest' });
  await ta.connect('r'); await tb.connect('r');
  host.start('reaction', 5);
  await flush();
  guest.pause(true, 'Round started');
  await flush();
  assert.equal(host.paused, 'Round started');
  const t = host.state.time; host.tick();
  assert.equal(host.state.time, t);
  host.pause(false);
  await flush();
  assert.equal(guest.paused, null);
  const seq = host.state.seed;
  guest.rematch();
  await flush();
  assert.notEqual(host.state.seed, seq, 'new game started');
});

test('relay transport: URL, welcome role, peer status, message passing (fake socket)', async () => {
  const sockets = [];
  class FakeWS {
    constructor(url) { this.url = url; this.readyState = 0; this.out = []; sockets.push(this); setTimeout(() => { this.readyState = 1; this.onmessage({ data: JSON.stringify({ t: 'welcome', role: 'guest', peers: 2 }) }); }, 0); }
    send(s) { this.out.push(s); }
    close() { this.readyState = 3; this.onclose({ code: 1000 }); }
  }
  const t = relayTransport('https://scoutboard-relay.example.workers.dev/', { WebSocket: FakeWS });
  await assert.rejects(t.connect('not-a-room'), /bad room/);
  const status = [], msgs = [];
  t.onStatus((s) => status.push(s)); t.onMessage((m) => msgs.push(m));
  const room = roomIdFor('p');
  const { role } = await t.connect(room);
  assert.equal(role, 'guest');
  assert.equal(sockets[0].url, `wss://scoutboard-relay.example.workers.dev/room/${room}?v=1`);
  assert.deepEqual(status, [{ peer: true }]);
  assert.ok(t.send({ t: 'move', m: { i: 1 } }));
  assert.deepEqual(JSON.parse(sockets[0].out[0]), { t: 'move', m: { i: 1 } });
  sockets[0].onmessage({ data: '{"t":"state","v":{}}' });
  sockets[0].onmessage({ data: 'garbage' });
  assert.deepEqual(msgs, [{ t: 'state', v: {} }]);
  await assert.rejects(relayTransport('', { WebSocket: FakeWS }).connect(room), /not configured/);
});

test('relay worker source: room route, two players max, size and rate limits, no storage', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'relay', 'worker.js'), 'utf8');
  assert.match(src, /\/\^\\\/room\\\/\(\[a-f0-9\]\{64\}\)\$\//);
  assert.match(src, /socks\.length >= 2/);
  assert.match(src, /MAX_MSG/);
  assert.match(src, /MAX_RATE/);
  assert.ok(!/storage\.(put|sql)/.test(src), 'stores nothing');
  const toml = fs.readFileSync(path.join(__dirname, '..', 'relay', 'wrangler.toml'), 'utf8');
  assert.match(toml, /new_sqlite_classes = \["Room"\]/);
  assert.match(toml, /class_name = "Room"/);
});

test('no API keys or party ids in the vault sources', () => {
  const dir = path.join(__dirname, '..');
  const files = ['main-parts.js', 'net/transport.js', 'net/session.js', 'ui/minigames.js', 'relay/worker.js', 'relay/wrangler.toml'];
  for (const f of files) {
    const s = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.ok(!/api[_-]?key|token\s*=|secret\s*=|Bearer /i.test(s), f);
  }
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); console.log('ok', name); } catch (err) { failed = true; console.error('FAILED', name); console.error(err); }
  }
  if (failed) process.exit(1);
  console.log('all minigame net checks passed');
})();
