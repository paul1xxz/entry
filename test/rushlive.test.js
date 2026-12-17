'use strict';
// Neon Rush on Live match: when it may be open (src/ui/rushlive.js).
//   node test/rushlive.test.js
const assert = require('node:assert/strict');
const L = require('../src/ui/rushlive');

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
const DEF = L.DEFAULTS;
const KEEP = { show: true, keepInAgentSelect: true, openInQueue: false };
const QUEUE = { show: true, keepInAgentSelect: false, openInQueue: true };
const HIDDEN = { show: false, keepInAgentSelect: true, openInQueue: true };

test('defaults: a button that is shown, never opened by itself, closes at agent select', () => {
  assert.deepEqual(L.cleanPrefs(null), { show: true, keepInAgentSelect: false, openInQueue: false });
  assert.deepEqual(L.cleanPrefs('{"show":"yes","keepInAgentSelect":true}'), { show: true, keepInAgentSelect: true, openInQueue: false });
  assert.deepEqual(L.cleanPrefs('not json'), L.cleanPrefs(null));
  let s = L.step(null, { phase: 'menus', queueing: false }, DEF);
  assert.equal(s.open, false, 'nothing opens on its own');
  s = L.step(s, { phase: 'menus', queueing: true }, DEF);
  assert.equal(s.open, false, 'not even when the queue starts');
});

test('allowed: menus and queue yes, agent select only with the setting, a match never', () => {
  assert.equal(L.allowed('menus', DEF), true);
  assert.equal(L.allowed('away', DEF), true, 'game not running: still fine');
  assert.equal(L.allowed('pregame', DEF), false);
  assert.equal(L.allowed('pregame', KEEP), true);
  assert.equal(L.allowed('ingame', DEF), false);
  assert.equal(L.allowed('ingame', KEEP), false);
  assert.equal(L.allowed('menus', HIDDEN), false, 'turned off: no button at all');
});

test('open in the queue, closed automatically when agent select starts (default)', () => {
  let s = L.step(null, { phase: 'menus', queueing: true }, DEF, 'open');
  assert.equal(s.open, true);
  s = L.step(s, { phase: 'menus', queueing: true }, DEF);
  assert.equal(s.open, true, 'stays open while queueing');
  s = L.step(s, { phase: 'pregame' }, DEF);
  assert.equal(s.open, false);
  assert.equal(s.closed, true, 'the run is stopped');
  s = L.step(s, { phase: 'pregame' }, DEF);
  assert.equal(s.closed, false, 'closed only once');
  s = L.step(s, { phase: 'pregame' }, DEF, 'open');
  assert.equal(s.open, false, 'cannot be opened in agent select without the setting');
});

test('Keep open in agent select: stays through agent select, closes when the match loads', () => {
  let s = L.step(null, { phase: 'menus', queueing: true }, KEEP, 'open');
  s = L.step(s, { phase: 'pregame' }, KEEP);
  assert.equal(s.open, true);
  assert.equal(s.closed, false);
  s = L.step(s, { phase: 'ingame' }, KEEP);
  assert.equal(s.open, false);
  assert.equal(s.closed, true);
  s = L.step(s, { phase: 'ingame' }, KEEP, 'open');
  assert.equal(s.open, false, 'never in a match');
  s = L.step(s, { phase: 'menus' }, KEEP);
  assert.equal(s.open, false, 'after the match it waits for you again');
});

test('opt-in: opens once when a queue starts; closing it keeps it closed for that queue', () => {
  let s = L.step(null, { phase: 'menus', queueing: false }, QUEUE);
  assert.equal(s.open, false);
  s = L.step(s, { phase: 'menus', queueing: true }, QUEUE);
  assert.equal(s.open, true);
  s = L.step(s, { phase: 'menus', queueing: true }, QUEUE, 'close');
  assert.equal(s.open, false);
  s = L.step(s, { phase: 'menus', queueing: true }, QUEUE);
  assert.equal(s.open, false, 'stays closed in the same queue');
  s = L.step(s, { phase: 'menus', queueing: false }, QUEUE);
  s = L.step(s, { phase: 'menus', queueing: true }, QUEUE);
  assert.equal(s.open, true, 'a new queue opens it again');
});

test('turning "Show Neon Rush" off closes an open panel', () => {
  let s = L.step(null, { phase: 'menus' }, DEF, 'open');
  s = L.step(s, { phase: 'menus' }, HIDDEN);
  assert.equal(s.open, false);
  assert.equal(s.closed, true);
  assert.equal(L.step(s, { phase: 'menus', queueing: true }, HIDDEN, 'open').open, false);
});

if (failed) {
  console.error('\nrushlive tests FAILED');
  process.exitCode = 1;
} else {
  console.log('\nrushlive tests passed');
}
