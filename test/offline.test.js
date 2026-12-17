'use strict';
// Standalone checks for Appear offline (src/offline/*).
//   node test/offline.test.js
// Everything runs on 127.0.0.1 with a fake chat server, a fake config service and a fake
// Riot Client; nothing is started and nothing leaves this machine. All names are made up.
const assert = require('node:assert/strict');
const tls = require('node:tls');
const net = require('node:net');
const http = require('node:http');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

const { buildCertificate, localCertificate, generateKeys } = require('../src/offline/cert');
const { rewritePresence, isGlobalPresence, PresenceScanner, MODES } = require('../src/offline/presence');
const cfg = require('../src/offline/config-proxy');
const { ChatProxy } = require('../src/offline/chat-proxy');
const launcher = require('../src/offline/launcher');

const ok = (name) => console.log('ok', name);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(test, what, ms = 4000) {
  const t0 = Date.now();
  while (!test()) {
    if (Date.now() - t0 > ms) assert.fail('timed out waiting for ' + what);
    await sleep(10);
  }
}

const VAL = '<valorant><st>chat</st><s.t>1765900000000</s.t><m/><p>eyJwYXJ0eVNpemUiOjJ9</p><s.p>valorant</s.p></valorant>';
const KEY = '<keystone><st>chat</st><s.t>1765900000001</s.t><m>hello there</m><s.p>keystone</s.p></keystone>';
const LOL = '<league_of_legends><st>chat</st><p>{"x":1}</p><m>hi</m><s.p>league_of_legends</s.p></league_of_legends>';
const PRESENCE = `<presence id='presence_4'><show>chat</show><status>ready &amp; waiting</status><games>${KEY}${VAL}</games></presence>`;
const ROOM = "<presence id='p9' to='room-1@ares-parties.na1.pvp.net/Nick'><show>chat</show><games>" + VAL + '</games></presence>';
const MESSAGE = "<message id='m1' to='friend@na1.pvp.net' type='chat'><body>is &lt;presence&gt; a tag? <![CDATA[<presence>x</presence>]]> ünï</body></message>";

