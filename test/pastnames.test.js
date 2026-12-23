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

// no real waiting in tests: sleeping moves a pretend clock on
const mk = (o = {}) => {
  let t = 1000;
  return new PastNames(Object.assign({ now: () => t, sleep: async (ms) => void (t += ms) }, o));
};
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
  let account = () => res(200, { status: 200, data: { puuid: PUUID, name: 'paul1x', tag: 'real', region: 'na' } });
  const fetch = async (url, init) => {
    if (/\/v[24]\/match\//.test(url)) return res(404, {}); // full matches: not in this part of the test
    calls.push({ url, headers: init.headers });
    return url.includes('/v1/account/') ? account() : reply();
  };
  let key = null;
  const pn = mk({ fetch, getKey: () => key });
  const r = await pn.lookup('paul1x#real', 'na');
  assert.equal(r.ok, true);
  assert.equal(calls[0].url, 'https://api.henrikdev.xyz/valorant/v1/account/paul1x/real', 'finds the account first');
  assert.equal(calls[1].url, `https://api.henrikdev.xyz/valorant/v1/by-puuid/stored-matches/na/${PUUID}?page=1&size=1000`, 'then its matches under every name, as many at once as it gives');
  assert.equal(calls[0].headers.Authorization, undefined, 'no key header without a key');
  assert.ok(!JSON.stringify(r).includes(PUUID), 'account IDs stay in the main process');
  assert.equal(r.names.length, 2);

  // Not cached
  await pn.lookup('PAUL1X#REAL', 'na');
  assert.equal(calls.length, 4, 'searching again asks HenrikDev again: nothing is saved');

  // Names with spaces and other characters are encoded
  calls = [];
  await pn.lookup('Sen TenZ#0505', 'eu');
  assert.equal(calls[0].url, 'https://api.henrikdev.xyz/valorant/v1/account/Sen%20TenZ/0505');
  assert.ok(calls[1].url.includes('/by-puuid/stored-matches/eu/'));

  // Unknown region falls back to na
  calls = [];
  await pn.lookup('a b c#123', 'mars');
  assert.ok(calls[1].url.includes('/stored-matches/na/'));

  // A saved key is sent as Authorization
  key = 'HDEV-test';
  calls = [];
  await mk({ fetch, getKey: () => key }).lookup('abc#123', 'na');
  assert.equal(calls[0].headers.Authorization, 'HDEV-test');

  // Errors
  const answer = async (status, body, headers, k = null) => {
    reply = () => res(status, body, headers);
    account = () => res(200, { data: { puuid: PUUID } });
    return mk({ fetch, getKey: () => k }).lookup('abc#123', 'na');
  };
  assert.equal((await answer(404, {})).code, 'NOT_FOUND');
  assert.equal((await answer(401, {})).code, 'NEEDS_KEY');
  assert.equal((await answer(403, {}, {}, 'HDEV-x')).code, 'BAD_KEY');
  assert.equal((await answer(500, {})).code, 'HENRIK_ERROR');
  assert.equal((await answer(200, { data: [] })).code, 'NO_MATCHES');
  const lim = await answer(429, {}, { 'retry-after': '30' });
  assert.equal(lim.code, 'RATE_LIMITED');
  assert.equal(lim.retryIn, 30);
  assert.equal((await mk({ fetch }).lookup('nope', 'na')).code, 'BAD_ID');

  // The by-name list (used when the account can't be found first): keeps asking for pages
  // until HenrikDev has no more
  const many = [];
  for (let i = 0; i < 250; i++) many.push(match(i < 200 ? 'new' : 'old', i < 200 ? 'one' : 'two', Date.UTC(2026, 6, 1) - i * 86400000, 'e11a4'));
  const pager = async (url) => {
    const q = new URL(url).searchParams;
    const pg = Number(q.get('page'));
    const sz = Math.min(100, Number(q.get('size'))); // HenrikDev sending fewer than asked for
    const data = many.slice((pg - 1) * sz, pg * sz);
    return res(200, { results: { total: many.length, returned: data.length, before: (pg - 1) * sz, after: Math.max(0, many.length - pg * sz) }, data });
  };
  let pages = 0;
  const deep = await mk({ fetch: async (u, i) => (/\/v[24]\/match\//.test(u) ? res(404, {}) : u.includes('/account/') ? res(502, {}) : (pages++, pager(u, i))) }).lookup('new#one', 'na');
  assert.equal(pages, 3, 'three pages of 100 for 250 matches');
  assert.equal(deep.matches, 250);
  assert.deepEqual(deep.names.map((n) => n.name + '#' + n.tag), ['new#one', 'old#two']);
  assert.equal(deep.partial, false);

  // A page size HenrikDev refuses: asks again with its own page size
  const seenUrls = [];
  const noSize = await mk({
    fetch: async (u) => {
      if (u.includes('/account/')) return account();
      seenUrls.push(u);
      if (u.includes('size=')) return res(400, {});
      return res(200, { results: { total: 1, returned: 1, before: 0, after: 0 }, data: [DATA[0]] });
    },
  }).lookup('abc#123', 'na');
  assert.equal(noSize.ok, true);
  assert.ok(seenUrls[1].endsWith('?page=1&size=100'), 'the smaller size first');
  assert.ok(seenUrls[2].endsWith('?page=1'), 'then its own');

  // Rate limited part way through: keeps what it has, says it's partial
  let n2 = 0;
  const half = await mk({ fetch: async (u) => (/\/v[24]\/match\//.test(u) ? res(404, {}) : u.includes('/account/') ? res(502, {}) : ++n2 === 2 ? res(429, {}, { 'retry-after': '10' }) : pager(u)) }).lookup('new#one', 'na');
  assert.equal(half.ok, true);
  assert.equal(half.partial, false, 'waits out the limit and keeps going');
  assert.equal(half.matches, 250);

  // Progress is reported, including the wait
  const prog = [];
  let n4 = 0;
  await mk({ fetch: async (u) => (/\/v[24]\/match\//.test(u) ? res(404, {}) : u.includes('/account/') ? res(502, {}) : ++n4 === 2 ? res(429, {}, { 'retry-after': '7' }) : pager(u)) }).lookup('new#one', 'na', (p) => prog.push(p));
  assert.ok(prog.some((p) => p.waiting === 7), 'says it is waiting');
  const last = prog[prog.length - 1];
  assert.deepEqual([last.checked, last.total, last.waiting], [250, 250, 0]);


  // Gives up waiting after a while and keeps what it has
  let n5 = 0;
  const tired = await mk({ fetch: async (u) => (/\/v[24]\/match\//.test(u) ? res(404, {}) : u.includes('/account/') ? res(502, {}) : ++n5 >= 2 ? res(429, {}, { 'retry-after': '300' }) : pager(u)) }).lookup('new#one', 'na');
  assert.equal(tired.partial, true);
  assert.equal(tired.matches, 100);

  // Account checks: a Riot ID that doesn't exist stops at the account step
  account = () => res(404, {});
  calls = [];
  assert.equal((await mk({ fetch }).lookup('gone#000', 'na')).code, 'NOT_FOUND');
  assert.equal(calls.length, 1);
  // Account step answers something odd: falls back to the by-name list
  account = () => res(502, {});
  reply = () => res(200, { data: DATA });
  calls = [];
  assert.equal((await mk({ fetch }).lookup('abc#123', 'na')).ok, true);
  assert.ok(calls[1].url.includes('/v1/stored-matches/na/abc/123'));
  // The account's list has no names in it: falls back to the by-name list too
  account = () => res(200, { data: { puuid: PUUID } });
  let n3 = 0;
  const noNames = await mk({ fetch: async (u) => (u.includes('/account/') ? account() : ++n3 === 1 ? res(200, { data: [{ meta: { id: 'q', started_at: '2026-01-01T00:00:00Z' }, stats: {} }] }) : res(200, { data: DATA })) }).lookup('abc#123', 'na');
  assert.equal(noNames.ok, true);
  assert.equal(noNames.names.length, 2);
  account = () => res(200, { data: { puuid: PUUID } });

  // The account's list labels every match with today's name (the real HenrikDev answer): a few
  // full matches are opened, and names show up as they are found (more in pastnames-search.test.js)
  {
    const rows = [];
    const plan = [['2026-06', 'now', 'one', 5], ['2025-03', 'mid', 'two', 3], ['2025-02', 'mid', 'two', 2], ['2024-01', 'old', 'three', 4]];
    let n = 0;
    for (const [ym, , , count] of plan) for (let k = 0; k < count; k++) rows.push({ meta: { id: `${ym}-${k}`, started_at: `${ym}-${String(10 + k).padStart(2, '0')}T12:00:00Z`, season: { short: ym > '2026' ? 'e11a3' : ym > '2025' ? 'e10a1' : 'e8a1' } }, stats: { puuid: PUUID, name: 'now', tag: 'one' } }), n++; // HenrikDev's list labels every match with the current name
    rows.sort((a, b) => Date.parse(b.meta.started_at) - Date.parse(a.meta.started_at)); // HenrikDev's list is newest first
    const opened = [];
    const fx = async (u) => {
      if (u.includes('/v1/account/')) return res(200, { data: { puuid: PUUID } });
      if (u.includes('/by-puuid/stored-matches/')) return res(200, { results: { total: rows.length, after: 0 }, data: rows });
      const m = /\/v4\/match\/na\/([^/?]+)/.exec(u);
      if (m) {
        const mid = decodeURIComponent(m[1]);
        opened.push(mid);
        const ym = mid.slice(0, 7);
        const row = plan.find((x) => x[0] === ym);
        return res(200, { data: { players: [{ puuid: PUUID.toUpperCase(), name: row[1], tag: row[2] }, { puuid: 'someone-else', name: 'x', tag: 'y' }] } });
      }
      return res(404, {});
    };
    const prog = [];
    const r = await mk({ fetch: fx }).lookup('now#one', 'na', (p) => prog.push(p));
    assert.equal(r.ok, true);
    assert.equal(r.matches, 14);
    assert.deepEqual(r.names.map((x) => `${x.name}#${x.tag}`), ['now#one', 'mid#two', 'old#three']);
    assert.equal(r.names[0].current, true);
    assert.equal(r.names[1].matches, 5, 'two months of mid#two');
    assert.deepEqual(r.names[1].act, { episode: 10, act: 1 });
    assert.equal(opened.length, 14, 'one match a day: each of them is opened before it says it is done');
    assert.deepEqual([...opened].slice(0, 2).map((x) => x.slice(0, 7)), ['2026-06', '2024-01'], 'the newest and the oldest match are read first');
    assert.equal(new Set(opened).size, opened.length, 'no match is read twice');
    assert.ok(prog.some((p) => p.names.length > 0 && p.stage === 'names'), 'names come with the progress');
  }

  // A name used only briefly between two reads is found, every change is pinned to the exact
  // match, and one match for each day of play is enough
  {
    const N = 120;
    const nameFor = (i) => (i < 50 ? 'alpha' : i < 54 ? 'brief' : 'gamma'); // i = 0 is the oldest
    const rows = [];
    for (let i = N - 1; i >= 0; i--) rows.push({ meta: { id: 'q' + i, started_at: new Date(Date.UTC(2026, 0, 1) + i * 12 * 3600000).toISOString(), season: { short: 'e10a1' } }, stats: { puuid: PUUID, name: 'gamma', tag: 'x' } });
    let reads = 0;
    const fx = async (u) => {
      if (u.includes('/v1/account/')) return res(200, { data: { puuid: PUUID } });
      if (u.includes('/by-puuid/')) {
        const pg = Number(/[?&]page=(\d+)/.exec(u)[1]);
        return res(200, { results: { total: N }, data: rows.slice((pg - 1) * 100, pg * 100) });
      }
      const mm = /\/v4\/match\/na\/q(\d+)/.exec(u);
      if (mm) {
        reads++;
        return res(200, { data: { players: [{ puuid: PUUID, name: nameFor(Number(mm[1])), tag: 'x' }] } });
      }
      return res(404, {});
    };
    const r = await mk({ fetch: fx }).lookup('gamma#x', 'na');
    assert.deepEqual(r.names.map((n) => `${n.name}:${n.matches}`), ['gamma:66', 'brief:4', 'alpha:50']);
    assert.equal(r.names[1].lastSeen, Date.UTC(2026, 0, 1) + 53 * 12 * 3600000, 'exact last match with the brief name');
    assert.ok(reads < 75, `two matches a day: about one of them (${reads})`);
  }

  // Network failure
  const down = mk({ fetch: async () => { throw new Error('ECONNRESET'); } });
  assert.equal((await down.lookup('abc#123', 'na')).code, 'NETWORK');

  console.log('pastnames: all checks passed');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
