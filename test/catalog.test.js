'use strict';
// Standalone checks for the public game catalogue (maps and agents).
//   node test/catalog.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cat = require('../src/riot/catalog');
const { Catalog, slim, slimMap, slimAgent, toMinimap, transformOf, calloutName, sitesOf, recheck, builtinRaw } = cat;
const MAPS = require('./fixtures/catalog-maps');
const AGENTS = require('./fixtures/catalog-agents');

let failed = false;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);

const DAY = 24 * 60 * 60 * 1000;
const T0 = 1_800_000_000_000;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sb-catalog-'));

/** A fake fetch: answers from a table, counts calls, can be switched off ("offline"). */
function fakeFetch(table) {
  const f = async (url) => {
    f.calls.push(url);
    if (f.offline) throw new Error('getaddrinfo ENOTFOUND');
    const key = Object.keys(table).find((k) => url.endsWith(k));
    if (!key) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(table[key])) };
  };
  f.calls = [];
  f.offline = false;
  return f;
}
const TABLE = { '/v1/maps': MAPS, '/v1/agents?isPlayableCharacter=true': AGENTS };

test('toMinimap: the plan formula, axes swapped', () => {
  const t = { xMultiplier: 7e-5, yMultiplier: -7e-5, xScalarToAdd: 0.813895, yScalarToAdd: 0.573242 };
  // Ascent "A Tree" as valorant-api.com lists it: x 3980.9062, y -5938.758
  const p = toMinimap(t, { x: 3980.9062, y: -5938.758 });
  assert.ok(Math.abs(p.u - (-5938.758 * 7e-5 + 0.813895)) < 1e-12);
  assert.ok(Math.abs(p.v - (3980.9062 * -7e-5 + 0.573242)) < 1e-12);
  assert.ok(p.u > 0 && p.u < 1 && p.v > 0 && p.v < 1);
  // a slim map carries its transform and works the same
  assert.deepEqual(toMinimap({ transform: t }, { x: 3980.9062, y: -5938.758 }), p);
  assert.equal(toMinimap(t, null), null);
  assert.equal(toMinimap(t, { x: 'a', y: 1 }), null);
  assert.equal(toMinimap({ xMultiplier: 0, yMultiplier: 0, xScalarToAdd: 0, yScalarToAdd: 0 }, { x: 1, y: 1 }), null);
  assert.equal(transformOf(null), null);
});

test('calloutName and sitesOf', () => {
  assert.equal(calloutName('Main', 'A'), 'A Main');
  assert.equal(calloutName('Spawn', 'Attacker Side'), 'Attacker Spawn');
  assert.equal(calloutName('Courtyard', 'Mid'), 'Mid Courtyard');
  assert.equal(calloutName('Mid Top', 'Mid'), 'Mid Top');
  assert.equal(calloutName('', 'B'), 'B');
  assert.equal(sitesOf('A/B/C Sites'), 'A/B/C');
  assert.equal(sitesOf('A/B Sites'), 'A/B');
  assert.equal(sitesOf(null), null);
  assert.equal(sitesOf('Team Deathmatch'), null);
});

test('slim maps: standard maps first, callouts on the minimap, no transform = other', () => {
  const maps = slim('maps', MAPS);
  assert.equal(maps.length, 4);
  assert.deepEqual(maps.map((m) => m.name), ['Ascent', 'Bind', 'Haven', 'The Range']);
  const ascent = maps[0];
  assert.equal(ascent.kind, 'standard');
  assert.equal(ascent.sites, 'A/B');
  assert.equal(ascent.url, '/Game/Maps/Ascent/Ascent');
  assert.equal(ascent.image, null);
  assert.equal(ascent.callouts.length, 12);
  const tree = ascent.callouts.find((c) => c.name === 'A Tree');
  assert.ok(Math.abs(tree.u - 0.42) < 1e-3 && Math.abs(tree.v - 0.24) < 1e-3, 'fixture callout lands where it was placed');
  assert.ok(ascent.callouts.some((c) => c.name === 'Defender Spawn'));
  const range = maps[3];
  assert.equal(range.kind, 'other');
  assert.equal(range.transform, null);
  assert.deepEqual(range.callouts, []);
  assert.equal(maps[2].sites, 'A/B/C');
});

