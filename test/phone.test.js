'use strict';
// Standalone checks for the phone companion (src/phone.js) and the QR encoder (src/qr.js).
//   node test/phone.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { PhoneServer, isPrivateAddress, pickLanAddress, redact, liveView, sessionRecord, parseCookies, COOKIE } = require('../src/phone');
const qr = require('../src/qr');
const { Settings } = require('../src/settings');

let failed = false;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const PUUID = '3f2a9c10-1111-4222-8333-944455556666';
const PUUID2 = '7a7a7a7a-2222-4333-8444-955566667777';
const MATCH_ID = 'aaaabbbb-cccc-4ddd-8eee-ffff00001111';
const PARTY_ID = 'bbbbcccc-dddd-4eee-8fff-000011112222';

function memStore(init = {}) {
  let v = JSON.parse(JSON.stringify(init));
  return { get: () => JSON.parse(JSON.stringify(v)), set: (x) => (v = JSON.parse(JSON.stringify(x))) };
}

function sampleSnap() {
  return {
    status: 'connected',
    account: { name: 'Me', tag: 'one', puuid: PUUID, rank: { tier: 14, rr: 47 } },
    tiers: { 14: { name: 'Platinum 3' } },
    live: {
      phase: 'ingame',
      map: 'Ascent',
      partyId: PARTY_ID,
      matchId: MATCH_ID,
      teams: [
        {
          key: 'ally',
          players: [
            { isSelf: true, puuid: PUUID, subject: PUUID, name: 'Me', tag: 'one', agent: { name: 'Sova', icon: 'https://media.valorant-api.com/agents/x/displayicon.png' }, rank: { tier: 14 } },
            { hidden: true, puuid: PUUID2, ref: 'p2', name: 'SecretName', tag: 'shh', agent: { name: 'Killjoy', icon: 'https://evil.example/track.png' }, rank: { tier: 12 } },
          ],
        },
      ],
    },
    matches: { items: [{ id: MATCH_ID, at: Date.now() - 1000, won: true, map: 'Ascent', tierAfter: 14, rrAfter: 47, rrEarned: 18 }] },
    store: { daily: [{ name: 'Vandal', uuid: PUUID, offerId: PUUID2, price: 1775, icon: 'https://media.valorant-api.com/weaponskins/x.png' }], wallet: { vp: 100 } },
    accessToken: 'secret-access',
    entitlementsToken: 'secret-ent',
  };
}

function providers(over = {}) {
  return Object.assign(
    {
      snapshot: () => sampleSnap(),
      matches: () => ({ ok: true, items: [{ id: MATCH_ID, map: 'Ascent', result: 'win', puuid: PUUID }], hasMore: false }),
      match: (id) =>
        id === MATCH_ID
          ? { ok: true, match: { id: MATCH_ID, map: 'Ascent', teams: [{ key: 'ally', players: [{ puuid: PUUID2, name: 'Shy', tag: 'x', shownName: false, agent: { name: 'Fade' } }, { puuid: PUUID, name: 'Me', tag: 'one', shownName: true, agent: { name: 'Sova' } }] }] } }
          : { ok: false, code: 'NOT_FOUND' },
      dodgelog: () => ({ ok: true, items: [{ at: 1, map: 'Bind', matchId: MATCH_ID, rrChange: -3 }] }),
      friends: () => ({ ok: true, friends: [{ puuid: PUUID, name: 'Pal', tag: 'p', status: 'match', note: 'my note', together: true, partyId: PARTY_ID }, { puuid: PUUID2, name: 'Off', tag: 'o', status: 'offline' }] }),
      held: () => false,
      tabOn: () => true,
    },
    over
  );
}

/** One HTTP request to the test server; returns { status, headers, body (parsed JSON when possible) }. */
function req(srv, method, p, { cookie, body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const h = Object.assign({ Host: `${srv.address}:${srv.port}` }, headers);
    if (cookie) h.Cookie = cookie;
    if (body !== undefined) h['Content-Type'] = h['Content-Type'] || 'application/json';
    const r = http.request({ host: srv.address, port: srv.port, method, path: p, headers: h }, (res) => {
      const parts = [];
      res.on('data', (c) => parts.push(c));
      res.on('end', () => {
        const text = Buffer.concat(parts).toString('utf8');
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
        resolve({ status: res.statusCode, headers: res.headers, text, body: json });
      });
    });
    r.on('error', reject);
    if (body !== undefined) r.write(typeof body === 'string' ? body : JSON.stringify(body));
    r.end();
  });
}

