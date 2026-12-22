'use strict';
// How Past names searches an account's history: it must find every name with exact dates and
// game counts, ask HenrikDev for as little as it can, and never go over the key's limit.
// Uses a pretend HenrikDev with its own clock (test/fixtures/henrik-sim.js), so minutes pass
// in a moment.   node test/pastnames-search.test.js
const assert = require('node:assert/strict');
const { PastNames } = require('../src/pastnames');
const { buildMatches, makeHenrik, truth } = require('./fixtures/henrik-sim');

const D = 86400000;
const look = async (matches, opts = {}, { text = null, region = 'na', onProgress = null, signal = null, pn = null } = {}) => {
  const h = opts.fetch ? opts : makeHenrik(matches, opts);
  const from = h.now();
  const search = pn || new PastNames({ fetch: h.fetch, sleep: h.sleep, now: h.now });
  const seen = [];
  const r = await h.run(search.lookup(text || truth(matches)[0].id, region, (p) => (seen.push(Object.assign({ t: h.now() - from }, p)), onProgress && onProgress(p, h)), signal));
  return { r, h, seen, pn: search, secs: (h.now() - from) / 1000 };
};
const ids = (r) => r.names.map((n) => `${n.name}#${n.tag}`.toLowerCase());
const exact = (r, want, tag) => {
  assert.equal(r.ok, true, tag);
  assert.equal(r.partial, false, tag);
  assert.deepEqual(r.names.map((n) => [`${n.name}#${n.tag}`.toLowerCase(), n.matches, n.lastSeen]), want.map((w) => [w.id, w.games, w.last]), tag);
  assert.equal(r.names[0].current, true, tag);
  assert.ok(r.names.every((n) => n.sure), tag);
};
const N = (name, tag, games, days) => ({ name, tag, games, days });

const HISTORIES = {
  'six names, 4,668 games': [[N('yuumi', 'sora', 300, 60), N('ragdoll', 'yuumi', 1200, 130), N('yuumi', '0w0', 600, 140), N('needy', 'egirl', 600, 50), N('twelve', 'uwu', 300, 95), N('needy', 'owo', 1668, 1060)]],
  'support-ticket name, 4 games': [[N('alpha', '1', 400, 90), N('brief', 'tix', 4, 1), N('gamma', '2', 400, 90)]],
  'two quick names in a row': [[N('alpha', '1', 300, 60), N('quick', 'q', 6, 2), N('beta', '2', 30, 5), N('gamma', '3', 300, 60)]],
  'one name': [[N('solo', 'one', 300, 200)]],
  'one game': [[N('new', 'er', 1, 1)]],
  'two games, two names': [[N('old', 'a', 1, 40), N('new', 'b', 1, 40)]],
  small: [[N('old', 'a', 7, 20), N('new', 'b', 8, 20)]],
  'a long break': [[N('early', 'e', 200, 40), N('gap', 'g', 0, 300), N('later', 'l', 200, 40)]],
  'there and back again': [[N('main', '1', 300, 100), N('other', '2', 80, 31), N('main', '1', 300, 100)]],
  'there and back again, 90 days': [[N('main', '1', 300, 100), N('other', '2', 80, 91), N('main', '1', 300, 100)], { start: Date.UTC(2024, 1, 1) }],
};