test('slim map: pictures only from media.valorant-api.com; bad entries dropped', () => {
  const m = slimMap({ uuid: '7EAECC1B-4337-BBF6-6AB9-04B8F06B3319', displayName: 'Ascent', displayIcon: 'https://evil.example/x.png', listViewIcon: 'https://media.valorant-api.com/maps/x/listviewicon.png' });
  assert.equal(m.id, '7eaecc1b-4337-bbf6-6ab9-04b8f06b3319');
  assert.equal(m.image, null);
  assert.equal(m.thumb, 'https://media.valorant-api.com/maps/x/listviewicon.png');
  assert.equal(slimMap({ uuid: 'nope', displayName: 'X' }), null);
  assert.equal(slimMap({ uuid: '7eaecc1b-4337-bbf6-6ab9-04b8f06b3319' }), null);
  assert.equal(slimMap(null), null);
  assert.equal(slimMap({ uuid: '7eaecc1b-4337-bbf6-6ab9-04b8f06b3319', displayName: 'A', displayIcon: 'https://media.valorant-api.com/a"onerror=x.png' }).image, null);
  // callouts far outside the picture are dropped; a name is control-character free
  const t = { xMultiplier: 1e-4, yMultiplier: -1e-4, xScalarToAdd: 0.5, yScalarToAdd: 0.5 };
  const m2 = slimMap(Object.assign({ uuid: '2c9d57ec-4431-9c5e-2939-8f9ef6dd5cba', displayName: 'Bind\u0007', tacticalDescription: 'A/B Sites', callouts: [{ regionName: 'Far', superRegionName: 'A', location: { x: 0, y: 99999 } }, { regionName: 'Ok', superRegionName: 'B', location: { x: 0, y: 0 } }, null] }, t));
  assert.equal(m2.name, 'Bind');
  assert.deepEqual(m2.callouts, [{ name: 'B Ok', area: 'B', u: 0.5, v: 0.5 }]);
});

test('slim agents: sorted, role, four abilities in C Q E X order, passive dropped', () => {
  const agents = slim('agents', AGENTS);
  assert.equal(agents.length, 12);
  assert.deepEqual(agents.slice(0, 3).map((a) => a.name), ['Brimstone', 'Cypher', 'Fade']);
  const jett = agents.find((a) => a.name === 'Jett');
  assert.equal(jett.id, 'add6443a-41bd-e414-f6ad-e58d267f4e95');
  assert.equal(jett.role, 'Duelist');
  assert.deepEqual(jett.abilities.map((a) => a.key + ' ' + a.name), ['C Cloudburst', 'Q Updraft', 'E Tailwind', 'X Blade Storm']);
  assert.equal(jett.color, '#9fd2ea');
  assert.equal(jett.icon, null);
  assert.equal(slimAgent({ uuid: 'add6443a-41bd-e414-f6ad-e58d267f4e95', displayName: 'Jett', isPlayableCharacter: false }), null);
  const withIcons = slimAgent({
    uuid: 'add6443a-41bd-e414-f6ad-e58d267f4e95',
    displayName: 'Jett',
    displayIcon: 'https://media.valorant-api.com/agents/add6443a-41bd-e414-f6ad-e58d267f4e95/displayicon.png',
    displayIconSmall: 'https://media.valorant-api.com/agents/add6443a-41bd-e414-f6ad-e58d267f4e95/displayiconsmall.png',
    role: { displayName: 'Duelist' },
    abilities: [{ slot: 'Ability1', displayName: 'Updraft', displayIcon: 'http://media.valorant-api.com/x.png' }],
  });
  assert.equal(withIcons.icon, 'https://media.valorant-api.com/agents/add6443a-41bd-e414-f6ad-e58d267f4e95/displayiconsmall.png');
  assert.equal(withIcons.abilities[0].icon, null, 'plain http is refused');
  assert.equal(slim('agents', null), null);
  assert.equal(slim('nope', []), null);
});

test('built-in lists: every standard map and agent, usable without the network', () => {
  const maps = slim('maps', builtinRaw('maps'));
  const agents = slim('agents', builtinRaw('agents'));
  assert.ok(maps.length >= 13 && maps.every((m) => m.kind === 'standard' && m.transform));
  assert.ok(agents.length >= 30 && agents.every((a) => a.abilities.length === 4 && a.role));
  assert.ok(new Set(agents.map((a) => a.id)).size === agents.length);
  assert.ok(agents.every((a) => a.icon && a.icon.startsWith('https://media.valorant-api.com/agents/')));
});

test('recheck: a cache file can hold anything; only clean items come back', () => {
  const maps = slim('maps', MAPS);
  assert.deepEqual(recheck('maps', JSON.parse(JSON.stringify(maps))), maps);
  const agents = slim('agents', AGENTS);
  assert.deepEqual(recheck('agents', JSON.parse(JSON.stringify(agents))), agents);
  assert.equal(recheck('maps', 'x'), null);
  const bad = recheck('maps', [{ id: '7eaecc1b-4337-bbf6-6ab9-04b8f06b3319', name: 'A', image: 'javascript:1', callouts: [{ name: '<b>', u: 'x', v: 1 }, { name: 'Ok', u: 0.1, v: 0.2 }] }]);
  assert.equal(bad[0].image, null);
  assert.deepEqual(bad[0].callouts, [{ name: 'Ok', area: null, u: 0.1, v: 0.2 }]);
});

