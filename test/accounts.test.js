'use strict';
// Standalone checks for the saved-accounts store: display fields, the
// encrypted password vault, copy-and-clear, sign-in info and match-history ids.
//   node test/accounts.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Accounts, sanitizeInput, toPublic, copyWithClear, ACCOUNT_LIMIT, PUBLIC_FIELDS, CLIPBOARD_CLEAR_MS } = require('../src/accounts');

let failed = false;
const pending = []; // checks that finish after a tick
const ok = (name) => console.log('ok', name);
const test = (name, fn) => {
  try {
    fn();
    ok(name);
  } catch (err) {
    failed = true;
    console.error('FAILED', name);
    console.error(err);
  }
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-accounts-'));
let n = 0;
const freshFile = () => path.join(dir, `accounts-${++n}.json`);
const onDisk = (file) => fs.readFileSync(file, 'utf8');

// Made-up Riot account IDs. They must never appear in anything the store returns.
const ID_A = '7f3c2a10-aaaa-4bbb-8ccc-000000000001';
const ID_B = '7f3c2a10-aaaa-4bbb-8ccc-000000000002';
const snapAccount = (over = {}) =>
  Object.assign({ name: 'Wren', tag: 'EUW', level: 87, region: 'eu', rank: { tier: 14, rr: 47, wins: 20, games: 41, peak: 16 } }, over);
/** A store with a clock and a "who is signed in" you can change. */
/** Fields every account has besides the display ones, with nothing known yet. */
const EXTRA = Object.freeze({ username: '', hasPassword: false, staySignedIn: null, sessionExpiresAt: null, penalty: null, penaltyEndsAt: null, hasMatches: false });
/**
 * A stand-in for Electron's safeStorage: reversible, but the stored bytes never
 * contain the password as text (the real one is Windows DPAPI).
 */
const fakeSafe = (available = true) => ({
  available,
  isEncryptionAvailable() {
    return this.available;
  },
  encryptString: (t) => Buffer.from('ENC:' + Buffer.from(t, 'utf8').toString('hex').split('').reverse().join(''), 'utf8'),
  decryptString: (b) => {
    const s = b.toString('utf8');
    if (!s.startsWith('ENC:')) throw new Error('bad data');
    return Buffer.from(s.slice(4).split('').reverse().join(''), 'hex').toString('utf8');
  },
});
const make = (opts = {}) => {
  const state = { current: null, time: 1000 };
  const store = new Accounts(
    Object.assign({ file: freshFile(), getCurrentId: () => state.current, now: () => (state.time += 1000) }, opts)
  );
  return { store, state };
};

try {
  test('unknown fields are dropped and never reach the file; no encryption means no password', () => {
    const { store } = make();
    // Without Windows encryption a password is refused, and nothing at all is saved.
    const refused = store.save({ name: 'Smurf', tag: 'NA1', password: 'hunter2-SECRET' });
    assert.deepEqual([refused.ok, refused.code], [false, 'NO_ENCRYPTION']);
    assert.equal(typeof refused.message, 'string');
    assert.equal(store.list().accounts.length, 0);
    const off = make({ safeStorage: fakeSafe(false) }).store;
    assert.equal(off.save({ name: 'Smurf', tag: 'NA1', password: 'hunter2-SECRET' }).code, 'NO_ENCRYPTION');
    assert.equal(off.list().accounts.length, 0);
    const r = store.save({
      name: 'Smurf',
      tag: 'NA1',
      region: 'na',
      tier: 21,
      rr: 55,
      level: 34,
      note: 'alt for duo',
      pass: 'hunter2-SECRET',
      pwd: 'hunter2-SECRET',
      hasPassword: true,
      hasMatches: true,
      email: 'someone@example.com',
      token: 'tok-SECRET',
      puuid: ID_A,
      key: 'f'.repeat(32),
      auto: true,
      current: true,
      updatedAt: 5,
      __proto__: { password: 'proto-SECRET' },
      nested: { password: 'deep-SECRET' },
    });
    assert.equal(r.ok, true);
    assert.deepEqual(Object.keys(r.account).sort(), [...PUBLIC_FIELDS].sort());
    assert.deepEqual(
      { ...r.account, id: 'x', updatedAt: 0 },
      { id: 'x', name: 'Smurf', tag: 'NA1', region: 'na', tier: 21, rr: 55, level: 34, note: 'alt for duo', ...EXTRA, auto: false, current: false, updatedAt: 0 }
    );
    const everything = onDisk(store.file) + JSON.stringify(store.list()) + JSON.stringify(r);
    for (const secret of ['SECRET', 'hunter2', 'password', 'email', 'example.com', 'token', 'nested', ID_A]) {
      assert.equal(everything.includes(secret), false, secret);
    }
    // An ID can't be planted from the window: the stored one stays empty and none is returned.
    assert.equal(JSON.parse(onDisk(store.file)).accounts[0].puuid, null);
    assert.equal((JSON.stringify(store.list()) + JSON.stringify(r)).includes('puuid'), false);
    // The signed-in flags can't be claimed from the window either.
    assert.equal(JSON.parse(onDisk(store.file)).accounts[0].key, null);
    assert.equal(store.list().accounts[0].auto, false);

    // The same holds for an edit...
    const e = store.save({ id: r.account.id, note: 'new note', pass: 'edit-SECRET', secret: { a: 1 } });
    assert.equal(e.ok, true);
    assert.equal(e.account.note, 'new note');
    assert.equal((onDisk(store.file) + JSON.stringify(e)).includes('SECRET'), false);
    // ...and for the cleaning step on its own.
    assert.deepEqual(sanitizeInput({ name: 'A', pwd: 'y', clearPassword: 'yes' }), { name: 'A' });
    assert.deepEqual(sanitizeInput({ username: '  me \n', password: ' sp ace ', clearPassword: true }), { username: 'me', password: ' sp ace ', clearPassword: true });
    assert.deepEqual(sanitizeInput({ password: 12345 }), {});
    const pub = toPublic({ id: 'a1', name: 'A', password: 'x', pw: 'RU5DOg==', puuid: ID_A, key: 'k' });
    assert.deepEqual(Object.keys(pub).sort(), [...PUBLIC_FIELDS].sort());
    assert.deepEqual([pub.hasPassword, pub.hasMatches], [true, true]);
    assert.equal(JSON.stringify(pub).includes(ID_A), false);
    assert.equal(JSON.stringify(pub).includes('RU5DOg'), false);
  });

  test('a hand-edited file cannot smuggle extra fields in', () => {
    const file = freshFile();
    fs.writeFileSync(
      file,
      JSON.stringify({
        accounts: [
          { id: 'abc123', name: 'Old', tag: 'ONE', tier: 99, rr: 'lots', level: -3, password: 'file-SECRET', auto: true },
          { id: 'abc123', name: 'SameId', tag: 'TWO', tier: 12 },
          { name: '', tag: 'NONAME' },
          'junk',
          null,
        ],
        password: 'top-SECRET',
      })
    );
    const store = new Accounts({ file });
    const { accounts } = store.list();
    assert.equal(accounts.length, 2);
    assert.deepEqual(
      { ...accounts[0], updatedAt: 0 },
      { id: 'abc123', name: 'Old', tag: 'ONE', region: '', tier: 0, rr: null, level: null, note: '', ...EXTRA, auto: false, current: false, updatedAt: 0 }
    );
    assert.notEqual(accounts[1].id, 'abc123');
    assert.equal(JSON.stringify(accounts).includes('SECRET'), false);
    store.save({ name: 'New', tag: 'X' });
    assert.equal(onDisk(file).includes('SECRET'), false);
    // Unreadable files start an empty list instead of failing.
    fs.writeFileSync(file, '{not json');
    assert.deepEqual(new Accounts({ file }).list(), { ok: true, accounts: [] });
    assert.deepEqual(new Accounts({ file: freshFile() }).list(), { ok: true, accounts: [] });
  });

  test('manual add: values are cleaned, the id is random', () => {
    const { store } = make();
    const a = store.save({ name: '  Night   Owl ', tag: '#owl1', region: 'EU', tier: '24', rr: '7', level: 120, note: 'x'.repeat(500) });
    assert.equal(a.ok, true);
    assert.equal(a.account.name, 'Night Owl');
    assert.equal(a.account.tag, 'owl1');
    assert.equal(a.account.region, 'eu');
    assert.equal(a.account.tier, 24);
    assert.equal(a.account.rr, 7);
    assert.equal(a.account.level, 120);
    assert.equal(a.account.note.length, 200);
    assert.equal(a.account.auto, false);
    assert.equal(a.account.current, false);
    assert.ok(a.account.updatedAt > 0);
    assert.match(a.account.id, /^[a-z0-9]{8,40}$/);

    // "Name#TAG" typed into the name box.
    const b = store.save({ name: 'Kite#SKY' });
    assert.deepEqual([b.account.name, b.account.tag, b.account.tier, b.account.rr, b.account.level, b.account.region, b.account.note], ['Kite', 'SKY', 0, null, null, '', '']);
    assert.notEqual(a.account.id, b.account.id);

    // Out-of-range or wrong-typed values fall back instead of being stored.
    const c = store.save({ name: 'x'.repeat(40), tag: 'toolongtag', region: 'Europe West', tier: 28, rr: -5, level: 'many', note: 7 });
    assert.deepEqual(
      [c.account.name.length, c.account.tag, c.account.region, c.account.tier, c.account.rr, c.account.level, c.account.note],
      [16, 'toolo', '', 0, null, null, '']
    );
    assert.equal(store.save({ name: 'Unused', tag: 'T1', tier: 1 }).account.tier, 0);
    assert.equal(store.save({ name: 'Radiant', tag: 'T27', tier: 27, rr: 812 }).account.rr, 812);

    const ids = new Set();
    for (let i = 0; i < 20; i++) ids.add(store.save({ name: 'P' + i, tag: 'T' }).account.id);
    assert.equal(ids.size, 20);

    for (const bad of [null, undefined, 'Name#TAG', 5, [], [{ name: 'A' }]]) assert.equal(store.save(bad).code, 'BAD_INPUT');
    for (const bad of [{}, { name: '' }, { name: '   ' }, { name: 5 }, { tag: 'ONLY' }, { name: '#TAG' }]) {
      const r = store.save(bad);
      assert.deepEqual([r.ok, r.code], [false, 'BAD_INPUT']);
      assert.equal(typeof r.message, 'string');
    }
    assert.equal(store.save({ name: 'night owl', tag: 'OWL1' }).code, 'DUPLICATE');
  });

  test('manual edit and remove', () => {
    const { store } = make();
    const a = store.save({ name: 'First', tag: 'AAA', tier: 10, rr: 20, level: 50, note: 'main' }).account;
    const b = store.save({ name: 'Second', tag: 'BBB' }).account;

    // One field at a time: the rest stay.
    let e = store.save({ id: a.id, tier: 11 });
    assert.equal(e.ok, true);
    assert.deepEqual([e.account.name, e.account.tag, e.account.tier, e.account.rr, e.account.level, e.account.note], ['First', 'AAA', 11, 20, 50, 'main']);
    assert.ok(e.account.updatedAt > a.updatedAt);
    e = store.save({ id: a.id, name: 'Renamed', tag: 'ZZZ', region: 'kr', rr: null, level: null, note: '' });
    assert.deepEqual(
      { ...e.account, updatedAt: 0 },
      { id: a.id, name: 'Renamed', tag: 'ZZZ', region: 'kr', tier: 11, rr: null, level: null, note: '', ...EXTRA, auto: false, current: false, updatedAt: 0 }
    );
    // Nothing changed: nothing written, same time.
    const same = store.save({ id: a.id, name: 'Renamed' });
    assert.equal(same.account.updatedAt, e.account.updatedAt);

    assert.equal(store.save({ id: a.id, name: '' }).code, 'BAD_INPUT');
    assert.equal(store.save({ id: a.id, name: 'second', tag: 'bbb' }).code, 'DUPLICATE');
    assert.equal(store.save({ id: 'a00000000000', name: 'Ghost' }).code, 'NOT_FOUND');
    for (const badId of ['../x', 'A B', 'x'.repeat(41), 7, {}]) assert.equal(store.save({ id: badId, name: 'Q' }).code, 'BAD_INPUT');
    assert.equal(store.list().accounts.length, 2);

    // Everything is still there after a restart.
    const again = new Accounts({ file: store.file });
    assert.deepEqual(again.list().accounts.map((x) => [x.id, x.name, x.tag]), [[a.id, 'Renamed', 'ZZZ'], [b.id, 'Second', 'BBB']]);

    assert.deepEqual(store.remove(a.id), { ok: true });
    assert.deepEqual(store.remove(a.id), { ok: true }); // already gone
    assert.deepEqual(store.list().accounts.map((x) => x.id), [b.id]);
    assert.deepEqual(new Accounts({ file: store.file }).list().accounts.map((x) => x.id), [b.id]);
    for (const badId of [null, undefined, '', '../x', 'has space', 5, {}]) assert.equal(store.remove(badId).code, 'BAD_INPUT');
    assert.equal(store.list().accounts.length, 1);
    assert.equal(fs.existsSync(store.file + '.tmp'), false);
  });

  test('the signed-in account is added once and then kept up to date', () => {
    const { store, state } = make();
    state.current = ID_A;
    assert.equal(store.upsertAuto(ID_A, snapAccount()), true);
    let list = store.list().accounts;
    assert.equal(list.length, 1);
    const first = list[0];
    assert.deepEqual(
      { ...first, id: 'x', updatedAt: 0 },
      { id: 'x', name: 'Wren', tag: 'EUW', region: 'eu', tier: 14, rr: 47, level: 87, note: '', ...EXTRA, hasMatches: true, auto: true, current: true, updatedAt: 0 }
    );

    // The same snapshot again and again (every few seconds): no change, no write.
    fs.utimesSync(store.file, new Date(1000), new Date(1000));
    for (let i = 0; i < 5; i++) assert.equal(store.upsertAuto(ID_A, snapAccount()), false);
    assert.equal(fs.statSync(store.file).mtimeMs, 1000);
    assert.equal(store.list().accounts[0].updatedAt, first.updatedAt);

    // Ranked up, levelled up, renamed: same entry, new values.
    assert.equal(store.upsertAuto(ID_A, snapAccount({ name: 'Wren2', tag: 'NEW', level: 88, rank: { tier: 15, rr: 12 } })), true);
    list = store.list().accounts;
    assert.equal(list.length, 1);
    assert.equal(list[0].id, first.id);
    assert.deepEqual([list[0].name, list[0].tag, list[0].tier, list[0].rr, list[0].level], ['Wren2', 'NEW', 15, 12, 88]);
    assert.ok(list[0].updatedAt > first.updatedAt);

    // Rank or level missing for a moment: the last known values stay.
    assert.equal(store.upsertAuto(ID_A, snapAccount({ name: 'Wren2', tag: 'NEW', level: null, rank: null })), false);
    assert.deepEqual([store.list().accounts[0].tier, store.list().accounts[0].rr, store.list().accounts[0].level], [15, 12, 88]);

    // A note is yours; the other fields follow the game, whatever the window sends.
    const e = store.save({ id: first.id, name: 'Hacked', tag: 'XXX', tier: 27, rr: 999, level: 1, region: 'kr', note: 'my main' });
    assert.equal(e.ok, true);
    assert.deepEqual([e.account.name, e.account.tag, e.account.tier, e.account.rr, e.account.level, e.account.region, e.account.note, e.account.auto], ['Wren2', 'NEW', 15, 12, 88, 'eu', 'my main', true]);
    store.upsertAuto(ID_A, snapAccount({ name: 'Wren2', tag: 'NEW', level: 89, rank: { tier: 15, rr: 30 } }));
    assert.equal(store.list().accounts[0].note, 'my main');
    assert.equal(store.list().accounts.length, 1);

    // After a restart it is still one entry, recognised again.
    const again = new Accounts({ file: store.file, getCurrentId: () => ID_A });
    assert.equal(again.upsertAuto(ID_A, snapAccount({ name: 'Wren2', tag: 'NEW', level: 89, rank: { tier: 15, rr: 30 } })), false);
    assert.equal(again.list().accounts.length, 1);
    assert.equal(again.list().accounts[0].current, true);

    // Half-loaded or missing information is ignored.
    for (const bad of [null, undefined, 'x', {}, { name: 'You', tag: '' }, { name: '', tag: 'T' }]) assert.equal(store.upsertAuto(ID_A, bad), false);
    for (const badId of [null, undefined, '', 5]) assert.equal(store.upsertAuto(badId, snapAccount()), false);
    assert.equal(store.list().accounts.length, 1);
  });

  test('only real, connected snapshots save the account', () => {
    const { store } = make();
    const snap = (over) => Object.assign({ demo: false, status: 'connected', account: snapAccount() }, over);
    assert.equal(store.upsertFromSnapshot(snap({ demo: true }), ID_A), false);
    assert.equal(store.upsertFromSnapshot(snap({ status: 'no-client' }), ID_A), false);
    assert.equal(store.upsertFromSnapshot(snap({ status: 'error' }), ID_A), false);
    assert.equal(store.upsertFromSnapshot(snap({ account: null }), ID_A), false);
    assert.equal(store.upsertFromSnapshot(snap(), null), false);
    assert.equal(store.upsertFromSnapshot(null, ID_A), false);
    assert.equal(store.list().accounts.length, 0);
    assert.equal(store.upsertFromSnapshot(snap({ clientOnly: true }), ID_A), true); // Riot Client only, game closed
    assert.equal(store.list().accounts.length, 1);
  });

  test('`current` is worked out when listing, and the current account comes first', () => {
    const { store, state } = make();
    store.save({ name: 'Manual', tag: 'ONE' });
    store.upsertAuto(ID_A, snapAccount());
    store.upsertAuto(ID_B, snapAccount({ name: 'Other', tag: 'TWO' }));
    const cur = () => store.list().accounts.map((a) => [a.name, a.current, a.auto]);

    assert.deepEqual(cur(), [['Manual', false, false], ['Wren', false, true], ['Other', false, true]]); // nobody signed in
    state.current = ID_A;
    assert.deepEqual(cur(), [['Wren', true, true], ['Manual', false, false], ['Other', false, true]]);
    state.current = ID_B;
    assert.deepEqual(cur(), [['Other', true, true], ['Manual', false, false], ['Wren', false, true]]);
    state.current = 'someone-else-entirely';
    assert.deepEqual(cur().map((r) => r[1]), [false, false, false]);
    state.current = ID_A;
    // Not stored: the file says nothing about who is signed in.
    assert.equal(onDisk(store.file).includes('current'), false);
    // save() answers with the flag too.
    const wren = store.list().accounts[0];
    assert.equal(store.save({ id: wren.id, note: 'hi' }).account.current, true);
    // A lookup that fails counts as "nobody".
    const broken = new Accounts({ file: store.file, getCurrentId: () => { throw new Error('gone'); } });
    assert.deepEqual(broken.list().accounts.map((a) => a.current), [false, false, false]);
  });

  test('an account typed in by hand becomes the automatic one when you sign in to it', () => {
    const { store, state } = make();
    const typed = store.save({ name: 'wren', tag: 'euw', tier: 3, note: 'typed first' }).account;
    state.current = ID_A;
    assert.equal(store.upsertAuto(ID_A, snapAccount()), true);
    const list = store.list().accounts;
    assert.equal(list.length, 1);
    assert.deepEqual(
      { ...list[0], updatedAt: 0 },
      { id: typed.id, name: 'Wren', tag: 'EUW', region: 'eu', tier: 14, rr: 47, level: 87, note: 'typed first', ...EXTRA, hasMatches: true, auto: true, current: true, updatedAt: 0 }
    );
    // Renamed to the name of another hand-typed entry: the two merge instead of doubling up.
    store.save({ name: 'Later', tag: 'NAME', note: 'kept note' });
    store.save({ id: typed.id, note: '' });
    store.upsertAuto(ID_A, snapAccount({ name: 'Later', tag: 'NAME' }));
    assert.deepEqual(store.list().accounts.map((a) => [a.id, a.name, a.note, a.auto]), [[typed.id, 'Later', 'kept note', true]]);
  });

  test('a removed signed-in account does not come back by itself', () => {
    const { store, state } = make();
    state.current = ID_A;
    store.upsertAuto(ID_A, snapAccount());
    const id = store.list().accounts[0].id;
    assert.deepEqual(store.remove(id), { ok: true });
    assert.equal(store.upsertAuto(ID_A, snapAccount({ level: 90 })), false);
    assert.equal(store.list().accounts.length, 0);
    const again = new Accounts({ file: store.file, getCurrentId: () => ID_A });
    assert.equal(again.upsertAuto(ID_A, snapAccount()), false);
    assert.equal(again.list().accounts.length, 0);
    // Another account is unaffected, and typing the removed one back in brings it back for good.
    assert.equal(again.upsertAuto(ID_B, snapAccount({ name: 'Other', tag: 'TWO' })), true);
    assert.equal(again.save({ name: 'Wren', tag: 'EUW' }).ok, true);
    assert.equal(again.upsertAuto(ID_A, snapAccount()), true);
    const wren = again.list().accounts.find((a) => a.name === 'Wren');
    assert.deepEqual([wren.auto, wren.current, wren.tier], [true, true, 14]);
    assert.equal(again.list().accounts.length, 2);
  });

  test('limits: 30 accounts, 200-character notes', () => {
    assert.equal(ACCOUNT_LIMIT, 30);
    const { store } = make();
    for (let i = 0; i < 30; i++) assert.equal(store.save({ name: 'Acc' + i, tag: 'T' + i }).ok, true);
    const over = store.save({ name: 'OneTooMany', tag: 'X' });
    assert.deepEqual([over.ok, over.code], [false, 'LIMIT']);
    assert.match(over.message, /30/);
    assert.equal(store.upsertAuto(ID_A, snapAccount()), false); // full: nothing is pushed out to make room
    assert.equal(store.list().accounts.length, 30);
    assert.equal(JSON.parse(onDisk(store.file)).accounts.length, 30);
    // Editing still works when full, and removing one makes room again.
    const first = store.list().accounts[0];
    assert.equal(store.save({ id: first.id, note: 'n'.repeat(201) }).account.note.length, 200);
    store.remove(first.id);
    assert.equal(store.upsertAuto(ID_A, snapAccount()), true);
    assert.equal(store.list().accounts.length, 30);
    // A file with more than the limit is cut down on load.
    const file = freshFile();
    fs.writeFileSync(file, JSON.stringify({ accounts: Array.from({ length: 80 }, (_, i) => ({ id: 'id' + (1000 + i), name: 'N' + i, tag: 'T' })) }));
    assert.equal(new Accounts({ file }).list().accounts.length, 30);
    // Multi-line notes keep their line breaks; other control characters go.
    const s2 = make().store;
    assert.equal(s2.save({ name: 'Note', tag: 'T', note: ' line one\r\nline\ttwo\u0000 ' }).account.note, 'line one\nline two');
  });

  test('no account IDs in anything the store returns', () => {
    const { store, state } = make();
    state.current = ID_A;
    store.upsertAuto(ID_A, snapAccount());
    store.upsertAuto(ID_B, snapAccount({ name: 'Other', tag: 'TWO' }));
    const m = store.save({ name: 'Manual', tag: 'ONE', puuid: ID_B, id: undefined });
    const cur = store.list().accounts[0];
    const outputs = [store.list(), m, store.save({ id: cur.id, note: 'n' }), store.save({ id: 'nope', name: 'x' }), store.remove(m.account.id), store.remove('../bad')];
    const text = JSON.stringify(outputs);
    const file = JSON.parse(onDisk(store.file));
    const keys = file.accounts.map((a) => a.key).filter(Boolean);
    assert.equal(keys.length, 2);
    for (const secret of [ID_A, ID_B, ID_A.replace(/-/g, ''), ...keys, '"key"', 'puuid', 'hidden', '"pw"']) assert.equal(text.includes(secret), false, secret);
    for (const a of store.list().accounts) {
      assert.deepEqual(Object.keys(a).sort(), [...PUBLIC_FIELDS].sort());
      assert.equal(/[0-9a-f]{8}-[0-9a-f]{4}-/.test(JSON.stringify(a)), false);
      assert.equal(keys.includes(a.id), false);
    }
    // The file keeps the ID of accounts you signed in to (for their match history,
    // main process only) next to the one-way fingerprint that recognises them.
    for (const k of keys) assert.match(k, /^[0-9a-f]{32}$/);
    assert.deepEqual(file.accounts.filter((a) => a.key).map((a) => a.puuid).sort(), [ID_A, ID_B].sort());
    // A hand-edited file can't pair an ID with someone else's fingerprint.
    const swapped = JSON.parse(onDisk(store.file));
    const autos = swapped.accounts.filter((a) => a.key);
    [autos[0].puuid, autos[1].puuid] = [autos[1].puuid, autos[0].puuid];
    swapped.accounts.push({ id: 'typed1', name: 'Typed', tag: 'T', puuid: 'not-an-id' });
    fs.writeFileSync(store.file, JSON.stringify(swapped));
    const re = new Accounts({ file: store.file });
    for (const a of re.list().accounts) assert.equal(a.hasMatches, false, a.name);
    assert.equal(Accounts.keyFor(ID_A), Accounts.keyFor(ID_A.toUpperCase()));
    assert.notEqual(Accounts.keyFor(ID_A), Accounts.keyFor(ID_B));
  });

  test('a write that fails changes nothing and says so', () => {
    const missing = path.join(dir, 'no-such-folder', 'accounts.json');
    const store = new Accounts({ file: missing });
    const r = store.save({ name: 'Nowhere', tag: 'T' });
    assert.deepEqual([r.ok, r.code], [false, 'WRITE']);
    assert.equal(store.list().accounts.length, 0);
    assert.equal(store.upsertAuto(ID_A, snapAccount()), false);
    assert.equal(store.list().accounts.length, 0);
    // No file at all: kept in memory only.
    const mem = new Accounts({});
    assert.equal(mem.save({ name: 'Mem', tag: 'T' }).ok, true);
    assert.equal(mem.list().accounts.length, 1);
  });

  test('passwords: encrypted on disk, never in a list, kept, replaced or cleared', () => {
    const safe = fakeSafe();
    const { store } = make({ safeStorage: safe });
    const pw = 'Tr0ub4dor & 3 spaces ';
    const r = store.save({ name: 'Vault', tag: 'V1', username: 'vault_login', password: pw });
    assert.equal(r.ok, true);
    assert.deepEqual([r.account.username, r.account.hasPassword], ['vault_login', true]);
    const disk = onDisk(store.file);
    assert.equal(disk.includes(pw), false);
    assert.equal(disk.includes('Tr0ub4dor'), false);
    assert.equal(disk.includes('password'), false);
    assert.equal(JSON.parse(disk).accounts[0].pw, safe.encryptString(pw).toString('base64'));
    for (const out of [store.list(), r]) {
      const text = JSON.stringify(out);
      assert.equal(text.includes('Tr0ub4dor'), false);
      assert.equal(text.includes(JSON.parse(disk).accounts[0].pw), false);
      assert.equal(text.includes('"pw"'), false);
    }
    // Reveal and copy read it back exactly, spaces and all.
    const id = r.account.id;
    assert.deepEqual(store.reveal(id), { ok: true, password: pw });
    assert.deepEqual(store.loginField(id, 'password'), { ok: true, value: pw });
    assert.deepEqual(store.loginField(id, 'username'), { ok: true, value: 'vault_login' });
    // Still there after a restart (same Windows account).
    const again = new Accounts({ file: store.file, safeStorage: safe });
    assert.deepEqual(again.reveal(id), { ok: true, password: pw });
    assert.equal(again.list().accounts[0].hasPassword, true);
    // Empty password keeps it; a new one replaces it; clearPassword removes it.
    assert.equal(store.save({ id, password: '', note: 'n' }).account.hasPassword, true);
    assert.deepEqual(store.reveal(id), { ok: true, password: pw });
    store.save({ id, password: 'second-one' });
    assert.deepEqual(store.reveal(id), { ok: true, password: 'second-one' });
    const cleared = store.save({ id, clearPassword: true });
    assert.equal(cleared.account.hasPassword, false);
    assert.equal(store.reveal(id).code, 'NO_PASSWORD');
    assert.equal(JSON.parse(onDisk(store.file)).accounts[0].pw, null);
    // Bad input.
    assert.equal(store.save({ id, password: 'x'.repeat(129) }).code, 'BAD_INPUT');
    assert.equal(store.save({ id, password: 'tab\there' }).code, 'BAD_INPUT');
    assert.equal(store.reveal(id).code, 'NO_PASSWORD'); // nothing changed
    for (const bad of [null, '../x', 5]) assert.equal(store.reveal(bad).code, 'BAD_INPUT');
    assert.equal(store.reveal('a00000000000').code, 'NOT_FOUND');
    assert.equal(store.loginField(id, 'email').code, 'BAD_INPUT');
    store.save({ id, username: '' });
    assert.equal(store.loginField(id, 'username').code, 'NO_USERNAME');
    // Saved under another Windows account (can't be decrypted here): a clear error, no crash.
    const w = make({ safeStorage: safe }).store;
    const v = w.save({ name: 'Other', tag: 'PC', password: 'abc' }).account;
    const data = JSON.parse(onDisk(w.file));
    data.accounts[0].pw = Buffer.from('not ours').toString('base64');
    fs.writeFileSync(w.file, JSON.stringify(data));
    assert.equal(new Accounts({ file: w.file, safeStorage: safe }).reveal(v.id).code, 'DECRYPT');
    // Encryption gone later: saved passwords can't be read, and none are written.
    safe.available = false;
    assert.equal(again.reveal(id).code, 'NO_ENCRYPTION');
    assert.equal(again.save({ id, password: 'new' }).code, 'NO_ENCRYPTION');
  });

  test('username and password can be set on an account Scoutboard filled in itself', () => {
    const { store, state } = make({ safeStorage: fakeSafe() });
    state.current = ID_A;
    store.upsertAuto(ID_A, snapAccount());
    const id = store.list().accounts[0].id;
    const e = store.save({ id, username: 'wren_login', password: 'pw-123', name: 'Ignored' });
    assert.deepEqual([e.account.name, e.account.username, e.account.hasPassword], ['Wren', 'wren_login', true]);
    // A typed account with a login that you then sign in to keeps the login.
    const t = make({ safeStorage: fakeSafe() });
    t.store.save({ name: 'Wren', tag: 'EUW', username: 'typed_login', password: 'typed-pw' });
    t.store.upsertAuto(ID_A, snapAccount());
    const merged = t.store.list().accounts[0];
    assert.deepEqual([merged.auto, merged.username, merged.hasPassword], [true, 'typed_login', true]);
    assert.equal(t.store.reveal(merged.id).password, 'typed-pw');
  });

  test('copyWithClear: copies, then clears after 30 s only if the clipboard still holds it', () => {
    assert.equal(CLIPBOARD_CLEAR_MS, 30000);
    const board = { text: 'before', cleared: 0, writeText(t) { this.text = t; }, readText() { return this.text; }, clear() { this.text = ''; this.cleared++; } };
    let timer = null;
    const timers = { setTimeout: (fn, ms) => ((timer = { fn, ms }), 1), clearTimeout() {} };
    copyWithClear(board, 'hunter2', { timers });
    assert.equal(board.text, 'hunter2');
    assert.equal(timer.ms, 30000);
    timer.fn();
    assert.deepEqual([board.text, board.cleared], ['', 1]);
    // You copied something else since: it stays.
    copyWithClear(board, 'hunter2', { timers });
    board.text = 'something you copied';
    timer.fn();
    assert.deepEqual([board.text, board.cleared], ['something you copied', 1]);
    // No clear(): an empty string is written instead; a failing clipboard is ignored.
    const plain = { text: '', writeText(t) { this.text = t; }, readText() { return this.text; } };
    copyWithClear(plain, 'user', { timers });
    timer.fn();
    assert.equal(plain.text, '');
    copyWithClear({ writeText() {}, readText() { throw new Error('busy'); } }, 'x', { timers });
    timer.fn();
    // A clipboard that answers asynchronously (some Electron builds) is cleared too.
    const asyncBoard = { text: '', cleared: 0, writeText(t) { this.text = t; }, readText() { return Promise.resolve(this.text); }, clear() { this.text = ''; this.cleared++; } };
    copyWithClear(asyncBoard, 'pw', { timers });
    timer.fn();
    pending.push(Promise.resolve().then(() => Promise.resolve()).then(() => assert.deepEqual([asyncBoard.text, asyncBoard.cleared], ['', 1])));
    const asyncOther = Object.assign({}, asyncBoard, { cleared: 0 });
    copyWithClear(asyncOther, 'pw', { timers });
    asyncOther.text = 'mine';
    timer.fn();
    pending.push(Promise.resolve().then(() => Promise.resolve()).then(() => assert.deepEqual([asyncOther.text, asyncOther.cleared], ['mine', 0])));
    // Real timers by default (cleared right away here).
    const h = copyWithClear(plain, 'x');
    clearTimeout(h);
  });

  test('stay signed in, its expiry and penalties are kept with the signed-in account', () => {
    const { store, state } = make();
    state.current = ID_A;
    store.upsertAuto(ID_A, snapAccount());
    store.upsertAuto(ID_B, snapAccount({ name: 'Other', tag: 'TWO' }));
    const expires = Date.now() + 20 * 86400000;
    assert.equal(store.setSession(ID_A, { staySignedIn: true, sessionExpiresAt: expires }), true);
    fs.utimesSync(store.file, new Date(1000), new Date(1000));
    assert.equal(store.setSession(ID_A, { staySignedIn: true, sessionExpiresAt: expires }), false); // no change, no write
    assert.equal(fs.statSync(store.file).mtimeMs, 1000);
    let a = store.list().accounts.find((x) => x.name === 'Wren');
    assert.deepEqual([a.staySignedIn, a.sessionExpiresAt], [true, expires]);
    // Penalty: shown while it runs, gone once it ends.
    const ends = Date.now() + 5 * 60000;
    store.setSession(ID_A, { penalty: 'Queue restriction', penaltyEndsAt: ends });
    a = store.list().accounts.find((x) => x.name === 'Wren');
    assert.deepEqual([a.penalty, a.penaltyEndsAt], ['Queue restriction', ends]);
    store.setSession(ID_A, { penalty: 'Queue restriction', penaltyEndsAt: 5000 });
    a = store.list().accounts.find((x) => x.name === 'Wren');
    assert.deepEqual([a.penalty, a.penaltyEndsAt], [null, null]);
    store.setSession(ID_A, { penalty: 'Ranked restriction', penaltyEndsAt: null }); // no end known
    assert.equal(store.list().accounts.find((x) => x.name === 'Wren').penalty, 'Ranked restriction');
    store.setSession(ID_A, { penalty: null });
    assert.equal(store.list().accounts.find((x) => x.name === 'Wren').penalty, null);
    // Kept after switching and after a restart; the other account is untouched.
    store.setSession(ID_A, { staySignedIn: false, sessionExpiresAt: null });
    const again = new Accounts({ file: store.file });
    a = again.list().accounts.find((x) => x.name === 'Wren');
    assert.deepEqual([a.staySignedIn, a.sessionExpiresAt], [false, null]);
    const b = again.list().accounts.find((x) => x.name === 'Other');
    assert.deepEqual([b.staySignedIn, b.sessionExpiresAt, b.penalty], [null, null, null]);
    // Wrong types fall back to unknown; unknown accounts and junk are ignored.
    store.setSession(ID_A, { staySignedIn: 'yes', sessionExpiresAt: 'soon' });
    a = store.list().accounts.find((x) => x.name === 'Wren');
    assert.deepEqual([a.staySignedIn, a.sessionExpiresAt], [null, null]);
    assert.equal(store.setSession('someone-else', { staySignedIn: true }), false);
    assert.equal(store.setSession(null, { staySignedIn: true }), false);
    assert.equal(store.setSession(ID_A, null), false);
    // Not settable from the window.
    const m = store.save({ name: 'Typed', tag: 'T', staySignedIn: true, sessionExpiresAt: 5, penalty: 'x' }).account;
    assert.deepEqual([m.staySignedIn, m.sessionExpiresAt, m.penalty], [null, null, null]);
  });

  test('match history: the account ID is found main-side and never returned', () => {
    const met = new Map([['kite#sky', ID_B]]);
    const { store, state } = make({ findPlayerId: (name, tag) => met.get(`${name}#${tag}`.toLowerCase()) || null });
    state.current = ID_A;
    store.upsertAuto(ID_A, snapAccount());
    const wren = store.list().accounts[0];
    assert.equal(wren.hasMatches, true);
    assert.equal(store.matchIdFor(wren.id), ID_A);
    // A typed account: a player you have met under that Riot ID.
    const kite = store.save({ name: 'Kite', tag: 'SKY' }).account;
    assert.equal(kite.hasMatches, true);
    assert.equal(store.matchIdFor(kite.id), ID_B);
    // Renamed to someone else: the link is dropped (and looked up again).
    store.save({ id: kite.id, name: 'Nobody', tag: 'X' });
    assert.equal(store.matchIdFor(kite.id), null);
    assert.equal(store.list().accounts.find((a) => a.id === kite.id).hasMatches, false);
    const stranger = store.save({ name: 'Stranger', tag: 'Q' }).account;
    assert.equal(stranger.hasMatches, false);
    assert.equal(store.matchIdFor(stranger.id), null);
    for (const bad of [null, '../x', 'a00000000000']) assert.equal(store.matchIdFor(bad), null);
    const text = JSON.stringify([store.list(), kite, stranger]);
    for (const secret of [ID_A, ID_B, 'puuid']) assert.equal(text.includes(secret), false, secret);
    // A failing lookup counts as not found.
    const broken = make({ findPlayerId: () => { throw new Error('gone'); } }).store;
    assert.equal(broken.save({ name: 'Kite', tag: 'SKY' }).account.hasMatches, false);
  });
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

Promise.all(pending).then(
  () => {
    console.log('ok async clipboard checks');
    if (failed) process.exit(1);
  },
  (err) => {
    console.error('FAILED async clipboard checks');
    console.error(err);
    process.exit(1);
  }
);
