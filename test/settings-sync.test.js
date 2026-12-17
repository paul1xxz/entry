'use strict';
// Settings sync: the settings format (src/riot/prefs.js), the client's two
// dedicated settings requests, and the profile store (src/settings-sync.js),
// against the pretend Riot Client in mock-riot.js.
//   node test/settings-sync.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const prefs = require('../src/riot/prefs');
const { RiotClient, RiotError, prefsHostsFor, PREFS_HOSTS } = require('../src/riot/client');
const { SettingsSync, fingerprint, MESSAGES } = require('../src/settings-sync');
const { fingerprint: serviceFp } = require('../src/riot/service');
const mockRiot = require('./mock-riot');

let passed = 0;
function ok(name) {
  passed++;
  console.log('  ok  ' + name);
}

// Made-up settings documents in Riot's shape.
const crosshairs = (name) => JSON.stringify({ CurrentProfile: 1, Profiles: [{ ProfileName: 'Default' }, { ProfileName: name, Primary: { bHasOutline: false } }] });
function settingsDoc({ sens, ads, scoped, crosshair, keys, mic, seen }) {
  const floats = [{ settingEnum: 'EAresFloatSettingName::MouseSensitivity', value: sens }];
  if (ads !== undefined) floats.push({ settingEnum: 'EAresFloatSettingName::MouseSensitivityADS', value: ads });
  if (scoped !== undefined) floats.push({ settingEnum: 'EAresFloatSettingName::MouseSensitivityZoomed', value: scoped });
  floats.push({ settingEnum: 'EAresFloatSettingName::MinimapZoom', value: 0.9 });
  return {
    actionMappings: keys.map((k, i) => ({ alt: false, bindIndex: 0, characterName: '', cmd: false, ctrl: false, key: k, name: 'Action' + i, shift: false })),
    axisMappings: [],
    boolSettings: [
      { settingEnum: 'EAresBoolSettingName::MinimapRotates', value: true },
      { settingEnum: 'EAresBoolSettingName::HasSeenPhotoSensitivityWarning', value: seen },
    ],
    floatSettings: floats,
    intSettings: [{ settingEnum: 'EAresIntSettingName::MicSensitivityThreshold', value: 40 }],
    stringSettings: [
      { settingEnum: 'EAresStringSettingName::SavedCrosshairProfileData', value: crosshairs(crosshair) },
      { settingEnum: 'EAresStringSettingName::VoiceDeviceCaptureHandle', value: mic },
    ],
    roamingSetttingsVersion: 1,
    settingsProfiles: [],
  };
}

