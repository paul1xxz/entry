'use strict';
// Live match games (Neon Rush and the single-player games): when the panel may be open (src/ui/rushlive.js).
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
// the old behaviour: games never in a match
const NOMATCH = { show: true, keepInAgentSelect: false, openInQueue: false, inMatch: false };
const KEEP_NOMATCH = { show: true, keepInAgentSelect: true, openInQueue: false, inMatch: false };
const QUEUE = { show: true, keepInAgentSelect: false, openInQueue: true };
const HIDDEN = { show: false, keepInAgentSelect: true, openInQueue: true };

test('defaults: a button that is shown, never opened by itself, closes at agent select', () => {
  assert.deepEqual(L.cleanPrefs(null), { show: true, keepInAgentSelect: false, openInQueue: false, inMatch: true, game: 'snake' });
  assert.deepEqual(L.cleanPrefs('{"show":"yes","keepInAgentSelect":true}'), { show: true, keepInAgentSelect: true, openInQueue: false, inMatch: true, game: 'snake' });
  assert.equal(L.cleanPrefs('{"inMatch":"no"}').inMatch, true, 'Play games during a match is on by default');
  assert.equal(L.cleanPrefs('{"inMatch":false}').inMatch, false);
  assert.deepEqual(L.cleanPrefs('not json'), L.cleanPrefs(null));
  let s = L.step(null, { phase: 'menus', queueing: false }, DEF);
  assert.equal(s.open, false, 'nothing opens on its own');
  s = L.step(s, { phase: 'menus', queueing: true }, DEF);
  assert.equal(s.open, false, 'not even when the queue starts');
});

