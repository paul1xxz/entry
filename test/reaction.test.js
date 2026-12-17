'use strict';
// Standalone checks for the Reaction test's scoring (src/ui/reaction.js).
//   node test/reaction.test.js
const assert = require('node:assert/strict');
const R = require('../src/ui/reaction.js');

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
/** A made-up random source that returns the given numbers in turn. */
const seq = (...vals) => {
  let i = 0;
  return () => vals[i++ % vals.length];
};

test('the page code loads under node without a window', () => {
  assert.equal(typeof R.summarizeReaction, 'function');
  assert.equal(R.TRIES, 5);
  assert.equal(R.STORE_KEY, 'scoutboard.reaction');
});

test('random delay stays between 1.5 and 4 s', () => {
  assert.equal(R.randomDelay(() => 0), 1500);
  assert.equal(R.randomDelay(() => 0.5), 2750);
  assert.ok(R.randomDelay(() => 0.9999999) <= 4000);
  assert.equal(R.randomDelay(() => 1), 4000); // a bad source can't go past the end
  assert.equal(R.randomDelay(() => -3), 1500);
  assert.equal(R.randomDelay(() => NaN), 1500);
  for (let i = 0; i < 500; i++) {
    const d = R.randomDelay(Math.random);
    assert.ok(d >= 1500 && d <= 4000, String(d));
  }
});

test('reaction summary: average, best and worst, rounded', () => {
  assert.deepEqual(R.summarizeReaction([250, 230.4, 270, 241, 260]), { count: 5, average: 250, best: 230, worst: 270 });
  assert.deepEqual(R.summarizeReaction([199.6]), { count: 1, average: 200, best: 200, worst: 200 });
});

test('reaction summary ignores times that are not real', () => {
  assert.deepEqual(R.summarizeReaction([240, -5, NaN, '300', null, 20000, 260]), { count: 2, average: 250, best: 240, worst: 260 });
  assert.deepEqual(R.summarizeReaction([]), { count: 0, average: null, best: null, worst: null });
  assert.deepEqual(R.summarizeReaction(undefined), { count: 0, average: null, best: null, worst: null });
});

test('rating bands', () => {
  assert.equal(R.ratingBand(150).label, 'Exceptional');
  assert.equal(R.ratingBand(179).key, 'exceptional');
  assert.equal(R.ratingBand(180).key, 'fast');
  assert.equal(R.ratingBand(219).key, 'fast');
  assert.equal(R.ratingBand(240).key, 'above');
  assert.equal(R.ratingBand(273).key, 'average');
  assert.equal(R.ratingBand(310).key, 'below');
  assert.equal(R.ratingBand(900).label, 'Below average');
  assert.equal(R.ratingBand(null), null);
  assert.equal(R.ratingBand(-1), null);
});

test('the rifle: Vandal-like numbers', () => {
  assert.equal(R.WEAPON.mag, 25);
  assert.equal(R.WEAPON.rpm, 585);
  assert.ok(Math.abs(R.SHOT_MS - 102.56) < 0.01); // 9.75 rounds a second
  assert.equal(R.WEAPON.reloadMs, 2500);
  assert.ok(R.WEAPON.head >= R.BOT_HP); // one headshot takes a dummy down
  assert.equal(Math.ceil(R.BOT_HP / R.WEAPON.body), 4); // four body shots
  assert.deepEqual(R.RUN_SECONDS, [30, 60]);
});

test('recoil: the first shot is on the aim, a spray climbs and then sways', () => {
  assert.deepEqual(R.recoilOffset(0), { pitch: 0, yaw: 0 });
  let last = -1;
  for (let i = 0; i <= 8; i++) {
    const o = R.recoilOffset(i);
    assert.ok(o.pitch > last, String(i));
    last = o.pitch;
    if (i < 6) assert.equal(o.yaw, 0);
  }
  assert.ok(R.recoilOffset(24).pitch < 8); // it levels off
  const sway = [8, 10, 12, 14, 16, 18, 20].map((i) => R.recoilOffset(i).yaw);
  assert.ok(Math.max(...sway) > 1 && Math.min(...sway) < -1);
  assert.deepEqual(R.recoilOffset(-3), R.recoilOffset(0));
  assert.equal(R.spreadDeg(0), 0.25);
  assert.ok(R.spreadDeg(10) > R.spreadDeg(0) && R.spreadDeg(10) === R.spreadDeg(24));
});

test('a spray resets after a short rest', () => {
  assert.equal(R.sprayIndex(-1, null, 0), 0);
  assert.equal(R.sprayIndex(0, 1000, 1103), 1);
  assert.equal(R.sprayIndex(7, 1000, 1103), 8);
  assert.equal(R.sprayIndex(7, 1000, 1000 + R.WEAPON.resetMs), 0);
});