(async () => {
  // ---------------- prefs.js (pure) ----------------
  const A = settingsDoc({ sens: 0.35, ads: 1, scoped: 0.9, crosshair: 'Main dot', keys: ['W', 'A', 'S', 'D', 'SpaceBar'], mic: 'mic-of-pc-1', seen: true });
  const B = settingsDoc({ sens: 0.6, crosshair: 'Old cross', keys: ['W', 'A'], mic: 'mic-of-pc-2', seen: false });

  const enc = prefs.encode(A);
  assert.match(enc, /^[A-Za-z0-9+/]+=*$/);
  assert.deepEqual(JSON.parse(zlib.inflateRawSync(Buffer.from(enc, 'base64')).toString('utf8')), A); // raw deflate + base64
  assert.deepEqual(prefs.decode(enc), A);
  assert.deepEqual(prefs.decode({ type: 'Ares.PlayerSettings', data: enc, modified: 1 }), A); // server envelope
  assert.deepEqual(prefs.decode({ data: A, modified: 1, type: 'Ares.PlayerSettings' }), A); // local Riot Client shape
  assert.deepEqual(prefs.decode(A), A);
  assert.deepEqual(prefs.decode({}), {});
  const zlibWrapped = zlib.deflateSync(Buffer.from(JSON.stringify(A))).toString('base64'); // zlib header: not Riot's format
  for (const bad of [null, 42, '', '!!!', 'aGVsbG8=', zlibWrapped, { data: 'x' }, { type: 'Ares.PlayerSettings' }, { floatSettings: 'no' }, { boolSettings: [{ value: true }] }, [], { data: [1] }]) {
    assert.throws(() => prefs.decode(bad), (e) => e instanceof prefs.PrefsError && e.code === 'BAD_DATA', JSON.stringify(bad));
  }
  assert.throws(() => prefs.encode({ floatSettings: 3 }), (e) => e.code === 'BAD_DATA');
  assert.throws(() => prefs.encode(null), (e) => e.code === 'BAD_DATA');
  ok('settings decode/encode: base64 of raw-deflated JSON, all three shapes, junk refused');

  assert.deepEqual(prefs.summarize(A), { sensitivity: 0.35, adsSensitivity: 1, scopedSensitivity: 0.9, crosshairCode: null, crosshairName: 'Main dot', keybindCount: 5, settingCount: 9 });
  assert.deepEqual(prefs.summarize(B), { sensitivity: 0.6, adsSensitivity: null, scopedSensitivity: null, crosshairCode: null, crosshairName: 'Old cross', keybindCount: 2, settingCount: 7 });
  assert.deepEqual(prefs.summarize({}), { sensitivity: null, adsSensitivity: null, scopedSensitivity: null, crosshairCode: null, crosshairName: null, keybindCount: 0, settingCount: 0 });
  assert.deepEqual(prefs.summarize(null).settingCount, 0);
  const withCode = JSON.parse(JSON.stringify(A));
  withCode.stringSettings[0].value = JSON.stringify({ currentProfile: 0, profiles: [{ profileName: 'Coded', code: '0;P;c;5;h;0;f;0;0l;4' }] });
  assert.deepEqual([prefs.summarize(withCode).crosshairCode, prefs.summarize(withCode).crosshairName], ['0;P;c;5;h;0;f;0;0l;4', 'Coded']);
  withCode.stringSettings[0].value = '{not json';
  assert.deepEqual([prefs.summarize(withCode).crosshairCode, prefs.summarize(withCode).crosshairName], [null, null]);
  ok('summary: sensitivity, ADS and scoped multipliers, crosshair name, counts; unknown is null, codes never invented');

  assert.equal(prefs.isMachineSpecific('EAresStringSettingName::VoiceDeviceCaptureHandle'), true);
  assert.equal(prefs.isMachineSpecific('EAresBoolSettingName::HasSeenPhotoSensitivityWarning'), true);
  assert.equal(prefs.isMachineSpecific('EAresFloatSettingName::MouseSensitivity'), false);
  const merged = prefs.mergeForApply(A, B);
  const strings = Object.fromEntries(merged.stringSettings.map((s) => [prefs.shortName(s.settingEnum), s.value]));
  assert.equal(strings.VoiceDeviceCaptureHandle, 'mic-of-pc-2'); // the target keeps its own microphone
  assert.equal(merged.boolSettings.find((s) => /HasSeen/.test(s.settingEnum)).value, false);
  assert.equal(prefs.summarize(merged).sensitivity, 0.35);
  assert.equal(prefs.summarize(merged).crosshairName, 'Main dot');
  assert.equal(A.stringSettings[1].value, 'mic-of-pc-1'); // inputs untouched
  assert.ok(prefs.sameSettings(merged, Object.assign({}, merged, { boolSettings: merged.boolSettings.slice().reverse() })));
  assert.ok(!prefs.sameSettings(A, B));
  assert.ok(!prefs.sameSettings(null, null));
  assert.throws(() => prefs.mergeForApply('nope', B), (e) => e.code === 'BAD_DATA');
  ok('copying keeps the target account’s own devices and seen-flags; comparison ignores list order');

  // ---------------- client: the two settings requests ----------------
  const mock = await mockRiot.start();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-sync-'));
  try {
    mock.writeLockfile();
    mock.state.gameRunning = false; // Riot Client open, game closed
    const you = mock.ids.P[0];
    const alt = '00000000-0000-4000-8000-0000000000aa'; // a second account of yours
    const client = new RiotClient({ lockfilePath: mock.lockfilePath, urls: mock.urls, getClientVersion: async () => 'release-test' });
    const prefsLog = () => mock.state.log.filter((r) => r.where === 'prefs');

    assert.equal(await client.prefsSession(), you);
    assert.deepEqual(await client.getSettings(), {}); // never saved anything: defaults
    mock.setPrefs(you, A);
    assert.deepEqual(await client.getSettings(), A);
    assert.equal(await client.putSettings(B), true);
    assert.deepEqual(mock.getPrefs(you), B);
    const put = prefsLog().filter((r) => r.method === 'PUT');
    assert.equal(put.length, 1);
    assert.equal(put[0].path, 'playerPref/v3/savePreference');
    const body = JSON.parse(put[0].body);
    assert.deepEqual(Object.keys(body).sort(), ['data', 'type']);
    assert.equal(body.type, 'Ares.PlayerSettings');
    assert.deepEqual(prefs.decode(body.data), B);
    const before = mock.state.log.length;
    for (const bad of [null, 'x', { floatSettings: 1 }, [1]]) await assert.rejects(client.putSettings(bad), (e) => e instanceof RiotError && e.code === 'BAD_INPUT');
    assert.equal(mock.state.log.length, before, 'nothing sent for a bad document');
    for (const [kind, method, suffix] of [['prefs', 'PUT', 'playerPref/v3/savePreference'], ['prefs', 'GET', 'playerPref/v3/getPreference/Ares.PlayerSettings'], ['pd', 'PUT', 'playerPref/v3/savePreference']]) {
      await assert.rejects(client.remote(kind, suffix, { method }), (e) => e.code === 'BLOCKED');
    }
    ok('getSettings/putSettings use the preferences server with the signed-in token; remote() still refuses them');

    // an expired token is refreshed once; a host that is down falls through to the next
    mock.state.tokenGen = 2;
    assert.deepEqual(await client.getSettings(), B);
    const dead = 'http://127.0.0.1:9/prefs';
    const c2 = new RiotClient({ lockfilePath: mock.lockfilePath, urls: Object.assign({}, mock.urls, { prefs: [dead, mock.prefsUrl] }) });
    await c2.prefsSession();
    assert.deepEqual(await c2.getSettings(), B);
    mock.state.prefsDown = true;
    await assert.rejects(c2.getSettings(), (e) => e instanceof RiotError && e.code === 'HTTP');
    mock.state.prefsDown = false;
    mock.state.prefsGarbage = true; // an unreadable answer is an error, never "no settings"
    await assert.rejects(client.getSettings(), (e) => e instanceof RiotError && e.code === 'BAD_DATA');
    mock.state.prefsGarbage = false;
    assert.deepEqual(prefsHostsFor('eu'), [PREFS_HOSTS.euc1, PREFS_HOSTS.usw2, PREFS_HOSTS.global]);
    assert.deepEqual(prefsHostsFor('na'), [PREFS_HOSTS.usw2, PREFS_HOSTS.euc1, PREFS_HOSTS.global]);
    assert.ok(Object.values(PREFS_HOSTS).every((h) => /^https:\/\/[a-z0-9.-]+\.(pvp\.net|riotgames\.com)$/.test(h)));
    // a token for a different account after a refresh: stop
    mock.state.tokenGen = 3;
    mock.state.account = alt;
    await assert.rejects(client.getSettings(), (e) => e.code === 'ACCOUNT_CHANGED');
    mock.state.account = null;
    ok('refreshes an expired token, falls back to the next host, and stops if the account changed underneath');

    assert.equal(await client.isGameRunning(), false);
    mock.state.gameRunning = true;
    assert.equal(await client.isGameRunning(), true);
    mock.state.gameRunning = false;
    assert.equal(serviceFp(you), fingerprint(you));
    assert.match(fingerprint(you), /^[0-9a-f]{64}$/);
    ok('knows whether VALORANT is running; fingerprints match the Service');

    // ---------------- SettingsSync ----------------
    let now = Date.parse('2026-12-16T10:00:00Z');
    let gameOpen = false;
    const dir = path.join(root, 'settings-profiles');
    const sync = new SettingsSync({ dir, client, isGameRunning: () => gameOpen, now: () => (now += 1000) });
    const fpYou = fingerprint(you);
    const fpAlt = fingerprint(alt);
    mock.setPrefs(you, A);
    mock.setPrefs(alt, B);

    assert.deepEqual(sync.list(), []); // no folder yet
    const saved = await sync.saveCurrent('  Main\n settings  ', 'PaperLantern#T0', fpYou);
    assert.equal(saved.ok, true, JSON.stringify(saved));
    assert.deepEqual([saved.profile.name, saved.profile.kind, saved.profile.fromAccount], ['Main settings', 'saved', 'PaperLantern#T0']);
    assert.equal(saved.profile.summary.sensitivity, 0.35);
    assert.ok(!('settings' in saved.profile) && !('fromFp' in saved.profile));
    const mainId = saved.profile.id;
    assert.match(mainId, /^[0-9a-f]{16}$/);
    assert.deepEqual(sync.setDefault(mainId), { ok: true, defaultId: mainId });
    assert.equal(sync.defaultId(), mainId);
    assert.equal(sync.offerFor(fpYou, 'PaperLantern#T0'), null); // it came from this account
    ok('saves the current settings under a clean name; the default is set');

    // switch accounts in the Riot Client
    mock.state.account = alt;
    assert.deepEqual(sync.offerFor(fpAlt, 'Alt#two'), { profileId: mainId, profileName: 'Main settings', account: 'Alt#two' });
    assert.equal(await sync.currentFp(), fpAlt);

    // the window still showed the old account: refuse, write nothing
    let writes = mock.state.prefsWrites || 0;
    let r = await sync.apply(mainId, 'PaperLantern#T0', fpYou);
    assert.deepEqual([r.ok, r.code], [false, 'ACCOUNT_CHANGED']);
    assert.equal(mock.state.prefsWrites || 0, writes);

    // VALORANT open: refuse with the exact words, no backup, no write
    gameOpen = true;
    r = await sync.apply(mainId, 'Alt#two', fpAlt);
    assert.deepEqual(r, { ok: false, code: 'GAME_OPEN', message: 'Close VALORANT first (keep the Riot Client open), then press Copy settings again.' });
    assert.equal(mock.state.prefsWrites || 0, writes);
    assert.equal(sync.loadUndo(), null);
    assert.equal(fs.existsSync(path.join(dir, 'undo.json')), false);
    assert.deepEqual((await sync.status()).code, 'GAME_OPEN');
    gameOpen = false;
    assert.deepEqual(await sync.status(), { canApply: true, code: null, reason: null, fp: fpAlt });
    // the default check asks the Riot Client
    const sync2 = new SettingsSync({ dir, client });
    mock.state.gameRunning = true;
    assert.equal((await sync2.apply(mainId, 'Alt#two', fpAlt)).code, 'GAME_OPEN');
    mock.state.gameRunning = false;
    assert.equal(mock.state.prefsWrites || 0, writes);
    ok('refuses while VALORANT is open or the account changed, before keeping an undo copy or writing anything');

    // the undo copy comes first: if it can't be saved, nothing is written
    const blocked = new SettingsSync({ dir: path.join(root, 'not-a-folder'), client, isGameRunning: () => false });
    fs.writeFileSync(path.join(root, 'not-a-folder'), 'a file where the folder should be');
    blocked.load = (id) => sync.load(id); // the profile itself is readable
    r = await blocked.apply(mainId, 'Alt#two', fpAlt);
    assert.deepEqual([r.ok, r.code], [false, 'WRITE']);
    assert.match(r.message, /nothing was changed/);
    assert.equal(mock.state.prefsWrites || 0, writes, 'no undo copy, no write');
    assert.deepEqual(mock.getPrefs(alt), B);

    // the copy
    r = await sync.apply(mainId, 'Alt#two', fpAlt);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.verified, true);
    assert.equal(mock.state.prefsWrites, writes + 1);
    const nowAlt = mock.getPrefs(alt);
    assert.equal(prefs.summarize(nowAlt).sensitivity, 0.35);
    assert.equal(prefs.summarize(nowAlt).crosshairName, 'Main dot');
    assert.equal(nowAlt.stringSettings.find((s) => /VoiceDevice/.test(s.settingEnum)).value, 'mic-of-pc-2');
    // the one hidden undo copy: exactly what the account had before, never listed
    const undoFile = path.join(dir, 'undo.json');
    const firstUndoId = r.backupId;
    assert.match(firstUndoId, /^[0-9a-f]{16}$/);
    assert.equal(sync.load(firstUndoId), null, 'the undo copy is not a profile');
    const kept = sync.loadUndo();
    assert.deepEqual([kept.id, kept.fromAccount, kept.fromFp], [firstUndoId, 'Alt#two', fpAlt]);
    assert.deepEqual(kept.settings, B); // exactly what the account had before
    assert.deepEqual(sync.appliedTo(fpAlt), { profileId: mainId, at: sync.appliedTo(fpAlt).at });
    assert.equal(sync.offerFor(fpAlt, 'Alt#two'), null); // already copied here
    const listed = sync.list(fpAlt);
    assert.deepEqual(listed.map((p) => [p.kind, p.isDefault, p.fromThisAccount, p.appliedHere]), [['saved', true, false, true]]);
    assert.ok(!JSON.stringify(listed).includes(firstUndoId), 'the undo copy is never listed');
    assert.deepEqual(fs.readdirSync(dir).sort(), [mainId + '.json', 'meta.json', 'undo.json']);
    ok('keeps the account’s settings as one hidden undo copy first (no copy, no write), then copies, keeps its devices, and reads it back');

    // undo
    assert.equal((await sync.undo(mainId, 'Alt#two', fpAlt)).code, 'NO_UNDO'); // a saved profile is not an undo copy
    for (const bad of ['../undo', 'undo', '', null, 42, '0123456789abcdef']) assert.equal((await sync.undo(bad, 'Alt#two', fpAlt)).code, 'NO_UNDO', String(bad));
    gameOpen = true;
    assert.equal((await sync.undo(firstUndoId, 'Alt#two', fpAlt)).code, 'GAME_OPEN');
    gameOpen = false;
    writes = mock.state.prefsWrites;
    r = await sync.undo(firstUndoId, 'Alt#two', fpAlt);
    assert.deepEqual(r, { ok: true, verified: true });
    assert.equal(mock.state.prefsWrites, writes + 1);
    assert.ok(prefs.sameSettings(mock.getPrefs(alt), B), 'back to exactly what it had');
    assert.equal(fs.existsSync(undoFile), false, 'a used undo copy is gone');
    assert.equal(sync.loadUndo(), null);
    assert.equal(sync.appliedTo(fpAlt), null); // the account no longer has the copied settings
    assert.deepEqual(sync.offerFor(fpAlt, 'Alt#two'), { profileId: mainId, profileName: 'Main settings', account: 'Alt#two' });
    r = await sync.undo(firstUndoId, 'Alt#two', fpAlt);
    assert.deepEqual([r.ok, r.code, r.message], [false, 'NO_UNDO', MESSAGES.NO_UNDO]);
    assert.equal(mock.state.prefsWrites, writes + 1, 'a second undo writes nothing');
    // only on the account the copy came from
    r = await sync.apply(mainId, 'Alt#two', fpAlt);
    assert.equal(r.ok, true, JSON.stringify(r));
    const altUndoId = r.backupId;
    mock.state.account = null; // signed in as the first account again
    writes = mock.state.prefsWrites;
    r = await sync.undo(altUndoId, 'PaperLantern#T0', fpYou);
    assert.deepEqual([r.ok, r.code], [false, 'WRONG_ACCOUNT']);
    assert.match(r.message, /Alt#two/);
    assert.equal(mock.state.prefsWrites, writes);
    assert.equal(sync.loadUndo().id, altUndoId, 'a refused undo keeps the copy');
    ok('undo puts the account back exactly, once, and only on the account the copy came from');

    // failures from Riot and from the Riot Client
    mock.state.account = alt;
    mock.state.prefsDown = true;
    r = await sync.apply(mainId, 'Alt#two', fpAlt);
    assert.deepEqual([r.ok, r.code, r.message], [false, 'NETWORK', MESSAGES.NETWORK]);
    assert.equal((await sync.undo(altUndoId, 'Alt#two', fpAlt)).code, 'WRITE'); // Riot refused the write: nothing changed
    assert.equal(sync.loadUndo().id, altUndoId, 'a failed undo keeps the copy');
    mock.state.prefsDown = false;
    mock.state.prefsReject = true;
    r = await sync.apply(mainId, 'Alt#two', fpAlt);
    assert.deepEqual([r.ok, r.code], [false, 'WRITE']);
    mock.state.prefsReject = false;
    mock.state.signedIn = false;
    r = await sync.apply(mainId, 'Alt#two', fpAlt);
    assert.deepEqual([r.ok, r.code], [false, 'NOT_SIGNED_IN']);
    assert.equal((await sync.undo(sync.loadUndo().id, 'Alt#two', fpAlt)).code, 'NOT_SIGNED_IN');
    assert.equal((await sync.saveCurrent('x', 'Alt#two')).code, 'NOT_SIGNED_IN');
    assert.equal((await sync.status()).code, 'NOT_SIGNED_IN');
    mock.state.signedIn = true;
    mock.removeLockfile();
    assert.equal((await sync.apply(mainId, 'Alt#two', fpAlt)).code, 'NOT_SIGNED_IN');
    mock.writeLockfile();
    for (const bad of ['../meta', 'nope', '', null, 42, '0123456789abcdef']) {
      assert.equal((await sync.apply(bad, 'Alt#two', fpAlt)).code, 'NOT_FOUND', String(bad));
      assert.equal(sync.rename(bad, 'x').code, 'NOT_FOUND');
      assert.equal(sync.remove(bad).code, 'NOT_FOUND');
    }
    // two presses at once: the second waits its turn
    const both = await Promise.all([sync.apply(mainId, 'Alt#two', fpAlt), sync.apply(mainId, 'Alt#two', fpAlt)]);
    assert.deepEqual(both.map((x) => x.ok || x.code).sort(), [true, 'BUSY'].sort());
    ok('not signed in, server down, write refused, unknown ids and double presses are reported plainly');

    // however many copies: one undo copy, replaced each time, and never a backups list
    const seenUndo = new Set();
    let lastUndo = null;
    for (let i = 0; i < 25; i++) {
      const x = await sync.apply(mainId, 'Alt#two', fpAlt);
      assert.equal(x.ok, true);
      seenUndo.add(x.backupId);
      lastUndo = x.backupId;
    }
    assert.equal(seenUndo.size, 25, 'every copy gets a fresh undo id');
    assert.equal(sync.loadUndo().id, lastUndo);
    assert.deepEqual(fs.readdirSync(dir).sort(), [mainId + '.json', 'meta.json', 'undo.json']);
    assert.deepEqual(sync.list().map((p) => p.kind), ['saved']);
    assert.equal((await sync.undo([...seenUndo][0], 'Alt#two', fpAlt)).code, 'NO_UNDO', 'undo only works for the last copy');
    assert.equal(require('../src/settings-sync').MAX_BACKUPS, undefined);
    assert.ok(sync.load(mainId), 'saved settings are never pruned');
    // the last undo copy holds what the account had right before the last copy
    assert.ok(prefs.sameSettings(sync.loadUndo().settings, mock.getPrefs(alt)), 'copying the same settings twice keeps them as the undo copy');
    ok('keeps exactly one undo copy, replaced on every copy; older copies cannot be undone; no backups are listed');

    // backups written by older versions are removed the first time the folder is read; damaged undo copies are ignored
    const oldBackup = { id: '0a0a0a0a0a0a0a0a', name: 'Before Main settings · Dec 16', kind: 'backup', fromAccount: 'Alt#two', fromFp: fpAlt, createdAt: 5, settings: B };
    fs.writeFileSync(path.join(dir, oldBackup.id + '.json'), JSON.stringify(oldBackup));
    const fresh = new SettingsSync({ dir, client, isGameRunning: () => false });
    assert.equal((await fresh.undo(oldBackup.id, 'Alt#two', fpAlt)).code, 'NO_UNDO');
    assert.equal(fresh.setDefault(oldBackup.id).ok, false); // an old backup can't be the default
    assert.deepEqual(fresh.list().map((p) => p.kind), ['saved']);
    assert.equal(fs.existsSync(path.join(dir, oldBackup.id + '.json')), false, 'old backup files are deleted');
    assert.ok(fresh.load(mainId), 'saved settings stay');
    const goodUndo = fs.readFileSync(undoFile, 'utf8');
    for (const bad of ['][', 'null', JSON.stringify({ id: lastUndo, createdAt: 1, settings: { floatSettings: 'no' } }), JSON.stringify({ id: '../x', createdAt: 1, settings: {} }), JSON.stringify({ id: lastUndo, createdAt: 1, fromFp: 'not-a-fingerprint', settings: {} })]) {
      fs.writeFileSync(undoFile, bad);
      assert.equal(fresh.loadUndo(), null);
      assert.equal((await fresh.undo(lastUndo, 'Alt#two', fpAlt)).code, 'NO_UNDO');
    }
    fs.writeFileSync(undoFile, goodUndo);
    assert.equal(fresh.loadUndo().id, lastUndo);
    ok('backups from older versions are deleted, never listed or usable; a damaged undo copy is ignored');

    // rename, default, remove
    assert.equal(sync.rename(mainId, '   ').code, 'BAD_NAME');
    assert.equal(sync.rename(mainId, 'Ranked '.repeat(10)).profile.name.length <= 40, true);
    assert.equal(sync.rename(mainId, 'Ranked').profile.name, 'Ranked');
    assert.equal(sync.load(mainId).name, 'Ranked');
    assert.equal(sync.setDefault(lastUndo).ok, false); // the undo copy can't be the default
    assert.equal(sync.remove(lastUndo).code, 'NOT_FOUND'); // nor deleted as if it were saved settings
    assert.equal(sync.rename(lastUndo, 'x').code, 'NOT_FOUND');
    assert.equal(sync.remove(mainId).ok, true);
    assert.equal(sync.defaultId(), null);
    assert.equal(sync.offerFor(fpAlt, 'Alt#two'), null);
    assert.deepEqual(sync.setDefault(null), { ok: true, defaultId: null });
    ok('rename, delete and default work; deleting the default clears it');

    // damaged files
    const s3 = await sync.saveCurrent('', 'Alt#two', fpAlt);
    assert.match(s3.profile.name, /^Alt · /); // no name given: account and date
    fs.writeFileSync(path.join(dir, 'aaaaaaaaaaaaaaaa.json'), '{"id":"aaaaaaaa'); // cut off
    fs.writeFileSync(path.join(dir, 'bbbbbbbbbbbbbbbb.json'), JSON.stringify({ id: 'cccccccccccccccc', name: 'x', kind: 'saved', createdAt: 1, settings: {} })); // id doesn't match the file
    fs.writeFileSync(path.join(dir, 'dddddddddddddddd.json'), JSON.stringify({ id: 'dddddddddddddddd', name: 'x', kind: 'weird', createdAt: 1, settings: {} }));
    fs.writeFileSync(path.join(dir, 'eeeeeeeeeeeeeeee.json'), JSON.stringify({ id: 'eeeeeeeeeeeeeeee', name: 'x', kind: 'saved', createdAt: 1, settings: { floatSettings: 'no' } }));
    fs.writeFileSync(path.join(dir, 'ffffffffffffffff.json'), 'null');
    fs.mkdirSync(path.join(dir, '1111111111111111.json'));
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'hello');
    fs.writeFileSync(path.join(dir, 'meta.json'), '][');
    const afterDamage = sync.list(fpAlt);
    assert.ok(afterDamage.some((p) => p.id === s3.profile.id));
    assert.ok(!afterDamage.some((p) => /^[a-f1]{16}$/.test(p.id) && /^(.)\1+$/.test(p.id)), 'damaged files are skipped');
    assert.equal(sync.defaultId(), null);
    assert.equal((await sync.apply('aaaaaaaaaaaaaaaa', 'Alt#two', fpAlt)).code, 'NOT_FOUND');
    assert.equal(sync.setDefault(s3.profile.id).ok, true); // meta.json is rewritten cleanly
    assert.equal(sync.defaultId(), s3.profile.id);
    ok('damaged or foreign files are skipped, never crash the list, and a broken meta.json starts over');

    // nothing that identifies an account or a session in anything for the window
    const out = JSON.stringify([sync.list(fpAlt), sync.list(), saved, s3, await sync.status().then((x) => Object.assign({}, x, { fp: undefined }))]);
    for (const id of [you, alt]) assert.ok(!out.includes(id), 'account id in list output');
    for (const fp of [fpYou, fpAlt]) assert.ok(!out.includes(fp), 'fingerprint in list output');
    assert.ok(!/access-|entitle-|local-secret|"settings":|fromFp|MouseSensitivity|mic-of-pc/.test(out));
    // and the files on disk keep fingerprints, never account ids or tokens
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json') && fs.statSync(path.join(dir, n)).isFile())) {
      const text = fs.readFileSync(path.join(dir, f), 'utf8');
      assert.ok(!text.includes(you) && !text.includes(alt) && !/access-|entitle-|local-secret/.test(text), f);
    }
    ok('list output and files hold no account IDs, tokens or settings for the window');

    // only the settings endpoints were used for writing, and only on the preferences server
    const writesSeen = mock.state.log.filter((x) => x.method !== 'GET' && x.where !== 'local');
    assert.ok(writesSeen.every((x) => x.where === 'prefs' && x.method === 'PUT' && x.path === 'playerPref/v3/savePreference'));
    ok('the only write Settings sync ever sends is savePreference');
  } finally {
    mock.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
  console.log(`\n${passed} checks passed`);
})().catch((e) => {
  console.error('\nFAILED:', e && e.stack ? e.stack : e);
  process.exit(1);
});