async function started(opts = {}) {
  const srv = new PhoneServer(Object.assign({ store: memStore({ enabled: true }), host: '127.0.0.1', providers: providers(opts.providers), fetchImpl: null }, opts.server || {}));
  await srv.apply();
  assert.ok(srv.running, 'server should be listening');
  return srv;
}

async function pairPhone(srv) {
  const p = srv.beginPairing();
  const secret = p.url.split('#pair=')[1];
  const r = await req(srv, 'POST', '/api/pair', { body: { secret }, headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile' } });
  assert.equal(r.status, 200);
  return r.headers['set-cookie'][0].split(';')[0];
}

// ---------- Addresses ----------

test('private-address check: home networks and this PC yes, the internet no', () => {
  for (const ip of ['10.0.0.5', '172.16.0.1', '172.31.255.255', '192.168.1.20', '169.254.3.4', '127.0.0.1', '::1', '::ffff:192.168.0.7', 'fd12:3456::1', 'fe80::1%eth0']) assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '172.15.255.255', '192.169.0.1', '100.64.0.1', '1.1.1.1', '2001:4860:4860::8888', '::ffff:8.8.8.8', '', null, 'localhost', '999.1.1.1', '192.168.1']) assert.equal(isPrivateAddress(ip), false, String(ip));
});

test('picks the Wi-Fi/Ethernet private address, never a public, loopback or VPN-first one', () => {
  const ifaces = {
    lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    'vEthernet (WSL)': [{ address: '172.20.0.1', family: 'IPv4', internal: false }],
    'Wi-Fi': [
      { address: '192.168.1.42', family: 'IPv4', internal: false },
      { address: 'fe80::1', family: 'IPv6', internal: false },
    ],
    eth9: [{ address: '203.0.113.9', family: 'IPv4', internal: false }],
  };
  assert.equal(pickLanAddress(ifaces), '192.168.1.42');
  assert.equal(pickLanAddress({ eth0: [{ address: '203.0.113.9', family: 'IPv4', internal: false }] }), null);
  assert.equal(pickLanAddress({}), null);
});

// ---------- Off by default ----------

test('off by default: fresh settings say off, and the server does not listen', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-phone-'));
  const s = new Settings(path.join(dir, 'settings.json'));
  assert.deepEqual(s.getPhone(), { enabled: false, port: null, devices: [] });
  const srv = new PhoneServer({ store: { get: () => s.getPhone(), set: (v) => s.setPhone(v) }, host: '127.0.0.1', providers: providers() });
  const info = await srv.apply();
  assert.equal(info.enabled, false);
  assert.equal(info.running, false);
  assert.equal(srv.beginPairing(), null, 'no pairing while off');
  // Turning it on and off again stops it.
  await srv.setEnabled(true);
  assert.equal(srv.running, true);
  await srv.setEnabled(false);
  assert.equal(srv.running, false);
  assert.equal(s.getPhone().enabled, false);
});

test('refuses to start without a private address to bind to', async () => {
  const srv = new PhoneServer({ store: memStore({ enabled: true }), interfaces: () => ({ eth0: [{ address: '203.0.113.9', family: 'IPv4', internal: false }] }), providers: providers() });
  const info = await srv.apply();
  assert.equal(info.running, false);
  assert.equal(info.error, 'NO_NETWORK');
  const srv2 = new PhoneServer({ store: memStore({ enabled: true }), host: '8.8.8.8', providers: providers() });
  assert.equal((await srv2.apply()).running, false);
});

// ---------- Pairing and the device key ----------