test('shot direction: aim plus recoil plus a spread that stays inside its cone', () => {
  const deg = Math.PI / 180;
  const first = R.shotDirection(0.1, -0.05, 0, () => 0);
  assert.ok(Math.abs(first.yaw - 0.1) < 1e-12 && Math.abs(first.pitch + 0.05) < 1e-12);
  for (let i = 0; i < 300; i++) {
    const d = R.shotDirection(0, 0, 0, Math.random);
    assert.ok(Math.hypot(d.yaw, d.pitch) <= 0.25 * deg + 1e-9);
  }
  const tenth = R.shotDirection(0, 0, 10, () => 0);
  assert.ok(tenth.pitch > 6 * deg); // well above the aim
});

test('hits: head at eye height, body, legs, misses, nothing below the floor', () => {
  const deg = Math.PI / 180;
  const bot = { kind: 'stand', x0: 0, z: 20, hp: R.BOT_HP, bornAt: 0, amp: 0, speed: 1, phase: 0 };
  const at = R.botAt(bot, 0);
  assert.deepEqual(at, { x: 0, lift: 0 });
  assert.equal(R.hitPart({ yaw: 0, pitch: 0 }, bot, at), 'head');
  assert.equal(R.hitPart({ yaw: 0, pitch: Math.atan2(-0.45, 20) }, bot, at), 'body');
  assert.equal(R.hitPart({ yaw: 0, pitch: Math.atan2(-1.2, 20) }, bot, at), 'legs');
  assert.equal(R.hitPart({ yaw: 3 * deg, pitch: 0 }, bot, at), null);
  assert.equal(R.hitPart({ yaw: 0, pitch: 2 * deg }, bot, at), null); // over the head
  assert.equal(R.hitPart({ yaw: Math.PI, pitch: 0 }, bot, at), null); // facing away
  // a sunk pop-up dummy can't be hit; half risen, only its top shows
  assert.equal(R.hitPart({ yaw: 0, pitch: 0 }, bot, { x: 0, lift: -1.85 }), null);
  assert.equal(R.hitPart({ yaw: 0, pitch: Math.atan2(-1.5, 20) }, bot, { x: 0, lift: -1.5 }), 'head');
  // the nearer dummy takes the bullet
  const near = { ...bot, z: 10 };
  assert.deepEqual(R.firstHit({ yaw: 0, pitch: 0 }, [bot, near], 0), { index: 1, part: 'head' });
  assert.equal(R.firstHit({ yaw: 0.5, pitch: 0 }, [bot, near], 0), null);
  assert.deepEqual(R.firstHit({ yaw: 0, pitch: 0 }, [bot, { ...near, hp: 0 }], 0), { index: 0, part: 'head' });
});

test('dummies: three kinds, 5 to 22 m, inside the view; strafing and popping up', () => {
  const kinds = new Set();
  for (let i = 0; i < 400; i++) {
    const b = R.spawnBot(Math.random, 5);
    kinds.add(b.kind);
    assert.ok(b.z >= 5 && b.z <= 22);
    assert.equal(b.hp, R.BOT_HP);
    for (const t of [5, 400, 900, 1700, 2600]) {
      const at = R.botAt(b, t);
      assert.ok(Math.abs(at.x) <= b.z * 0.42 + 1e-9, JSON.stringify(b));
      if (b.kind !== 'popup') assert.equal(at.lift, 0);
    }
  }
  assert.deepEqual([...kinds].sort(), ['popup', 'stand', 'strafe']);
  assert.equal(R.spawnBot(() => 0.5, 0, 'strafe').kind, 'strafe');
  const s = R.spawnBot(() => 0.5, 0, 'strafe');
  assert.notEqual(R.botAt(s, 0).x, R.botAt(s, 700).x);
  const p = R.spawnBot(() => 0.5, 1000, 'popup');
  assert.ok(R.botAt(p, 1000).lift < -1.8); // starts sunk
  assert.equal(R.botAt(p, 1000 + 800).lift, 0); // up
  assert.ok(R.botAt(p, 1000 + 2000).lift < -1.8); // down again
  assert.equal(R.botAt(p, 1000 + 2500 + 800).lift, 0); // and up again
});

