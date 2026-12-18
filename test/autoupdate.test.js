'use strict';
// Automatic updates: which path each copy takes, the install guard, and the card's text.
//   node test/autoupdate.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { copyKind, updaterMode, AutoUpdateState, installDecision, fixtureView, CHECK_EVERY_MS } = require('../src/autoupdate');
const UN = require('../src/ui/updatenote');
const I = require('../src/ui/i18n');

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
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('installed vs portable vs development: which kind of copy', () => {
  assert.equal(copyKind({ packaged: true, portableDir: '', platform: 'win32' }), 'installed');
  assert.equal(copyKind({ packaged: true, portableDir: undefined, platform: 'win32' }), 'installed');
  assert.equal(copyKind({ packaged: true, portableDir: 'C:\\Users\\me\\Downloads', platform: 'win32' }), 'portable');
  assert.equal(copyKind({ packaged: false, portableDir: '', platform: 'win32' }), 'development');
  assert.equal(copyKind({ packaged: false, portableDir: 'C:\\x', platform: 'win32' }), 'development');
});

test('which updater path: electron-updater only for the installed copy', () => {
  const base = { enabled: true, packaged: true, portableDir: '', platform: 'win32', fixtures: false };
  assert.equal(updaterMode(base), 'auto');
  assert.equal(updaterMode({ ...base, portableDir: 'D:\\apps' }), 'note');
  assert.equal(updaterMode({ ...base, packaged: false }), 'note');
  assert.equal(updaterMode({ ...base, fixtures: true }), 'note');
  assert.equal(updaterMode({ ...base, platform: 'linux' }), 'note');
  assert.equal(updaterMode({ ...base, enabled: false }), 'off');
  assert.equal(updaterMode({ ...base, enabled: false, portableDir: 'D:\\apps' }), 'off');
  assert.equal(CHECK_EVERY_MS, 6 * 60 * 60 * 1000);
});

test('state: checking → downloading with progress → ready', () => {
  const s = new AutoUpdateState();
  assert.equal(s.view(), null);
  s.checking();
  assert.equal(s.view(), null);
  s.available({ version: '1.3.1' });
  assert.deepEqual(s.view(), { kind: 'auto', phase: 'downloading', version: '1.3.1', percent: 0 });
  s.progress({ percent: 42.7 });
  assert.equal(s.view().percent, 42);
  s.progress({ percent: 10 }); // never goes back
  assert.equal(s.view().percent, 42);
  s.progress({ percent: 'x' });
  assert.equal(s.view().percent, 42);
  assert.equal(s.canInstall(), false);
  s.downloaded({ version: '1.3.1' });
  assert.deepEqual(s.view(), { kind: 'auto', phase: 'ready', version: '1.3.1' });
  assert.equal(s.canInstall(), true);
  s.error(); // a later error never undoes a finished download
  assert.equal(s.canInstall(), true);
  s.checking();
  assert.equal(s.phase, 'ready');
});

test('state: bad versions are ignored; errors stop a download', () => {
  const s = new AutoUpdateState();
  s.available({ version: '<script>' });
  assert.equal(s.view(), null);
  s.available({});
  assert.equal(s.view(), null);
  s.available({ version: 'v2.0.0' });
  assert.equal(s.view().version, '2.0.0');
  s.error();
  assert.equal(s.view(), null);
  assert.equal(s.canInstall(), false);
  s.notAvailable();
  assert.equal(s.phase, 'idle');
});

test('IPC guard: install is refused unless an update was downloaded', () => {
  const s = new AutoUpdateState();
  assert.equal(installDecision(s).ok, false);
  assert.equal(installDecision(s).code, 'NOT_READY');
  s.available({ version: '1.3.1' });
  s.progress({ percent: 99 });
  assert.equal(installDecision(s).ok, false);
  s.downloaded({ version: '1.3.1' });
  assert.deepEqual(installDecision(s), { ok: true, installing: true });
  assert.deepEqual(installDecision(s, { fixtures: true }), { ok: true, installing: false });
  assert.equal(installDecision(null).ok, false);
  assert.equal(installDecision({}).ok, false);
});

