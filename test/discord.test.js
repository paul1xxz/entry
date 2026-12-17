'use strict';
// Checks for src/discord.js against a pretend Discord listening on a local pipe.
// Run: node test/discord.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { Presence, activityFromSnapshot, rankName, encodeFrame, FrameReader, pipePath, isValidAppId, OP } = require('../src/discord');

let failed = 0;
const pending = [];
function test(name, fn) {
  pending.push(async () => {
    try {
      await fn();
      console.log('ok - ' + name);
    } catch (e) {
      failed++;
      console.log('not ok - ' + name);
      console.log(e && e.stack ? e.stack : e);
    }
  });
}

const APP_ID = '123456789012345678';
const tick = (ms = 15) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 2000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await tick(5);
  }
  throw new Error('timed out waiting');
}

// A clock and timers the test moves by hand (sockets stay real).
function fakeTime() {
  let now = 1_000_000;
  let id = 0;
  const due = new Map();
  return {
    now: () => now,
    timers: {
      setTimeout: (fn, ms) => {
        due.set(++id, { at: now + ms, fn });
        return id;
      },
      clearTimeout: (t) => due.delete(t),
    },
    advance(ms) {
      now += ms;
      for (const [k, t] of [...due].sort((a, b) => a[1].at - b[1].at)) {
        if (t.at <= now && due.has(k)) {
          due.delete(k);
          t.fn();
        }
      }
    },
    pending: () => [...due.values()].map((t) => t.at - now),
  };
}

