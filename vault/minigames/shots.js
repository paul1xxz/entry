'use strict';
// Screenshots of the vaulted Duo minigames preview (picker + every game mid-play, light and dark).
//   xvfb-run -a npx electron --no-sandbox vault/minigames/shots.js /tmp/vault-shots/minigames
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'mg-shots-')));
const outDir = path.resolve(process.argv.find((a, i) => i > 1 && !a.startsWith('-') && !/shots\.js$/.test(a) && a !== '.') || '/tmp/vault-shots/minigames');
fs.mkdirSync(outDir, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// ticks of bot-vs-bot play before each picture (mid-game, not finished)
const PLAN = {
  ttt: 3, c4: 7, rps: 2, dots: 8, nim: 2, pig: 5, checkers: 600, eights: 500, battleship: 10,
  trivia: 380, hangman: 700, wordhunt: 1500, anagrams: 1300, guess: 900, memory: 10,
  reaction: 300, pong: 400, airhockey: 500, foosball: 600, tabletennis: 300, cycles: 250, tanks: 200, sumo: 200, targets: 160,
  pool: 385, cuppong: 230, darts: 420, archery: 380, hoops: 610, knockout: 130, curling: 1100, golf: 140, artillery: 330,
};
const TYPED = { wordhunt: null, anagrams: null };

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1120, height: 860, show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  const errors = [];
  win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') errors.push(e.message); });
  const run = (js) => win.webContents.executeJavaScript(js);
  const shot = async (name) => { await wait(250); const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(outDir, name + '.png'), img.toPNG()); };
  for (const theme of ['light', 'dark']) {
    await win.loadFile(path.join(__dirname, 'preview.html'), { search: theme === 'dark' ? 'theme=dark' : '' });
    await wait(600);
    const h = await run('document.documentElement.scrollHeight');
    win.setSize(1120, Math.min(2600, h + 40));
    await wait(300);
    await shot(`${theme}-00-picker`);
    win.setSize(1120, 860);
    await wait(200);
    let k = 1;
    for (const [id, steps] of Object.entries(PLAN)) {
      const res = await run(`ScoutMinigames._sim(${JSON.stringify(id)}, ${steps}, 11)`);
      if (id === 'wordhunt' || id === 'anagrams') await run(`(() => { const v = ScoutMinigames._state.sess.view; const w = ${id === 'wordhunt' ? 'MG.solveGrid(v.grid).find((x) => x.length === 4)' : '[...MG.dict()].find((x) => x.length === 4 && MG.canMake(v.letters, x))'}; ScoutMinigames._type((w || '').toUpperCase().slice(0, 3)); })()`);
      if (res && res.over) errors.push(`${id}: finished before the picture (${JSON.stringify(res.over)})`);
      await shot(`${theme}-${String(k++).padStart(2, '0')}-${id}`);
    }
    if (theme === 'light') { // the end-of-game card once
      await run(`ScoutMinigames._sim('ttt', 40, 3).then(() => { const S = ScoutMinigames._state; S.frozen = true; })`);
      await run(`(() => { const S = ScoutMinigames._state; const v = S.sess.view; v.over = v.over || { winner: 0 }; })()`);
      await run(`ScoutMinigames._state.frozen = true`);
      await wait(100);
      await shot('light-99-over');
    }
  }
  fs.writeFileSync(path.join(outDir, 'errors.txt'), errors.join('\n'));
  console.log('shots in', outDir, 'errors:', errors.length);
  errors.slice(0, 20).forEach((e) => console.log(' ', e));
  app.quit();
});
