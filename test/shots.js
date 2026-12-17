'use strict';
// Opens the real app with the made-up test fixtures (test/fixtures) and saves a
// picture of each screen, in the light and the dark theme.
//   SCOUTBOARD_FIXTURES=1 npx electron test/shots.js <output folder>
// Fixture mode only exists in an unpackaged app; this script switches it on itself,
// and keeps its settings in a throwaway folder so your own Scoutboard data is untouched.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const outDir = path.resolve(process.argv[process.argv.length - 1] || 'shots');
fs.mkdirSync(outDir, { recursive: true });
process.env.SCOUTBOARD_FIXTURES = '1';
if (!process.env.SCOUTBOARD_FIXTURE_PHASE) process.env.SCOUTBOARD_FIXTURE_PHASE = 'ingame';
app.setPath('userData', process.env.SHOTS_USERDATA || fs.mkdtempSync(path.join(os.tmpdir(), 'scoutboard-shots-')));
require('../src/main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  await wait(1800);
  const win = BrowserWindow.getAllWindows()[0];
  const errors = [];
  win.webContents.on('console-message', (event) => {
    if (event.level === 'warning' || event.level === 'error') errors.push(event.message);
  });
  const run = (js) => win.webContents.executeJavaScript(js).catch((e) => errors.push('script: ' + e.message));
  const click = (sel, i = 0) =>
    run(`(() => { const el = document.querySelectorAll(${JSON.stringify(sel)})[${i}]; if (!el) throw new Error('missing ' + ${JSON.stringify(sel)}); el.click(); })()`);
  const shot = async (name) => {
    await wait(500);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, name + '.png'), img.toPNG());
  };
  const nav = (view) => click(`.nav-item[data-view="${view}"]`);
  const phase = (p) => run(`window.scoutboard.fixturePhase(${JSON.stringify(p)})`).then(() => wait(400));
  const top = () => run(`document.getElementById('view').scrollTop = 0`);
  const type = (sel, text) =>
    run(`(() => { const i = document.querySelector(${JSON.stringify(sel)}); if (!i) throw new Error('missing ' + ${JSON.stringify(sel)}); i.focus(); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const text = (sel) => run(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); return el ? el.innerText.replace(/\\s+/g, ' ').trim() : null; })()`);
  const has = (sel) => run(`!!document.querySelector(${JSON.stringify(sel)})`);
  const clickText = (sel, label) =>
    run(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((b) => b.textContent.trim() === ${JSON.stringify(label)}); if (!el) throw new Error('missing ' + ${JSON.stringify(label)}); el.click(); })()`);
  const checks = {};
  const noSampleWording = async (where) => {
    const hit = await run(`(() => { const m = document.body.innerText.match(/sample data|sample stage|preview with sample/i); return m ? m[0] : null; })()`);
    if (hit) (checks.sampleWording = checks.sampleWording || []).push(`${where}: ${hit}`);
  };

  // Live match: red alert, with the settings-sync offer bar under the top bar
  await shot('01-live-alert');
  checks.syncOfferBar = await text('#syncOffer');
  checks.alertMode = await run(`document.body.classList.contains('alert-mode')`);
  checks.alertTitle = await text('.alert-title');
  checks.formHeader = await text('.team .row-head .cell:last-child');
  checks.navTimer = await has('.nav-item[data-view="store"] .nav-timer');
  checks.removedNav = await run(`[...document.querySelectorAll('.nav-item')].map((b) => b.dataset.view).filter((v) => ['lineups', 'proto', 'about'].includes(v))`);
  checks.noSampleSwitch = !(await has('.demo-toggle, #demoToggle, .sample-line, .sample-switch'));
  await noSampleWording('live');
  await click('.team-enemy .row-click', 3);
  await wait(200);
  await run(`document.querySelector('.pcard').scrollIntoView({ block: 'center' })`);
  await shot('02-suspect-player-card');
  await click('.team-enemy .row-click', 3);
  await top();
  await click('.alert-dismiss');
  await shot('03-live-dismissed');

  await phase('pregame');
  await shot('04-agent-select');
  await phase('menus');
  await shot('05-menus');
  await phase('ingame');

  // Matches
  await nav('games');
  await wait(600);
  await shot('06-matches');
  await click('.gm-row[data-id]');
  await wait(600);
  await shot('07-scoreboard');
  checks.scoreboardServer = await text('.gm-server');
  checks.matchBadges = await run(`[...new Set([...document.querySelectorAll('.gm-ach')].map((el) => el.textContent))]`);
  checks.idIcons = await run(`document.querySelectorAll('.gm-srow .id-icons').length`);
  checks.idIconsOnHidden = await run(`[...document.querySelectorAll('.gm-srow')].filter((r) => r.querySelector('.pname-hidden') && r.querySelector('.id-icons')).length`);
  checks.leaderboard = await run(`[...document.querySelectorAll('.gm-lb')].map((el) => el.textContent)`);
  checks.saveReplayButton = await has('.gm-save-replay');
  if (checks.saveReplayButton) {
    await click('.gm-save-replay');
    await wait(900);
    checks.saveReplayResult = await text('.gm-replay');
    await shot('07b-scoreboard-replay-saved');
  }

  await nav('matches');
  await shot('08-ranked-history');

  // Player search: the home has recent searches and nothing under them
  await nav('search');
  await wait(500);
  await shot('09-search-home');
  checks.searchTips = await has('.sp-tips, .sp-tip');
  checks.searchPlaceholder = await run(`(document.querySelector('.sp-input') || {}).placeholder || null`);
  await type('.search-input', 'br');
  await wait(600);
  await shot('10-search-results');
  await click('.sp-card');
  await wait(900);
  await shot('11-player-profile');
  checks.noNameHistoryLookup = !(await run(`/Look up name history|Full name history|API key/i.test(document.body.innerText)`));
  await run(`document.getElementById('view').scrollTop = 600`);
  await shot('12-player-profile-lower');
  await top();
  await click('.sp-back');
  await type('.search-input', '');
  await wait(600);
  checks.recentSearches = await run(`[...document.querySelectorAll('.sp-recent-chip')].map((el) => el.textContent)`);

  // Accounts: login lines, then one account's match history and a scoreboard from it
  await nav('accounts');
  await wait(700);
  await shot('19-accounts');
  checks.accountsPromise = await text('.ac-promise');
  checks.accountLines = await run(`[...document.querySelectorAll('.acl-lines')].map((el) => el.innerText.replace(/\\s+/g, ' ').trim())`);
  await click('.ac-row .ac-id');
  await wait(900);
  await shot('20-account-history');
  checks.accountHistoryRows = await run(`document.querySelectorAll('.gm-row[data-id]').length`);
  await click('.gm-row[data-id]');
  await wait(800);
  await shot('21-account-scoreboard');
  checks.accountScoreboard = await has('.gm-header');
  await click('.gm-back');
  await wait(300);
  await click('.acl-back');
  await wait(500);
  await click('.ac-row .ac-id', 2);
  await wait(900);
  await shot('22-account-unknown');
  checks.unknownAccount = await text('.empty p');
  await nav('accounts'); // the sidebar item goes back to the list
  await wait(400);
  checks.backToList = await has('.ac-list');
  // Edit form with the username and password fields
  await click('.ac-row [data-fk$=":edit"]');
  await wait(300);
  await shot('23-account-edit');
  checks.passwordField = await run(`(() => { const el = document.querySelector('.ac-form input[type="password"]'); return el ? { autocomplete: el.autocomplete, placeholder: el.placeholder } : null; })()`);
  await clickText('.ac-form-edit button', 'Cancel');
  await wait(200);
  checks.editClosed = !(await has('.ac-form-edit'));

  // Settings sync
  await nav('sync');
  await wait(800);
  await shot('24-settings-sync');
  checks.syncStatus = await text('.sy-status');
  checks.syncProfiles = await run(`[...document.querySelectorAll('.sy-row .sy-name')].map((el) => el.textContent)`);
  await click('.sy-row [data-fk$=":apply"]');
  await wait(800);
  await shot('25-settings-sync-copied');
  checks.syncNotice = await text('.sy-notice');
  checks.syncUndoButton = await has('.sy-undo');
  checks.syncNoBackupsList = !(await run(`/backups?/i.test(document.querySelector('.sy-root').innerText)`));
  if (checks.syncUndoButton) {
    await click('.sy-undo');
    await wait(700);
    checks.syncUndoNotice = await text('.sy-notice');
    checks.syncUndoGone = !(await has('.sy-undo'));
  }
  checks.syncOfferAfterCopy = await run(`(() => { const el = document.getElementById('syncOffer'); return el ? (el.hidden ? 'hidden' : el.innerText.replace(/\\s+/g, ' ').trim()) : 'missing'; })()`);

  // Dodge log
  await nav('dodgelog');
  await wait(800);
  await shot('26-dodge-log');
  checks.penalty = await text('.dl-pen');
  checks.dodgeRows = await run(`document.querySelectorAll('.dl-row:not(.dl-head)').length`);
  checks.dodgeTiles = await run(`[...document.querySelectorAll('.dl-stats .stat')].map((el) => el.innerText.replace(/\\s+/g, ' ').trim())`);
  checks.remakeRows = await run(`document.querySelectorAll('.dl-row-remake').length`);
  checks.otherPenaltiesHidden = !(await run(`/premier/i.test(document.querySelector('.dl-root').innerText)`));
  checks.projectionOffByDefault = !(await has('.dl-proj'));
  process.env.SCOUTBOARD_FIXTURE_PROJECTION = '1';
  await clickText('.dl-root .btn', 'Check again');
  await wait(600);
  checks.projection = await text('.dl-proj');
  await shot('26b-dodge-log-projection');
  delete process.env.SCOUTBOARD_FIXTURE_PROJECTION;
  await noSampleWording('dodge log');

  // Range in queue: the switch and its status, then the "can't be done" explanation
  const navHas = (view) => has(`.nav-item[data-view="${view}"]`);
  if (await navHas('rangequeue')) {
    await nav('rangequeue');
    await wait(900);
    await shot('60-range-in-queue');
    checks.rangeOffByDefault = await run(`(() => { const i = document.querySelector('.rq-switch'); return i ? !i.checked : null; })()`);
    if (await has('.rq-switch')) {
      await click('.rq-switch');
      await wait(500);
      checks.rangeStatusOn = await text('.rq-status');
      await shot('61-range-in-queue-on');
      await click('.rq-switch');
      await wait(300);
    }
    process.env.SCOUTBOARD_FIXTURE_RANGE = 'unavailable';
    await nav('live');
    await nav('rangequeue');
    await wait(700);
    checks.rangeUnavailable = await text('.rq-unavailable');
    checks.rangeUnavailableNoSwitch = !(await has('.rq-switch'));
    await shot('62-range-in-queue-unavailable');
    delete process.env.SCOUTBOARD_FIXTURE_RANGE;
  }

  // Auto-pause: choices, the media apps with a switch each, Discord always left alone
  if (await navHas('autopause')) {
    await nav('autopause');
    await wait(900);
    checks.autoPauseOffByDefault = await run(`(() => { const i = document.querySelector('.ap-root [data-fk="enabled"]'); return i ? !i.checked : null; })()`);
    if (await has('.ap-root [data-fk="enabled"]')) {
      await click('.ap-root [data-fk="enabled"]');
      await wait(400);
      await click('.ap-root [data-fk="when-found"]');
      await wait(400);
      checks.autoPauseWhen = await run(`(document.querySelector('.ap-when-on strong') || {}).textContent || null`);
      await click('.ap-look');
      await wait(500);
    }
    await shot('63-auto-pause');
    checks.autoPauseApps = await run(`[...document.querySelectorAll('.ap-app')].map((el) => el.innerText.replace(/\\s+/g, ' ').trim())`);
    checks.discordLocked = await run(`(() => { const li = [...document.querySelectorAll('.ap-app')].find((x) => /Discord/.test(x.textContent)); const i = li && li.querySelector('input'); return i ? i.disabled && !i.checked : null; })()`);
    checks.autoPauseLast = await text('.ap-last');
    process.env.SCOUTBOARD_FIXTURE_AUTOPAUSE = 'unavailable';
    await nav('live');
    await nav('autopause');
    await wait(700);
    checks.autoPauseUnavailable = await text('.ap-unavailable');
    await shot('64-auto-pause-unavailable');
    delete process.env.SCOUTBOARD_FIXTURE_AUTOPAUSE;
  }

  // Friends: sections by status, filters, a friend's detail and a scoreboard from it
  if (await navHas('friends')) {
    await nav('friends');
    await wait(1200);
    await shot('40-friends');
    checks.friendsCounts = await text('.fr-counts');
    checks.friendsRequests = await text('.fr-requests');
    checks.friendSections = await run(`[...document.querySelectorAll('.fr-sec-title')].map((el) => el.textContent)`);
    checks.friendRows = await run(`document.querySelectorAll('.fr-row').length`);
    checks.friendStatusLines = await run(`[...document.querySelectorAll('.fr-status')].slice(0, 6).map((el) => el.textContent)`);
    checks.friendsNoActions = !(await run(`/\b(invite|join party|send message)\b/i.test(document.getElementById('view').innerText.replace(/can.t invite, message or join/i, ''))`));
    // favourite: pin "ovenmitt" to the top of the menus
    await run(`(() => { const li = [...document.querySelectorAll('.fr-item')].find((x) => x.querySelector('.fr-name').textContent === 'ovenmitt'); li.querySelector('.fr-star').click(); })()`);
    await wait(200);
    checks.favouritePinned = await run(`(() => { const sec = document.querySelector('.fr-sec-menus'); return sec ? sec.querySelector('.fr-item .fr-name').textContent : null; })()`);
    await click('.fr-filter[data-filter="online"]');
    await wait(200);
    checks.onlineOnlyHidesOffline = !(await has('.fr-sec-offline'));
    await click('.fr-filter[data-filter="online"]');
    await click('.fr-filter[data-filter="free"]');
    await wait(200);
    await shot('41-friends-free-to-play');
    checks.freeToPlay = await run(`[...document.querySelectorAll('.fr-name')].map((el) => el.textContent)`);
    await click('.fr-filter[data-filter="free"]');
    await type('.fr-search', 'moss');
    await wait(200);
    checks.friendSearch = await run(`[...document.querySelectorAll('.fr-name')].map((el) => el.textContent)`);
    await type('.fr-search', '');
    await wait(200);
    // the detail: rank, peak, stats card, games together, tags, recent matches
    await run(`[...document.querySelectorAll('.fr-row')].find((b) => b.querySelector('.fr-name').textContent === 'quietmango').click()`);
    await wait(1200);
    await shot('42-friend-detail');
    checks.friendDetailHead = await text('.fr-dhead');
    checks.friendTiles = await text('.fr-tiles');
    checks.friendStatsCard = await has('.fr-pcard .ptiles');
    checks.friendTogether = await run(`document.querySelectorAll('.fr-trow').length`);
    await click('.fr-copy');
    await wait(300);
    checks.copyRiotId = require('electron').clipboard.readText();
    checks.copyButton = await text('.fr-copy');
    await run(`document.querySelector('.fr-matches') && document.querySelector('.fr-matches').scrollIntoView({ block: 'start' })`);
    await shot('43-friend-detail-lower');
    checks.friendMatchRows = await run(`document.querySelectorAll('.fr-matches .gm-row[data-id]').length`);
    if (checks.friendMatchRows) {
      await click('.fr-matches .gm-row[data-id]');
      await wait(900);
      await shot('44-friend-scoreboard');
      checks.friendScoreboard = await has('.gm-header');
      checks.friendScoreboardBack = await text('.gm-back');
      await click('.gm-back');
      await wait(300);
    }
    await nav('friends'); // the sidebar item goes back to the list
    await wait(500);
    checks.friendsBackToList = await has('.fr-list');
    // a friend with no games and no stats
    await run(`[...document.querySelectorAll('.fr-row')].find((b) => b.querySelector('.fr-name').textContent === 'Old Kettle').click()`);
    await wait(900);
    await shot('45-friend-detail-offline');
    await nav('friends');
    await wait(300);
  }

  // Strategy board and Replays (new this round; skipped if they aren't there)
  if ((await navHas('board')) && (await run(`!!window.ScoutBoard`))) {
    await nav('board');
    await wait(1500);
    await shot('50-strategy-board');
    checks.boardSvg = await has('#view svg');
  }
  if ((await navHas('replays')) && (await run(`!!window.ScoutReplay`))) {
    await nav('replays');
    await wait(1500);
    await shot('52-replays');
    checks.replaysText = (await text('#view') || '').slice(0, 200);
  }

  // Store
  await nav('store');
  await shot('13-store-night-market');
  await run(`document.getElementById('view').scrollTop = 700`);
  await shot('14-store-daily');

  // Settings
  await click('.gear-btn');
  await shot('15-settings');
  await noSampleWording('settings');
  checks.noApiKey = !(await run(`/API key/i.test(document.querySelector('.sheet') ? document.querySelector('.sheet').innerText : '')`));
  await run(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await wait(200);
  checks.settingsClosed = !(await run(`!!document.querySelector('.sheet')`));

  // The same pages in the dark theme
  const dark = await run(`typeof window.scoutboard.setTheme === 'function' ? window.scoutboard.setTheme('dark').then(() => true) : false`);
  if (dark) {
    await wait(500);
    checks.darkTheme = await run(`document.documentElement.dataset.theme || null`);
    await nav('sync');
    await wait(600);
    await shot('30-dark-settings-sync');
    await nav('dodgelog');
    await wait(600);
    await shot('31-dark-dodge-log');
    await nav('accounts');
    await wait(600);
    await shot('32-dark-accounts');
    await click('.ac-row .ac-id');
    await wait(900);
    await shot('33-dark-account-history');
    if (await navHas('friends')) {
      await nav('friends');
      await wait(900);
      await shot('35-dark-friends');
      await run(`[...document.querySelectorAll('.fr-row')].find((b) => b.querySelector('.fr-name').textContent === 'quietmango').click()`);
      await wait(1200);
      await shot('36-dark-friend-detail');
      await nav('friends');
    }
    if ((await navHas('board')) && (await run(`!!window.ScoutBoard`))) {
      await nav('board');
      await wait(1200);
      await shot('37-dark-strategy-board');
    }
    if ((await navHas('replays')) && (await run(`!!window.ScoutReplay`))) {
      await nav('replays');
      await wait(1200);
      await shot('38-dark-replays');
    }
    for (const [view, name] of [['rangequeue', '46-dark-range-in-queue'], ['autopause', '47-dark-auto-pause']]) {
      if (!(await navHas(view))) continue;
      await nav(view);
      await wait(800);
      await shot(name);
    }
    await nav('games');
    await wait(500);
    await click('.gm-row[data-id]');
    await wait(700);
    await shot('39-dark-scoreboard');
    await nav('live');
    await wait(400);
    await shot('34-dark-live');
    await run(`window.scoutboard.setTheme('light')`);
  }

  const overflow = await run(`document.documentElement.scrollWidth > document.documentElement.clientWidth`);
  console.log(JSON.stringify({ errors, overflow, checks }));
  app.quit();
});
