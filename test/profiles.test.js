'use strict';
// Player profiles and tags (src/riot/history.js + src/riot/profiles.js).
// Player notes and the watchlist were removed; old files that still have them must load.
//   node test/profiles.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { History } = require('../src/riot/history');
const { Profiles } = require('../src/riot/profiles');
const { RiotError } = require('../src/riot/client');

let passed = 0;
function ok(name) {
  passed++;
  console.log('  ok  ' + name);
}

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse('2026-12-01T12:00:00Z');
const ID = {
  you: '00000000-0000-4000-8000-0000000000a0',
  brack: '00000000-0000-4000-8000-0000000000a1',
  oven: '00000000-0000-4000-8000-0000000000a2',
  tess: '00000000-0000-4000-8000-0000000000a3',
  hidden: '00000000-0000-4000-8000-0000000000a4',
};
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const SEASON = '11111111-2222-4333-8444-555555555555';
const M = (n) => `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`; // match ids are fine to show

function noAccountIds(value, what) {
  const text = JSON.stringify(value);
  for (const id of Object.values(ID)) assert.ok(!text.includes(id), `${what} leaks an account ID`);
  // match ids look like UUIDs too; only those may appear
  const found = text.match(new RegExp(UUID.source, 'gi')) || [];
  for (const u of found) assert.ok(/^00000000-0000-4000-9000-/.test(u), `${what} has an unexpected id ${u}`);
}

