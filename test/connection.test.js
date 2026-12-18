'use strict';
// 1.3.4: connecting when things go wrong. Every scenario runs against a fake
// local Riot Client (localRequest) and a fake fetch, so no network is used.
//   node test/connection.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const C = require('../src/riot/client');
const { RiotClient, RiotError } = C;
const { Service } = require('../src/riot/service');
const { Logger, redact, format } = require('../src/logger');

const ME = '11111111-2222-4333-8444-555555555555';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'entry-conn-'));
let n = 0;
const lockAt = (name, password, port = 50000) => {
  const p = path.join(tmp, name);
  fs.writeFileSync(p, `Riot Client:1234:${port}:${password}:https`);
  return p;
};
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const jwt = (sub) => `eyJhbGciOiJub25lIn0.${b64({ sub })}.sig`;

/** A fake Riot Client. opts: sessions, token (object or status), accessToken, locale, password. */
function fakeLocal(state) {
  state.reads = [];
  return async (pathname, lock, timeoutMs) => {
    state.reads.push({ pathname, password: lock.password, timeoutMs });
    if (state.password && lock.password !== state.password) throw new RiotError('LOCAL_HTTP', 'Local client answered 401', 401);
    if (state.down && state.down > 0) {
      state.down--;
      throw new RiotError('LOCAL_DOWN', 'Could not reach the local client: timeout');
    }
    if (pathname === '/product-session/v1/external-sessions') return state.sessions;
    if (pathname === '/entitlements/v1/token') {
      if (typeof state.token === 'number') throw new RiotError('LOCAL_HTTP', `Local client answered ${state.token}`, state.token);
      return typeof state.token === 'function' ? state.token() : state.token;
    }
    if (pathname === '/rso-auth/v1/authorization/access-token') {
      if (!state.accessToken) throw new RiotError('LOCAL_HTTP', 'Local client answered 404', 404);
      return { token: state.accessToken, expiry: 0, scopes: [] };
    }
    if (pathname === '/riotclient/region-locale') {
      if (!state.locale) throw new RiotError('LOCAL_HTTP', 'Local client answered 404', 404);
      return state.locale;
    }
    throw new RiotError('LOCAL_HTTP', 'Local client answered 404', 404);
  };
}

const game = (args, extra) => Object.assign({ productId: 'valorant', version: 'release-11.10-shipping-14-3456789', launchConfiguration: { arguments: args } }, extra || {});
const goodToken = (gen = 1) => ({ accessToken: 'acc-' + gen, token: 'ent-' + gen, subject: ME });
const res = (status, body, headers = {}) => ({
  status,
  ok: status >= 200 && status < 300,
  headers: { get: (k) => headers[k.toLowerCase()] ?? null },
  json: async () => body,
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
});

/** A client wired to fakes. fetchFn(url, init) → response. */
function makeClient(state, fetchFn, extra = {}) {
  const events = [];
  const clock = { t: 1_000_000 };
  const client = new RiotClient(
    Object.assign(
      {
        lockfilePath: state.lockfilePath || lockAt('lock' + n++, 'pw'),
        urls: { pd: 'https://pd.test', glz: 'https://glz.test', shared: 'https://shared.test', entitlements: 'https://ent.test/api/token/v1' },
        localRequest: fakeLocal(state),
        fetch: fetchFn || (async () => res(200, {})),
        shooterLogPath: state.logPath || null,
        log: (ev) => events.push(ev),
        now: () => clock.t,
      },
      extra
    )
  );
  return { client, events, clock };
}

let passed = 0;
const ok = (name) => {
  passed++;
  console.log('  ok  ' + name);
};