test('pairing: one-time secret gives an HttpOnly SameSite=Strict key; only its hash is stored', async () => {
  const store = memStore({ enabled: true });
  const srv = await started({ server: { store } });
  try {
    const p = srv.beginPairing();
    assert.match(p.code, /^\d{6}$/);
    assert.ok(p.url.startsWith(`http://127.0.0.1:${srv.port}/#pair=`));
    const secret = p.url.split('#pair=')[1];
    assert.ok(secret.length >= 32);
    assert.equal(JSON.stringify(store.get()).includes(secret), false, 'the pairing secret is never saved');

    const r = await req(srv, 'POST', '/api/pair', { body: { secret }, headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 15) Mobile' } });
    assert.equal(r.status, 200);
    const sc = r.headers['set-cookie'][0];
    assert.match(sc, /HttpOnly/);
    assert.match(sc, /SameSite=Strict/);
    const value = parseCookies(sc.split(';')[0])[COOKIE];
    const [id, token] = value.split('.');
    assert.ok(token.length >= 40, 'long random key');
    const saved = store.get().devices;
    assert.equal(saved.length, 1);
    assert.equal(saved[0].id, id);
    assert.equal(saved[0].name, 'Android phone');
    assert.equal(saved[0].hash, crypto.createHash('sha256').update(token).digest('hex'));
    assert.equal(JSON.stringify(store.get()).includes(token), false, 'the key itself is not stored');
    assert.equal(JSON.stringify(srv.info()).includes(saved[0].hash), false, 'Settings never sees the hash');

    // One time only.
    const again = await req(srv, 'POST', '/api/pair', { body: { secret } });
    assert.equal(again.status, 403);
    assert.equal(again.body.code, 'NO_PAIRING');
  } finally {
    srv.stop();
  }
});

test('pairing by the 6-digit code works; the pairing expires after 5 minutes', async () => {
  let now = 1_800_000_000_000;
  const srv = await started({ server: { now: () => now } });
  try {
    let p = srv.beginPairing();
    const r = await req(srv, 'POST', '/api/pair', { body: { code: p.code.slice(0, 3) + ' ' + p.code.slice(3) } });
    assert.equal(r.status, 200);
    p = srv.beginPairing();
    now += 5 * 60 * 1000 + 1;
    assert.equal(srv.info().pairing, null);
    const late = await req(srv, 'POST', '/api/pair', { body: { code: p.code } });
    assert.equal(late.status, 403);
  } finally {
    srv.stop();
  }
});

test('pairing is rate-limited: 5 wrong tries from one address, then 429', async () => {
  const srv = await started();
  try {
    const p = srv.beginPairing();
    const wrong = p.code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) assert.equal((await req(srv, 'POST', '/api/pair', { body: { code: wrong } })).status, 403);
    const blocked = await req(srv, 'POST', '/api/pair', { body: { code: p.code } });
    assert.equal(blocked.status, 429, 'even the right code is refused while blocked');
    // And 20 wrong tries in all close the pairing.
    srv.fails = [];
    for (let i = 0; i < 20; i++) srv.failedPair('192.168.0.' + i);
    assert.equal(srv.pairing, null);
  } finally {
    srv.stop();
  }
});

test('pairing refuses a foreign Origin, non-JSON bodies and oversized bodies', async () => {
  const srv = await started();
  try {
    const p = srv.beginPairing();
    assert.equal((await req(srv, 'POST', '/api/pair', { body: { code: p.code }, headers: { Origin: 'http://evil.example' } })).status, 403);
    assert.equal((await req(srv, 'POST', '/api/pair', { body: 'code=' + p.code, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })).status, 415);
    assert.equal((await req(srv, 'POST', '/api/pair', { body: JSON.stringify({ code: p.code, pad: 'x'.repeat(3000) }) }).catch(() => ({ status: 0 }))).status !== 200, true);
  } finally {
    srv.stop();
  }
});

