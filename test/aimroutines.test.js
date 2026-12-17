'use strict';
// Standalone checks for the Aim routines page's data and search (src/ui/aimroutines*.js).
//   node test/aimroutines.test.js
const assert = require('node:assert/strict');
const L = require('../src/ui/aimroutines');
const D = require('../src/ui/aimroutines-data');

let failed = false;
const test = (name, fn) => {
  try {
    fn();
    console.log('ok', name);
  } catch (err) {
    failed = true;
    console.error('FAILED', name);
    console.error(err);
  }
};

test('data: 56 players, every code a KovaaK\'s share code, every country has a badge', () => {
  assert.equal(D.ROUTINES.length, 56);
  for (const r of D.ROUTINES) {
    assert.ok(r.player && typeof r.player === 'string');
    assert.ok(Array.isArray(r.kovaaks) && r.kovaaks.length >= 1, r.player);
    for (const c of L.codesOf(r)) assert.ok(L.isKovaaksCode(c.code), `${r.player}: ${c.code}`);
    assert.ok(D.COUNTRY_CODES[r.country], r.country);
  }
  const sato = D.ROUTINES.find((r) => r.player === 'Sato');
  assert.equal(sato.kovaaks.length, 17);
  assert.equal(new Set(D.ROUTINES.map((r) => r.player.toLowerCase())).size, 56, 'no player twice');
});

test('data: nothing in the shipped data says where it came from', () => {
  const text = JSON.stringify(D);
  assert.ok(!/continium|http|unconfirmed|reported/i.test(text));
});

test('search: player, team, country and code; accents and case ignored; every word must match', () => {
  const by = (q) => L.filterRoutines(D.ROUTINES, { q }).map((r) => r.player);
  assert.deepEqual(by('sato'), ['Sato']);
  assert.deepEqual(by('leviatan'), ['Sato']);
  assert.deepEqual(by('paper rex').sort(), ['Jingg', 'something']);
  assert.deepEqual(by('ChestnutBomb'), ['axeddy', 'd3mur', 'Oxy']);
  assert.deepEqual(by('turkiye fnatic'), ['Alfajer']);
  assert.equal(by('').length, 56);
  assert.deepEqual(by('nobody-like-this'), []);
});

test('filters: team and country, sorted by name', () => {
  const f = L.filterRoutines(D.ROUTINES, { team: 'FNATIC' }).map((r) => r.player);
  assert.deepEqual(f, ['Alfajer', 'kaajak']);
  const br = L.filterRoutines(D.ROUTINES, { country: 'Brazil' }).map((r) => r.player);
  assert.deepEqual(br, ['axeddy', 'Jway', 'lukxo', 'Sato']);
  assert.deepEqual(L.filterRoutines(D.ROUTINES, { country: 'Brazil', team: 'LOUD' }).map((r) => r.player), ['lukxo']);
  assert.deepEqual(L.filterRoutines(null, { q: 'x' }), []);
});

test('teams list: named teams A to Z, Free agent last, none empty', () => {
  const t = L.teamsOf(D.ROUTINES);
  assert.equal(t[t.length - 1], 'Free agent');
  assert.ok(!t.includes(''));
  assert.equal(new Set(t).size, t.length);
  assert.equal(t[0], '100 Thieves');
});

test('countries list counts players', () => {
  const c = L.countriesOf(D.ROUTINES);
  assert.equal(c.reduce((n, x) => n + x.count, 0), 56);
  assert.equal(c.find((x) => x.name === 'Türkiye').count, 12);
});

test('tags and codes', () => {
  assert.equal(L.tagLabel('warmup'), 'Warm-up');
  assert.equal(L.tagLabel('flick'), 'Flick');
  assert.equal(L.tagLabel('2025'), '2025');
  assert.equal(L.tagLabel(''), null);
  assert.ok(L.isKovaaksCode('KovaaKsBottingCornflowerStart'));
  assert.ok(!L.isKovaaksCode('hello'));
  assert.ok(!L.isKovaaksCode('KovaaKs bad code'));
  assert.equal(L.codeCount([{ kovaaks: [{ code: 'a' }], aimlab: [{ code: 'b' }] }]), 2);
});

if (failed) process.exit(1);