test('main wiring: no notifications, fixed source, guarded install, nothing from the window chooses a URL', () => {
  const main = read('src/main.js');
  assert.ok(!/checkForUpdatesAndNotify/.test(main), 'never Windows notifications');
  assert.ok(!/new Notification\(/.test(main));
  assert.ok(!/setFeedURL/.test(main), 'the source comes from the build (app-update.yml), never set at run time');
  assert.ok(/autoUpdater\.autoDownload = true/.test(main));
  assert.ok(/autoUpdater\.autoInstallOnAppQuit = true/.test(main));
  assert.ok(/autoUpdater\.allowPrerelease = false/.test(main));
  assert.ok(/autoUpdater\.allowDowngrade = false/.test(main));
  assert.ok(/ipcMain\.handle\('update:install', \(\) =>/.test(main), 'update:install takes no arguments');
  assert.ok(/installDecision\(autoState/.test(main));
  assert.ok(/quitAndInstall\(true, true\)/.test(main));
  const pre = read('src/preload.js');
  assert.ok(/installUpdate: \(\) => ipcRenderer\.invoke\('update:install'\)/.test(pre));
  const yml = read('electron-builder.yml');
  assert.ok(/provider: github/.test(yml) && /owner: Paul1xxz/.test(yml) && /repo: entry/.test(yml) && /releaseType: release/.test(yml));
  assert.ok(/artifactName: Entry-Setup\.exe/.test(yml) && /artifactName: Entry\.exe/.test(yml));
  assert.ok(/perMachine: false/.test(yml) && /oneClick: true/.test(yml) && /deleteAppDataOnUninstall: false/.test(yml));
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.dependencies && pkg.dependencies['electron-updater'], 'electron-updater is a dependency (packed with the app)');
});

test('fixture states for screenshots', () => {
  assert.deepEqual(fixtureView('downloading', '1.3.1'), { kind: 'auto', phase: 'downloading', version: '1.3.1', percent: 42 });
  assert.deepEqual(fixtureView('ready', '1.3.1'), { kind: 'auto', phase: 'ready', version: '1.3.1' });
  assert.equal(fixtureView('note', '1.3.1'), null);
  assert.equal(fixtureView('ready', 'bad version!'), null);
});

test('state → card text (English)', () => {
  const t = I.t;
  const dl = UN.noteText(UN.normalize({ kind: 'auto', phase: 'downloading', version: '1.3.1', percent: 42 }), t);
  assert.equal(dl.text, 'Downloading update · v1.3.1 · 42%');
  assert.equal(dl.action, null);
  assert.equal(dl.autoHide, false);
  const ready = UN.noteText(UN.normalize({ kind: 'auto', phase: 'ready', version: '1.3.1' }), t);
  assert.equal(ready.text, 'Update ready · v1.3.1');
  assert.equal(ready.action, 'restart');
  assert.equal(ready.actionText, 'Restart');
  assert.equal(ready.autoHide, false);
  const note = UN.noteText(UN.normalize({ version: '1.3.1', url: 'https://github.com/Paul1xxz/entry/releases/tag/v1.3.1' }), t);
  assert.equal(note.text, 'New update available · v1.3.1');
  assert.equal(note.action, 'download');
  assert.equal(note.actionText, 'Download');
  assert.equal(note.autoHide, true);
  // without a usable link the note has no button
  assert.equal(UN.noteText(UN.normalize({ version: '1.3.1', url: 'https://evil.example/x' }), t).action, null);
  // without i18n, the built-in English
  assert.equal(UN.noteText(UN.normalize({ kind: 'auto', phase: 'downloading', version: '2.0.0', percent: 7 })).text, 'Downloading update · v2.0.0 · 7%');
});

test('normalize rejects junk', () => {
  assert.equal(UN.normalize(null), null);
  assert.equal(UN.normalize({ kind: 'auto', phase: 'downloading' }), null);
  assert.equal(UN.normalize({ kind: 'auto', phase: 'weird', version: '1.0.0' }), null);
  assert.equal(UN.normalize({ version: '<b>' }), null);
  assert.equal(UN.normalize({ kind: 'auto', phase: 'downloading', version: '1.0.0', percent: 400 }).percent, 100);
});

test('every language has the card and settings texts', () => {
  for (const c of I.CODES) {
    for (const k of ['upd.downloading', 'upd.ready', 'upd.restart', 'upd.available', 'upd.download', 'set.updatesDesc', 'set.kindInstalled', 'set.kindPortable']) {
      assert.ok(I.STRINGS[c][k], `${c} ${k}`);
    }
    assert.ok(/\{p\}/.test(I.STRINGS[c]['upd.downloading']) && /\{v\}/.test(I.STRINGS[c]['upd.downloading']), c);
  }
});

if (failed) {
  process.exitCode = 1;
} else {
  console.log('\nautoupdate tests passed');
}
