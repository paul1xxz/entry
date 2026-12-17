'use strict';
// Standalone checks for Close to tray's settings (src/settings.js).
//   node test/tray.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Settings } = require('../src/settings');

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
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-tray-'));

test('close to tray is on by default, can be switched off, and is kept', () => {
  const f = path.join(dir, 'a.json');
  const s = new Settings(f);
  assert.equal(s.getCloseToTray(), true);
  assert.equal(s.setCloseToTray('no'), true, 'only true/false are accepted');
  assert.equal(s.setCloseToTray(false), false);
  assert.equal(new Settings(f).getCloseToTray(), false);
  assert.equal(new Settings(f).setCloseToTray(true), true);
});

test('the "still running in the tray" note is shown once, ever', () => {
  const f = path.join(dir, 'b.json');
  const s = new Settings(f);
  assert.equal(s.getTrayNoteShown(), false);
  s.markTrayNoteShown();
  assert.equal(s.getTrayNoteShown(), true);
  assert.equal(new Settings(f).getTrayNoteShown(), true);
});

test('main process: X hides to the tray, Quit really quits, a second launch shows the window', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  assert.match(src, /win\.on\('close', onWindowClose\)/);
  assert.match(src, /function onWindowClose\(e\) \{\n\s+if \(quitting \|\| !settings \|\| !settings\.getCloseToTray\(\) \|\| !ensureTray\(\)\) return;/);
  assert.match(src, /label: 'Quit', click: \(\) => quitApp\(\)/);
  assert.match(src, /app\.on\('second-instance', \(\) => showWindow\(\)\)/);
  assert.match(src, /function showWindow\(\)/);
  assert.ok(!/new Notification\(/.test(src), 'no Windows notifications');
});

fs.rmSync(dir, { recursive: true, force: true });
if (failed) process.exit(1);