test('range summary: score, accuracy, headshots, time per kill', () => {
  const s = R.summarizeRange({ shots: 50, hits: 30, headHits: 12, kills: 10, headKills: 6, seconds: 30 });
  assert.equal(s.accuracy, 0.6);
  assert.equal(s.hsRate, 0.4);
  assert.equal(s.perKill, 3000);
  assert.equal(s.score, Math.round((1000 + 300) * 0.8));
  const none = R.summarizeRange({ shots: 0, hits: 0, kills: 0, seconds: 30 });
  assert.deepEqual([none.accuracy, none.hsRate, none.perKill, none.score], [null, null, null, 0]);
  const odd = R.summarizeRange({ shots: 5, hits: 9, headHits: 20, kills: -2, headKills: 4, seconds: NaN });
  assert.deepEqual([odd.hits, odd.headHits, odd.kills, odd.headKills, odd.perKill], [5, 5, 0, 0, null]);
  assert.equal(R.summarizeRange(null).score, 0);
});

test('formatting', () => {
  assert.equal(R.fmtMs(231.4), '231 ms');
  assert.equal(R.fmtMs(null), '–');
  assert.equal(R.fmtRate(0.95), '95%');
  assert.equal(R.fmtRate(null), '–');
});

test('stored results: odd data is dropped, not trusted', () => {
  assert.deepEqual(R.parseStore(null), R.emptyStore());
  assert.deepEqual(R.parseStore('not json'), R.emptyStore());
  assert.deepEqual(R.parseStore('[1,2]'), R.emptyStore());
  const s = R.parseStore(
    JSON.stringify({
      best: { reaction: { average: 240, best: 220, at: 5, extra: 'x' }, targets: { average: 'fast' } },
      recent: [{ mode: 'reaction', average: 240, best: 220, at: 5 }, { mode: 'nope', average: 1 }, { mode: 'targets', score: 900, kills: 8, accuracy: 7, hsRate: 0.5, perKill: 3750, seconds: 60, at: 6 }, { mode: 'targets', average: 480, hitRate: 0.9, at: 7 }, null],
      sens: 9,
      seconds: 60,
    })
  );
  assert.deepEqual(s.best.reaction, { mode: 'reaction', at: 5, average: 240, best: 220 });
  assert.equal(s.best.targets, null);
  assert.equal(s.recent.length, 2); // the old "20 clicks" result is dropped
  assert.deepEqual(s.recent[1], { mode: 'targets', at: 6, score: 900, kills: 8, accuracy: 1, hsRate: 0.5, perKill: 3750, seconds: 60 }); // clamped
  assert.equal(s.sens, 3);
  assert.equal(s.seconds, 60);
});

test('adding results: newest first, at most 20, best kept', () => {
  let store = R.emptyStore();
  let r = R.addResult(store, { mode: 'reaction', at: 1, average: 260, best: 240 });
  assert.equal(r.newBest, true);
  store = r.store;
  r = R.addResult(store, { mode: 'reaction', at: 2, average: 280, best: 200 });
  assert.equal(r.newBest, false); // a slower average is not a best, even with a faster single try
  store = r.store;
  assert.equal(store.best.reaction.average, 260);
  r = R.addResult(store, { mode: 'reaction', at: 3, average: 260, best: 230 });
  assert.equal(r.newBest, true); // same average, faster fastest try
  store = r.store;
  r = R.addResult(store, { mode: 'targets', at: 4, score: 800, kills: 7, accuracy: 0.6 });
  assert.equal(r.newBest, true);
  store = r.store;
  r = R.addResult(store, { mode: 'targets', at: 5, score: 700, kills: 9, accuracy: 0.9 });
  assert.equal(r.newBest, false); // a lower score is not a best
  store = r.store;
  r = R.addResult(store, { mode: 'targets', at: 5, score: 800, kills: 7, accuracy: 0.7 });
  assert.equal(r.newBest, true); // same score, better aim
  store = r.store;
  assert.equal(store.recent[0].at, 5);
  for (let i = 0; i < 30; i++) store = R.addResult(store, { mode: 'reaction', at: 100 + i, average: 300, best: 280 }).store;
  assert.equal(store.recent.length, 20);
  assert.equal(store.recent[0].at, 129);
  assert.equal(store.best.reaction.average, 260);
  assert.equal(store.best.targets.accuracy, 0.7);
  // a broken result changes nothing
  const before = JSON.stringify(store);
  const bad = R.addResult(store, { mode: 'reaction', average: NaN });
  assert.equal(bad.newBest, false);
  assert.equal(JSON.stringify(bad.store), before);
  // the store round-trips through JSON
  assert.deepEqual(R.parseStore(JSON.stringify(store)), store);
});

if (failed) {
  console.error('reaction tests FAILED');
  process.exit(1);
}
console.log('reaction tests passed');