(async () => {
  // every history, whatever page size HenrikDev allows and whether or not it says what's left
  for (const [name, [tl, o]] of Object.entries(HISTORIES)) {
    const matches = buildMatches(tl, o);
    for (const pageMode of ['accept', 'cap100', 'reject'])
      for (const headers of [true, false]) {
        const { r, h } = await look(matches, { pageMode, headers });
        exact(r, truth(matches), `${name} / pages ${pageMode} / headers ${headers}`);
        assert.ok(h.stats.most <= 8, 'at most eight requests at once');
        if (headers) assert.equal(h.stats.limited, 0, `${name}: never goes over the limit when HenrikDev says what's left`);
      }
  }

  // random accounts that follow Riot's rules (a change every 30 days, 90 since 20 November 2023),
  // some with a support-ticket name in between, on keys with either limit
  let seed = 7;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const pool = ['ash', 'bee', 'cat', 'dot', 'elm'];
  for (let k = 0; k < 250; k++) {
    let t = Date.UTC(2020, 5, 2) + int(0, 2000) * D;
    const start = t;
    const tl = [];
    let last = '';
    for (let n = int(1, 7); n > 0 && t < Date.UTC(2026, 11, 1); n--) {
      const least = t < Date.UTC(2023, 10, 20) ? 30 : 90;
      let name = pool[int(0, 4)];
      while (name === last) name = pool[int(0, 4)];
      last = name;
      const days = int(least, least + 200);
      tl.push(N(name, 'x', int(days >> 1, days * 4), days));
      t += days * D;
      if (rnd() < 0.15 && n > 1) (tl.push(N('ticket' + n, 'x', int(1, 9), int(1, 3))), (last = ''));
      if (last === '' && n > 1) last = tl[tl.length - 2].name; // after a ticket name it isn't the old name again
    }
    const matches = buildMatches(tl, { start, seed: k + 1 });
    const { r, h } = await look(matches, { limit: k % 2 ? 90 : 30 });
    exact(r, truth(matches), `random account ${k}: ${JSON.stringify(tl)}`);
    assert.equal(h.stats.limited, 0);
  }

  // fast: a one-year account needs no waiting at all, and leaves requests for the next search
  {
    const year = buildMatches([N('paul1x', 'thug', 230, 200), N('paul1x', 'real', 177, 230)], { start: Date.UTC(2025, 9, 1) });
    const { r, h, seen, secs, pn } = await look(year);
    exact(r, truth(year));
    assert.ok(secs < 7, `under 7 seconds (${secs})`);
    assert.equal(r.waited, 0);
    assert.equal(r.limit, 30);
    assert.ok(h.requests() <= 22, `leaves 8 of the 30 requests (${h.requests()})`);
    assert.equal(seen.find((p) => p.names.length).t, 550, 'the name it has now shows as soon as the account is found');
    assert.ok(seen.find((p) => p.names.length === 2).t < 3000, 'the old one within 3 seconds');
    assert.ok(!JSON.stringify([r, seen]).includes('aaaaaaaa'), 'account IDs stay in the main process');
    // a second search right away starts at once, then waits by itself instead of giving an error
    const again = await look(year, h, { pn });
    exact(again.r, truth(year));
    assert.ok(again.seen.find((p) => p.names.length).t < 1000);
    assert.ok(again.seen.some((p) => p.waiting > 0));
  }

  // a big one: every name long before the search ends; the unsure ones are marked, and the time left is close
  {
    const big = buildMatches(HISTORIES['six names, 4,668 games'][0]);
    const want = truth(big);
    const { r, h, seen, secs } = await look(big);
    const all = seen.find((p) => want.every((w) => ids(p).includes(w.id)));
    assert.ok(all.t < 5000, `every name within 5 seconds (${all.t})`);
    assert.ok(all.names.some((n) => !n.sure), 'dates that can still change are marked');
    assert.ok(h.requests() <= 90 && secs < 130, `${h.requests()} requests, ${secs} s`);
    const wait = seen.find((p) => p.waiting > 0);
    assert.ok(Math.abs(wait.t / 1000 + wait.secsLeft - secs) < 65, `says about how long is left (${wait.t / 1000} + ${wait.secsLeft} vs ${secs})`);
    // no names appear and then vanish, and counts always add up to the matches
    for (const p of seen.filter((x) => x.stage === 'names' && x.read)) assert.equal(p.names.reduce((a, n) => a + n.matches, 0), big.length);
    assert.equal(r.matches, big.length);
  }

  // like real life: evenings of play, a third of the games counting twice against the limit
  {
    let early = 0;
    let all = 0;
    for (let k = 0; k < 40; k++) {
      const tl = [];
      let t = Date.UTC(2022, 9, 1);
      for (let n = 0; t < Date.UTC(2026, 11, 1); n++) {
        const days = int(t < Date.UTC(2023, 10, 20) ? 30 : 90, 500);
        // sometimes back to the name before the last one
        const name = n > 1 && rnd() < 0.15 ? tl[n - 2].name : 'n' + n;
        tl.push(N(name, 'x', int(days >> 1, days * 3), days));
        t += days * D;
      }
      const m = buildMatches(tl, { seed: k + 3, sessions: true });
      const want = truth(m);
      const { r, seen } = await look(m, { dear: 0.35 });
      exact(r, want, `evenings ${k}: ${JSON.stringify(tl)}`);
      const done = seen.find((p) => p.complete);
      assert.ok(done, 'it says when every name is there');
      assert.deepEqual(new Set(ids(done)), new Set(want.map((w) => w.id)), `every name is there when it says so ${k}`);
      assert.ok(seen.slice(seen.indexOf(done)).every((p) => p.complete), 'and never takes it back');
      const wait = seen.find((p) => p.waiting > 0) || seen[seen.length - 1];
      early += wait.names.length;
      all += want.length;
    }
    assert.ok(early / all > 0.9, `most names before the first wait (${early} of ${all})`);
  }

  // Stop: ends at once, even while waiting, with what it has
  {
    const big = buildMatches(HISTORIES['six names, 4,668 games'][0]);
    const ctl = new AbortController();
    const { r, secs } = await look(big, {}, { signal: ctl.signal, onProgress: (p) => p.waiting > 0 && ctl.abort() });
    assert.equal(r.ok, true);
    assert.equal(r.stopped, true);
    assert.equal(r.names.length, 6);
    assert.ok(r.names.some((n) => !n.sure));
    assert.ok(secs < 6, `${secs}`);
    const early = new AbortController();
    early.abort();
    assert.equal((await look(big, {}, { signal: early.signal })).r.code, 'STOPPED');
  }

  // games HenrikDev can't open: other ones are used; a long stretch of them doesn't use up the key
  {
    const m = buildMatches([N('alpha', '1', 500, 200), N('beta', '2', 500, 200)], { start: Date.UTC(2024, 1, 1) });
    for (const failEvery of [5, 7]) {
      const { r } = await look(m, { failEvery });
      assert.deepEqual(ids(r), ['beta#2', 'alpha#1']);
      assert.ok(Math.abs(r.names[0].matches - 500) <= 1, `${r.names[0].matches}`);
    }
    const gone = makeHenrik(m, {});
    const real = gone.fetch;
    gone.fetch = async (u, i) => (/\/v[24]\/match\//.test(u) && Number(/\/m(\d+)/.exec(u)[1]) < 400 ? real(u.replace(/\/m\d+/, '/zzz'), i) : real(u, i));
    const { r, h } = await look(m, gone);
    assert.deepEqual(ids(r), ['beta#2', 'alpha#1']);
    assert.ok(h.requests() < 60, `400 unreadable games cost ${h.requests()} requests in all`);
    // none can be opened: the list's own name, and it says it isn't everything
    const none = await look(m, { failEvery: 1, broken: (u) => /match\/(na\/)?m/.test(u.pathname) });
    assert.deepEqual(ids(none.r), ['beta#2']);
    assert.equal(none.r.partial, true);
  }

  // a hiccup is asked again; an outage half-way keeps what was found
  {
    const m = buildMatches([N('alpha', '1', 300, 200), N('beta', '2', 300, 200)], { start: Date.UTC(2024, 1, 1) });
    let n = 0;
    exact((await look(m, { broken: () => ++n % 9 === 0 })).r, truth(m), 'every ninth request fails once');
    let k = 0;
    const { r } = await look(m, { broken: () => ++k > 8 });
    assert.equal(r.ok, true);
    assert.equal(r.partial, true);
  }

  // the region: looked up where the account plays when the picked one has nothing
  {
    const m = buildMatches(HISTORIES.small[0]);
    const { r, h } = await look(m, { region: 'eu' }, { region: 'na' });
    exact(r, truth(m));
    assert.equal(r.region, 'eu');
    assert.equal(h.stats.pages, 2);
  }

  // renamed after the last game: the new name is the current one, with no games yet
  {
    const m = buildMatches(HISTORIES.small[0]);
    const { r } = await look(m, { renamed: { name: 'fresh', tag: 'x' } });
    assert.deepEqual(ids(r), ['fresh#x', 'new#b', 'old#a']);
    assert.deepEqual(r.names.map((n) => [n.current, n.matches]), [[true, 0], [false, 8], [false, 7]]);
  }

  // over the limit before it starts: it waits and goes on by itself, unless the wait is far too long
  {
    const m = buildMatches(HISTORIES.small[0]);
    const h = makeHenrik(m, {});
    const pn = new PastNames({ fetch: h.fetch, sleep: h.sleep, now: h.now });
    pn.busyUntil = 40000;
    const { r, secs, seen } = await look(m, h, { pn });
    exact(r, truth(m));
    assert.equal(seen[0].waiting, 40);
    assert.ok(secs > 40 && secs < 46, `${secs}`);
    pn.busyUntil = h.now() + 3600000;
    const no = await look(m, h, { pn });
    assert.equal(no.r.code, 'RATE_LIMITED');
    assert.equal(no.r.retryIn, 600);
    assert.equal(no.secs, 0);
  }

  console.log('pastnames search: all checks passed');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