(async () => {
  // ---------- presence rewriting (pure) ----------
  assert.deepEqual(MODES, ['online', 'offline', 'mobile']);
  assert.equal(rewritePresence(PRESENCE, 'online'), PRESENCE);
  const off = rewritePresence(PRESENCE, 'offline');
  assert.equal(off, "<presence id='presence_4'><show>offline</show><games></games></presence>");
  const mob = rewritePresence(PRESENCE, 'mobile');
  assert.match(mob, /<show>mobile<\/show>/);
  assert.ok(!/valorant|keystone|status|hello/.test(mob));
  const mobLol = rewritePresence(`<presence><show>chat</show><games>${LOL}${VAL}</games></presence>`, 'mobile');
  assert.equal(mobLol, '<presence><show>mobile</show><games><league_of_legends><st>mobile</st><s.p>league_of_legends</s.p></league_of_legends></games></presence>');
  assert.equal(rewritePresence('<presence/>', 'offline'), '<presence><show>offline</show></presence>');
  assert.equal(rewritePresence("<presence id='a'><games/></presence>", 'offline'), "<presence id='a'><show>offline</show><games/></presence>");
  ok('presence: offline and mobile hide the game and status text, online is untouched');

  assert.equal(isGlobalPresence(PRESENCE), true);
  assert.equal(isGlobalPresence(ROOM), false);
  assert.equal(isGlobalPresence("<presence type='unavailable'/>"), false);
  assert.equal(isGlobalPresence(MESSAGE), false);
  for (const m of MODES) {
    assert.equal(rewritePresence(ROOM, m), ROOM);
    assert.equal(rewritePresence("<presence type='unavailable'/>", m), "<presence type='unavailable'/>");
  }
  assert.equal(rewritePresence(PRESENCE, 'invisible'), null);
  assert.equal(rewritePresence('<presence><show>chat</games></presence>', 'offline'), null, 'unreadable → dropped, never passed on as online');
  ok('presence: party/match rooms and sign-off are left alone; unreadable ones are dropped');

  // ---------- the stream scanner ----------
  const OPEN = "<?xml version='1.0'?><stream:stream to='na1.pvp.net' version='1.0' xmlns:stream='http://etherx.jabber.org/streams'>";
  const AUTH = "<auth mechanism='X-Riot-RSO-PAS' xmlns='urn:ietf:params:xml:ns:xmpp-sasl'><rso_token>made.up.token</rso_token></auth>";
  const IQ = "<iq id='q1' type='get'><query xmlns='jabber:iq:riotgames:roster' last_state='true'/></iq>";
  const stream = OPEN + AUTH + OPEN + IQ + ' ' + MESSAGE + PRESENCE + ROOM + IQ + "<presence type='unavailable'/>" + '</stream:stream>';
  const expectOffline = OPEN + AUTH + OPEN + IQ + ' ' + MESSAGE + off + ROOM + IQ + "<presence type='unavailable'/>" + '</stream:stream>';
  const bytes = Buffer.from(stream, 'utf8');
  for (const size of [1, 2, 3, 7, 64, bytes.length]) {
    const seen = [];
    const sc = new PresenceScanner({
      onPresence(b) {
        seen.push(b.toString('utf8'));
        return rewritePresence(b.toString('utf8'), 'offline');
      },
    });
    const out = [];
    for (let i = 0; i < bytes.length; i += size) out.push(...sc.push(bytes.subarray(i, i + size)));
    assert.equal(Buffer.concat(out).toString('utf8'), expectOffline, 'chunk size ' + size);
    assert.deepEqual(seen, [PRESENCE, ROOM, "<presence type='unavailable'/>"], 'only presence stanzas are handed over (chunk size ' + size + ')');
  }
  ok('scanner: only top-level presence is handed over; every other byte passes unchanged, at any chunk size');

  {
    const sc = new PresenceScanner({ onPresence: (b) => b });
    const out = [];
    out.push(...sc.push(OPEN + "<iq id='a'><x>"));
    out.push(...sc.inject('<presence>INJECTED</presence>')); // mid-stanza: must wait
    assert.equal(Buffer.concat(out).toString(), OPEN + "<iq id='a'><x>");
    out.push(...sc.push('</x></iq><iq/>'));
    assert.equal(Buffer.concat(out).toString(), OPEN + "<iq id='a'><x></x></iq><presence>INJECTED</presence><iq/>");
    assert.equal(Buffer.concat(sc.inject('<presence>B</presence>')).toString(), '<presence>B</presence>', 'between stanzas: at once');
    const dropped = new PresenceScanner({ onPresence: () => null });
    assert.equal(Buffer.concat(dropped.push(OPEN + '<presence/><iq/>')).toString(), OPEN + '<iq/>');
  }
  ok('scanner: an injected presence only goes out between stanzas');

  // ---------- config rewriting (pure) ----------
  const RIOT_CFG = {
    'chat.host': 'chat.example.invalid',
    'chat.port': 5223,
    'chat.affinities': { na1: 'na1.chat.example.invalid', eu1: 'eu1.chat.example.invalid' },
    'chat.affinity.enabled': true,
    'chat.use_tls.enabled': true,
    'keystone.something': { a: 1 },
  };
  const rw = cfg.rewriteClientConfig(RIOT_CFG, { port: 40123 });
  assert.equal(rw.config['chat.host'], '127.0.0.1');
  assert.equal(rw.config['chat.port'], 40123);
  assert.deepEqual(rw.config['chat.affinities'], { na1: '127.0.0.1', eu1: '127.0.0.1' });
  assert.equal(rw.config['chat.allow_bad_cert.enabled'], true);
  assert.deepEqual(rw.config['keystone.something'], { a: 1 });
  assert.equal(rw.config['chat.use_tls.enabled'], true);
  assert.deepEqual(rw.chat, { host: 'chat.example.invalid', port: 5223, affinities: RIOT_CFG['chat.affinities'], affinityEnabled: true });
  assert.equal(RIOT_CFG['chat.host'], 'chat.example.invalid', 'input not changed');
  const none = { 'other.key': 1 };
  assert.deepEqual(cfg.rewriteClientConfig(none, { port: 1 }), { config: none, chat: null });
  assert.equal(cfg.rewriteClientConfig({ 'chat.host': 'h', 'chat.port': '5223' }, { port: 7 }).config['chat.port'], '7');
  assert.equal(cfg.rewriteClientConfig({ 'chat.host': 'h' }, { port: 7 }).config['chat.port'], 7, 'port set even when left out');
  assert.equal(cfg.pickChatHost(rw.chat, 'eu1'), 'eu1.chat.example.invalid');
  assert.equal(cfg.pickChatHost(rw.chat, 'zz9'), 'chat.example.invalid');
  assert.equal(cfg.pickChatHost(Object.assign({}, rw.chat, { affinityEnabled: false }), 'eu1'), 'chat.example.invalid');
  const merged = cfg.mergeChat(rw.chat, { host: null, port: null, affinities: { kr1: 'kr1.chat.example.invalid' }, affinityEnabled: false });
  assert.equal(merged.port, 5223);
  assert.equal(merged.affinities.kr1, 'kr1.chat.example.invalid');
  assert.equal(merged.affinities.na1, 'na1.chat.example.invalid');
  const jwt = (o) => 'x.' + Buffer.from(JSON.stringify(o)).toString('base64url') + '.sig';
  assert.deepEqual(cfg.decodeJwtPayload(jwt({ affinity: 'eu1' })), { affinity: 'eu1' });
  assert.equal(cfg.decodeJwtPayload('nonsense'), null);
  assert.deepEqual(cfg.forwardHeaders({ 'user-agent': 'RC', authorization: 'Bearer t', cookie: 'c', 'x-riot-entitlements-jwt': 'e', host: 'h' }), {
    'user-agent': 'RC',
    authorization: 'Bearer t',
    'x-riot-entitlements-jwt': 'e',
  });
  assert.equal(cfg.upstreamUrl('https://cc.example.invalid', '/api/v1/config/player?os=windows'), 'https://cc.example.invalid/api/v1/config/player?os=windows');
  for (const bad of ['@evil.example/', '//evil.example/x', 'http://evil.example/', '/a@b', '', '/\\evil']) assert.equal(cfg.upstreamUrl('https://cc.example.invalid', bad), null, bad);
  assert.equal(cfg.validHost('na1.chat.example.invalid'), true);
  for (const bad of ['', 'a b', 'a/b', 'a..b', '-a', 'a:1', null]) assert.equal(cfg.validHost(bad), false, String(bad));
  ok('config: chat host, port and affinities point at 127.0.0.1; everything else is untouched');

  // ---------- certificate ----------
  const keys = await generateKeys();
  const made = buildCertificate({ keys, now: Date.UTC(2026, 11, 16) });
  const x = new crypto.X509Certificate(made.cert);
  assert.equal(x.checkHost('localhost'), 'localhost');
  assert.equal(x.checkIP('127.0.0.1'), '127.0.0.1');
  assert.equal(x.checkHost('example.com'), undefined);
  assert.equal(x.ca, false);
  assert.equal(x.verify(keys.publicKey), true);
  assert.equal(new Date(x.validTo).getTime(), Date.UTC(2026, 11, 16) + 30 * 86400000);
  const cert = await localCertificate();
  assert.equal(await localCertificate(), cert, 'one per run');
  ok('certificate: self-signed, for localhost and 127.0.0.1 only, not a CA');

  // ---------- a fake chat server (TLS, its own certificate) ----------
  const serverCert = buildCertificate({ keys: await generateKeys(), commonName: 'fake chat' });
  const received = []; // per connection: Buffer[] of what the server got
  const serverSockets = [];
  const fakeChat = tls.createServer({ cert: serverCert.cert, key: serverCert.key }, (sock) => {
    const mine = [];
    received.push(mine);
    serverSockets.push(sock);
    sock.on('data', (d) => mine.push(d));
    sock.on('error', () => {});
    sock.write('<server-hello ünï/>');
  });
  await new Promise((r) => fakeChat.listen(0, '127.0.0.1', r));
  const chatTarget = { host: 'localhost', port: fakeChat.address().port };
  const got = (i) => Buffer.concat(received[i] || []).toString('utf8');

  const events = [];
  const proxy = ChatProxy({ cert: cert.cert, key: cert.key, mode: 'offline', upstreamTls: { ca: serverCert.cert }, waitForServerMs: 3000, onEvent: (e) => events.push(e) });
  const proxyPort = await proxy.listen();
  assert.equal(proxy.address().address, '127.0.0.1');
  assert.equal(proxy.address().family, 'IPv4');
  ok('chat proxy: listens on 127.0.0.1 only, on a port picked by the system');

  // the fake Riot Client: checks the proxy's certificate like a strict client would
  const connectClient = () =>
    new Promise((resolve, reject) => {
      const c = tls.connect({ host: '127.0.0.1', port: proxyPort, ca: cert.cert }, () => resolve(c));
      c.on('error', reject);
      c.fromServer = '';
      c.on('data', (d) => (c.fromServer += d.toString('utf8')));
    });

  const client = await connectClient();
  assert.equal(client.authorized, true, 'the local certificate is valid for 127.0.0.1');
  client.write(OPEN + AUTH); // sent before the real server is known: held, not lost
  await sleep(50);
  assert.equal(received.length, 0);
  proxy.setServer(chatTarget);
  await until(() => got(0) === OPEN + AUTH, 'the held bytes');
  await until(() => client.fromServer === '<server-hello ünï/>', 'server → client untouched');
  client.write(OPEN + IQ + MESSAGE);
  client.write(PRESENCE.slice(0, 30));
  await sleep(30);
  client.write(PRESENCE.slice(30) + ROOM);
  const base = OPEN + AUTH + OPEN + IQ + MESSAGE;
  await until(() => got(0) === base + off + ROOM, 'the offline presence');
  ok('chat proxy: your presence goes out as offline; messages, queries and room presence are byte-for-byte the same');

  // switch live: the last presence is sent again in the new mode
  assert.equal(proxy.setMode('nope'), false);
  assert.equal(proxy.setMode('mobile'), true);
  await until(() => got(0) === base + off + ROOM + mob, 'the mobile re-send');
  proxy.setMode('online');
  await until(() => got(0) === base + off + ROOM + mob + PRESENCE, 'the online re-send');
  client.write(IQ.slice(0, 10));
  await sleep(30);
  proxy.setMode('offline'); // mid-stanza: waits for the stanza to finish
  await sleep(30);
  assert.equal(got(0), base + off + ROOM + mob + PRESENCE);
  client.write(IQ.slice(10));
  await until(() => got(0) === base + off + ROOM + mob + PRESENCE + IQ + off, 'the re-send after the stanza');
  ok('chat proxy: Online / Offline / Mobile switch while connected, never in the middle of a stanza');

  // large traffic both ways stays intact
  const big = "<message to='f@na1.pvp.net'><body>" + 'ab€'.repeat(120000) + '</body></message>';
  const before = got(0).length;
  client.write(big);
  await until(() => got(0).length === before + big.length, 'a large stanza', 8000);
  assert.equal(got(0).slice(before), big);
  const bigDown = '<x>' + 'z'.repeat(400000) + '</x>';
  const downBefore = client.fromServer.length;
  serverSockets[0].write(bigDown);
  await until(() => client.fromServer.length === downBefore + bigDown.length, 'a large answer', 8000);
  ok('chat proxy: large stanzas pass intact in both directions');

  // sign-off reaches the server, then both sides close
  client.end('</stream:stream>');
  await until(() => got(0).endsWith('</stream:stream>'), 'the sign-off');
  await until(() => proxy.connections === 0, 'the connection to close');
  assert.ok(events.every((e) => Object.keys(e).length === 1 && typeof e.type === 'string'), 'events carry a type and nothing from chat');
  assert.ok(events.some((e) => e.type === 'chat-connected') && events.some((e) => e.type === 'chat-closed'));
  ok('chat proxy: sign-off is delivered; events hold no chat data');

  // a client that doesn't trust the certificate is reported (type only)
  await new Promise((resolve) => {
    const c = tls.connect({ host: '127.0.0.1', port: proxyPort }, () => assert.fail('must not trust an unknown certificate'));
    c.on('error', () => resolve());
  });
  await until(() => events.some((e) => e.type === 'client-refused'), 'client-refused');
  // an upstream whose certificate doesn't check out is refused, not accepted
  const strict = ChatProxy({ cert: cert.cert, key: cert.key, onEvent: (e) => events.push({ type: 'strict-' + e.type }) });
  const strictPort = await strict.listen();
  strict.setServer(chatTarget);
  const sc2 = tls.connect({ host: '127.0.0.1', port: strictPort, ca: cert.cert });
  sc2.on('error', () => {});
  const nBefore = received.length;
  await until(() => events.some((e) => e.type === 'strict-chat-error'), 'the upstream check to fail');
  await until(() => strict.connections === 0, 'the strict connection to close');
  assert.equal(received.length, nBefore, 'nothing was sent to a server that failed the check');
  await strict.close();
  await proxy.close();
  ok('chat proxy: Riot’s server certificate is always checked; a refused local certificate is reported');

  // ---------- config proxy over HTTP, with a fake config service ----------
  const asked = [];
  const fakeFetch = async (url, init) => {
    asked.push({ url, headers: init.headers });
    const u = new URL(url);
    const reply = (status, body, type = 'application/json') => ({ ok: status >= 200 && status < 300, status, headers: new Map([['content-type', type]]), text: async () => body });
    if (u.host === 'pas.example.invalid') return reply(200, jwt({ affinity: 'eu1' }), 'text/plain');
    if (u.pathname === '/api/v1/config/public') return reply(200, JSON.stringify(RIOT_CFG));
    if (u.pathname === '/api/v1/config/player') return reply(200, JSON.stringify({ 'chat.affinities': RIOT_CFG['chat.affinities'], 'chat.affinity.enabled': true, 'x.y': 2 }));
    if (u.pathname === '/plain') return reply(200, 'not json', 'text/plain');
    return reply(404, '{"error":"nope"}');
  };
  const servers = [];
  const cp = cfg.ConfigProxy({ chatPort: () => 45678, onChatServer: (t) => servers.push(t), fetch: fakeFetch, configBase: 'https://cc.example.invalid', pasUrl: 'https://pas.example.invalid/pas' });
  const cpPort = await cp.listen();
  assert.equal(cp.address().address, '127.0.0.1');
  assert.equal(cp.url, `http://127.0.0.1:${cpPort}`);
  const get = (path, headers = {}, method = 'GET') =>
    new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port: cpPort, path, method, headers }, (res) => {
        let body = '';
        res.on('data', (d) => (body += d));
        res.on('end', () => resolve({ status: res.statusCode, body }));
      });
      r.on('error', reject);
      r.end();
    });
  const pub = await get('/api/v1/config/public?os=windows', { 'user-agent': 'RiotClient/1', cookie: 'secret=1' });
  assert.equal(pub.status, 200);
  const pubJson = JSON.parse(pub.body);
  assert.equal(pubJson['chat.host'], '127.0.0.1');
  assert.equal(pubJson['chat.port'], 45678);
  assert.deepEqual(pubJson['chat.affinities'], { na1: '127.0.0.1', eu1: '127.0.0.1' });
  assert.deepEqual(servers.at(-1), { host: 'chat.example.invalid', port: 5223 }, 'no sign-in yet → the default host');
  assert.equal(asked[0].url, 'https://cc.example.invalid/api/v1/config/public?os=windows');
  assert.equal(asked[0].headers.cookie, undefined);
  const player = await get('/api/v1/config/player', { authorization: 'Bearer made-up', 'x-riot-entitlements-jwt': 'made-up-e' });
  assert.equal(JSON.parse(player.body)['x.y'], 2);
  assert.equal(JSON.parse(player.body)['chat.port'], 45678);
  assert.deepEqual(servers.at(-1), { host: 'eu1.chat.example.invalid', port: 5223 }, 'signed in → the affinity’s host, port remembered');
  assert.equal((await get('/plain')).body, 'not json');
  assert.equal((await get('/missing')).status, 404);
  assert.equal((await get('/x', {}, 'POST')).status, 405);
  // an address that isn't a plain path never reaches the config service
  const nAsked = asked.length;
  const raw = await new Promise((resolve) => {
    const s = net.connect(cpPort, '127.0.0.1', () => s.write('GET @evil.example/ HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer made-up\r\nConnection: close\r\n\r\n'));
    let d = '';
    s.on('data', (c) => (d += c));
    s.on('close', () => resolve(d));
    s.on('error', () => resolve(d));
  });
  assert.match(raw, /^HTTP\/1\.1 400/);
  assert.equal(asked.length, nAsked);
  await cp.close();
  ok('config proxy: 127.0.0.1 only; forwards only what Riot’s config service needs; finds the real chat server');

  // ---------- launcher ----------
  assert.deepEqual(launcher.launchArgs('http://127.0.0.1:5123'), ['--client-config-url=http://127.0.0.1:5123', '--launch-product=valorant', '--launch-patchline=live']);
  for (const bad of ['http://localhost:1', 'https://127.0.0.1:1', 'http://127.0.0.1:1/x', 'http://127.0.0.1:1 --evil', '']) assert.throws(() => launcher.launchArgs(bad));
  const installs = JSON.stringify({ associated_client: { x: 'y' }, rc_live: 'D:/Riot Games/Riot Client/RiotClientServices.exe', rc_default: 'C:\\Riot Games\\Riot Client\\RiotClientServices.exe', other: 'C:/x/../evil/RiotClientServices.exe', bad: 'C:/x/cmd.exe', rel: 'RiotClientServices.exe' });
  assert.deepEqual(launcher.clientPathsFromInstalls(installs), ['C:\\Riot Games\\Riot Client\\RiotClientServices.exe', 'D:/Riot Games/Riot Client/RiotClientServices.exe']);
  assert.deepEqual(launcher.clientPathsFromInstalls('not json'), []);
  assert.equal(launcher.findRiotClient({ readFile: () => installs, exists: (p) => p.startsWith('D:') }), 'D:\\Riot Games\\Riot Client\\RiotClientServices.exe');
  assert.equal(launcher.findRiotClient({ readFile: () => { throw new Error('missing'); } }), null);
  const TASKS = (names) => names.map((n) => `"${n}","123","Console","1","10,000 K"`).join('\r\n');
  assert.ok(launcher.parseTasklist(TASKS(['RiotClientServices.exe'])).has('riotclientservices.exe'));
  assert.equal(await launcher.isRiotClientRunning({ platform: 'win32', exec: async () => TASKS(['explorer.exe', 'RiotClientUx.exe']) }), true);
  assert.equal(await launcher.isRiotClientRunning({ platform: 'win32', exec: async () => TASKS(['explorer.exe']) }), false);
  assert.equal(await launcher.isRiotClientRunning({ platform: 'linux', exec: async () => assert.fail('not asked') }), false);
  assert.equal(typeof (await launcher.isRiotClientRunning()), 'boolean');
  ok('launcher: finds the Riot Client, builds its arguments, sees whether it is running');

  const killed = [];
  const closeExec = (names) => async (cmd, args) => {
    if (cmd === 'tasklist') return TASKS(names);
    killed.push(args.join(' '));
    return '';
  };
  assert.equal((await launcher.closeRiotClient({ platform: 'linux' })).code, 'NOT_WINDOWS');
  assert.equal((await launcher.closeRiotClient({ platform: 'win32', exec: closeExec(['RiotClientServices.exe', 'VALORANT-Win64-Shipping.exe']) })).code, 'GAME_OPEN');
  assert.equal(killed.length, 0, 'never while the game runs');
  assert.deepEqual(await launcher.closeRiotClient({ platform: 'win32', exec: closeExec(['RiotClientServices.exe', 'explorer.exe']) }), { ok: true, closed: 1 });
  assert.deepEqual(killed, ['/IM riotclientservices.exe /T /F'], 'only Riot Client processes');
  ok('launcher: closeRiotClient closes only the Riot Client, and not while VALORANT runs');

  assert.equal((await launcher.launch({ mode: 'offline' })).code, process.platform === 'win32' ? (await launcher.launch()).code : 'NOT_WINDOWS');
  const spawned = [];
  let riotUp = true;
  const deps = {
    platform: 'win32',
    exec: async () => TASKS(riotUp ? ['RiotClientServices.exe'] : ['explorer.exe']),
    findClient: () => 'C:\\Riot Games\\Riot Client\\RiotClientServices.exe',
    spawn: (exe, args, o) => {
      spawned.push({ exe, args, o });
      return new EventEmitter();
    },
    certificate: cert,
    fetch: fakeFetch,
    configBase: 'https://cc.example.invalid',
    pasUrl: 'https://pas.example.invalid/pas',
    upstreamTls: { ca: serverCert.cert },
    checkAfterMs: 20,
  };
  const refused = await launcher.launch({ mode: 'offline', deps });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'RIOT_RUNNING');
  assert.equal(spawned.length, 0);
  riotUp = false;
  assert.equal((await launcher.launch({ deps: Object.assign({}, deps, { findClient: () => null }) })).code, 'NOT_INSTALLED');
  assert.equal((await launcher.launch({ deps: Object.assign({}, deps, { exec: async () => { throw new Error('x'); } }) })).code, 'CHECK_FAILED');
  assert.equal((await launcher.launch({ deps: Object.assign({}, deps, { spawn: () => { throw new Error('x'); } }) })).code, 'START_FAILED');

  const ctl = await launcher.launch({ mode: 'mobile', deps });
  assert.equal(ctl.ok, true);
  assert.ok(ctl instanceof EventEmitter);
  const statuses = [];
  let exited = 0;
  ctl.on('status', (s) => statuses.push(s));
  ctl.on('exit', () => exited++);
  assert.equal(spawned.length, 1);
  assert.match(spawned[0].args[0], /^--client-config-url=http:\/\/127\.0\.0\.1:\d+$/);
  assert.deepEqual(spawned[0].args.slice(1), ['--launch-product=valorant', '--launch-patchline=live']);
  assert.equal((await launcher.launch({ deps })).code, 'ALREADY_ACTIVE');
  await until(() => statuses.length === 1, 'the first status');
  assert.deepEqual(statuses[0], { active: true, mode: 'mobile', stage: 'starting', problem: null, message: null });
  riotUp = true;

  // the fake Riot Client: asks for its config, then connects to chat where the config says
  const cfgUrl = spawned[0].args[0].split('=')[1];
  const cfgBody = await new Promise((resolve, reject) =>
    http.get(cfgUrl + '/api/v1/config/public', (res) => {
      let b = '';
      res.on('data', (d) => (b += d));
      res.on('end', () => resolve(JSON.parse(b)));
    }).on('error', reject)
  );
  assert.equal(cfgBody['chat.host'], '127.0.0.1');
  // (the fake config names chat.example.invalid; point the test at the fake server instead)
  const idx = received.length;
  const viaLauncher = async () => {
    const c = tls.connect({ host: cfgBody['chat.host'], port: cfgBody['chat.port'], ca: cert.cert });
    c.on('error', () => {});
    return c;
  };
  const c1 = await viaLauncher(); // upstream is chat.example.invalid: unreachable → a problem, not a crash
  await until(() => statuses.some((s) => s.stage === 'problem' && s.problem === 'CHAT_UNREACHABLE'), 'the unreachable status', 8000);
  assert.equal(typeof statuses.at(-1).message, 'string');
  c1.destroy();
  await ctl.stop();
  assert.equal(exited, 1);
  assert.deepEqual(statuses.at(-1), { active: false, mode: 'mobile', stage: 'stopped', problem: null, message: null });
  await ctl.stop();
  assert.equal(exited, 1, 'exit once');
  assert.equal(await ctl.setMode('online'), false, 'no mode switch after stop');

  // a full run: launch → connect → switch mode live → Riot Client closes → exit
  riotUp = false;
  const ctl2 = await launcher.launch({ mode: 'offline', deps: Object.assign({}, deps, { connectUpstream: () => tls.connect({ host: 'localhost', port: chatTarget.port, ca: serverCert.cert }) }) });
  const st2 = [];
  let exit2 = 0;
  ctl2.on('status', (s) => st2.push(s));
  ctl2.on('exit', () => exit2++);
  riotUp = true;
  const url2 = spawned.at(-1).args[0].split('=')[1];
  const body2 = await new Promise((resolve, reject) =>
    http.get(url2 + '/api/v1/config/public', (res) => {
      let b = '';
      res.on('data', (d) => (b += d));
      res.on('end', () => resolve(JSON.parse(b)));
    }).on('error', reject)
  );
  const c2 = tls.connect({ host: '127.0.0.1', port: body2['chat.port'], ca: cert.cert });
  c2.on('error', () => {});
  c2.write(OPEN + PRESENCE);
  await until(() => st2.some((s) => s.stage === 'connected'), 'connected');
  await until(() => got(idx) === OPEN + off, 'offline through the launcher');
  assert.equal(await ctl2.setMode('online'), true);
  await until(() => got(idx) === OPEN + off + PRESENCE, 'online through the launcher');
  assert.equal(ctl2.status().mode, 'online');
  assert.equal(await ctl2.setMode('bogus'), false);
  riotUp = false; // the Riot Client is closed
  c2.destroy();
  await until(() => exit2 === 1, 'exit after the Riot Client closed');
  assert.equal(ctl2.status().active, false);
  for (const s of st2) assert.deepEqual(Object.keys(s).sort(), ['active', 'message', 'mode', 'problem', 'stage'], 'status holds no ports, hosts or chat');
  await new Promise((r) => http.get(url2 + '/x', () => assert.fail('config proxy must be closed')).on('error', r));
  ok('launcher: launch → status → live mode switch → exit when the Riot Client closes; refuses while it is already open');

  fakeChat.close();
  for (const s of serverSockets) s.destroy();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