(async () => {
  // ---------- pure helpers ----------
  assert.deepEqual(C.regionFromArgs(['-ares-deployment=EU']), 'eu');
  assert.equal(C.regionFromArgs(['-ares-deployment', 'ap']), 'ap');
  assert.equal(C.regionFromArgs(['-ares-deployment=moon']), null);
  assert.equal(C.regionFromLocale({ region: 'EUW' }), 'eu');
  assert.equal(C.regionFromLocale({ region: 'LA1' }), 'latam');
  assert.equal(C.regionFromLocale({ region: 'NA' }), 'na');
  assert.equal(C.regionFromLocale({ webRegion: 'kr' }), 'kr');
  assert.equal(C.regionFromLocale({ region: 'XX' }), null);
  assert.equal(C.parseRetryAfter('12'), 12000);
  assert.equal(C.parseRetryAfter(null), null);
  assert.equal(C.parseRetryAfter(new Date(10_000 + 5000).toUTCString(), 10_000) <= 5000, true);
  assert.equal(C.pathTemplate(`mmr/v1/players/${ME}/competitiveupdates?startIndex=0&endIndex=10&queue=competitive`), 'mmr/v1/players/{id}/competitiveupdates?startIndex=…&endIndex=…&queue=…');
  assert.equal(C.riotErrorCode('{"httpStatus":400,"errorCode":"BAD_CLAIMS","message":"x"}'), 'BAD_CLAIMS');
  assert.equal(C.jwtSubject(jwt(ME)), ME);
  assert.equal(C.jwtSubject('nope'), null);
  const log = C.parseShooterLog(
    'LogShooter: Display: CI server version: release-11.10-14-3456789\n' +
      'Platform request: https://pd.eu.a.pvp.net/x\nhttps://glz-eu-1.eu.a.pvp.net/parties/v1/players/' + ME
  );
  assert.deepEqual(log, { version: 'release-11.10-shipping-14-3456789', region: 'eu', shard: 'eu' });
  assert.deepEqual(C.parseShooterLog('nothing here'), { version: null, region: null, shard: null });
  ok('helpers: launch args, Riot Client regions, Retry-After, path templates, error codes, JWT subject, game log');

  // ---------- finding the game ----------
  assert.ok(C.findGameSession({ a: { productId: 'VALORANT', launchConfiguration: { arguments: [] } } }));
  assert.ok(C.findGameSession({ 'valorant.live': { launchConfiguration: { arguments: [] } } }));
  assert.ok(C.findGameSession({ x: { launchConfiguration: { arguments: ['-ares-deployment=na'] } } }));
  assert.ok(C.findGameSession({ x: { launchConfiguration: { executable: 'C:/Riot Games/VALORANT/live/VALORANT.exe', arguments: [] } } }));
  assert.equal(C.findGameSession({ host_app: { productId: 'riot_client', launchConfiguration: { arguments: ['-product=valorant'] } } }), null);
  assert.equal(C.findGameSession({ lol: { productId: 'league_of_legends', launchConfiguration: { arguments: [] } } }), null);
  assert.equal(C.findGameSession(null), null);
  ok('the game is found by product id (any case), session key, launch arguments or executable; other products are not');

  // ---------- 403, then success after the tokens are read again ----------
  {
    let gen = 1;
    const state = { sessions: { g: game(['-ares-deployment=eu']) }, token: () => goodToken(gen) };
    const seen = [];
    const { client, events } = makeClient(state, async (url, init) => {
      seen.push(init.headers.Authorization);
      if (init.headers.Authorization === 'Bearer acc-1') return res(403, { errorCode: 'TOKEN_EXPIRED' });
      return res(200, { ok: 1 });
    });
    await client.connect();
    assert.deepEqual([client.region, client.shard, client.regionSource, client.clientVersion, client.versionSource], ['eu', 'eu', 'launch-args', 'release-11.10-shipping-14-3456789', 'session']);
    gen = 2;
    assert.deepEqual(await client.remote('pd', `mmr/v1/players/${ME}`), { ok: 1 });
    assert.deepEqual(seen, ['Bearer acc-1', 'Bearer acc-2']);
    assert.ok(events.some((e) => e.area === 'recover' && e.status === 403 && e.code === 'TOKEN_EXPIRED'));
    // 403 twice in a row: an AUTH error with Riot's code, not a hang
    const keep = client.fetch;
    client.fetch = async () => res(403, { errorCode: 'TOKEN_EXPIRED' });
    await assert.rejects(client.remote('pd', `mmr/v1/players/${ME}`), (e) => e.code === 'AUTH' && e.status === 403 && e.riotCode === 'TOKEN_EXPIRED');
    client.fetch = keep;
    // 400 BAD_CLAIMS is handled the same way
    gen = 3;
    let calls = 0;
    client.fetch = async (url, init) => (++calls === 1 ? res(400, { errorCode: 'BAD_CLAIMS' }) : res(200, { n: init.headers.Authorization }));
    assert.deepEqual(await client.remote('pd', `mmr/v1/players/${ME}`), { n: 'Bearer acc-3' });
    // nothing in the log events holds a token or the account ID
    const text = JSON.stringify(events);
    assert.ok(!/acc-|ent-/.test(text) && !text.includes(ME), text);
    ok('403 (and 400 BAD_CLAIMS) reads the tokens again and retries once; twice in a row is an AUTH error');
  }

  // ---------- 429 with Retry-After: wait, never hammer ----------
  {
    const state = { sessions: { g: game(['-ares-deployment=na']) }, token: goodToken(1) };
    let calls = 0;
    let answer = () => res(429, {}, { 'retry-after': '20' });
    const { client, clock } = makeClient(state, async () => {
      calls++;
      return answer();
    });
    await client.connect();
    await assert.rejects(client.remote('pd', `mmr/v1/players/${ME}`), (e) => e.code === 'RATE_LIMITED' && e.retryAt === clock.t + 20000);
    assert.equal(calls, 1);
    await assert.rejects(client.remote('pd', 'store/v1/offers/'), (e) => e.code === 'RATE_LIMITED');
    assert.equal(calls, 1, 'no request goes out while Riot is limiting');
    assert.equal(client.cooldownLeft('pd'), 20000);
    assert.equal(client.cooldownLeft('glz'), 0, 'other services are not held up');
    assert.deepEqual(client.rateLimit(), { kind: 'pd', until: clock.t + 20000 });
    clock.t += 20001;
    answer = () => res(429, {}); // no Retry-After: back off 60 s (second strike)
    await assert.rejects(client.remote('pd', 'store/v1/offers/'), (e) => e.code === 'RATE_LIMITED');
    assert.equal(calls, 2);
    assert.equal(client.cooldownLeft('pd'), 60000);
    clock.t += 60001;
    answer = () => res(200, { fine: true });
    assert.deepEqual(await client.remote('pd', 'store/v1/offers/'), { fine: true });
    assert.equal(client.cool.pd.strikes, 0, 'a success resets the back-off');
    ok('429 respects Retry-After (else 30 s, 60 s, … up to 10 min), per service, and sends nothing meanwhile');
  }

  // ---------- the Service slows down and every page says why ----------
  {
    const state = { sessions: { g: game(['-ares-deployment=na']) }, token: goodToken(1) };
    const { client, clock } = makeClient(state, async () => res(429, {}, { 'retry-after': '90' }));
    client.now = Date.now; // the Service uses real time
    void clock;
    const assets = { loaded: true, load: async () => {}, map: () => null, skin: () => null, extra: async () => null, tiers: () => ({}), tier: () => null, agent: () => null, version: null };
    const service = new Service({ client, assets, statsDelayMs: 0 });
    await service.tick();
    const s = service.snapshot;
    assert.equal(s.status, 'connected');
    assert.ok(s.rateLimitedUntil > Date.now() + 80000);
    for (const area of ['live', 'career', 'store']) assert.equal(s.errors[area].code, 'RATE_LIMITED', area);
    assert.match(s.message, /Riot is limiting requests\. Retrying in \d+s\./);
    assert.ok(service.nextDelay() > 80000, 'the next pass waits for the limit to end: ' + service.nextDelay());
    const d = service.diagnostics();
    assert.equal(d.client.region, 'na');
    assert.ok(!JSON.stringify(d).includes(ME) && !/acc-|ent-/.test(JSON.stringify(d)));
    ok('while rate limited the Service skips reads, waits it out, and every page carries the reason');
  }

  // ---------- other errors are kept per page and cleared by success / Reconnect ----------
  {
    const state = { sessions: { g: game(['-ares-deployment=na']) }, token: goodToken(1) };
    let fail = true;
    const { client } = makeClient(state, async (url) => {
      if (fail && url.includes('storefront')) return res(503, {});
      return res(200, url.includes('name-service') ? [{ Subject: ME, GameName: 'Me', TagLine: 'T1' }] : {});
    });
    client.now = Date.now;
    const assets = { loaded: true, load: async () => {}, map: () => null, skin: () => null, extra: async () => null, tiers: () => ({}), tier: () => null, agent: () => null, version: null };
    const service = new Service({ client, assets, statsDelayMs: 0 });
    await service.tick();
    let s = service.snapshot;
    assert.deepEqual(Object.keys(s.errors), ['store']);
    assert.deepEqual([s.errors.store.code, s.errors.store.status], ['HTTP', 503]);
    assert.equal(s.account.name, 'Me');
    fail = false;
    s = await service.reconnect();
    assert.deepEqual(s.errors, {});
    assert.ok(s.store);
    ok('a failing page keeps its own error (others load); Reconnect clears it once it works');
  }

  // ---------- the version: session, then game log, then valorant-api, then whatever the session says ----------
  {
    const logPath = path.join(tmp, 'ShooterGame.log');
    const state = { sessions: { g: game(['-ares-deployment=na'], { version: 'weird' }) }, token: goodToken(1), logPath };
    let api = 'release-11.09-shipping-3-1111111';
    const { client } = makeClient(state, null, { getClientVersion: async () => api });
    await client.connect();
    assert.deepEqual([client.clientVersion, client.versionSource], ['release-11.09-shipping-3-1111111', 'valorant-api']);
    fs.writeFileSync(logPath, 'x\nLogShooter: Display: CI server version: release-11.10-14-3456789\n');
    client.versionAt = 0; // stale: read again
    client.logCache = null;
    await client.connect();
    assert.deepEqual([client.clientVersion, client.versionSource], ['release-11.10-shipping-14-3456789', 'game-log']);
    fs.rmSync(logPath);
    api = null;
    client.versionAt = 0;
    client.logCache = null;
    await client.connect();
    assert.deepEqual([client.clientVersion, client.versionSource], ['weird', 'session-raw']);
    // Riot refuses the request: the version is read again before the retry
    state.sessions.g.version = 'release-11.11-shipping-1-2222222';
    let calls = 0;
    const sent = [];
    client.fetch = async (url, init) => {
      sent.push(init.headers['X-Riot-ClientVersion']);
      return ++calls === 1 ? res(400, { errorCode: 'INVALID_VERSION' }) : res(200, {});
    };
    await client.connect(); // the sessions read is fresh every pass; the stored version is not re-read yet
    client.gameSession = state.sessions.g;
    await client.remote('pd', `mmr/v1/players/${ME}`);
    assert.deepEqual(sent, ['weird', 'release-11.11-shipping-1-2222222']);
    ok('client version: the running game first, then ShooterGame.log, then valorant-api.com; re-read when Riot refuses');
  }

  // ---------- the region when the launch arguments name none ----------
  {
    const logPath = path.join(tmp, 'ShooterGame2.log');
    fs.writeFileSync(logPath, 'GET https://glz-ap-1.ap.a.pvp.net/core-game/v1/players/' + ME + '\n');
    const told = [];
    const state = { sessions: { g: game([]) }, token: goodToken(1), logPath };
    let saved = null;
    const { client } = makeClient(state, null, { getSavedRegion: () => saved, onRegion: (r) => told.push(r) });
    await client.connect();
    assert.deepEqual([client.region, client.shard, client.regionSource], ['ap', 'ap', 'game-log']);
    // no log line: the Riot Client's region
    fs.writeFileSync(logPath, 'nothing useful\n');
    client.reset();
    state.locale = { locale: 'en_GB', region: 'EUW', webRegion: 'eu' };
    await client.connect();
    assert.deepEqual([client.region, client.regionSource], ['eu', 'riot-client']);
    // nothing at all but a remembered region
    client.reset();
    state.locale = null;
    saved = 'kr';
    await client.connect();
    assert.deepEqual([client.region, client.regionSource], ['kr', 'saved']);
    assert.deepEqual(told, ['ap', 'eu'], 'a remembered region is not reported back as new');
    // nothing anywhere: NO_REGION, and the Service says "region unknown"
    client.reset();
    saved = null;
    await assert.rejects(client.connect(), (e) => e.code === 'NO_REGION' && e.reason === 'no-region');
    const service = new Service({ client, assets: { loaded: true, load: async () => {} }, statsDelayMs: 0 });
    await service.tick();
    assert.deepEqual([service.snapshot.status, service.snapshot.reason], ['no-game', 'no-region']);
    ok('region: launch arguments, then the game log, the Riot Client, the remembered one; else "region unknown"');
  }

  // ---------- the lockfile changes (the Riot Client restarted quietly) ----------
  {
    const lockfilePath = lockAt('rotating', 'old');
    const state = { sessions: { g: game(['-ares-deployment=na']) }, token: goodToken(1), password: 'old', lockfilePath };
    const { client, events } = makeClient(state);
    await client.connect();
    // the client restarts: new password; our old one is refused until the lockfile is read again
    state.password = 'new';
    lockAt('rotating', 'new', 50001);
    client.lock = { port: 50000, password: 'old', protocol: 'https' }; // what we had
    await client.connect();
    assert.equal(client.lock.password, 'new');
    assert.ok(events.some((e) => e.note === 'lockfile changed'));
    // the lockfile is rewritten while a pass reads it: one retry with the fresh one and a longer wait
    state.password = 'newer';
    const p2 = lockfilePath;
    const realRead = client.readLockfile.bind(client);
    let reads = 0;
    client.readLockfile = () => {
      reads++;
      if (reads === 2) fs.writeFileSync(p2, 'Riot Client:1234:50002:newer:https');
      return realRead();
    };
    // first read gives 'new' (refused), the retry reads 'newer'
    await client.connect();
    assert.equal(client.lock.password, 'newer');
    assert.equal(state.reads[state.reads.length - 1].timeoutMs, 8000);
    // a busy client (timeout) gets a second chance too
    client.readLockfile = realRead;
    state.down = 1;
    await client.connect();
    ok('a new lockfile (port, password) is picked up, also in the middle of a pass; a busy client gets one retry');
  }

  // ---------- sign-in tokens: fallbacks and a clear "no tokens" ----------
  {
    const state = { sessions: { g: game(['-ares-deployment=eu']) }, token: 404, accessToken: jwt(ME) };
    const posted = [];
    const { client, events } = makeClient(state, async (url, init) => {
      if (url === 'https://ent.test/api/token/v1') {
        posted.push(init.headers.Authorization);
        return res(200, { entitlements_token: 'ent-x' });
      }
      return res(200, { url });
    });
    await client.connect();
    assert.equal(client.authSource, 'access-token');
    assert.equal(client.puuid, ME);
    assert.equal(client.auth.entitlement, 'ent-x');
    assert.deepEqual(posted, ['Bearer ' + jwt(ME)]);
    // a token answer with other field names still works
    state.token = { access_token: 'acc-9', entitlements_token: 'ent-9', sub: ME };
    client.auth = null;
    await client.connect();
    assert.deepEqual([client.authSource, client.auth.accessToken], ['entitlements', 'acc-9']);
    // nothing works: NO_GAME with reason no-tokens, and the snapshot says so
    state.token = 404;
    state.accessToken = null;
    client.reset();
    await assert.rejects(client.connect(), (e) => e.code === 'NO_GAME' && e.reason === 'no-tokens' && e.step === 'tokens');
    assert.equal(client.lastFailure.step, 'tokens');
    const service = new Service({ client, assets: { loaded: true, load: async () => {} }, statsDelayMs: 0 });
    await service.tick();
    assert.deepEqual([service.snapshot.status, service.snapshot.reason], ['no-game', 'no-tokens']);
    // no game at all: "VALORANT not found", not "no tokens"
    state.sessions = { a: { productId: 'riot_client', launchConfiguration: { arguments: [] } } };
    await service.tick();
    assert.deepEqual([service.snapshot.status, service.snapshot.reason], ['no-game', 'no-valorant']);
    const text = JSON.stringify(events);
    assert.ok(!text.includes(ME) && !/acc-|ent-|eyJ/.test(text), 'no tokens or IDs in the log events');
    ok('tokens: entitlements read, then access token + entitlements exchange; "VALORANT found, no sign-in" vs "VALORANT not found"');
  }

  // ---------- tokens are read again before they expire ----------
  {
    let gen = 1;
    const state = { sessions: { g: game(['-ares-deployment=na']) }, token: () => goodToken(gen) };
    const { client, clock } = makeClient(state);
    await client.connect();
    gen = 2;
    await client.connect();
    assert.equal(client.auth.accessToken, 'acc-1', 'not on every pass');
    clock.t += 31 * 60 * 1000;
    await client.connect();
    assert.equal(client.auth.accessToken, 'acc-2', 'after 30 minutes');
    ok('with the game running, tokens are read again every 30 minutes (Riot’s last an hour)');
  }

  // ---------- Reconnect ----------
  {
    const state = { sessions: { g: game(['-ares-deployment=na']) }, token: goodToken(1) };
    const { client, clock } = makeClient(state);
    await client.connect();
    client.noteRateLimit('pd', '30');
    client.clientVersion = 'stale';
    await client.reconnect();
    assert.equal(client.clientVersion, 'release-11.10-shipping-14-3456789');
    assert.equal(client.cooldownLeft('pd'), 30000, 'Riot’s wait is kept');
    assert.equal(client.cool.pd.strikes, 0);
    const info = client.info();
    assert.deepEqual([info.region, info.shard, info.regionSource, info.signedIn, info.tokenSource], ['na', 'na', 'launch-args', true, 'entitlements']);
    assert.equal(info.rateLimitedUntil, clock.t + 30000);
    assert.ok(!JSON.stringify(info).includes(ME));
    ok('Reconnect reads everything again; info() has what Troubleshooting shows and no IDs');
  }

  // ---------- the log ----------
  {
    const raw = `Bearer ${jwt(ME)} token=abc123 puuid=${ME} cookie: ssid=xyz C:\\Users\\Sam\\AppData path=mmr/v1/players/${ME} ${'A'.repeat(48)}`;
    const red = redact(raw);
    assert.ok(!red.includes(ME) && !red.includes('eyJ') && !red.includes('abc123') && !red.includes('xyz') && !red.includes('Sam') && !red.includes('AAAA'), red);
    const line = format({ area: 'request', kind: 'pd', method: 'GET', path: 'mmr/v1/players/{id}', status: 429, ms: 120 }, new Date(0));
    assert.equal(line, '1970-01-01T00:00:00.000Z request kind=pd method=GET path=mmr/v1/players/{id} status=429 ms=120\n');
    const dir = path.join(tmp, 'logs');
    const logger = new Logger({ dir, maxBytes: 400 });
    for (let i = 0; i < 40; i++) logger.log({ area: 'request', kind: 'pd', i, path: `x/${ME}`, auth: 'Bearer ' + jwt(ME) });
    const files = fs.readdirSync(dir).sort();
    assert.deepEqual(files, ['entry.1.log', 'entry.2.log', 'entry.log']);
    for (const f of files) {
      const t = fs.readFileSync(path.join(dir, f), 'utf8');
      assert.ok(fs.statSync(path.join(dir, f)).size <= 400, f + ' stays under the limit');
      assert.ok(!t.includes(ME) && !t.includes('eyJ'), f);
    }
    assert.ok(fs.readFileSync(path.join(dir, 'entry.log'), 'utf8').includes('i=39'));
    assert.equal(logger.tail(3).length, 3);
    ok('the log is redacted (tokens, IDs, cookies, user names) and rotates at the size limit, keeping 3 files');
  }

  console.log(`\n${passed} connection checks passed`);
  fs.rmSync(tmp, { recursive: true, force: true });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
