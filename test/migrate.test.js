'use strict';
// Scoutboard → Entry: the old app folder is copied into the new one once (src/migrate.js).
//   node test/migrate.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { migrateUserData, MARKER } = require('../src/migrate');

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
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'entry-migrate-'));
const write = (p, text) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
};

function oldFolder(root) {
  const from = path.join(root, 'Scoutboard');
  write(path.join(from, 'settings.json'), '{"theme":"dark"}');
  write(path.join(from, 'accounts.json'), '{"accounts":[{"name":"a","password":"enc:AAAA"}]}');
  write(path.join(from, 'replays', 'r1.json'), '{}');
  write(path.join(from, 'Local Storage', 'leveldb', '000003.log'), 'scoutboard.reaction');
  write(path.join(from, 'Cache', 'Cache_Data', 'data_0'), 'cache');
  write(path.join(from, 'GPUCache', 'index'), 'gpu');
  write(path.join(from, 'SingletonLock'), 'lock');
  return from;
}

test('first start of Entry: everything is copied, caches and locks are not, the old folder stays', () => {
  const root = tmp();
  const from = oldFolder(root);
  const to = path.join(root, 'Entry');
  const r = migrateUserData({ from, to, now: () => 42 });
  assert.deepEqual(r, { migrated: true, reason: 'copied' });
  assert.equal(fs.readFileSync(path.join(to, 'settings.json'), 'utf8'), '{"theme":"dark"}');
  assert.match(fs.readFileSync(path.join(to, 'accounts.json'), 'utf8'), /enc:AAAA/, 'encrypted logins come along as they are');
  assert.ok(fs.existsSync(path.join(to, 'replays', 'r1.json')));
  assert.ok(fs.existsSync(path.join(to, 'Local Storage', 'leveldb', '000003.log')), 'window storage (bests, Neon Rush settings) comes along');
  assert.equal(fs.existsSync(path.join(to, 'Cache')), false);
  assert.equal(fs.existsSync(path.join(to, 'GPUCache')), false);
  assert.equal(fs.existsSync(path.join(to, 'SingletonLock')), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(to, MARKER), 'utf8')), { from: 'Scoutboard', at: 42 });
  assert.ok(fs.existsSync(path.join(from, 'settings.json')), 'the old folder is kept');
});

test('only once: a second start, or an Entry that already has settings, copies nothing', () => {
  const root = tmp();
  const from = oldFolder(root);
  const to = path.join(root, 'Entry');
  assert.equal(migrateUserData({ from, to }).migrated, true);
  fs.writeFileSync(path.join(to, 'settings.json'), '{"theme":"light"}');
  fs.writeFileSync(path.join(from, 'settings.json'), '{"theme":"system"}');
  assert.deepEqual(migrateUserData({ from, to }), { migrated: false, reason: 'already' });
  assert.equal(fs.readFileSync(path.join(to, 'settings.json'), 'utf8'), '{"theme":"light"}');
  const root2 = tmp();
  const from2 = oldFolder(root2);
  const to2 = path.join(root2, 'Entry');
  write(path.join(to2, 'settings.json'), '{"theme":"light"}');
  assert.equal(migrateUserData({ from: from2, to: to2 }).reason, 'already');
  assert.equal(fs.existsSync(path.join(to2, 'accounts.json')), false);
});

test('a folder Electron already started (lock files only) is filled in without overwriting', () => {
  const root = tmp();
  const from = oldFolder(root);
  const to = path.join(root, 'Entry');
  write(path.join(to, 'Preferences'), 'new');
  write(path.join(from, 'Preferences'), 'old');
  assert.equal(migrateUserData({ from, to }).migrated, true);
  assert.equal(fs.readFileSync(path.join(to, 'Preferences'), 'utf8'), 'new');
  assert.ok(fs.existsSync(path.join(to, 'accounts.json')));
});

test('nothing to do without an old folder, with the same folder or bad input', () => {
  const root = tmp();
  assert.equal(migrateUserData({ from: path.join(root, 'Scoutboard'), to: path.join(root, 'Entry') }).reason, 'no-old-data');
  assert.equal(fs.existsSync(path.join(root, 'Entry')), false);
  assert.equal(migrateUserData({ from: root, to: root }).reason, 'same');
  assert.equal(migrateUserData(null).reason, 'bad-input');
});

if (failed) {
  console.error('\nmigrate tests FAILED');
  process.exitCode = 1;
} else {
  console.log('\nmigrate tests passed');
}
