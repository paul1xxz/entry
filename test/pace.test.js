'use strict';
// Staying under Riot's limits, and shrugging off one lost answer (src/riot/client.js, stats.js).
//   node test/pace.test.js
const assert = require('node:assert/strict');
const { mock } = require('node:test');
const { RiotClient } = require('../src/riot/client');
const { StatsLoader } = require('../src/riot/stats');

let failed = false;
const test = async (name, fn) => {
  try {
    await fn();
    console.log('ok', name);
  } catch (err) {
    failed = true;
    console.error('FAILED', name);
    console.error(err);
  }
};
const res = (status, body = {}, headers = {}) => ({ status, ok: status < 300, headers: { get: (k) => headers[k.toLowerCase()] || null }, json: async () => body, text: async () => JSON.stringify(body) });
const PU = '11111111-1111-4111-8111-111111111111';
function client(fetch, o = {}) {
  const log = [];
  const c = new RiotClient(Object.assign({ fetch, log: (e) => log.push(e) }, o));
  c.auth = { accessToken: 't', entitlement: 'e', puuid: PU };
  c.region = 'na';
  c.shard = 'na';
  c.log2 = log;
  return c;
}
const id = (n) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;

(async () => {
  await test('a lost answer from the match servers is asked for again at once; a second one is an error', async () => {
    let calls = 0;
    const lost = () => Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    let c = client(async () => {
      if (++calls === 1) throw lost();
      return res(200, { MatchID: 'm' });
    });
    assert.deepEqual(await c.remote('glz', `pregame/v1/players/${PU}`), { MatchID: 'm' });
    assert.equal(calls, 2);
    calls = 0;
    c = client(async () => {
      calls++;
      throw lost();
    });
    await assert.rejects(c.remote('glz', `pregame/v1/players/${PU}`), (e) => e.code === 'NETWORK');
    assert.equal(calls, 2, 'once more, not for ever');
    calls = 0;
    await assert.rejects(c.send('glz', `pregame/v1/matches/${id(1)}/quit`, { method: 'POST' }), (e) => e.code === 'NETWORK');
    assert.equal(calls, 1, 'a button press is never sent twice');
  });

  await test('the same connection failure is written to the log once, not every ten seconds', async () => {
    let t = 0;
    const c = client(async () => res(200), { now: () => t });
    const fail = (m) => assert.throws(() => c.fail('sessions', 'NO_CLIENT', m));
    for (let i = 0; i < 100; i++, t += 10000) fail('Riot Client is not running');
    const n = c.log2.filter((e) => e.area === 'connect').length;
    assert.equal(n, 1);
    assert.equal(c.lastFailure.at, t - 10000, 'Troubleshooting still knows the latest');
    fail('something else');
    assert.equal(c.log2.filter((e) => e.area === 'connect').length, n + 1, 'a new one is written at once');
  });

  await test('full matches: background reads wait before the limit, and learn a lower one', async () => {
    let t = 0;
    const c = client(async () => res(200, {}), { now: () => t });
    for (let i = 0; i < 65; i++, t += 100) {
      assert.equal(c.detailsWait(), 0);
      await c.remote('pd', `match-details/v1/matches/${id(i)}`);
    }
    assert.equal(c.detailsWait(), 60000 - 6500, 'until the first one is a minute old');
    t += c.detailsWait();
    assert.equal(c.detailsWait(), 0);
    t += 120000;
    assert.equal(c.detailsWait(), 0);
    for (let i = 0; i < 50; i++) c.detailsAt.push(t);
    c.fetch = async () => res(429, {}, { 'retry-after': '60' });
    await assert.rejects(c.remote('pd', `match-details/v1/matches/${id(1)}`), (e) => e.code === 'RATE_LIMITED');
    assert.equal(c.detailsMax, 40, '80% of the 51 that were too many');
    assert.equal(c.log2.find((e) => e.area === 'rate-limit').matchesLastMinute, 51);
  });

  await test('a full lobby of ten players loads without Riot cutting it off', async () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000000 });
    try {
      const sent = [];
      let refused = 0;
      const c = client(async (url) => {
        const m = /match-details\/v1\/matches\/([^?/]+)/.exec(url);
        if (!m) return res(200, { History: Array.from({ length: 10 }, (_, k) => ({ MatchID: id(Number(/history\/(\d+)/.exec(url)[1]) * 100 + k) })) });
        const now = Date.now();
        if (sent.filter((x) => x > now - 60000).length >= 80) return (refused++, res(429, {}, { 'retry-after': '60' }));
        sent.push(now);
        return res(200, { matchInfo: { matchId: m[1] }, players: [] });
      });
      const s = new StatsLoader({ client: c, assets: {} });
      const ids = Array.from({ length: 10 }, (_, k) => id(k + 1));
      const from = Date.now();
      s.want(ids);
      const at = {};
      for (let k = 0; k < 6000 && !ids.every((x) => s.done(x)); k++) {
        for (let q = 0; q < 12; q++) await Promise.resolve();
        mock.timers.tick(50);
        for (const n of [5, 10]) if (!at[n] && ids.slice(0, n).every((x) => s.done(x))) at[n] = (Date.now() - from) / 1000;
      }
      assert.equal(refused, 0, 'never refused');
      assert.equal(sent.length, 100);
      assert.ok(at[5] < 15, `five teammates in ${at[5]} s`);
      assert.ok(at[10] < 80, `everyone in ${at[10]} s`);
    } finally {
      mock.timers.reset();
    }
  });

  await test("a match Career has already read isn't asked for again", async () => {
    const asked = [];
    const s = new StatsLoader({ client: { remote: async (_k, u) => (asked.push(u), u.includes('history') ? { History: [{ MatchID: 'a' }, { MatchID: 'b' }] } : { matchInfo: { matchId: 'b' }, players: [] }) }, assets: {}, delayMs: 0 });
    s.known = (x) => (x === 'a' ? { matchInfo: { matchId: 'a' }, players: [] } : null);
    s.want(['p']);
    while (!s.done('p')) await new Promise((r) => setTimeout(r, 1));
    assert.deepEqual(asked.filter((u) => u.includes('details')), ['match-details/v1/matches/b']);
  });

  console.log(failed ? '\npace tests FAILED' : '\npace tests passed');
  if (failed) process.exitCode = 1;
})();
