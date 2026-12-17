'use strict';
// Standalone checks for the dodge log store.
//   node test/dodgelog.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DodgeLog, likelyYou, rrDelta, LIMIT, SETTLE_MS, BUTTON_GAP_MS } = require('../src/dodgelog');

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
const make = (opts = {}) => {
  const clock = { t: T0 };
  const log = new DodgeLog(Object.assign({ file: freshFile(), now: () => clock.t }, opts));
  return { log, clock };
};
const ev = (over = {}) => Object.assign({ how: 'agent-select-ended', at: T0, map: 'Ascent', mode: 'Competitive', queue: 'competitive', rrBefore: 47, tierBefore: 14 }, over);

try {
  test('likelyYou: button yes, RR drop yes, unchanged no, otherwise not sure', () => {
    assert.equal(likelyYou({ how: 'button', rrChange: null }), true);
    assert.equal(likelyYou({ how: 'button', rrChange: 0, queue: 'unrated' }), true);
    assert.equal(likelyYou({ how: 'agent-select-ended', rrChange: -3, queue: 'competitive' }), true);
    assert.equal(likelyYou({ how: 'agent-select-ended', rrChange: 0, queue: 'competitive' }), false);
    assert.equal(likelyYou({ how: 'agent-select-ended', rrChange: null, queue: 'competitive' }), null);
    assert.equal(likelyYou({ how: 'agent-select-ended', rrChange: 12, queue: 'competitive' }), null);
    // No RR at stake in unrated: an unchanged rating says nothing.
    assert.equal(likelyYou({ how: 'agent-select-ended', rrChange: 0, queue: 'unrated' }), null);
    assert.equal(likelyYou({ how: 'agent-select-ended', rrChange: 0, queue: null }), false);
    assert.equal(likelyYou(null), null);
  });

  test('rrDelta counts 100 per tier across a rank change', () => {
    assert.equal(rrDelta(47, 14, 44, 14), -3);
    assert.equal(rrDelta(2, 14, 97, 13), -5);
    assert.equal(rrDelta(98, 13, 3, 14), 5);
    assert.equal(rrDelta(10, null, 7, 14), -3);
    assert.equal(rrDelta(null, 14, 7, 14), null);
    assert.equal(rrDelta(10, 14, undefined, 14), null);
  });

  test('record: cleaned entries, newest first, only display fields for the window', () => {
    const { log } = make();
    const a = log.record(ev({ at: T0, map: '  Ascent\n', mode: 'Competitive', puuid: 'SECRET', token: 'SECRET' }));
    assert.match(a.id, /^d[0-9a-f]{12}$/);
    assert.deepEqual({ ...a, id: 'x' }, { id: 'x', at: T0, how: 'agent-select-ended', map: 'Ascent', mode: 'Competitive', account: null, rrChange: null, likelyYou: null });
    log.record(ev({ how: 'button', at: T0 + 5 * MIN, account: 'Wren#EUW' }));
    const list = log.list();
    assert.deepEqual(list.map((x) => x.how), ['button', 'agent-select-ended']);
    assert.equal(list[0].likelyYou, true);
    assert.equal(list[0].account, 'Wren#EUW');
    for (const item of list) assert.deepEqual(Object.keys(item).sort(), ['account', 'at', 'how', 'id', 'likelyYou', 'map', 'mode', 'rrChange']);
    assert.equal(fs.readFileSync(log.file, 'utf8').includes('SECRET'), false);
    for (const bad of [null, {}, { how: 'rage-quit', at: T0 }, 'button']) assert.equal(log.record(bad), null);
    assert.equal(log.list().length, 2);
    // No time given: now.
    const c = make();
    assert.equal(c.log.record({ how: 'button' }).at, T0);
  });

  test('an agent-select-ended right after a button dodge is the same dodge', () => {
    const { log } = make();
    log.record(ev({ how: 'button', at: T0 }));
    assert.equal(log.record(ev({ at: T0 + 4000 })), null);
    assert.equal(log.record(ev({ at: T0 + BUTTON_GAP_MS })), null);
    assert.ok(log.record(ev({ at: T0 + BUTTON_GAP_MS + 1000 })));
    assert.equal(log.list().length, 2);
    // The other way round: logged as ended first, then the button is reported.
    const r = make().log;
    const first = r.record(ev({ at: T0, map: null }));
    const upgraded = r.record(ev({ how: 'button', at: T0 + 200, map: 'Bind' }));
    assert.equal(upgraded.id, first.id);
    assert.deepEqual(r.list().map((x) => [x.how, x.map, x.likelyYou]), [['button', 'Bind', true]]);
    assert.equal(JSON.parse(fs.readFileSync(r.file, 'utf8')).items[0].how, 'button');
    assert.equal(r.record(ev({ how: 'button', at: T0 + 900 })), null); // reported twice
    assert.equal(r.list().length, 1);
    // Without a button dodge it is always recorded.
    const other = make().log;
    assert.ok(other.record(ev({ at: T0 })));
  });

  test('settle: the next rating read within 10 minutes fills the RR change', () => {
    const { log, clock } = make();
    log.record(ev({ at: T0 }));
    clock.t = T0 + 2 * MIN;
    assert.equal(log.settle(44, 14), true);
    let e = log.list()[0];
    assert.deepEqual([e.rrChange, e.likelyYou], [-3, true]);
    // Closed: a later read changes nothing.
    assert.equal(log.settle(30, 14, T0 + 3 * MIN), false);
    assert.equal(log.list()[0].rrChange, -3);

    // Unchanged at first (Riot hadn't applied it yet), then dropped: the drop counts.
    const b = make();
    b.log.record(ev({ at: T0 }));
    assert.equal(b.log.settle(47, 14, T0 + 30 * 1000), true);
    e = b.log.list()[0];
    assert.deepEqual([e.rrChange, e.likelyYou], [0, false]);
    b.log.settle(42, 14, T0 + 4 * MIN);
    e = b.log.list()[0];
    assert.deepEqual([e.rrChange, e.likelyYou], [-5, true]);

    // Too late: closed without a change.
    const c = make();
    c.log.record(ev({ at: T0 }));
    assert.equal(c.log.settle(40, 14, T0 + SETTLE_MS + 1000), false);
    assert.equal(c.log.list()[0].rrChange, null);
    assert.equal(c.log.settle(40, 14, T0 + SETTLE_MS - 1000), false); // already closed

    // A reading from before the dodge doesn't count.
    const d = make();
    d.log.record(ev({ at: T0 }));
    assert.equal(d.log.settle(40, 14, T0 - 1000), false);
    assert.equal(d.log.list()[0].rrChange, null);

    // Nothing known before: nothing to compare.
    const f = make();
    f.log.record(ev({ at: T0, rrBefore: null }));
    assert.equal(f.log.settle(40, 14, T0 + MIN), false);
    assert.equal(f.log.list()[0].rrChange, null);

    // Demoted: 2 RR in Gold 3 to 97 RR in Gold 2 is -5.
    const g = make();
    g.log.record(ev({ at: T0, rrBefore: 2, tierBefore: 14 }));
    g.log.settle(97, 13, T0 + MIN);
    assert.equal(g.log.list()[0].rrChange, -5);
  });

  test('only the latest entry takes a reading; a new entry closes the older ones', () => {
    const { log } = make();
    log.record(ev({ at: T0 }));
    log.record(ev({ at: T0 + 2 * MIN, rrBefore: 47 }));
    log.settle(44, 14, T0 + 3 * MIN);
    const [latest, older] = log.list();
    assert.equal(latest.rrChange, -3);
    assert.equal(older.rrChange, null);
    log.settle(41, 14, T0 + 4 * MIN);
    assert.deepEqual(log.list().map((x) => x.rrChange), [-3, null]);
  });

  test('kept on disk, at most 200, a damaged file starts empty, clear', () => {
    const { log, clock } = make();
    log.record(ev({ at: T0, how: 'button' }));
    log.settle(44, 14, T0 + MIN);
    const again = new DodgeLog({ file: log.file, now: () => clock.t });
    assert.deepEqual(again.list(), log.list());
    assert.equal(fs.existsSync(log.file + '.tmp'), false);

    assert.equal(LIMIT, 200);
    const big = make();
    for (let i = 0; i < 230; i++) big.log.record(ev({ at: T0 + i * MIN }));
    assert.equal(big.log.list().length, 200);
    assert.equal(big.log.list()[0].at, T0 + 229 * MIN);
    assert.equal(big.log.list()[199].at, T0 + 30 * MIN);
    assert.equal(new DodgeLog({ file: big.log.file }).list().length, 200);

    const file = freshFile();
    fs.writeFileSync(file, '{nope');
    assert.deepEqual(new DodgeLog({ file }).list(), []);
    fs.writeFileSync(file, JSON.stringify({ items: [{ how: 'button', at: T0, id: 'd123456', password: 'SECRET' }, { how: 'x', at: 1 }, null, 'junk'] }));
    const read = new DodgeLog({ file });
    assert.equal(read.list().length, 1);
    assert.equal(JSON.stringify(read.list()).includes('SECRET'), false);

    assert.equal(log.clear(), true);
    assert.deepEqual(log.list(), []);
    assert.deepEqual(new DodgeLog({ file: log.file }).list(), []);
    // Memory only.
    const mem = new DodgeLog();
    assert.ok(mem.record(ev()));
    assert.equal(mem.list().length, 1);
  });
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

if (failed) process.exit(1);
