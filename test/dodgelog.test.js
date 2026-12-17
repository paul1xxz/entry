'use strict';
// Standalone checks for the dodge log store (0.7.0: per account, dodges only, 30 days).
//   node test/dodgelog.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DodgeLog, accountTag, likelyYou, rrDelta, lastGames, lastLoss, remakesFrom, countLevel, LIMIT, KEEP_MS, SETTLE_MS, BUTTON_GAP_MS } = require('../src/dodgelog');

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

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-dodgelog-'));
let n = 0;
const freshFile = () => path.join(dir, `log-${++n}.json`);
const T0 = 1_800_000_000_000;
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const ID_A = '11111111-2222-4333-8444-555555555555';
const ID_B = '99999999-2222-4333-8444-555555555555';
const A = accountTag('salt-1', ID_A);
const B = accountTag('salt-1', ID_B);
const make = (opts = {}) => {
  const clock = { t: T0 };
  const log = new DodgeLog(Object.assign({ file: freshFile(), now: () => clock.t }, opts));
  log.setAccount(A);
  return { log, clock };
};
const ev = (over = {}) => Object.assign({ how: 'agent-select-ended', at: T0, map: 'Ascent', mode: 'Competitive', queue: 'competitive', rrBefore: 47, tierBefore: 14 }, over);

test('account tag: salted one-way hash, never the id; different per salt and account', () => {
  assert.match(A, /^a[0-9a-f]{16}$/);
  assert.notEqual(A, B);
  assert.notEqual(A, accountTag('salt-2', ID_A));
  assert.equal(A, accountTag('salt-1', ID_A.toUpperCase()));
  assert.ok(!A.includes('1111'));
  assert.equal(accountTag('', ID_A), null);
  assert.equal(accountTag('s', null), null);
});

test('likelyYou and rrDelta', () => {
  assert.equal(likelyYou({ how: 'button', rrChange: null }), true);
  assert.equal(likelyYou({ how: 'agent-select-ended', rrChange: -3, queue: 'competitive' }), true);
  assert.equal(likelyYou({ how: 'agent-select-ended', rrChange: 0, queue: 'competitive' }), false);
  assert.equal(likelyYou({ how: 'agent-select-ended', rrChange: -3, queue: 'unrated' }), null);
  assert.equal(rrDelta(10, 14, 95, 13), -15);
  assert.equal(rrDelta(null, 14, 95, 13), null);
});

test('per account: only the signed-in account sees its entries; nothing without an account', () => {
  const { log } = make();
  assert.ok(log.record(ev()));
  log.setAccount(B);
  assert.deepEqual(log.list(), []);
  assert.ok(log.record(ev({ at: T0 + 5 * MIN, map: 'Bind' })));
  assert.deepEqual(log.list().map((x) => x.map), ['Bind']);
  log.setAccount(A);
  assert.deepEqual(log.list().map((x) => x.map), ['Ascent']);
  log.setAccount(null);
  assert.deepEqual(log.list(), []);
  assert.equal(log.record(ev({ at: T0 + 9 * MIN })), null);
  const disk = fs.readFileSync(log.file, 'utf8');
  for (const bad of [ID_A, ID_B, 'PaperLantern', 'account"']) assert.ok(!disk.includes(bad), bad);
  const item = new DodgeLog({ file: log.file, now: () => T0 }).list()[0];
  assert.equal(item, undefined, 'a new store has no account until told');
});

test('stored: only time, map, mode, how and RR (no names, no remakes); old entries dropped on read', () => {
  const file = freshFile();
  fs.writeFileSync(file, JSON.stringify({ v: 1, items: [{ id: 'd123456', at: T0, how: 'agent-select-ended', account: 'Old#1' }, { at: T0, how: 'remake', mk: 'abcdefabcdef' }] }));
  const log = new DodgeLog({ file, now: () => T0 });
  log.setAccount(A);
  assert.deepEqual(log.list(), []);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { v: 2, items: [] });
  log.record(ev());
  const keys = Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).items[0]).sort();
  assert.deepEqual(keys, ['acct', 'at', 'how', 'id', 'map', 'mode', 'queue', 'rrBefore', 'rrChange', 'settled', 'tierBefore']);
  assert.deepEqual(Object.keys(log.list()[0]).sort(), ['at', 'how', 'id', 'likelyYou', 'map', 'mode', 'rrChange']);
});