function fakeService({ connected }) {
  const calls = [];
  const client = {
    async connect() {
      calls.push('connect');
      if (!connected) throw new RiotError('NO_CLIENT', 'Riot Client is not running');
    },
    async remote(kind, suffix) {
      calls.push(`${kind} ${suffix}`);
      if (suffix === `mmr/v1/players/${ID.brack}`) {
        return {
          QueueSkills: {
            competitive: {
              SeasonalInfoBySeasonID: {
                [SEASON]: { CompetitiveTier: 15, RankedRating: 42, NumberOfWinsWithPlacements: 12, NumberOfGames: 20, WinsByTier: { 17: 1 } },
              },
            },
          },
        };
      }
      throw new RiotError('HTTP', 'not here');
    },
  };
  const wanted = [];
  const stats = {
    want: (ids) => wanted.push(...ids),
    get: (id) =>
      id === ID.brack
        ? { status: 'ready', games: 10, wins: 4, kd: 1.12, acs: 231, adr: 150, hs: 0.21, recent: [{ id: M(9), at: T0, map: 'Lotus', agent: 'Jett', kd: 1.3, acs: 250, adr: 160, won: true, puuid: ID.brack }] }
        : { status: 'queued' },
  };
  return { service: { client, stats, seasonId: SEASON, oldSeasons: new Set() }, calls, wanted };
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-prof-'));
  const file = path.join(dir, 'players-met.json');

  // An old (version 1, no refs) file loads, and gets refs that then stay put.
  fs.writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      players: {
        [ID.oven]: { names: [{ name: 'potholder', tag: 'NA1', first: T0 - 30 * DAY, last: T0 - 20 * DAY }, { name: 'ovenmitt', tag: 'NA1', first: T0 - 10 * DAY, last: T0 - 10 * DAY }], meetings: [{ at: T0 - 30 * DAY, map: 'Icebox', side: 'ally' }, { at: T0 - 10 * DAY, map: 'Ascent', side: 'ally' }], matches: [M(1), M(2)] },
      },
    })
  );
  let h = new History({ file });
  const ovenRef = h.refFor(ID.oven);
  assert.match(ovenRef, /^[0-9a-z]{10}$/);
  assert.equal(h.idForRef(ovenRef), ID.oven);
  h.flush();
  h = new History({ file });
  assert.equal(h.refFor(ID.oven), ovenRef);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).version, 1);
  ok('old history files load, and each player gets a ref that survives a restart');

  // New players get refs; refs are random, unique and round-trip.
  h.recordMatch(M(3), 'Lotus', [
    { id: ID.brack, name: 'saltmarsh', tag: 'tide', side: 'enemy' },
    { id: ID.tess, name: 'Tessellate', tag: 'hex', side: 'ally' },
  ], T0 - 5 * DAY);
  h.recordMatch(M(4), 'Bind', [{ id: ID.brack, name: 'Brackish', tag: 'tide', side: 'ally' }], T0 - 2 * DAY);
  const brackRef = h.refFor(ID.brack);
  const tessRef = h.refFor(ID.tess);
  assert.ok(brackRef && tessRef && brackRef !== tessRef && brackRef !== ovenRef);
  for (const r of [brackRef, tessRef, ovenRef]) assert.ok(!UUID.test(r));
  assert.equal(h.idForRef(brackRef), ID.brack);
  assert.equal(h.idForRef('nope'), null);
  assert.equal(h.idForRef(undefined), null);
  assert.equal(h.refFor(ID.you), null);
  h.flush();
  const again = new History({ file });
  assert.equal(again.refFor(ID.brack), brackRef);
  assert.equal(again.idForRef(tessRef), ID.tess);
  ok('refs are unique, round-trip through idForRef, and are stable across reloads');

  // Search: refs and display data, never account IDs; old names and prefix ranking.
  const r1 = h.search('brack');
  assert.equal(r1.length, 1);
  assert.equal(r1[0].ref, brackRef);
  assert.equal(r1[0].name, 'Brackish');
  assert.deepEqual(r1[0].past.map((n) => n.name), ['saltmarsh']);
  assert.deepEqual(r1[0].tags, []);
  for (const gone of ['watch', 'note', 'hasNote']) assert.ok(!(gone in r1[0]), `search results still have "${gone}"`);
  assert.equal(h.search('salt')[0].ref, brackRef);
  assert.equal(h.search('salt')[0].hit, 'past');
  assert.equal(h.search('brackish#ti')[0].ref, brackRef);
  assert.equal(h.search('#hex')[0].ref, tessRef);
  assert.equal(h.search('brackish#zz').length, 0);
  // "t": Tessellate starts with it; ovenmitt and Brackish#tide only contain it (and were met more recently).
  assert.deepEqual(h.search('t').map((r) => r.name), ['Tessellate', 'Brackish', 'ovenmitt']);
  noAccountIds(h.search('a'), 'search');
  ok('search returns refs and display data only, finds old names and ranks prefix matches');

  // Tags persist, by ref. Notes and the watchlist no longer exist.
  assert.equal(h.setTags(brackRef, ['Good teammate', 'good teammate', '  Entry  ', '', 'x'.repeat(40)]), true);
  assert.equal(h.setTags('missing', ['x']), false);
  for (const gone of ['setNote', 'setWatch', 'watchlist']) assert.equal(typeof h[gone], 'undefined', `History still has ${gone}()`);
  h.flush();
  h = new History({ file });
  assert.deepEqual(h.profileFor(ID.brack), { ref: brackRef, tags: ['Good teammate', 'Entry', 'x'.repeat(20)] });
  assert.equal(h.profileFor(ID.you), null);
  assert.equal(h.search('entry')[0].ref, brackRef); // tags are searchable
  assert.equal(h.search('entry')[0].hit, 'tag');
  h.setTags(brackRef, []);
  assert.deepEqual(h.profileFor(ID.brack), { ref: brackRef, tags: [] });
  assert.equal(h.search('entry').length, 0);
  h.setTags(brackRef, ['Entry']);
  h.flush();
  ok('tags are saved by ref and survive a restart; there are no notes or watchlist');

  // A file from when Scoutboard had notes and a watchlist: it loads, the player
  // and their tags are kept, and the old fields are gone from memory and, after
  // a save, from the file.
  {
    const oldFile = path.join(dir, 'players-met-old.json');
    const OLD_NOTE = 'typed a lot in all chat';
    fs.writeFileSync(
      oldFile,
      JSON.stringify({
        version: 1,
        players: {
          [ID.brack]: { ref: 'oldref0001', names: [{ name: 'Brackish', tag: 'tide', first: T0 - 9 * DAY, last: T0 - 2 * DAY }], meetings: [{ at: T0 - 2 * DAY, map: 'Bind', side: 'ally' }], matches: [M(4)], note: OLD_NOTE, tags: ['Entry'], watch: true, watchAt: T0 - DAY },
          [ID.tess]: { ref: 'oldref0002', names: [{ name: 'Tessellate', tag: 'hex', first: T0 - 5 * DAY, last: T0 - 5 * DAY }], meetings: [{ at: T0 - 5 * DAY, map: 'Lotus', side: 'enemy' }], matches: [M(3)], watch: true, watchAt: T0 - DAY },
          [ID.oven]: { ref: 'oldref0003', names: [{ name: 'ovenmitt', tag: 'NA1', first: T0 - 10 * DAY, last: T0 - 10 * DAY }], meetings: [{ at: T0 - 10 * DAY, map: 'Ascent', side: 'ally' }], matches: [M(2)], note: OLD_NOTE },
        },
      })
    );
    const old = new History({ file: oldFile });
    assert.equal(old.count, 3);
    assert.equal(old.refFor(ID.brack), 'oldref0001'); // refs are kept, so open profiles still work
    assert.deepEqual(old.profileFor(ID.brack), { ref: 'oldref0001', tags: ['Entry'] });
    assert.deepEqual(old.profileFor(ID.tess), { ref: 'oldref0002', tags: [] });
    const od = old.details('oldref0001');
    assert.equal(od.name, 'Brackish');
    assert.equal(od.met, 1);
    for (const gone of ['note', 'watch', 'watchAt', 'hasNote']) {
      assert.ok(!(gone in od), `details still have "${gone}"`);
      for (const r of old.search('e')) assert.ok(!(gone in r), `search results still have "${gone}"`);
    }
    assert.ok(!JSON.stringify([old.search('e'), od, old.details('oldref0003')]).includes(OLD_NOTE), 'an old note is still shown');
    assert.equal(old.search('typed').length, 0); // notes were never searchable, and still aren't
    old.flush();
    const text = fs.readFileSync(oldFile, 'utf8');
    const saved = JSON.parse(text);
    assert.equal(saved.version, 1);
    assert.deepEqual(Object.keys(saved.players).sort(), [ID.brack, ID.oven, ID.tess].sort());
    for (const rec of Object.values(saved.players)) for (const gone of ['note', 'watch', 'watchAt']) assert.ok(!(gone in rec), `the saved file still has "${gone}"`);
    assert.ok(!text.includes(OLD_NOTE), 'the old note text is still in the saved file');
    assert.deepEqual(saved.players[ID.brack].tags, ['Entry']);
    assert.deepEqual(saved.players[ID.brack].matches, [M(4)]);
    // and it still loads the same way afterwards
    const reread = new History({ file: oldFile });
    assert.equal(reread.refFor(ID.tess), 'oldref0002');
    assert.deepEqual(reread.profileFor(ID.brack), { ref: 'oldref0001', tags: ['Entry'] });
    reread.flush();
  }
  ok('a file with old notes and watchlist stars loads, and they are gone after saving');

  // Details: shared matches line up with meetings, newest first.
  const d = h.details(brackRef);
  assert.deepEqual(d.shared, [
    { id: M(4), at: T0 - 2 * DAY, map: 'Bind', side: 'ally' },
    { id: M(3), at: T0 - 5 * DAY, map: 'Lotus', side: 'enemy' },
  ]);
  assert.equal(d.met, 2);
  assert.equal(d.ally, 1);
  assert.equal(d.enemy, 1);
  assert.equal(d.firstAt, T0 - 5 * DAY);
  assert.deepEqual(d.names.map((n) => n.name), ['Brackish', 'saltmarsh']);
  assert.deepEqual(d.tags, ['Entry']);
  assert.deepEqual(Object.keys(d).sort(), ['ally', 'enemy', 'firstAt', 'lastAt', 'met', 'name', 'names', 'past', 'ref', 'shared', 'tag', 'tags']);
  noAccountIds(d, 'details');
  ok('profile details list the matches you shared, newest first');

  // Hidden players are never recorded, so can't be searched, tagged or profiled.
  // (The service leaves them out of recordMatch; a record without a name is skipped too.)
  h.recordMatch(M(5), 'Haven', [{ id: ID.hidden, name: '', tag: '', side: 'enemy' }], T0 - DAY);
  assert.equal(h.refFor(ID.hidden), null);
  assert.equal(h.profileFor(ID.hidden), null);
  assert.equal(h.search('Haven').length, 0);
  for (const q of ['', ' ', 'a', 'e', '#']) noAccountIds(h.search(q), 'search ' + q);
  assert.ok(!Object.keys(h.players).includes(ID.hidden));
  ok('players with hidden names never get a record, ref or profile');

  // Profiles without the game: history data only, live false, no Riot calls beyond connect.
  const off = fakeService({ connected: false });
  const p0 = new Profiles({ client: off.service.client, history: h, service: off.service });
  const prof0 = await p0.profile(brackRef);
  assert.equal(prof0.live, false);
  assert.equal(prof0.rank, null);
  assert.equal(prof0.stats, null);
  assert.equal(prof0.name, 'Brackish');
  assert.deepEqual(prof0.tags, ['Entry']);
  for (const gone of ['note', 'watch']) assert.ok(!(gone in prof0), `profiles still have "${gone}"`);
  assert.deepEqual(off.calls, ['connect']);
  assert.equal(off.wanted.length, 0);
  assert.equal(await p0.profile('missing'), null);
  assert.equal(await p0.profile(ID.brack), null); // an account ID is not a ref
  noAccountIds(prof0, 'offline profile');
  ok('a profile without VALORANT running has history only and says so (live: false)');

  // Profiles with the game: rank from MMR, stats from the shared loader.
  const on = fakeService({ connected: true });
  const p1 = new Profiles({ client: on.service.client, history: h, service: on.service });
  const prof1 = await p1.profile(brackRef);
  assert.equal(prof1.live, true);
  assert.deepEqual(prof1.rank, { tier: 15, rr: 42, peak: 17, games: 20, wins: 12 });
  assert.equal(prof1.stats.status, 'ready');
  assert.equal(prof1.stats.games, 10);
  assert.equal(prof1.stats.recent[0].id, M(9));
  assert.equal(prof1.stats.recent[0].puuid, undefined);
  assert.deepEqual(on.wanted, [ID.brack]);
  assert.ok(on.calls.includes(`pd mmr/v1/players/${ID.brack}`));
  noAccountIds(prof1, 'live profile');
  // rank is cached for a short while
  const before = on.calls.length;
  await p1.profile(brackRef);
  assert.equal(on.calls.filter((c) => c.startsWith('pd mmr')).length, 1, 'rank fetched again too soon');
  assert.ok(on.calls.length > before);
  // a player whose stats are still loading
  const prof2 = await p1.profile(tessRef);
  assert.deepEqual(prof2.stats, { status: 'queued' });
  assert.equal(prof2.rank, null); // MMR read failed: no rank, no error
  ok('a profile with VALORANT running adds rank and last-10 stats, with no account IDs');

  // Profiles.search: nothing for an empty box (the page shows recent searches), results otherwise.
  for (const empty of ['', '   ', null, undefined]) assert.deepEqual(p1.search(empty), { results: [], total: 3 });
  const s1 = p1.search('e');
  assert.ok(s1.results.length >= 2);
  assert.equal(s1.total, 3);
  assert.deepEqual(Object.keys(s1).sort(), ['results', 'total']);
  for (const r of s1.results) assert.deepEqual(Object.keys(r).sort(), ['ally', 'enemy', 'firstSeen', 'hit', 'lastAt', 'met', 'name', 'past', 'recent', 'ref', 'tag', 'tags']);
  noAccountIds(s1, 'Profiles.search');
  assert.equal(p1.setTags(tessRef, ['Toxic']), true);
  assert.equal(p1.setTags('missing', ['Toxic']), false);
  for (const gone of ['setNote', 'setWatch']) assert.equal(typeof p1[gone], 'undefined', `Profiles still has ${gone}()`);
  assert.deepEqual(h.profileFor(ID.tess), { ref: tessRef, tags: ['Toxic'] });
  assert.deepEqual(new Profiles({ history: null }).search('e'), { results: [], total: 0 });
  ok('Profiles.search gives nothing for an empty box and passes tag edits through');

  // clear() forgets everything, refs included.
  h.clear();
  assert.equal(h.idForRef(brackRef), null);
  assert.equal(await p1.profile(brackRef), null);
  ok('forgetting players forgets their refs and tags too');

  // Sample-data module has the same shapes.
  const demo = require('./fixtures/sample-search');
  const empty = demo.search('');
  assert.deepEqual(empty.results, []);
  assert.ok(empty.total >= 10);
  const ds = demo.search('brack');
  assert.equal(ds.results[0].name, 'Brackish');
  assert.deepEqual(Object.keys(ds).sort(), ['results', 'total']);
  for (const r of demo.search('e').results) assert.deepEqual(Object.keys(r).sort(), ['ally', 'enemy', 'firstSeen', 'hit', 'lastAt', 'met', 'name', 'past', 'recent', 'ref', 'tag', 'tags']);
  const dp = demo.profile(ds.results[0].ref);
  assert.ok(dp && dp.live && dp.rank && dp.stats && dp.shared.length);
  for (const gone of ['note', 'watch']) assert.ok(!(gone in dp), `sample profiles still have "${gone}"`);
  for (const m of dp.shared) assert.match(m.id, /^demo-\d+$/);
  assert.equal(demo.profile('nope'), null);
  assert.equal(demo.setTags(dp.ref, ['A', 'a', 'B']), true);
  assert.deepEqual(demo.profile(dp.ref).tags, ['A', 'B']);
  assert.ok(demo.search('salt').results.some((r) => r.name === 'Brackish'));
  assert.deepEqual(Object.keys(demo).sort(), ['profile', 'search', 'setTags']);
  ok('sample-data profiles have the same shapes');

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${passed} passed`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