test('allowed: menus and queue yes, agent select only with the setting, a match unless turned off', () => {
  assert.equal(L.allowed('menus', DEF), true);
  assert.equal(L.allowed('away', DEF), true, 'game not running: still fine');
  assert.equal(L.allowed('pregame', DEF), false);
  assert.equal(L.allowed('pregame', KEEP), true);
  assert.equal(L.allowed('ingame', DEF), true, 'Play games during a match is on by default');
  assert.equal(L.allowed('ingame', KEEP), true);
  assert.equal(L.allowed('ingame', NOMATCH), false);
  assert.equal(L.allowed('ingame', KEEP_NOMATCH), false);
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

test('Keep open in agent select + Play during a match (default): stays open from the queue into the match', () => {
  let s = L.step(null, { phase: 'menus', queueing: true }, KEEP, 'open');
  s = L.step(s, { phase: 'pregame' }, KEEP);
  assert.equal(s.open, true);
  assert.equal(s.closed, false);
  s = L.step(s, { phase: 'ingame' }, KEEP);
  assert.equal(s.open, true, 'nothing closes when the match loads');
  assert.equal(s.closed, false, 'the run goes on');
  s = L.step(s, { phase: 'ingame' }, KEEP);
  assert.equal(s.open, true, 'still open later in the match');
  s = L.step(s, { phase: 'menus' }, KEEP);
  assert.equal(s.open, true, 'and after the match');
});

test('Play during a match: open a game in the match, it stays; Close closes it', () => {
  let s = L.step(null, { phase: 'ingame' }, DEF);
  assert.equal(s.open, false, 'nothing opens by itself in a match');
  s = L.step(s, { phase: 'ingame' }, DEF, 'open');
  assert.equal(s.open, true, 'opened from the buttons in the match');
  s = L.step(s, { phase: 'ingame' }, DEF);
  assert.equal(s.open, true, 'stays open');
  s = L.step(s, { phase: 'ingame' }, DEF, 'close');
  assert.equal(s.open, false);
  assert.equal(s.closed, true);
  s = L.step(s, { phase: 'ingame' }, DEF, 'open');
  assert.equal(s.open, true, 'reopened in the match');
});

test('Play during a match off: the old behaviour (closes when the match loads, cannot open in a match)', () => {
  let s = L.step(null, { phase: 'menus', queueing: true }, KEEP_NOMATCH, 'open');
  s = L.step(s, { phase: 'pregame' }, KEEP_NOMATCH);
  assert.equal(s.open, true);
  s = L.step(s, { phase: 'ingame' }, KEEP_NOMATCH);
  assert.equal(s.open, false);
  assert.equal(s.closed, true);
  s = L.step(s, { phase: 'ingame' }, KEEP_NOMATCH, 'open');
  assert.equal(s.open, false, 'never in a match');
  s = L.step(s, { phase: 'menus' }, KEEP_NOMATCH);
  assert.equal(s.open, false, 'after the match it waits for you again');
});

test('turning Play during a match off in a match closes an open game', () => {
  let s = L.step(null, { phase: 'ingame' }, DEF, 'open');
  s = L.step(s, { phase: 'ingame' }, NOMATCH);
  assert.equal(s.open, false);
  assert.equal(s.closed, true);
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

test('the picker: eight single-player games then Neon Rush; the last pick is kept', () => {
  assert.deepEqual(L.GAMES, ['snake', 'breaker', 'blockfall', 'dodge', 'drift', 'runner', 'lanes', 'orbit', 'rush'], 'Neon Rush last');
  assert.equal(L.cleanPrefs('{"game":"rush"}').game, 'rush', 'a Neon Rush pick is kept');
  assert.equal(L.cleanPrefs('{"game":"anagram"}').game, 'snake', 'a removed game falls back to the first game (Snake)');
  assert.equal(L.cleanPrefs('{"game":"snake"}').game, 'snake');
  assert.equal(L.cleanPrefs('{"game":"tetris"}').game, 'snake', 'an unknown game falls back to Snake');
  assert.equal(L.pick(null, 'blockfall').game, 'blockfall');
  assert.equal(L.pick({ game: 'orbit' }, 'nope').game, 'orbit', 'an unknown pick keeps the current game');
  const p = L.pick({ show: true, keepInAgentSelect: true, openInQueue: true, inMatch: false }, 'dodge');
  assert.deepEqual(p, { show: true, keepInAgentSelect: true, openInQueue: true, inMatch: false, game: 'dodge' }, 'picking keeps the other settings');
  const core = require('../src/ui/minigames-core');
  assert.deepEqual(L.GAMES.filter((g) => g !== 'rush'), core.GAME_IDS, 'every picker game has rules, and nothing else');
});

test('every game follows the same panel rules: in a match only when allowed, agent select only when kept', () => {
  for (const game of L.GAMES) {
    const prefs = { show: true, keepInAgentSelect: false, openInQueue: false, inMatch: false, game };
    let s = L.step(null, { phase: 'menus' }, prefs, 'open');
    assert.equal(s.open, true, game + ' opens when pressed');
    s = L.step(s, { phase: 'pregame' }, prefs);
    assert.equal(s.open, false, game + ' closes when agent select starts');
    assert.equal(s.closed, true);
    const kept = Object.assign({}, prefs, { keepInAgentSelect: true });
    s = L.step(L.step(null, { phase: 'menus' }, kept, 'open'), { phase: 'pregame' }, kept);
    assert.equal(s.open, true, game + ' stays in agent select when kept');
    s = L.step(s, { phase: 'ingame' }, kept);
    assert.equal(s.open, false, game + ' closes when the match loads with Play during a match off');
    assert.equal(L.step(null, { phase: 'ingame' }, kept, 'open').open, false, game + ' cannot be opened in a match then');
    const inMatch = Object.assign({}, kept, { inMatch: true });
    s = L.step(L.step(L.step(null, { phase: 'menus' }, inMatch, 'open'), { phase: 'pregame' }, inMatch), { phase: 'ingame' }, inMatch);
    assert.equal(s.open, true, game + ' stays open into the match with Play during a match on');
    assert.equal(L.step(null, { phase: 'ingame' }, inMatch, 'open').open, true, game + ' can be opened in a match');
    assert.equal(L.allowed('menus', Object.assign({}, prefs, { show: false })), false, game + ' hidden when the panel is hidden');
  }
});

if (failed) {
  console.error('\nrushlive tests FAILED');
  process.exitCode = 1;
} else {
  console.log('\nrushlive tests passed');
}