/** A pretend Discord: answers the handshake, records frames. */
function fakeDiscord(file, opts = {}) {
  const got = []; // { op, data }
  const sockets = new Set();
  const server = net.createServer((sock) => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
    sock.on('error', () => {});
    const reader = new FrameReader();
    sock.on('data', (chunk) => {
      for (const f of reader.push(chunk)) {
        got.push(f);
        if (f.op === OP.HANDSHAKE) {
          if (opts.rejectId) {
            sock.write(encodeFrame(OP.CLOSE, { code: 4000, message: 'Invalid Client ID' }));
            sock.end();
          } else {
            // Discord sends READY split over two writes sometimes; do the same.
            const frame = encodeFrame(OP.FRAME, { cmd: 'DISPATCH', evt: 'READY', data: { v: 1, user: { username: 'someone' } } });
            sock.write(frame.subarray(0, 5));
            setTimeout(() => sock.write(frame.subarray(5)), 5);
          }
        } else if (f.op === OP.FRAME && f.data && f.data.cmd === 'SET_ACTIVITY') {
          sock.write(encodeFrame(OP.FRAME, { cmd: 'SET_ACTIVITY', evt: null, data: f.data.args.activity || null, nonce: f.data.nonce }));
        }
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(file, () =>
      resolve({
        got,
        activities: () => got.filter((f) => f.op === OP.FRAME && f.data && f.data.cmd === 'SET_ACTIVITY').map((f) => (f.data.args.activity === undefined ? null : f.data.args.activity)),
        handshakes: () => got.filter((f) => f.op === OP.HANDSHAKE).map((f) => f.data),
        kick: () => sockets.forEach((s) => s.destroy()),
        ping: () => sockets.forEach((s) => s.write(encodeFrame(OP.PING, { n: 7 }))),
        close: () =>
          new Promise((r) => {
            sockets.forEach((s) => s.destroy());
            server.close(() => r());
          }),
      })
    );
  });
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-discord-'));
const pipe = (n) => path.join(dir, `discord-ipc-${n}`);
const connectTo = (n) => net.createConnection(pipe(n));

// ---------- pure parts ----------
test('frames: encode and read back, also split across chunks', () => {
  const a = encodeFrame(OP.HANDSHAKE, { v: 1, client_id: APP_ID });
  assert.equal(a.readInt32LE(0), 0);
  assert.equal(a.readInt32LE(4), a.length - 8);
  const b = encodeFrame(OP.FRAME, { cmd: 'X', s: 'ünï' });
  const r = new FrameReader();
  const all = Buffer.concat([a, b]);
  assert.deepEqual(r.push(all.subarray(0, 3)), []);
  const frames = [...r.push(all.subarray(3, 20)), ...r.push(all.subarray(20))];
  assert.deepEqual(frames, [
    { op: 0, data: { v: 1, client_id: APP_ID } },
    { op: 1, data: { cmd: 'X', s: 'ünï' } },
  ]);
  const bad = Buffer.alloc(8);
  bad.writeInt32LE(1, 0);
  bad.writeInt32LE(10 * 1024 * 1024, 4);
  assert.throws(() => new FrameReader().push(bad));
});

test('pipe paths', () => {
  assert.equal(pipePath(0, {}, 'win32'), '\\\\?\\pipe\\discord-ipc-0');
  assert.equal(pipePath(3, { XDG_RUNTIME_DIR: '/run/user/1000' }, 'linux'), '/run/user/1000/discord-ipc-3');
  assert.equal(pipePath(1, { TMPDIR: '/var/tmp' }, 'darwin'), '/var/tmp/discord-ipc-1');
  assert.equal(pipePath(9, {}, 'linux'), '/tmp/discord-ipc-9');
});

test('Application ID check', () => {
  assert.equal(isValidAppId(APP_ID), true);
  assert.equal(isValidAppId(' 12345678901234567890 '), true);
  for (const bad of ['', '123', 'abc123456789012345678', '1234567890123456789012', null, 12345678901234567]) assert.equal(isValidAppId(bad), false, String(bad));
});

const TIERS = { 14: { name: 'Gold 3', icon: 'https://media.valorant-api.com/competitivetiers/x/14/smallicon.png', large: 'https://media.valorant-api.com/competitivetiers/x/14/largeicon.png' } };
const base = (o = {}) =>
  Object.assign(
    {
      status: 'connected',
      account: { name: 'SecretName', tag: 'SECRET', rank: { tier: 14, rr: 47 }, region: 'na' },
      live: { phase: 'menus' },
    },
    o
  );

test('activity: menus with rank', () => {
  assert.deepEqual(activityFromSnapshot(base(), TIERS), {
    details: 'Gold 3 · 47 RR',
    state: 'In the menus',
    assets: { large_image: TIERS[14].large, large_text: 'Gold 3' },
  });
});

test('activity: agent select and in a match, start time only in a match', () => {
  const players = [{ name: 'OtherPlayer', tag: 'XYZ', rank: { tier: 20 } }];
  const pre = activityFromSnapshot(base({ live: { phase: 'pregame', map: 'Ascent', teams: [{ players }] } }), TIERS, { matchStart: 5 });
  assert.equal(pre.state, 'Agent select · Ascent');
  assert.equal(pre.timestamps, undefined);
  const inm = activityFromSnapshot(base({ live: { phase: 'ingame', map: 'Ascent', teams: [{ players }] } }), TIERS, { matchStart: 1234 });
  assert.equal(inm.state, 'In a match · Ascent');
  assert.deepEqual(inm.timestamps, { start: 1234 });
  const noStart = activityFromSnapshot(base({ live: { phase: 'ingame', map: null } }), TIERS, { matchStart: null });
  assert.equal(noStart.state, 'In a match');
  assert.equal(noStart.timestamps, undefined);
  // nothing about anyone: no names, tags or other players
  for (const a of [pre, inm]) {
    const text = JSON.stringify(a);
    for (const s of ['SecretName', 'SECRET', 'OtherPlayer', 'XYZ']) assert.ok(!text.includes(s), s);
  }
});

test('activity: without a given start, the match timer starts when the match is first seen', () => {
  const m1 = base({ live: { phase: 'ingame', map: 'Lotus', matchKey: 'mA' } });
  assert.deepEqual(activityFromSnapshot(m1, TIERS, { now: 500 }).timestamps, { start: 500 });
  assert.deepEqual(activityFromSnapshot(m1, TIERS, { now: 90500 }).timestamps, { start: 500 });
  assert.deepEqual(activityFromSnapshot(base({ live: { phase: 'ingame', map: 'Lotus', matchKey: 'mB' } }), TIERS, { now: 99000 }).timestamps, { start: 99000 });
  assert.equal(activityFromSnapshot(base(), TIERS, { now: 100000 }).timestamps, undefined);
  assert.deepEqual(activityFromSnapshot(m1, TIERS, { now: 200000 }).timestamps, { start: 200000 });
  activityFromSnapshot(base(), TIERS); // leave the clock empty for later checks
});

test('activity: Riot Client only, unranked, Radiant, no icons', () => {
  assert.equal(activityFromSnapshot(base({ clientOnly: true }), TIERS).state, 'Riot Client only');
  const un = activityFromSnapshot(base({ account: { rank: { tier: 0, rr: 0 } } }), {});
  assert.equal(un.details, 'Unranked');
  assert.deepEqual(un.assets, { large_image: 'https://paul1xxz.github.io/entry/logo-512.png', large_text: 'Unranked' });
  const rad = activityFromSnapshot(base({ account: { rank: { tier: 27, rr: 612 } } }), {});
  assert.equal(rad.details, 'Radiant · 612 RR');
  assert.equal(rad.assets.large_image, 'https://paul1xxz.github.io/entry/logo-512.png');
  // an icon that isn't https is never passed on
  assert.equal(activityFromSnapshot(base(), { 14: { name: 'Gold 3', large: 'http://x/y.png', icon: 'file:///c' } }).assets.large_image, 'https://paul1xxz.github.io/entry/logo-512.png');
  assert.equal(rankName(9), 'Silver 1');
  assert.equal(rankName(26), 'Immortal 3');
});

test('activity: switches for rank and match', () => {
  const noRank = activityFromSnapshot(base({ live: { phase: 'ingame', map: 'Bind' } }), TIERS, { showRank: false, matchStart: 9 });
  assert.deepEqual(noRank, { state: 'In a match · Bind', assets: { large_image: 'https://paul1xxz.github.io/entry/logo-512.png', large_text: 'VALORANT' }, timestamps: { start: 9 } });
  const noMatch = activityFromSnapshot(base({ live: { phase: 'ingame', map: 'Bind' } }), TIERS, { showMatch: false, matchStart: 9 });
  assert.deepEqual(noMatch, { details: 'Gold 3 · 47 RR', assets: { large_image: TIERS[14].large, large_text: 'Gold 3' } });
  const neither = activityFromSnapshot(base(), TIERS, { showRank: false, showMatch: false });
  assert.deepEqual(neither, { details: 'Playing VALORANT', assets: { large_image: 'https://paul1xxz.github.io/entry/logo-512.png', large_text: 'VALORANT' } });
});

test('activity: nothing when not connected or for sample data', () => {
  assert.equal(activityFromSnapshot(null), null);
  assert.equal(activityFromSnapshot({ status: 'no-client' }), null);
  assert.equal(activityFromSnapshot({ status: 'no-game' }), null);
  assert.equal(activityFromSnapshot(base({ demo: true }), TIERS), null);
  assert.equal(activityFromSnapshot(base({ fixtures: true }), TIERS), null);
});

// ---------- the connection ----------
test('connects, handshakes with the id, sets and clears the activity', async () => {
  const discord = await fakeDiscord(pipe(0));
  const t = fakeTime();
  const statuses = [];
  const p = new Presence({ clientId: APP_ID, connect: connectTo, pid: 4242, timers: t.timers, now: t.now });
  p.on('status', (s) => statuses.push(s));
  assert.equal(p.status, 'off');
  p.update({ details: 'Gold 3 · 47 RR' });
  await until(() => p.status === 'connected');
  await until(() => discord.activities().length === 1);
  assert.deepEqual(discord.handshakes(), [{ v: 1, client_id: APP_ID }]);
  const set = discord.got.find((f) => f.data && f.data.cmd === 'SET_ACTIVITY');
  assert.equal(set.data.args.pid, 4242);
  assert.equal(typeof set.data.nonce, 'string');
  assert.deepEqual(discord.activities(), [{ details: 'Gold 3 · 47 RR' }]);
  t.advance(16000);
  p.clear();
  await until(() => discord.activities().length === 2);
  assert.equal(discord.activities()[1], null);
  p.stop();
  assert.equal(p.status, 'off');
  assert.deepEqual(statuses, ['connecting', 'connected', 'off']);
  assert.deepEqual(t.pending(), [], 'no timers left after stop');
  await discord.close();
});

test('at most one update per 15 s, only when changed, latest wins', async () => {
  const discord = await fakeDiscord(pipe(0));
  const t = fakeTime();
  const p = new Presence({ clientId: APP_ID, connect: connectTo, timers: t.timers, now: t.now });
  p.update({ state: 'In the menus' });
  await until(() => discord.activities().length === 1);
  // the same activity again: nothing sent, no timer
  p.update({ state: 'In the menus' });
  await tick(30);
  assert.equal(discord.activities().length, 1);
  assert.deepEqual(t.pending(), []);
  // two changes within 15 s: one timer, the latest is sent when it fires
  t.advance(5000);
  p.update({ state: 'Agent select · Ascent' });
  p.update({ state: 'In a match · Ascent' });
  assert.deepEqual(t.pending(), [10000]);
  await tick(30);
  assert.equal(discord.activities().length, 1);
  t.advance(10000);
  await until(() => discord.activities().length === 2);
  assert.deepEqual(discord.activities()[1], { state: 'In a match · Ascent' });
  // changed back to what was sent before a timer fires: the timer is dropped
  t.advance(1000);
  p.update({ state: 'Elsewhere' });
  p.update({ state: 'In a match · Ascent' });
  t.advance(20000);
  await tick(30);
  assert.equal(discord.activities().length, 2);
  p.stop();
  await discord.close();
});

test('skips pipes nobody listens on', async () => {
  const discord = await fakeDiscord(pipe(3));
  const t = fakeTime();
  const p = new Presence({ clientId: APP_ID, connect: connectTo, timers: t.timers, now: t.now });
  p.update({ state: 'In the menus' });
  await until(() => discord.activities().length === 1);
  assert.equal(p.status, 'connected');
  p.stop();
  await discord.close();
});

test('no Discord: says so and retries with backoff 30 s, 60 s, 120 s ... 5 min', async () => {
  const t = fakeTime();
  let opens = 0;
  const p = new Presence({
    clientId: APP_ID,
    connect: (n) => {
      opens++;
      return connectTo(n);
    },
    timers: t.timers,
    now: t.now,
  });
  p.update({ state: 'x' });
  await until(() => p.status === 'no-discord');
  assert.equal(opens, 10);
  assert.deepEqual(t.pending(), [30000]);
  const waits = [];
  for (let i = 0; i < 6; i++) {
    const [w] = t.pending();
    waits.push(w);
    t.advance(w);
    await until(() => p.status === 'no-discord' && t.pending().length === 1);
  }
  assert.deepEqual(waits, [30000, 60000, 120000, 240000, 300000, 300000]);
  // Discord starts: the next retry connects and sends the activity
  const discord = await fakeDiscord(pipe(0));
  t.advance(t.pending()[0]);
  await until(() => discord.activities().length === 1);
  assert.equal(p.status, 'connected');
  p.stop();
  assert.deepEqual(t.pending(), []);
  await discord.close();
});

test('a stopped Presence never retries', async () => {
  const t = fakeTime();
  const p = new Presence({ clientId: APP_ID, connect: connectTo, timers: t.timers, now: t.now });
  p.update({ state: 'x' });
  await until(() => p.status === 'no-discord');
  p.stop();
  assert.deepEqual(t.pending(), []);
  assert.equal(p.status, 'off');
});

test('bad Application ID: rejected by Discord or malformed, no retries', async () => {
  const discord = await fakeDiscord(pipe(0), { rejectId: true });
  const t = fakeTime();
  const p = new Presence({ clientId: APP_ID, connect: connectTo, timers: t.timers, now: t.now });
  p.update({ state: 'x' });
  await until(() => p.status === 'bad-id');
  await tick(30);
  assert.equal(p.status, 'bad-id');
  assert.deepEqual(t.pending(), []);
  p.stop();
  await discord.close();

  let opened = false;
  const q = new Presence({ clientId: 'not-a-number', connect: () => ((opened = true), null), timers: t.timers, now: t.now });
  q.update({ state: 'x' });
  assert.equal(q.status, 'bad-id');
  assert.equal(opened, false);
});

test('Discord closing reconnects and sends the activity again; pings get pongs', async () => {
  const discord = await fakeDiscord(pipe(0));
  const t = fakeTime();
  const p = new Presence({ clientId: APP_ID, connect: connectTo, timers: t.timers, now: t.now });
  p.update({ state: 'In the menus' });
  await until(() => discord.activities().length === 1);
  discord.ping();
  await until(() => discord.got.some((f) => f.op === OP.PONG));
  assert.deepEqual(discord.got.find((f) => f.op === OP.PONG).data, { n: 7 });
  discord.kick();
  await until(() => p.status === 'no-discord');
  assert.deepEqual(t.pending(), [30000]);
  t.advance(30000);
  await until(() => discord.activities().length === 2);
  assert.deepEqual(discord.activities()[1], { state: 'In the menus' });
  assert.equal(discord.handshakes().length, 2);
  p.stop();
  await discord.close();
});

test('setClientId reconnects with the new id', async () => {
  const discord = await fakeDiscord(pipe(0));
  const t = fakeTime();
  const p = new Presence({ clientId: APP_ID, connect: connectTo, timers: t.timers, now: t.now });
  p.update({ state: 'x' });
  await until(() => discord.activities().length === 1);
  p.setClientId('987654321098765432');
  await until(() => discord.handshakes().length === 2 && p.status === 'connected');
  assert.equal(discord.handshakes()[1].client_id, '987654321098765432');
  await until(() => discord.activities().length >= 2);
  p.stop();
  await discord.close();
});

test('updateFromSnapshot keeps the match start for the whole match', async () => {
  const discord = await fakeDiscord(pipe(0));
  const t = fakeTime();
  const p = new Presence({ clientId: APP_ID, connect: connectTo, timers: t.timers, now: t.now, minInterval: 0 });
  const startNow = t.now();
  p.updateFromSnapshot(base({ live: { phase: 'ingame', map: 'Haven', matchKey: 'm1' } }), TIERS, {});
  await until(() => discord.activities().length === 1);
  t.advance(60000);
  p.updateFromSnapshot(base({ account: { rank: { tier: 14, rr: 48 } }, live: { phase: 'ingame', map: 'Haven', matchKey: 'm1' } }), TIERS, {});
  await until(() => discord.activities().length === 2);
  assert.deepEqual(discord.activities().map((a) => a.timestamps), [{ start: startNow }, { start: startNow }]);
  p.updateFromSnapshot(base(), TIERS, {});
  await until(() => discord.activities().length === 3);
  assert.equal(discord.activities()[2].timestamps, undefined);
  // not connected to the game: the status is cleared
  p.updateFromSnapshot({ status: 'no-client' }, TIERS, {});
  await until(() => discord.activities().length === 4);
  assert.equal(discord.activities()[3], null);
  p.stop();
  await discord.close();
});

(async () => {
  for (const run of pending) await run();
  fs.rmSync(dir, { recursive: true, force: true });
  if (failed) {
    console.log(`${failed} failed`);
    process.exit(1);
  }
  console.log('all discord checks passed');
})();
