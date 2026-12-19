'use strict';
// Past names test builds: every way of going through an account's history must find every
// name in these histories, with exact game counts, whatever page size HenrikDev allows, and
// under its per-minute limit. Uses a pretend HenrikDev (test/fixtures/henrik-sim.js).
//   node test/pastnames-strategies.test.js
const assert = require('node:assert/strict');
const { PastNames } = require('../src/pastnames');
const { buildMatches, makeHenrik, truth } = require('./fixtures/henrik-sim');

const STRATS = {
  v8: {},
  P1: { bigPage: 1000 },
  P2: { bigPage: 1000, namesFirst: true },
  P3: { bigPage: 1000, perMonth: 2 },
  P4: { bigPage: 1000, everyGames: 100 },
  P5: { bigPage: 1000, namesFirst: true, perMonth: 2 },
};
const HISTORIES = {
  'needy-like': [
    { name: 'yuumi', tag: 'sora', games: 300, days: 60 }, { name: 'ragdoll', tag: 'yuumi', games: 1200, days: 130 }, { name: 'yuumi', tag: '0w0', games: 600, days: 140 },
    { name: 'needy', tag: 'egirl', games: 600, days: 30 }, { name: 'twelve', tag: 'uwu', games: 300, days: 95 }, { name: 'needy', tag: 'owo', games: 1668, days: 700 }],
  'support-ticket name, 4 games': [{ name: 'alpha', tag: '1', games: 400, days: 90 }, { name: 'brief', tag: 'tix', games: 4, days: 1 }, { name: 'gamma', tag: '2', games: 400, days: 90 }],
  'two quick names in a row': [{ name: 'alpha', tag: '1', games: 300, days: 60 }, { name: 'quick', tag: 'q', games: 6, days: 2 }, { name: 'beta', tag: '2', games: 30, days: 5 }, { name: 'gamma', tag: '3', games: 300, days: 60 }],
  'one name': [{ name: 'solo', tag: 'one', games: 300, days: 200 }],
  'small': [{ name: 'old', tag: 'a', games: 7, days: 20 }, { name: 'new', tag: 'b', games: 8, days: 20 }],
  'a long break': [{ name: 'early', tag: 'e', games: 200, days: 40 }, { name: 'gap', tag: 'g', games: 0, days: 300 }, { name: 'later', tag: 'l', games: 200, days: 40 }],
};
const PAGES = ['accept', 'cap100', 'reject'];

(async () => {
  const req = {};
  for (const [hname, tl] of Object.entries(HISTORIES)) {
    const matches = buildMatches(tl);
    const want = truth(matches);
    for (const pageMode of PAGES) {
      for (const [st, strategy] of Object.entries(STRATS)) {
        const h = makeHenrik(matches, { pageMode });
        const r = await new PastNames({ fetch: h.fetch, sleep: h.sleep, now: h.now, strategy }).lookup(want[0].id, 'na');
        const tag = `${st} / ${hname} / pages ${pageMode}`;
        assert.equal(r.ok, true, tag);
        assert.equal(r.partial, false, tag);
        assert.deepEqual(r.names.map((n) => `${n.name}#${n.tag}`.toLowerCase()), want.map((w) => w.id), `${tag}: names, newest first`);
        assert.deepEqual(r.names.map((n) => n.matches), want.map((w) => w.games), `${tag}: games per name`);
        assert.equal(r.names[0].current, true, tag);
        if (hname === 'needy-like') req[`${st}/${pageMode}`] = h.stats.pages + h.stats.matches + h.stats.account;
      }
    }
  }
  // big pages cut the requests when HenrikDev allows them, and cost at most one extra otherwise
  assert.ok(req['P1/accept'] < req['v8/accept'] * 0.75, `P1 ${req['P1/accept']} vs v8 ${req['v8/accept']}`);
  for (const m of ['cap100', 'reject']) assert.ok(req[`P1/${m}`] <= req[`v8/${m}`] + 1, `P1 ${m}`);
  console.log('pastnames strategies: all checks passed', JSON.stringify(req));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
