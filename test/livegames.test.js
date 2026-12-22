'use strict';
// The games on Live match: when they show, and which one is picked (src/ui/livegames.js).
//   node test/livegames.test.js
const assert = require('node:assert/strict');
const L = require('../src/ui/livegames');
const core = require('../src/ui/minigames-core');
const fs = require('node:fs');
const path = require('node:path');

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
const D = L.DEFAULTS;

test('settings: odd ones fall back; what an older version stored still counts', () => {
  assert.deepEqual(L.cleanPrefs(null), D);
  assert.deepEqual(L.cleanPrefs('not json'), D);
  assert.deepEqual(L.cleanPrefs('{"show":false,"keepInAgentSelect":true,"inMatch":true,"game":"snake"}'), Object.assign({}, D, { show: false }));
  assert.deepEqual(L.cleanPrefs('{"v":2,"hidden":true,"game":"flicks"}'), Object.assign({}, D, { hidden: true }));
});

test('every icon has a game, a name and a picture behind it', () => {
  const ui = path.join(__dirname, '..', 'src', 'ui');
  const app = fs.readFileSync(path.join(ui, 'app.js'), 'utf8');
  const made = ['minigames.js', 'mobilegames.js'].map((f) => fs.readFileSync(path.join(ui, f), 'utf8')).join('\n');
  assert.deepEqual([...L.GAMES], core.GAME_IDS);
  for (const id of L.GAMES) {
    assert.ok(fs.existsSync(path.join(ui, 'games', `icon_${id}.webp`)), id + ' has an icon');
    assert.ok(app.includes(`${id}: ['lg.${id}'`), id + ' has a name');
    assert.ok(made.includes(`arcade(h, '${id}'`), id + ' is a game');
  }
});

test('lobby and queue: on the page, ready; Hide keeps it away until Show', () => {
  for (const phase of ['menus', 'away']) {
    let s = L.step(null, { phase }, D);
    assert.equal(s.open, true);
    s = L.step(s, { phase }, s.prefs, 'hide');
    assert.equal(s.open, false);
    assert.equal(s.prefs.hidden, true);
    s = L.step(s, { phase }, s.prefs);
    assert.equal(s.open, false, 'stays hidden');
    s = L.step(s, { phase }, s.prefs, 'show');
    assert.equal(s.open, true);
    assert.equal(s.prefs.hidden, false);
  }
});

test('agent select and the match come first: one line there, unless you open it', () => {
  let s = L.step(null, { phase: 'menus' }, D);
  s = L.step(s, { phase: 'pregame' }, D);
  assert.equal(s.open, false);
  assert.equal(s.paused, false);
  s = L.step(s, { phase: 'ingame' }, D);
  assert.equal(s.open, false);
  s = L.step(s, { phase: 'ingame' }, D, 'show');
  assert.equal(s.open, true);
  s = L.step(s, { phase: 'ingame' }, D);
  assert.equal(s.open, true, 'stays open');
  s = L.step(s, { phase: 'ingame' }, D, 'hide');
  assert.equal(s.open, false);
  assert.equal(s.prefs.hidden, false, 'hiding it in a match says nothing about the lobby');
  s = L.step(s, { phase: 'menus' }, s.prefs);
  assert.equal(s.open, true);
});

test('playing when the match is found: it pauses once and stays', () => {
  let s = L.step(null, { phase: 'menus', running: true }, D);
  s = L.step(s, { phase: 'pregame', running: true }, D);
  assert.deepEqual([s.open, s.paused], [true, true]);
  s = L.step(s, { phase: 'pregame', running: true }, D);
  assert.deepEqual([s.open, s.paused], [true, false], 'you can go on playing');
  s = L.step(s, { phase: 'ingame', running: true }, D);
  assert.deepEqual([s.open, s.paused], [true, false], 'the match loading is no second interruption');
  s = L.step(L.step(s, { phase: 'menus' }, D), { phase: 'pregame' }, D);
  assert.equal(s.open, false, 'the next match starts folded again');
});

test('turned off in Settings: never there', () => {
  const off = Object.assign({}, D, { show: false });
  for (const phase of ['away', 'menus', 'pregame', 'ingame']) assert.equal(L.step(null, { phase, running: true }, off, 'show').open, false);
});

if (failed) {
  console.error('\nlivegames tests FAILED');
  process.exitCode = 1;
} else {
  console.log('\nlivegames tests passed');
}
