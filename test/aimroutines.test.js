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

test('data: 16 players, every code a KovaaK\'s share code, every country has a badge', () => {
  assert.equal(D.ROUTINES.length, 16);
  for (const r of D.ROUTINES) {
    assert.ok(r.player && typeof r.player === 'string');
    assert.ok(Array.isArray(r.kovaaks) && r.kovaaks.length >= 1, r.player);
    for (const c of L.codesOf(r)) assert.ok(L.isKovaaksCode(c.code), `${r.player}: ${c.code}`);
    assert.ok(D.COUNTRY_CODES[r.country], r.country);
  }
  const sato = D.ROUTINES.find((r) => r.player === 'Sato');
  assert.equal(sato.kovaaks.length, 17);
  assert.equal(new Set(D.ROUTINES.map((r) => r.player.toLowerCase())).size, 16, 'no player twice');
});

test('data: nothing in the shipped data says where it came from', () => {
  const text = JSON.stringify(D);
  assert.ok(!/continium|http|unconfirmed|reported/i.test(text));
});

test('search: player, team, country and code; accents and case ignored; every word must match', () => {
  const by = (q) => L.filterRoutines(D.ROUTINES, { q }).map((r) => r.player);
  assert.deepEqual(by('sato'), ['Sato']);
  assert.deepEqual(by('leviatan'), ['lukxo']);
  assert.deepEqual(by('sentinels').sort(), ['Keiko', 'Oxy']);
  assert.deepEqual(by('ChestnutBomb'), ['Oxy']);
  assert.deepEqual(by('turkiye gentle'), ['Alfajer']);
  assert.equal(by('').length, 16);
  assert.deepEqual(by('nobody-like-this'), []);
});

test('filters: team and country, sorted by name', () => {
  const f = L.filterRoutines(D.ROUTINES, { team: 'BBL Esports' }).map((r) => r.player);
  assert.deepEqual(f, ['ComeBack', 'Loita']);
  const br = L.filterRoutines(D.ROUTINES, { country: 'Brazil' }).map((r) => r.player);
  assert.deepEqual(br, ['lukxo', 'Sato']);
  assert.deepEqual(L.filterRoutines(D.ROUTINES, { country: 'Brazil', team: 'G2 Esports' }).map((r) => r.player), ['Sato']);
  assert.deepEqual(L.filterRoutines(null, { q: 'x' }), []);
});

test('teams list: named teams A to Z, none empty, no free agents', () => {
  const t = L.teamsOf(D.ROUTINES);
  assert.ok(!t.includes('Free agent'));
  assert.ok(!t.includes(''));
  assert.equal(new Set(t).size, t.length);
  assert.equal(t[0], '100 Thieves');
});

test('countries list counts players', () => {
  const c = L.countriesOf(D.ROUTINES);
  assert.equal(c.reduce((n, x) => n + x.count, 0), 16);
  assert.equal(c.find((x) => x.name === 'Türkiye').count, 3);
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

test('only tier-1 pros (2026 VCT partner / international-league teams) plus a big aim creator', () => {
  const TIER1 = ['100 Thieves', 'All Gamers', 'BBL Esports', 'ENVY', 'FNATIC', 'G2 Esports', 'Gen.G', 'Gentle Mates', 'Karmine Corp', 'LEVIATÁN', 'NRG', 'Paper Rex', 'Sentinels', 'Team Vitality'];
  for (const r of D.ROUTINES) {
    assert.ok(TIER1.includes(r.team), `${r.player}: ${r.team}`);
    assert.notEqual(r.team, 'Free agent');
  }
  const names = D.ROUTINES.map((r) => r.player.toLowerCase());
  for (const gone of ['a1d', 'axeddy', 'b0nasera', 'mel', 'curry', 'pa1ka', 'xeus', 'purp0', 'sylvan', 'zerona']) assert.ok(!names.includes(gone), gone + ' is gone');
});

if (failed) process.exit(1);