test('nothing is served without a valid key; Remove takes a phone off at once', async () => {
  const srv = await started();
  try {
    for (const p of ['/api/live', '/api/store', '/api/matches', '/api/dodgelog', '/api/friends', '/img/0123456789abcdef01234567']) {
      const r = await req(srv, 'GET', p);
      assert.equal(r.status, 401, p);
      assert.equal(r.text.includes('Ascent'), false);
    }
    const cookie = await pairPhone(srv);
    assert.equal((await req(srv, 'GET', '/api/live', { cookie })).status, 200);
    const [name, value] = cookie.split('=');
    const [id, token] = value.split('.');
    const forged = `${name}=${id}.${token.slice(0, -2)}xx`;
    assert.equal((await req(srv, 'GET', '/api/live', { cookie: forged })).status, 401);
    assert.equal((await req(srv, 'GET', '/api/live', { cookie: `${name}=${'0'.repeat(16)}.${token}` })).status, 401);
    srv.removeDevice(id);
    assert.equal((await req(srv, 'GET', '/api/live', { cookie })).status, 401);
  } finally {
    srv.stop();
  }
});

test('read-only: only GET/HEAD (and the pairing POST) are answered', async () => {
  const srv = await started();
  try {
    const cookie = await pairPhone(srv);
    for (const m of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const r = await req(srv, m, '/api/live', { cookie, body: {} });
      assert.equal(r.status, 405, m);
    }
    assert.equal((await req(srv, 'GET', '/api/dodge', { cookie })).status, 404);
    assert.equal((await req(srv, 'GET', '/api/settings', { cookie })).status, 404);
  } finally {
    srv.stop();
  }
});

test('security headers and the Host check (DNS rebinding)', async () => {
  const srv = await started();
  try {
    const r = await req(srv, 'GET', '/');
    assert.equal(r.status, 200);
    assert.match(r.headers['content-security-policy'], /default-src 'none'/);
    assert.match(r.headers['content-security-policy'], /script-src 'self'/);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['x-frame-options'], 'DENY');
    assert.equal(r.headers['referrer-policy'], 'no-referrer');
    assert.doesNotMatch(r.text, /https?:\/\/(?!www\.w3\.org)/, 'no third-party links in the page');
    for (const f of ['/app.js', '/style.css', '/i18n.js', '/icon.svg', '/manifest.webmanifest']) assert.equal((await req(srv, 'GET', f)).status, 200, f);
    const bad = await req(srv, 'GET', '/', { headers: { Host: 'evil.example:80' } });
    assert.equal(bad.status, 421);
  } finally {
    srv.stop();
  }
});

test('requests from a public address are dropped', async () => {
  const srv = await started();
  try {
    let destroyed = false;
    let wrote = false;
    const fake = { socket: { remoteAddress: '8.8.8.8', destroy: () => (destroyed = true) }, headers: { host: `127.0.0.1:${srv.port}` }, url: '/', method: 'GET' };
    const res = { writeHead: () => (wrote = true), end: () => (wrote = true), req: fake };
    await srv.handle(fake, res);
    assert.equal(destroyed, true);
    assert.equal(wrote, false);
  } finally {
    srv.stop();
  }
});

// ---------- What the phone gets ----------

test('payloads carry no account IDs, tokens or party/match IDs; hidden names stay hidden', async () => {
  const srv = await started();
  try {
    const cookie = await pairPhone(srv);
    const all = [];
    for (const p of ['/api/live', '/api/store', '/api/matches', '/api/dodgelog', '/api/friends']) {
      const r = await req(srv, 'GET', p, { cookie });
      assert.equal(r.status, 200, p);
      assert.equal(r.body.ok, true, p);
      all.push(r);
    }
    const key = all[2].body.items[0].key;
    assert.match(key, /^[0-9a-f]{20}$/);
    const m = await req(srv, 'GET', '/api/match?key=' + key, { cookie });
    assert.equal(m.body.ok, true);
    all.push(m);
    for (const r of all) {
      assert.equal(UUID_RE.test(r.text), false, 'no UUIDs in ' + r.text.slice(0, 80));
      for (const bad of ['secret-access', 'secret-ent', 'SecretName', 'shh', 'my note', 'evil.example', 'puuid', 'partyId', 'matchId', '"Off"']) assert.equal(r.text.includes(bad), false, bad + ' leaked');
    }
    const live = all[0].body;
    const hidden = live.live.teams[0].players[1];
    assert.equal(hidden.name, 'Killjoy');
    assert.equal(hidden.tag, '');
    assert.equal(hidden.hidden, true);
    assert.equal(hidden.agent.icon, undefined, 'pictures from other hosts are dropped');
    assert.match(live.live.teams[0].players[0].agent.icon, /^\/img\/[0-9a-f]{24}$/);
    assert.match(all[1].body.store.daily[0].icon, /^\/img\/[0-9a-f]{24}$/);
    const sb = m.body.match.teams[0].players;
    assert.equal(sb[0].name, 'Fade', 'a scoreboard name the desktop hides stays hidden');
    assert.equal(sb[0].hidden, true);
    assert.equal(sb[1].name, 'Me');
    assert.equal((await req(srv, 'GET', '/api/match?key=' + 'f'.repeat(20), { cookie })).body.ok, false);
  } finally {
    srv.stop();
  }
});

