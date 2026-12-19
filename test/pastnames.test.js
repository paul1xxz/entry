'use strict';
// Past names (1.3.5): parsing, grouping by name, and every HenrikDev answer, with a
// fake fetch, so no network is used.   node test/pastnames.test.js
const assert = require('node:assert/strict');
const { PastNames, parseRiotId, groupNames, actOf } = require('../src/pastnames');

const PUUID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const match = (name, tag, at, season) => ({ meta: { id: 'm' + at, started_at: new Date(at).toISOString(), season: { short: season } }, stats: { puuid: PUUID, name, tag } });
const DATA = [
  match('paul1x', 'real', Date.UTC(2026, 5, 7), 'e11a3'),
  match('paul1x', 'real', Date.UTC(2026, 3, 1), 'e11a1'),
  match('Paul1x', 'thug', Date.UTC(2026, 0, 1), 'e10a6'),
  match('paul1x', 'thug', Date.UTC(2025, 10, 1), 'e10a5'),
  { meta: {}, stats: { name: 'x', tag: 'y' } }, // no date: skipped
  null,
];

const res = (status, body, headers = {}) => ({ status, json: async () => body, headers: { get: (k) => headers[k.toLowerCase()] || null } });

(async () => {
  // Riot IDs
  assert.deepEqual(parseRiotId(' paul1x # real '), { name: 'paul1x', tag: 'real' });
  assert.deepEqual(parseRiotId('name with space#NA1'), { name: 'name with space', tag: 'NA1' });
  for (const bad of ['', 'paul1x', '#real', 'paul1x#', 'a#toolongtag', 'x'.repeat(17) + '#tag', 'a/b#c', null]) assert.equal(parseRiotId(bad), null, String(bad));

  assert.deepEqual(actOf('e10a6'), { episode: 10, act: 6 });
  assert.deepEqual(actOf('v25a2'), { season: 25, act: 2 });
  assert.deepEqual(actOf('odd'), { raw: 'odd' });
  assert.equal(actOf(''), null);

  // Grouping: case-insensitive, newest first, newest spelling, act of the newest match
  const g = groupNames(DATA);
  assert.equal(g.matches, 4);
  assert.equal(g.names.length, 2);
  assert.deepEqual(g.names.map((n) => `${n.name}#${n.tag}`), ['paul1x#real', 'Paul1x#thug']);
  assert.equal(g.names[0].current, true);
  assert.equal(g.names[1].current, false);
  assert.deepEqual(g.names[1].act, { episode: 10, act: 6 });
  assert.equal(g.names[1].matches, 2);
  assert.equal(g.names[0].lastSeen, Date.UTC(2026, 5, 7));
  assert.equal(groupNames(undefined).names.length, 0);

  // A lookup: right URL, no key header unless one is saved, no account IDs in the answer
  let calls = [];
  let reply = () => res(200, { status: 200, data: DATA });
  const fetch = async (url, init) => {
    calls.push({ url, headers: init.headers });
    return reply();
  };
  let key = null;
  const pn = new PastNames({ fetch, getKey: () => key });
  const r = await pn.lookup('paul1x#real', 'na');
  assert.equal(r.ok, true);
  assert.equal(calls[0].url, 'https://api.henrikdev.xyz/valorant/v1/stored-matches/na/paul1x/real');
  assert.equal(calls[0].headers.Authorization, undefined, 'no key header without a key');
  assert.ok(!JSON.stringify(r).includes(PUUID), 'account IDs stay in the main process');
  assert.equal(r.names.length, 2);

  // Cached for a while
  await pn.lookup('PAUL1X#REAL', 'na');
  assert.equal(calls.length, 1, 'same ID (any case) is answered from the cache');

  // Names with spaces and other characters are encoded
  calls = [];
  await pn.lookup('Sen TenZ#0505', 'eu');
  assert.equal(calls[0].url, 'https://api.henrikdev.xyz/valorant/v1/stored-matches/eu/Sen%20TenZ/0505');

  // Unknown region falls back to na
  calls = [];
  await pn.lookup('a b c#123', 'mars');
  assert.ok(calls[0].url.includes('/stored-matches/na/'));

  // A saved key is sent as Authorization
  key = 'HDEV-test';
  calls = [];
  await new PastNames({ fetch, getKey: () => key }).lookup('abc#123', 'na');
  assert.equal(calls[0].headers.Authorization, 'HDEV-test');

  // Errors
  const answer = async (status, body, headers, k = null) => {
    reply = () => res(status, body, headers);
    return new PastNames({ fetch, getKey: () => k }).lookup('abc#123', 'na');
  };
  assert.equal((await answer(404, {})).code, 'NOT_FOUND');
  assert.equal((await answer(401, {})).code, 'NEEDS_KEY');
  assert.equal((await answer(403, {}, {}, 'HDEV-x')).code, 'BAD_KEY');
  assert.equal((await answer(500, {})).code, 'HENRIK_ERROR');
  assert.equal((await answer(200, { data: [] })).code, 'NO_MATCHES');
  const lim = await answer(429, {}, { 'retry-after': '30' });
  assert.equal(lim.code, 'RATE_LIMITED');
  assert.equal(lim.retryIn, 30);
  assert.equal((await new PastNames({ fetch }).lookup('nope', 'na')).code, 'BAD_ID');

  // After a 429 the next lookups wait without calling HenrikDev
  let t = 1000;
  reply = () => res(429, {}, { 'retry-after': '20' });
  const p2 = new PastNames({ fetch, now: () => t });
  await p2.lookup('abc#123', 'na');
  calls = [];
  const again = await p2.lookup('def#456', 'na');
  assert.equal(again.code, 'RATE_LIMITED');
  assert.equal(calls.length, 0);
  t += 21000;
  reply = () => res(200, { data: DATA });
  assert.equal((await p2.lookup('def#456', 'na')).ok, true);

  // Network failure
  const down = new PastNames({ fetch: async () => { throw new Error('ECONNRESET'); } });
  assert.equal((await down.lookup('abc#123', 'na')).code, 'NETWORK');

  console.log('pastnames: all checks passed');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
