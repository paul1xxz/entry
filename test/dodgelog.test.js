'use strict';
// Standalone checks for the dodge log store (0.7.0: per account, dodges only, 30 days).
//   node test/dodgelog.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DodgeLog, accountTag, likelyYou, whoDodged, summary, rrDelta, LIMIT, KEEP_MS, SETTLE_MS, BUTTON_GAP_MS } = require('../src/dodgelog');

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
const ev = (over = {}) => Object.assign({ how: 'agent-select-ended', at: T0, map: 'Ascent', mode: 'Competitive', queue: 'competitive', rrBefore: 47, tierBefore: 14, requeued: false, partySize: 1 }, over);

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
  log.setAccount(B);
  const again = new DodgeLog({ file: log.file, now: () => T0 + 10 * MIN });
  assert.deepEqual(again.list().map((x) => x.map), ['Bind'], 'after a restart: still the last account, and only it');
  again.setAccount(A);
  assert.deepEqual(again.list().map((x) => x.map), ['Ascent'], 'signed in to another: its own log');
});

test('switching accounts right after a dodge: it stays with the account that dodged', () => {
  const { log, clock } = make();
  log.setAccount(B); // you are on B by the time A's agent select is reported as ended
  assert.ok(log.record(ev(), A));
  assert.deepEqual(log.list(), [], 'not in B\'s log');
  clock.t = T0 + 2 * MIN;
  assert.equal(log.settle(90, 14), false, 'B\'s rating says nothing about A\'s dodge');
  assert.equal(log.penalty(T0 + 6 * MIN), false, 'nor does B\'s queue wait');
  log.setAccount(A);
  assert.equal(log.needsWait(), true);
  assert.equal(log.settle(41, 14), true);
  assert.equal(log.penalty(T0 + 6 * MIN), true);
  assert.equal(log.needsWait(), false);
  assert.deepEqual(log.list().map((x) => [x.map, x.rrChange, x.waitMs]), [['Ascent', -6, 6 * MIN]]);
});

test('only your own dodges: someone else\'s is never shown and not kept', () => {
  const { log, clock } = make();
  const saved = () => JSON.parse(fs.readFileSync(log.file, 'utf8')).items.length;
  assert.equal(log.record(ev({ requeued: true })), null, 'straight back in the queue: someone else');
  assert.equal(saved(), 0);
  // you or a friend in the party: unseen until it's known
  log.record(ev({ at: T0 + MIN, partySize: 3 }));
  assert.deepEqual([log.list().length, saved(), log.summary().day.mine], [0, 1, 0]);
  log.settle(47, 14, T0 + 2 * MIN);
  assert.equal(log.list().length, 0, 'no RR lost so far');
  log.settle(41, 14, T0 + 3 * MIN);
  assert.deepEqual([log.list().length, log.summary().day.mine], [1, 1], 'the RR went: it was you');
  clock.t = T0 + 30 * MIN;
  log.record(ev({ at: clock.t, partySize: 3, rrBefore: 41 }));
  log.settle(41, 14, clock.t + MIN);
  clock.t += SETTLE_MS + MIN;
  assert.equal(log.list().length, 1);
  assert.equal(saved(), 1, 'a friend dodged: deleted');
});

test('stored: only time, map, mode, how and RR (no names, no remakes); old entries dropped on read', () => {
  const file = freshFile();
  fs.writeFileSync(file, JSON.stringify({ v: 1, items: [{ id: 'd123456', at: T0, how: 'agent-select-ended', account: 'Old#1' }, { at: T0, how: 'remake', mk: 'abcdefabcdef' }] }));
  const log = new DodgeLog({ file, now: () => T0 });
  log.setAccount(A);
  assert.deepEqual(log.list(), []);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { v: 2, last: A, items: [] });
  log.record(ev());
  const keys = Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).items[0]).sort();
  assert.deepEqual(keys, ['acct', 'at', 'closed', 'how', 'id', 'left', 'map', 'mode', 'partySize', 'queue', 'requeued', 'rrBefore', 'rrChange', 'settled', 'side', 'team', 'tierBefore', 'waitMs']);
  assert.deepEqual(Object.keys(log.list()[0]).sort(), ['at', 'how', 'id', 'left', 'likelyYou', 'map', 'mode', 'rrChange', 'side', 'team', 'waitMs', 'who']);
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

test('who dodged: from what Riot does next', () => {
  const e = (o) => Object.assign({ how: 'agent-select-ended', queue: 'competitive', rrChange: null, requeued: null, partySize: 1, closed: false, waitMs: null }, o);
  assert.equal(whoDodged(e({ how: 'button' })), 'you');
  assert.equal(whoDodged(e({ requeued: true })), 'other', 'back in the queue: someone else');
  assert.equal(whoDodged(e({ requeued: true, queue: 'unrated' })), 'other', 'known in every mode, not only ranked');
  assert.equal(whoDodged(e({ requeued: false })), 'you', 'alone and not back in the queue');
  assert.equal(whoDodged(e({ requeued: false, partySize: 3 })), null, 'you or a friend: not known yet');
  assert.equal(whoDodged(e({ requeued: false, partySize: 3, rrChange: 0 })), 'party');
  assert.equal(whoDodged(e({ requeued: false, partySize: 3, rrChange: -6 })), 'you');
  assert.equal(whoDodged(e({ requeued: false, partySize: 3, waitMs: 180000 })), 'you', 'you got the penalty');
  assert.equal(whoDodged(e({ closed: true })), 'you', 'you closed the game');
  assert.equal(whoDodged(e({ rrChange: 0 })), 'other');
  assert.equal(whoDodged(e({ how: 'remake' })), null);
});

test('the wait a dodge cost, the lineup, and the totals', () => {
  const { log, clock } = make();
  const team = [{ agent: 'Sova', tier: 14, locked: true, self: true, name: 'Nope', id: ID_A }, { agent: 'Jett', tier: 99 }];
  log.record(ev({ how: 'button', team, left: 34, side: 'You attack first' }));
  clock.t = T0 + 5000;
  assert.equal(log.penalty(T0 + 6 * MIN), true);
  assert.equal(log.penalty(T0 + 9 * MIN), false, 'once per dodge');
  log.settle(41, 14, T0 + MIN);
  const it = log.list()[0];
  assert.deepEqual([it.who, it.waitMs, it.rrChange, it.left], ['you', 6 * MIN, -6, 34]);
  assert.deepEqual(it.team, [{ agent: 'Sova', tier: 14, locked: true, self: true, party: false }, { agent: 'Jett', tier: null, locked: false, self: false, party: false }]);
  assert.ok(!fs.readFileSync(log.file, 'utf8').includes('Nope'), 'no names stored');
  const s = log.summary();
  assert.deepEqual(s.day, { mine: 1, rr: 6, waitMs: 6 * MIN });
  assert.deepEqual(s.last, { at: T0, rr: -6, waitMs: 6 * MIN });
  assert.equal(summary([], T0).last, null);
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