test('redact() and liveView() on their own', () => {
  const out = redact({ a: PUUID, b: 'ok', nested: { subject: 'x', accessToken: 'y', password: 'z', list: [PUUID, 'fine'] }, link: 'https://example.com', data: 'data:text/html,hi' });
  assert.deepEqual(out, { b: 'ok', nested: { list: [null, 'fine'] } });
  const v = liveView(sampleSnap(), () => null, Date.now());
  assert.deepEqual(v.session, { wins: 1, losses: 0 });
  assert.equal(JSON.stringify(v).includes(PUUID), false);
  assert.deepEqual(sessionRecord([{ at: 10, won: true }], 10 + 7 * 3600 * 1000), { wins: 0, losses: 0 }, 'only the last 6 hours count');
});

test('Game mode: reads that talk to the game serve the last copy, marked paused', async () => {
  let held = false;
  let calls = 0;
  const srv = await started({ providers: { held: () => held, friends: () => (calls++, { ok: true, friends: [{ name: 'Pal', tag: 'p', status: 'menus' }] }) } });
  try {
    const cookie = await pairPhone(srv);
    held = true;
    const first = await req(srv, 'GET', '/api/friends', { cookie });
    assert.equal(first.body.code, 'GAME_MODE');
    assert.equal(calls, 0, 'nothing runs while you play');
    held = false;
    assert.equal((await req(srv, 'GET', '/api/friends', { cookie })).body.ok, true);
    held = true;
    const cached = await req(srv, 'GET', '/api/friends', { cookie });
    assert.equal(cached.body.ok, true);
    assert.equal(cached.body.paused, true);
    assert.equal(calls, 1);
  } finally {
    srv.stop();
  }
});

test('a tab turned off on the PC is off on the phone too', async () => {
  const srv = await started({ providers: { tabOn: (id) => id !== 'store' } });
  try {
    const cookie = await pairPhone(srv);
    const r = await req(srv, 'GET', '/api/store', { cookie });
    assert.equal(r.body.code, 'TAB_OFF');
  } finally {
    srv.stop();
  }
});

// ---------- QR ----------

test('QR encoder: right size, finder patterns, and longer text gets a bigger version', () => {
  const small = qr.encode('hello', 'M').rows;
  assert.equal(small.length, 21);
  assert.ok(small.every((r) => r.length === 21 && /^[01]+$/.test(r)));
  const finder = ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111'];
  for (let i = 0; i < 7; i++) {
    assert.equal(small[i].slice(0, 7), finder[i]);
    assert.equal(small[i].slice(14), finder[i]);
    assert.equal(small[14 + i].slice(0, 7), finder[i]);
  }
  // Timing pattern on row 6.
  assert.equal(small[6].slice(8, 13), '10101');
  const url = qr.encode('http://192.168.1.23:51234/#pair=' + 'A'.repeat(32), 'M').rows;
  assert.ok(url.length > 21 && (url.length - 17) % 4 === 0);
  assert.ok(qr.svgPath(small).startsWith('M'));
});

(async () => {
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log('ok', name);
    } catch (err) {
      failed = true;
      console.error('FAILED', name);
      console.error(err);
    }
  }
  if (failed) {
    console.error('\nphone tests FAILED');
    process.exitCode = 1;
  } else {
    console.log('\nphone tests passed');
  }
})();