test('entries older than 30 days are deleted', () => {
  const { log, clock } = make();
  log.record(ev({ at: T0 }));
  log.record(ev({ at: T0 + 20 * DAY }));
  clock.t = T0 + KEEP_MS + DAY;
  assert.equal(log.list().length, 1);
  assert.equal(JSON.parse(fs.readFileSync(log.file, 'utf8')).items.length, 1);
  clock.t = T0 + 60 * DAY;
  assert.equal(new DodgeLog({ file: log.file, now: () => clock.t }).items.length, 0);
});

test('a button dodge and agent select ending within 15 s are one entry; settle fills RR', () => {
  const { log } = make();
  log.record(ev());
  assert.equal(log.record(ev({ how: 'button', at: T0 + 2000 })).how, 'button');
  assert.equal(log.list().length, 1);
  assert.equal(log.record(ev({ at: T0 + BUTTON_GAP_MS - 1000 })), null, 'still the same button dodge');
  assert.equal(log.settle(44, 14, T0 + MIN), true);
  assert.equal(log.list()[0].rrChange, -3);
  assert.equal(log.settle(30, 14, T0 + SETTLE_MS + MIN), false, 'settled entries keep their RR');
});

test('remakes come from the match list, never stored', () => {
  const games = [{ id: 'm1', at: T0 + 3 * MIN, map: 'Lotus', mode: 'Competitive', remake: true }, { id: 'm2', at: T0 + 2 * MIN, remake: false }];
  const r = remakesFrom(games);
  assert.equal(r.length, 1);
  assert.deepEqual([r[0].how, r[0].map], ['remake', 'Lotus']);
  assert.ok(!JSON.stringify(r).includes('m1'));
  assert.deepEqual(remakesFrom(null), []);
});

test('last 10: counts turn yellow at 2 and red at 3', () => {
  assert.deepEqual([0, 1, 2, 3, 7].map(countLevel), ['ok', 'ok', 'warn', 'bad', 'bad']);
  const games = Array.from({ length: 12 }, (_, i) => ({ at: T0 - i * 40 * MIN, remake: i === 1 || i === 2 }));
  const dodges = [{ how: 'button', at: T0 - 30 * MIN }, { how: 'agent-select-ended', at: T0 - 70 * MIN }, { how: 'button', at: T0 - 100 * MIN }];
  assert.deepEqual(lastGames(games, dodges), { games: 10, dodges: 3, remakes: 2, dodgeLevel: 'bad', remakeLevel: 'warn' });
  assert.equal(lastGames([], dodges), null);
});

test('last dodge RR loss: newest loss and games since it', () => {
  const entries = [{ at: T0, rrChange: -5 }, { at: T0 + 10 * MIN, rrChange: 0 }, { at: T0 - DAY, rrChange: -8 }];
  const games = [{ at: T0 + 90 * MIN }, { at: T0 + 40 * MIN }, { at: T0 - MIN }];
  assert.deepEqual(lastLoss(entries, games), { rr: -5, at: T0, gamesAgo: 2 });
  assert.deepEqual(lastLoss(entries, null), { rr: -5, at: T0, gamesAgo: null });
  assert.equal(lastLoss([{ at: T0, rrChange: 3 }], games), null);
});

test('at most LIMIT entries; clear removes only this account', () => {
  const { log } = make({ limit: 3 });
  for (let i = 0; i < 5; i++) log.record(ev({ at: T0 + i * MIN * 2 }));
  assert.equal(log.list().length, 3);
  log.setAccount(B);
  log.record(ev({ at: T0 + 30 * MIN }));
  log.setAccount(A);
  assert.equal(log.clear(), true);
  assert.equal(log.list().length, 0);
  log.setAccount(B);
  assert.equal(log.list().length, 1);
  assert.ok(LIMIT >= 100);
});

if (failed) process.exit(1);
console.log('dodgelog tests passed');