test('Catalog: downloads, caches to disk, serves fresh copies without the network', async () => {
  const dir = tmp();
  const clock = { t: T0 };
  const f = fakeFetch(TABLE);
  const c = new Catalog({ dir, fetch: f, now: () => clock.t });
  const r = await c.get('maps');
  assert.equal(r.ok, true);
  assert.equal(r.source, 'network');
  assert.equal(r.stale, false);
  assert.equal(r.items.length, 4);
  assert.ok(fs.existsSync(path.join(dir, 'catalog-maps.json')));
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.tmp')), [], 'no temp files left');
  await c.get('maps');
  assert.equal(f.calls.length, 1, 'memory copy reused');
  // a new run (new Catalog) reads the disk copy without downloading
  const c2 = new Catalog({ dir, fetch: f, now: () => clock.t + 1000 });
  const r2 = await c2.get('maps');
  assert.equal(r2.source, 'cache');
  assert.equal(r2.stale, false);
  assert.deepEqual(r2.items, r.items);
  assert.equal(f.calls.length, 1);
  const a = await c2.get('agents');
  assert.equal(a.items.length, 12);
  assert.equal(f.calls.length, 2);
  assert.deepEqual(await c.get('skins'), { ok: false, code: 'BAD_KIND', message: 'Unknown catalogue.' });
});

test('Catalog: older than a day → stale copy at once, quiet refresh; offline keeps the stale copy', async () => {
  const dir = tmp();
  const clock = { t: T0 };
  const f = fakeFetch(TABLE);
  await new Catalog({ dir, fetch: f, now: () => clock.t }).get('agents');
  clock.t += DAY + 1;
  f.offline = true;
  const c = new Catalog({ dir, fetch: f, now: () => clock.t });
  const r = await c.get('agents');
  assert.equal(r.source, 'cache');
  assert.equal(r.stale, true);
  assert.equal(r.items.length, 12);
  await new Promise((res) => setTimeout(res, 5));
  assert.equal(f.calls.length, 2, 'one quiet refresh was tried');
  // online again: the next quiet refresh replaces the copy
  f.offline = false;
  clock.t += 2 * 60 * 1000;
  await c.get('agents');
  await new Promise((res) => setTimeout(res, 5));
  const again = await c.get('agents');
  assert.equal(again.source, 'network');
  assert.equal(again.stale, false);
});

test('Catalog: no network and no copy → built-in list, retried at most once a minute', async () => {
  const clock = { t: T0 };
  const f = fakeFetch(TABLE);
  f.offline = true;
  const c = new Catalog({ dir: tmp(), fetch: f, now: () => clock.t });
  const r = await c.get('maps');
  assert.equal(r.ok, true);
  assert.equal(r.source, 'builtin');
  assert.equal(r.stale, true);
  assert.ok(r.items.some((m) => m.name === 'Ascent' && m.transform));
  await c.get('maps');
  assert.equal(f.calls.length, 1, 'no second try within a minute');
  clock.t += 61 * 1000;
  f.offline = false;
  const r2 = await c.get('maps');
  assert.equal(r2.source, 'network');
  assert.equal(f.calls.length, 2);
});

test('Catalog: broken answers and broken cache files are ignored', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'catalog-maps.json'), '{not json');
  fs.writeFileSync(path.join(dir, 'catalog-agents.json'), JSON.stringify({ v: 1, kind: 'agents', at: T0, items: [{ id: 'x' }] }));
  const f = fakeFetch({ '/v1/maps': { status: 500 }, '/v1/agents?isPlayableCharacter=true': { data: [] } });
  const c = new Catalog({ dir, fetch: f, now: () => T0 });
  assert.equal((await c.get('maps')).source, 'builtin');
  assert.equal((await c.get('agents')).source, 'builtin');
  // concurrent calls share one download
  const f2 = fakeFetch(TABLE);
  const c2 = new Catalog({ dir: tmp(), fetch: f2, now: () => T0 });
  const [x, y] = await Promise.all([c2.get('maps'), c2.get('maps')]);
  assert.equal(f2.calls.length, 1);
  assert.deepEqual(x.items, y.items);
});

test('Catalog: fixtures (test runs) never touch the network', async () => {
  const f = fakeFetch(TABLE);
  const c = new Catalog({ fetch: f, fixtures: { maps: MAPS, agents: AGENTS } });
  const m = await c.get('maps');
  assert.equal(m.source, 'fixtures');
  assert.equal(m.items.length, 4);
  assert.equal((await c.get('agents')).items.length, 12);
  assert.equal(f.calls.length, 0);
});

(async () => {
  for (const [name, fn] of queue) {
    try {
      await fn();
      console.log('ok', name);
    } catch (err) {
      failed = true;
      console.error('FAILED', name);
      console.error(err);
    }
  }
  if (failed) process.exit(1);
  console.log('catalog: all passed');
})();
