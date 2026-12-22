'use strict';
// What Entry keeps for when the game is closed (src/lastseen.js).
//   node test/lastseen.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LastSeen, MAX_GAMES, MAX_DETAILS } = require('../src/lastseen');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-lastseen-'));
const file = path.join(dir, 'last-seen.json');
const T0 = 1_800_000_000_000;
const clock = { t: T0 };
const me = { name: 'PaperLantern', tag: 'moth', rank: { tier: 14, rr: 47 } };
const snap = (over) => Object.assign({ status: 'connected', account: me, matches: { items: [{ id: 'm1', rrEarned: 18 }] }, store: { daily: [{ name: 'x' }], dailyEndsAt: T0 + 3600e3 } }, over);
const make = () => new LastSeen({ file, now: () => clock.t });

// nothing yet; a closed game or no account keeps nothing
let s = make();
assert.equal(s.view(), null);
s.note({ status: 'no-client' });
s.note(snap({ account: null }));
assert.equal(s.view(), null);

// connected: kept, and still there after a restart
s.note(snap());
s.noteCareer(me, 0, [{ id: 'm1', at: 20 }, { id: 'm0', at: 10 }]);
s.noteDetail(me, 'm1', { map: 'Ascent' });
s.save(true);
s = make();
assert.deepEqual(s.view(), { account: me, matches: { items: [{ id: 'm1', rrEarned: 18 }] }, store: { daily: [{ name: 'x' }], dailyEndsAt: T0 + 3600e3 }, at: T0 });
assert.deepEqual(s.career().items.map((m) => m.id), ['m1', 'm0']);
assert.deepEqual(s.detail('m1'), { map: 'Ascent' });
assert.equal(s.detail('nope'), null);

// new games go on top, older pages below, never more than the limit
s.noteCareer(me, 0, [{ id: 'm2', at: 30 }, { id: 'm1', at: 20 }]);
s.noteCareer(me, 1, Array.from({ length: 80 }, (_, i) => ({ id: 'o' + i, at: -i })));
assert.deepEqual(s.career().items.slice(0, 3).map((m) => m.id), ['m2', 'm1', 'm0']);
assert.equal(s.career().items.length, MAX_GAMES);
for (let i = 0; i < 50; i++) s.noteDetail(me, 'd' + i, { i });
assert.equal(s.data.details.length, MAX_DETAILS);

// a snapshot without a store (still loading) doesn't lose the last one
s.note(snap({ store: null }));
assert.ok(s.view().store);

// another account replaces it
s.note(snap({ account: { name: 'Other', tag: '1' }, matches: null, store: null }));
assert.equal(s.view().account.name, 'Other');
assert.equal(s.view().store, null);
assert.equal(s.career(), null);

// written at most once a minute while things change, and a broken file is ignored
const writes = () => fs.statSync(file).mtimeMs;
s.save(true);
const w = writes();
s.note(snap({ account: { name: 'Other', tag: '1', rank: { tier: 3 } } }));
assert.equal(writes(), w);
clearTimeout(s.timer);
fs.writeFileSync(file, '{oops');
assert.equal(make().view(), null);
s.clear();
assert.equal(fs.existsSync(file), false);
fs.rmSync(dir, { recursive: true, force: true });
console.log('lastseen tests passed');
