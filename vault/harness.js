'use strict';
// Vault screenshot harness: opens the real app on its made-up test fixtures, loads one vault
// page module into the window (it is NOT part of the shipped app) and saves pictures of each
// state, light and dark. Run from the repo root, e.g.:
//   xvfb-run -a npx electron vault/harness.js esports /tmp/vault-shots/esports
//   xvfb-run -a npx electron vault/harness.js improvement /tmp/vault-shots/improvement
//   xvfb-run -a npx electron vault/harness.js aimroutines /tmp/vault-shots
// Each module folder has a shots-plan.js: module.exports = { files: { js: [...], css: [...] }, global, async run(ctx) }.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const args = process.argv.slice(process.argv.findIndex((a) => /harness\.js$/.test(a)) + 1);
const which = args[0];
const outDir = path.resolve(args[1] || path.join('/tmp/vault-shots', which || 'x'));
fs.mkdirSync(outDir, { recursive: true });
process.env.SCOUTBOARD_FIXTURES = '1';
if (!process.env.SCOUTBOARD_FIXTURE_PHASE) process.env.SCOUTBOARD_FIXTURE_PHASE = 'menus';
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'scoutboard-vault-')));
require('../src/main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  await wait(1800);
  const win = BrowserWindow.getAllWindows()[0];
  win.setSize(1360, 900);
  await wait(300);
  const errors = [];
  win.webContents.on('console-message', (event) => {
    if (event.level === 'warning' || event.level === 'error') errors.push(event.message);
  });
  const run = (js) => win.webContents.executeJavaScript(js).catch((e) => errors.push('script: ' + e.message));
  const click = (sel, i = 0) => run(`(() => { const el = document.querySelectorAll(${JSON.stringify(sel)})[${i}]; if (!el) throw new Error('missing ' + ${JSON.stringify(sel)}); el.click(); })()`);
  const clickText = (sel, label) => run(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((b) => b.textContent.trim().startsWith(${JSON.stringify(label)})); if (!el) throw new Error('missing ' + ${JSON.stringify(label)}); el.click(); })()`);
  const shot = async (name) => {
    await wait(350);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, name + '.png'), img.toPNG());
  };
  /** Shoots the page, then scrolls down a screen at a time and shoots each part (name, name-2, …). */
  const shotAll = async (name) => {
    await run(`document.getElementById('view').scrollTop = 0`);
    await shot(name);
    const parts = await run(`(() => { const v = document.getElementById('view'); return Math.ceil((v.scrollHeight - v.clientHeight - 4) / (v.clientHeight * 0.85)); })()`);
    for (let i = 1; i <= Math.min(6, parts || 0); i++) {
      await run(`(() => { const v = document.getElementById('view'); v.scrollTop = v.clientHeight * 0.85 * ${i}; })()`);
      await shot(`${name}-${i + 1}`);
    }
    await run(`document.getElementById('view').scrollTop = 0`);
  };
  const scrollTo = (sel) => run(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (el) el.scrollIntoView({ block: 'start' }); })()`);
  const theme = async (t) => {
    await run(`window.scoutboard.setTheme(${JSON.stringify(t)})`);
    await wait(400);
  };
  const nav = (view) => click(`.nav-item[data-view="${view}"]`).then(() => wait(700));

  if (which === 'rush') {
    // Neon Rush (shipped): a run past 1:00 with obstacles, the dancer mid-dance, and the menu.
    await nav('reaction');
    await run(`[...document.querySelectorAll('button')].find((b) => /range|neon/i.test(b.textContent) && b.closest('.seg, .rx-modes, [role=group], [role=tablist]')).click()`);
    await wait(500);
    await shot('rush-menu');
    await run(`document.querySelector('.rush-go').click()`);
    await wait(300);
    await run(`window.ScoutRush.last._skip(78000)`);
    await wait(200);
    await shot('rush');
    await run(`window.ScoutRush.last._skip(400)`);
    await run(`window.ScoutRush.last._dance('robot')`);
    await run(`window.ScoutRush.last._skip(350)`);
    await shot('rush-dance');
    await run(`window.ScoutRush.last._dance('jump')`);
    await run(`window.ScoutRush.last._skip(300)`);
    await shot('rush-dance-jump');
    await run(`window.ScoutRush.last._skip(170000)`);
    await shot('rush-4min');
    await run(`window.ScoutRush.last.pause()`);
    await wait(300);
    await shot('rush-paused');
    console.log(JSON.stringify({ errors }));
    app.quit();
    return;
  }

  if (which === 'aimroutines') {
    await nav('aimroutines');
    await shot('aimroutines-light');
    await theme('dark');
    await shot('aimroutines-dark');
    await theme('light');
    console.log(JSON.stringify({ errors }));
    app.quit();
    return;
  }

  const dir = path.join(__dirname, which);
  const plan = require(path.join(dir, 'shots-plan.js'));
  // A self-drawn page is open first, so the app's own redraws leave the mounted module alone.
  await nav('crosshair');
  for (const f of plan.files.css) await win.webContents.insertCSS(fs.readFileSync(path.join(dir, f), 'utf8'));
  for (const f of plan.files.js) await run(fs.readFileSync(path.join(dir, f), 'utf8') + '\n;0');
  const mount = () =>
    run(`(() => {
      const v = document.getElementById('view');
      const el = window.${plan.global}.view();
      v.replaceChildren(el);
      v.scrollTop = 0;
      document.querySelectorAll('.nav-item').forEach((b) => { b.classList.remove('on'); b.removeAttribute('aria-current'); });
      return true;
    })()`);
  await mount();
  await wait(500);
  const ctx = { run, click, clickText, shot, shotAll, scrollTo, theme, mount, wait, errors };
  for (const t of ['light', 'dark']) {
    await theme(t);
    await plan.run(ctx, t);
  }
  await theme('light');
  const overflow = await run(`(() => { const v = document.getElementById('view'); return v.scrollWidth > v.clientWidth + 1; })()`);
  console.log(JSON.stringify({ errors: errors.slice(0, 20), overflow }));
  app.quit();
});
