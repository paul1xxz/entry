'use strict';
// Standalone checks for main-process logic that doesn't need Electron.
//   node test/main-logic.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { decideEffects, EffectState, bringToFront, decideSyncOffer } = require('../src/effects');
const { Assets, parseTiers } = require('../src/riot/assets');
const {
  Settings, addRecent, resolveTheme, cleanAppId, validAppId, DISCORD_DEFAULTS, loginItemFor, friendRef, scrub, OFFLINE_MODES,
  TAB_IDS, discordAppIdFor, discordIdFromPackage, riotIdText, splitRiotId, trackerUrl, queueDelaysFrom, alwaysSkippedApp, autoPauseStep,
} = require('../src/settings');

const ok = (name) => console.log('ok', name);

// ---- decideEffects ----
const alertSnap = (key, n = 1) => ({
  live: { alert: { key, players: Array.from({ length: n }, (_, i) => ({ name: 'P' + i, team: 'enemy', reason: 'stats' })) } },
});
{
  const on = { enabled: true, popup: true };
  let d = decideEffects(null, alertSnap('m1'), on, 1000000);
  assert.deepEqual(d, { popup: true, tabIn: false, remember: { alertKey: 'm1', popupAt: 1000000, matchKey: null } });
  d = decideEffects({ alertKeys: ['m1'] }, alertSnap('m1'), on);
  assert.equal(d.popup, false);
  assert.equal(d.remember.alertKey, null);
  d = decideEffects({ alertKeys: ['m1'] }, alertSnap('m2'), on);
  assert.equal(d.popup, true);
  ok('popup once per alert key');

  // A second suspect found seconds later updates the banner but doesn't pop the window again.
  d = decideEffects({ alertKeys: ['m1'], lastPopupAt: 1000000 }, alertSnap('m2'), on, 1000000 + 20000);
  assert.deepEqual(d, { popup: false, tabIn: false, remember: { alertKey: 'm2', popupAt: null, matchKey: null } });
  d = decideEffects({ alertKeys: ['m1'], lastPopupAt: 1000000 }, alertSnap('m2'), on, 1000000 + 61000);
  assert.equal(d.popup, true);
  ok('popups are at least a minute apart');

  assert.equal(decideEffects(null, { live: { alert: null } }, on).popup, false);
  assert.equal(decideEffects(null, { live: null }, on).popup, false);
  assert.equal(decideEffects(null, null, on).popup, false);
  assert.equal(decideEffects(null, alertSnap('m3', 0), on).popup, false);
  assert.equal(decideEffects(null, { live: { alert: { key: '', players: [{}] } } }, on).popup, false);
  ok('no popup without a real alert');

  d = decideEffects(null, alertSnap('m4'), { enabled: false, popup: true });
  assert.equal(d.popup, false);
  assert.equal(d.remember.alertKey, 'm4');
  d = decideEffects(null, alertSnap('m4'), { enabled: true, popup: false });
  assert.equal(d.popup, false);
  assert.equal(decideEffects(null, alertSnap('m5'), null).popup, false);
  ok('settings switch the popup off but the key is still handled');

  assert.deepEqual(Object.keys(decideEffects(null, alertSnap('m6'), on)).sort(), ['popup', 'remember', 'tabIn']);
  ok('no notification effects are decided');
}

// ---- decideEffects: bring the window forward when a match is found ----
{
  const matchSnap = (matchKey, phase = 'pregame', alert = null) => ({ live: { phase, matchKey, alert } });
  const off = { enabled: true, popup: true };
  const on = { enabled: true, popup: true, tabInOnMatch: true };

  // Off unless the setting is exactly true; the match still counts as handled.
  for (const settings of [off, null, undefined, {}, { tabInOnMatch: 'yes' }, { tabInOnMatch: 1 }]) {
    const d = decideEffects(null, matchSnap('mabc12345'), settings, 5000);
    assert.equal(d.tabIn, false);
    assert.equal(d.popup, false);
    assert.equal(d.remember.matchKey, 'mabc12345');
  }
  ok('tab-in is off by default, and the match is remembered anyway');

  let d = decideEffects(null, matchSnap('mabc12345'), on, 5000);
  assert.deepEqual(d, { popup: false, tabIn: true, remember: { alertKey: null, popupAt: null, matchKey: 'mabc12345' } });
  ok('tab-in when a new match is found and the setting is on');

  // The whole flow through the memory: agent select, then the same match in game, then menus, then a new match.
  const st = new EffectState();
  const seq = [
    [matchSnap('m1', 'pregame'), true],
    [matchSnap('m1', 'pregame'), false],
    [matchSnap('m1', 'ingame'), false],
    [{ live: { phase: 'menus' } }, false],
    [matchSnap('m2', 'pregame'), true],
    [matchSnap('m1', 'ingame'), false],
  ];
  for (const [snap, want] of seq) {
    d = decideEffects(st, snap, on, 5000);
    st.apply(d.remember);
    assert.equal(d.tabIn, want);
  }
  assert.deepEqual(st.matchKeys, ['m1', 'm2']);
  ok('tab-in happens once per match');

  // Switched on in the middle of a match: the window stays where it is until the next match.
  const st2 = new EffectState();
  d = decideEffects(st2, matchSnap('m7', 'ingame'), off, 5000);
  st2.apply(d.remember);
  d = decideEffects(st2, matchSnap('m7', 'ingame'), on, 6000);
  assert.equal(d.tabIn, false);
  d = decideEffects(st2, matchSnap('m8'), on, 7000);
  assert.equal(d.tabIn, true);
  ok('turning tab-in on mid-match waits for the next match');

  for (const live of [{ phase: 'menus' }, { phase: 'pregame', matchKey: '' }, { phase: 'pregame', matchKey: 42 }, null]) {
    d = decideEffects(null, { live }, on, 5000);
    assert.equal(d.tabIn, false);
    assert.equal(d.remember.matchKey, null);
  }
  assert.equal(decideEffects(null, null, on).tabIn, false);
  ok('no tab-in without a match key');

  // Both at once, and each keeps its own rules.
  const alert = { key: 'k1', players: [{ name: 'P', team: 'enemy', reason: 'stats' }] };
  d = decideEffects(null, matchSnap('m9', 'ingame', alert), on, 100000);
  assert.deepEqual(d, { popup: true, tabIn: true, remember: { alertKey: 'k1', popupAt: 100000, matchKey: 'm9' } });
  d = decideEffects({ matchKeys: ['m9'], alertKeys: [], lastPopupAt: 0 }, matchSnap('m9', 'ingame', alert), on, 100000);
  assert.equal(d.tabIn, false);
  assert.equal(d.popup, true);
  d = decideEffects(null, matchSnap('m10', 'pregame', alert), { enabled: false, popup: true, tabInOnMatch: true }, 100000);
  assert.deepEqual([d.popup, d.tabIn], [false, true]);
  // Tab-in is not held back by the one-minute gap between alert popups.
  d = decideEffects({ lastPopupAt: 100000 }, matchSnap('m11'), on, 100500);
  assert.equal(d.tabIn, true);
  ok('tab-in and the suspect popup are decided independently');
}

// ---- decideSyncOffer ----
{
  const fp = 'f'.repeat(64);
  const other = 'e'.repeat(64);
  const main = { id: 'p1', name: 'Main', kind: 'saved', fromFp: other };
  const base = { account: 'Wren#EUW', fp, profile: main, applied: null, dismissed: false };
  assert.deepEqual(decideSyncOffer(base), { profileId: 'p1', profileName: 'Main', account: 'Wren#EUW' });
  assert.equal(decideSyncOffer({ ...base, profile: { ...main, fromFp: fp } }), null); // saved from this account
  assert.equal(decideSyncOffer({ ...base, profile: null }), null); // no default
  assert.equal(decideSyncOffer({ ...base, profile: { ...main, kind: 'backup' } }), null);
  assert.equal(decideSyncOffer({ ...base, dismissed: true }), null);
  assert.equal(decideSyncOffer({ ...base, account: null }), null);
  assert.equal(decideSyncOffer({ ...base, fp: null }), null);
  for (const applied of [true, 'p1', ['p0', 'p1'], { profileId: 'p1' }]) assert.equal(decideSyncOffer({ ...base, applied }), null);
  for (const applied of [false, 'p2', ['p2'], { profileId: 'p2' }, null, undefined]) assert.ok(decideSyncOffer({ ...base, applied }));
  assert.equal(decideSyncOffer(null), null);
  const offer = decideSyncOffer(base);
  assert.deepEqual(Object.keys(offer).sort(), ['account', 'profileId', 'profileName']);
  assert.equal(JSON.stringify(offer).includes(fp), false);
  assert.equal(JSON.stringify(offer).includes(other), false);
  ok('settings-sync offer: only for a default profile from another account, not yet copied or dismissed');
}

// ---- EffectState ----
{
  const st = new EffectState(3);
  for (const k of ['a', 'b', 'a', 'c', 'd']) st.apply({ alertKey: k });
  st.apply({ alertKey: null });
  st.apply(null);
  assert.deepEqual(st.alertKeys, ['b', 'c', 'd']);
  for (const k of ['m1', 'm2', 'm2', 'm3', 'm4']) st.apply({ matchKey: k });
  st.apply({ matchKey: null, alertKey: null });
  assert.deepEqual(st.matchKeys, ['m2', 'm3', 'm4']);
  assert.deepEqual(st.alertKeys, ['b', 'c', 'd']);
  st.apply({ popupAt: 1234 });
  assert.equal(st.lastPopupAt, 1234);
  ok('effect memory is bounded and deduplicated');
}

// ---- bringToFront ----
{
  const calls = [];
  let timer = null;
  const win = {
    isDestroyed: () => false,
    isMinimized: () => true,
    restore: () => calls.push('restore'),
    show: () => calls.push('show'),
    focus: () => calls.push('focus'),
    moveTop: () => calls.push('moveTop'),
    setAlwaysOnTop: (v) => calls.push('top:' + v),
  };
  const timers = { setTimeout: (fn, ms) => ((timer = { fn, ms }), 7), clearTimeout() {} };
  assert.equal(bringToFront(win, { ms: 8000, timers }), 7);
  assert.deepEqual(calls, ['restore', 'show', 'top:true', 'focus', 'moveTop']);
  assert.equal(timer.ms, 8000);
  timer.fn();
  assert.equal(calls[calls.length - 1], 'top:false');
  assert.equal(bringToFront({ isDestroyed: () => true }, { timers }), null);
  ok('window comes forward, always-on-top is released after 8 s');
}

// ---- tiers ----
const tierFixture = [
  { uuid: 'old', tiers: [{ tier: 3, tierName: 'IRON 1', color: 'ffffffff', smallIcon: 'https://media.valorant-api.com/old/3.png' }] },
  {
    uuid: 'current',
    tiers: [
      { tier: 0, tierName: 'UNRANKED', color: 'ffffffff', smallIcon: 'https://media.valorant-api.com/c/0.png' },
      { tier: 1, tierName: 'Unused1', color: 'ffffffff', smallIcon: null },
      { tier: 2, tierName: 'Unused2', color: 'ffffffff', smallIcon: null },
      { tier: 3, tierName: 'IRON 1', color: '4f514fff', smallIcon: 'https://media.valorant-api.com/c/3.png', largeIcon: 'https://media.valorant-api.com/c/3-large.png' },
      { tier: 24, tierName: 'ASCENDANT 1', color: '1d8a5bff', smallIcon: 'https://media.valorant-api.com/c/24.png' },
      { tier: 27, tierName: 'RADIANT', color: 'ffffaaff', smallIcon: 'https://media.valorant-api.com/c/27.png' },
    ],
  },
];
{
  const t = parseTiers(tierFixture);
  assert.deepEqual(Object.keys(t).map(Number), [0, 3, 24, 27]);
  assert.deepEqual(t[3], {
    name: 'Iron 1',
    icon: 'https://media.valorant-api.com/c/3.png',
    large: 'https://media.valorant-api.com/c/3-large.png',
    color: '#4f514f',
  });
  // A tier without a large icon still has the key, so the window can fall back to `icon`.
  assert.equal(t[24].large, null);
  assert.equal(t[24].icon, 'https://media.valorant-api.com/c/24.png');
  for (const tier of Object.values(t)) assert.ok('large' in tier);
  ok('each tier carries its large icon next to the small one');
  assert.equal(t[24].name, 'Ascendant 1');
  assert.equal(t[27].color, '#ffffaa');
  assert.equal(parseTiers(null), null);
  assert.equal(parseTiers([]), null);
  ok('competitive tiers parse from the last episode, Unused skipped');
}

const fakeFetch = (overrides = {}) => async (url) => {
  const p = new URL(url).pathname;
  const data = {
    '/v1/version': { riotClientVersion: 'release-99' },
    '/v1/agents': [{ uuid: 'A1', displayName: 'Jett', displayIconSmall: 'j.png' }],
    '/v1/maps': [{ mapUrl: '/Game/Maps/Ascent/Ascent', displayName: 'Ascent' }],
    '/v1/weapons/skinlevels': [{ uuid: 'S1', displayName: 'Skin', displayIcon: 's.png' }],
    '/v1/competitivetiers': tierFixture,
    ...overrides,
  }[p];
  if (data === undefined || data === 'fail') return { ok: false, status: 500, json: async () => ({}) };
  return { ok: true, json: async () => ({ data }) };
};

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-main-'));
  try {
    const cacheFile = path.join(dir, 'assets.json');
    const a = new Assets({ cacheFile, fetch: fakeFetch() });
    assert.deepEqual(a.tiers(), {});
    await a.load();
    assert.equal(a.tier(24).name, 'Ascendant 1');
    assert.equal(a.tier(99), null);
    assert.equal(a.agent('a1').name, 'Jett');
    const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    assert.equal(cached.tiers[27].name, 'Radiant');
    ok('tiers load with the other assets and are cached');

    const b = new Assets({ cacheFile, fetch: async () => { throw new Error('offline'); } });
    await b.load();
    assert.equal(b.tier(3).name, 'Iron 1');
    ok('tiers come back from the cache offline');

    // A cache from before rank icons: it is used, and a download is tried for tiers.
    const oldCache = { ...cached };
    delete oldCache.tiers;
    fs.writeFileSync(cacheFile, JSON.stringify(oldCache));
    const c = new Assets({ cacheFile, fetch: fakeFetch() });
    await c.load();
    assert.equal(c.tier(0).name, 'Unranked');
    ok('old cache without tiers is refreshed');

    // A cache written before large icons were kept: used straight away, refreshed when online.
    const smallOnly = JSON.parse(JSON.stringify(cached));
    for (const tier of Object.values(smallOnly.tiers)) delete tier.large;
    fs.writeFileSync(cacheFile, JSON.stringify(smallOnly));
    const e1 = new Assets({ cacheFile, fetch: async () => { throw new Error('offline'); } });
    await e1.load();
    assert.equal(e1.tier(3).icon, 'https://media.valorant-api.com/c/3.png');
    assert.equal(e1.tier(3).large, null); // the field is always there; the window falls back to `icon`
    for (const tier of Object.values(e1.tiers())) assert.ok('large' in tier);
    const e2 = new Assets({ cacheFile, fetch: fakeFetch() });
    await e2.load();
    assert.equal(e2.tier(3).large, 'https://media.valorant-api.com/c/3-large.png');
    assert.equal(JSON.parse(fs.readFileSync(cacheFile, 'utf8')).tiers[3].large, 'https://media.valorant-api.com/c/3-large.png');
    let calls = 0;
    const e3 = new Assets({ cacheFile, fetch: async (url) => (calls++, fakeFetch()(url)) });
    await e3.load();
    assert.equal(calls, 0);
    ok('old cache without large icons is refreshed once');

    const d = new Assets({ fetch: fakeFetch({ '/v1/competitivetiers': 'fail' }) });
    await d.load();
    assert.ok(d.loaded);
    assert.deepEqual(d.tiers(), {});
    assert.equal(d.agent('a1').name, 'Jett');
    ok('a tiers failure does not block other assets');

    // ---- settings ----
    const sf = path.join(dir, 'settings.json');
    const s = new Settings(sf, null);
    assert.deepEqual(s.getAlerts(), { enabled: true, popup: true });
    assert.deepEqual(s.setAlerts({ popup: false }), { enabled: true, popup: false });
    assert.deepEqual(s.setAlerts({ enabled: 'nope', popup: 1 }), { enabled: true, popup: false });
    assert.deepEqual(s.setAlerts({ enabled: false }), { enabled: false, popup: false });
    const s2 = new Settings(sf, null);
    assert.deepEqual(s2.getAlerts(), { enabled: false, popup: false });
    ok('alert settings persist with defaults on');

    // ---- settings: no API keys at all ----
    fs.writeFileSync(sf, JSON.stringify({ riotKey: { plain: 'RGAPI-old' }, henrikKey: 'HDEV-old', tabInOnMatch: true }));
    const k = new Settings(sf);
    assert.equal(typeof k.getKey, 'undefined');
    assert.equal(typeof k.setKey, 'undefined');
    assert.equal(k.getTabIn(), true);
    const onDisk = fs.readFileSync(sf, 'utf8');
    assert.equal(onDisk.includes('RGAPI'), false);
    assert.equal(onDisk.includes('HDEV'), false);
    assert.equal(onDisk.includes('riotKey'), false);
    ok('an old saved API key is removed on start, other settings stay');

    // ---- settings: defaults, tab-in, region ----
    const f2 = path.join(dir, 'settings2.json');
    const t1 = new Settings(f2, null);
    assert.equal(t1.getTabIn(), false);
    assert.equal(t1.getRegion(), null);
    assert.deepEqual(t1.getSearches(), []);
    assert.equal(t1.getTheme(), 'light');
    assert.deepEqual(t1.getDiscord(), { enabled: false, appId: '', showRank: true, showMatch: true });
    assert.deepEqual(t1.getDiscord(), { ...DISCORD_DEFAULTS });
    assert.equal(t1.isSyncDismissed('a'.repeat(64), 'p1'), false);
    assert.equal(fs.existsSync(f2), false);
    ok('a fresh install: tab-in off, no region, no searches, light theme, Discord off, nothing written');

    for (const bad of ['true', 1, null, undefined, {}]) assert.equal(t1.setTabIn(bad), false);
    assert.equal(t1.setTabIn(true), true);
    assert.equal(new Settings(f2, null).getTabIn(), true);
    assert.equal(t1.setTabIn('false'), true);
    assert.equal(t1.setTabIn(false), false);
    assert.equal(new Settings(f2, null).getTabIn(), false);
    fs.writeFileSync(f2, JSON.stringify({ tabInOnMatch: 'yes' }));
    assert.equal(new Settings(f2, null).getTabIn(), false);
    ok('tab-in only changes with a real boolean and persists');

    const t2 = new Settings(f2, null);
    assert.equal(t2.setRegion('EU'), 'eu');
    for (const bad of ['', 'e', 'toolong', 'e-u', '../x', 5, null, undefined]) assert.equal(t2.setRegion(bad), 'eu');
    assert.equal(new Settings(f2, null).getRegion(), 'eu');
    assert.equal(t2.setRegion('latam'), 'latam');
    const before = fs.statSync(f2).mtimeMs;
    fs.utimesSync(f2, new Date(1000), new Date(1000));
    t2.setRegion('latam'); // told again on every connection: no write when nothing changed
    assert.equal(fs.statSync(f2).mtimeMs, 1000);
    assert.ok(before > 1000);
    fs.writeFileSync(f2, JSON.stringify({ region: 'NOT A REGION' }));
    assert.equal(new Settings(f2, null).getRegion(), null);
    ok('region is remembered, validated and only written on a change');

    // ---- settings: recent searches ----
    assert.deepEqual(addRecent([], 'Jett#NA1'), ['Jett#NA1']);
    assert.deepEqual(addRecent(['a', 'b'], 'c'), ['c', 'a', 'b']);
    assert.deepEqual(addRecent(['a', 'b', 'c'], 'B'), ['B', 'a', 'c']);
    assert.deepEqual(addRecent(['1', '2', '3', '4', '5'], '6'), ['6', '1', '2', '3', '4']);
    assert.deepEqual(addRecent(['a'], '   '), ['a']);
    assert.deepEqual(addRecent(['a'], 42), ['a']);
    assert.deepEqual(addRecent('nope', '  two   words \n'), ['two words']);
    assert.deepEqual(addRecent(['a', 7, null, 'A', '', 'b'], null), ['a', 'b']);
    assert.equal(addRecent([], 'x'.repeat(100))[0].length, 40);
    const frozen = Object.freeze(['a', 'b']);
    addRecent(frozen, 'c');
    assert.deepEqual(frozen, ['a', 'b']);
    ok('recent searches: newest first, five at most, no repeats in any letter case, 40 characters each');

    const f3 = path.join(dir, 'settings3.json');
    const r1 = new Settings(f3, null);
    r1.setTabIn(true);
    for (const q of ['one', 'two', 'three', 'four', 'five', 'six']) r1.addSearch(q);
    assert.deepEqual(r1.addSearch('THREE'), ['THREE', 'six', 'five', 'four', 'two']);
    assert.deepEqual(r1.addSearch(''), ['THREE', 'six', 'five', 'four', 'two']);
    assert.deepEqual(r1.addSearch(null), ['THREE', 'six', 'five', 'four', 'two']);
    const r2 = new Settings(f3, null);
    assert.deepEqual(r2.getSearches(), ['THREE', 'six', 'five', 'four', 'two']);
    assert.deepEqual(r2.clearSearches(), []);
    const r3 = new Settings(f3, null);
    assert.deepEqual(r3.getSearches(), []);
    assert.equal(r3.getTabIn(), true);
    fs.writeFileSync(f3, JSON.stringify({ searches: ['ok', { x: 1 }, 'OK', 'y'.repeat(90), 1, 2, 3, 'last'] }));
    assert.deepEqual(new Settings(f3, null).getSearches(), ['ok', 'y'.repeat(40), 'last']);
    assert.equal(fs.existsSync(f3 + '.tmp'), false);
    ok('recent searches persist, clear, survive a damaged file and leave other settings alone');

    // ---- settings: theme ----
    const f4 = path.join(dir, 'settings4.json');
    const th = new Settings(f4);
    for (const bad of ['Dark', 'blue', '', null, 1, {}, undefined]) assert.equal(th.setTheme(bad), 'light');
    assert.equal(fs.existsSync(f4), false);
    assert.equal(th.setTheme('dark'), 'dark');
    assert.equal(new Settings(f4).getTheme(), 'dark');
    assert.equal(th.setTheme('system'), 'system');
    assert.equal(new Settings(f4).getTheme(), 'system');
    fs.writeFileSync(f4, JSON.stringify({ theme: 'neon' }));
    assert.equal(new Settings(f4).getTheme(), 'light');
    assert.equal(resolveTheme('light', true), 'light');
    assert.equal(resolveTheme('dark', false), 'dark');
    assert.equal(resolveTheme('system', true), 'dark');
    assert.equal(resolveTheme('system', false), 'light');
    assert.equal(resolveTheme('weird', true), 'light');
    ok('theme: light by default, dark or match Windows, persisted, resolved to light or dark');

    // ---- settings: Discord ----
    const f5 = path.join(dir, 'settings5.json');
    const dc = new Settings(f5);
    assert.deepEqual(dc.setDiscord({ enabled: 'yes', showRank: 0, appId: {} }), DISCORD_DEFAULTS);
    assert.equal(fs.existsSync(f5), false);
    assert.deepEqual(dc.setDiscord({ enabled: true, appId: ' 1234567890123456789 ' }), { enabled: true, appId: '1234567890123456789', showRank: true, showMatch: true });
    assert.deepEqual(dc.setDiscord({ showMatch: false }), { enabled: true, appId: '1234567890123456789', showRank: true, showMatch: false });
    assert.deepEqual(new Settings(f5).getDiscord(), { enabled: true, appId: '1234567890123456789', showRank: true, showMatch: false });
    assert.deepEqual(dc.setDiscord({ enabled: false }).enabled, false);
    assert.equal(new Settings(f5).getDiscord().appId, '1234567890123456789');
    assert.equal(cleanAppId('https://discord.com/developers/applications/123456789012345678/info'), '123456789012345678');
    assert.equal(cleanAppId(12345), '12345');
    assert.equal(cleanAppId(null), '');
    assert.equal(cleanAppId('9'.repeat(40)).length, 25);
    assert.equal(validAppId('123456789012345678'), true);
    assert.equal(validAppId('12345'), false);
    assert.equal(validAppId(''), false);
    assert.equal(validAppId(123456789012345678), false);
    fs.writeFileSync(f5, JSON.stringify({ discord: { enabled: 'true', appId: 'abc123', showRank: 'no' } }));
    assert.deepEqual(new Settings(f5).getDiscord(), { enabled: false, appId: '123', showRank: true, showMatch: true });
    ok('Discord: off by default, only real booleans and digits are kept, persisted');

    // ---- settings: "Not now" on the settings-sync bar ----
    const f6 = path.join(dir, 'settings6.json');
    const sd = new Settings(f6);
    const fpA = 'a'.repeat(64);
    const fpB = 'b'.repeat(64);
    assert.equal(sd.dismissSync('not-a-fingerprint', 'p1'), false);
    assert.equal(sd.dismissSync(fpA, '../x'), false);
    assert.equal(fs.existsSync(f6), false);
    assert.equal(sd.dismissSync(fpA, 'p1'), true);
    assert.equal(new Settings(f6).isSyncDismissed(fpA, 'p1'), true);
    assert.equal(sd.isSyncDismissed(fpA, 'p2'), false); // a new default profile is offered again
    assert.equal(sd.isSyncDismissed(fpB, 'p1'), false); // another account is still offered
    for (let i = 0; i < 120; i++) sd.dismissSync(fpB, 'q' + i);
    assert.equal(JSON.parse(fs.readFileSync(f6, 'utf8')).syncDismissed.length, 100);
    assert.equal(sd.isSyncDismissed(fpB, 'q119'), true);
    ok('settings-sync "Not now" is per account and per default profile, bounded');

    // ---- settings: Start with Windows ----
    const f7 = path.join(dir, 'settings7.json');
    const st = new Settings(f7);
    assert.deepEqual(st.getStartup(), { startWithWindows: false, startMinimized: false });
    assert.deepEqual(st.setStartup({ startWithWindows: 'yes', startMinimized: 1 }), { startWithWindows: false, startMinimized: false });
    assert.equal(fs.existsSync(f7), false);
    assert.deepEqual(st.setStartup({ startWithWindows: true }), { startWithWindows: true, startMinimized: false });
    assert.deepEqual(st.setStartup({ startMinimized: true }), { startWithWindows: true, startMinimized: true });
    assert.deepEqual(new Settings(f7).getStartup(), { startWithWindows: true, startMinimized: true });
    ok('startup: both switches off by default, only booleans, persisted');

    assert.equal(loginItemFor({ startWithWindows: true }, { packaged: false }), null);
    assert.deepEqual(loginItemFor({ startWithWindows: false, startMinimized: true }, { packaged: true }), { openAtLogin: false, args: [] });
    assert.deepEqual(loginItemFor({ startWithWindows: true, startMinimized: false }, { packaged: true }), { openAtLogin: true, args: [] });
    assert.deepEqual(loginItemFor({ startWithWindows: true, startMinimized: true }, { packaged: true, exePath: 'D:\\Apps\\Scoutboard.exe' }), {
      openAtLogin: true,
      args: ['--minimized'],
      path: 'D:\\Apps\\Scoutboard.exe',
    });
    assert.deepEqual(loginItemFor(null, { packaged: true }), { openAtLogin: false, args: [] });
    ok('login item: only in the built app, --minimized only when both are on');

    // ---- settings: update check and Appear offline mode ----
    const f8 = path.join(dir, 'settings8.json');
    const up = new Settings(f8);
    assert.equal(up.getCheckUpdates(), false);
    assert.equal(up.setCheckUpdates('true'), false);
    assert.equal(fs.existsSync(f8), false);
    assert.equal(up.setCheckUpdates(true), true);
    assert.equal(new Settings(f8).getCheckUpdates(), true);
    ok('update check: off by default, persisted');

    assert.deepEqual([...OFFLINE_MODES], ['online', 'offline', 'mobile']);
    assert.equal(up.getOfflineMode(), 'offline');
    for (const bad of ['Offline', 'invisible', '', null, 1]) assert.equal(up.setOfflineMode(bad), 'offline');
    assert.equal(up.setOfflineMode('mobile'), 'mobile');
    assert.equal(new Settings(f8).getOfflineMode(), 'mobile');
    fs.writeFileSync(f8, JSON.stringify({ offlineMode: 'away' }));
    assert.equal(new Settings(f8).getOfflineMode(), 'offline');
    ok('appear offline mode: offline by default, online/offline/mobile only');

    // ---- Discord: built-in ID, own ID wins ----
    const OWN = '123456789012345678';
    const BUILT = '876543210987654321';
    assert.equal(discordIdFromPackage({ scoutboard: { discordAppId: BUILT } }), BUILT);
    assert.equal(discordIdFromPackage({ scoutboard: { discordAppId: '12' } }), '');
    assert.equal(discordIdFromPackage(null), '');
    assert.equal(discordIdFromPackage(require('../package.json')), '', 'no ID is built in yet');
    assert.equal(discordAppIdFor({ appId: '' }, BUILT), BUILT);
    assert.equal(discordAppIdFor({ appId: OWN }, BUILT), OWN);
    assert.equal(discordAppIdFor({ appId: '123' }, BUILT), '', 'a mistyped own ID never falls back silently');
    assert.equal(discordAppIdFor({ appId: '' }, ''), '');
    ok('Discord ID: built in from package.json, your own ID wins, nothing without either');

    // ---- tabs ----
    const f10 = path.join(dir, 'settings10.json');
    const tb = new Settings(f10);
    assert.equal(TAB_IDS.length, 14);
    assert.ok(TAB_IDS.every((t) => tb.getTabs()[t] === true));
    tb.setTabs({ friends: 'no', nope: false, live: false });
    assert.equal(fs.existsSync(f10), false);
    assert.equal(tb.setTabs({ friends: false, store: false }).friends, false);
    assert.equal(tb.tabOn('friends'), false);
    assert.equal(tb.tabOn('games'), true);
    assert.equal(tb.tabOn('live'), true);
    assert.equal(new Settings(f10).getTabs().store, false);
    ok('tabs: all on by default, only known tabs and booleans, Live match can never be off');

    // ---- Range in queue and Auto-pause settings ----
    assert.deepEqual(tb.getRangeQueue(), { enabled: false });
    assert.deepEqual(tb.setRangeQueue('yes'), { enabled: false });
    assert.deepEqual(tb.setRangeQueue(true), { enabled: true });
    assert.deepEqual(tb.getAutoPause(), { enabled: false, when: 'loads', resume: false, skip: [] });
    assert.deepEqual(tb.setAutoPause({ enabled: true, when: 'sometime', resume: 1, skip: ['Spotify.exe', 'Spotify.exe', '', 7, ' vlc.exe '] }), { enabled: true, when: 'loads', resume: false, skip: ['Spotify.exe', 'vlc.exe'] });
    assert.deepEqual(new Settings(f10).setAutoPause({ when: 'found', resume: true }), { enabled: true, when: 'found', resume: true, skip: ['Spotify.exe', 'vlc.exe'] });
    assert.equal(alwaysSkippedApp('com.squirrel.Discord.Discord', ''), true);
    assert.equal(alwaysSkippedApp('x', 'Discord PTB'), true);
    assert.equal(alwaysSkippedApp('Spotify.exe', 'Spotify'), false);
    assert.equal(autoPauseStep('menus', 'pregame', 'found'), 'pause');
    assert.equal(autoPauseStep('menus', 'pregame', 'loads'), null);
    assert.equal(autoPauseStep('pregame', 'ingame', 'loads'), 'pause');
    assert.equal(autoPauseStep('pregame', 'ingame', 'found'), null, 'already paused at match found');
    assert.equal(autoPauseStep('ingame', 'menus', 'loads'), 'resume');
    assert.equal(autoPauseStep(null, 'ingame', 'loads'), null, 'opened mid-match: nothing is paused');
    ok('Range in queue off by default; Auto-pause off, pauses at match found or load, Discord always skipped');

    // ---- Dodge log: only matchmaking queue delays ----
    const T = 1000000;
    assert.deepEqual(
      queueDelaysFrom(
        [
          { kind: 'queue', endsAt: T + 180000, text: 'Queue restriction' },
          { kind: 'ranked', endsAt: T + 360000 },
          { kind: 'rr', endsAt: T + 5 },
          { kind: 'other', endsAt: T + 5, text: 'Game ban' },
          { kind: 'queue', endsAt: T + 5, text: 'Premier restriction' },
          { kind: 'queue', endsAt: T - 1 },
          { queue: 'premier', endsAt: T + 9 },
          null,
        ],
        T
      ).map((d) => [d.queue, d.endsAt, d.text]),
      [
        ['all', T + 180000, 'Queue restriction'],
        ['competitive', T + 360000, 'Competitive queue delay'],
      ]
    );
    assert.deepEqual(queueDelaysFrom(null), []);
    ok('queue delays: any queue and Competitive only; Premier, bans, RR and finished ones are left out');

    // ---- copy Riot ID and the tracker link ----
    assert.equal(riotIdText('quiet mango', '0421'), 'quiet mango#0421');
    assert.equal(riotIdText('Killjoy', ''), null, 'a hidden player has no tag: nothing to copy');
    assert.equal(riotIdText('a#b', 'NA1'), null);
    assert.equal(riotIdText(null, undefined), null);
    assert.deepEqual(splitRiotId('Half Past Six#late'), { name: 'Half Past Six', tag: 'late' });
    assert.equal(splitRiotId('no tag'), null);
    assert.equal(trackerUrl('Half Past Six', 'late'), 'https://tracker.gg/valorant/profile/riot/Half%20Past%20Six%23late/overview');
    assert.equal(trackerUrl('Player 3', ''), null);
    for (const n of ['x', 'a/b', 'https://evil.example/', '..', 'a?b']) assert.match(trackerUrl(n, 'T1'), /^https:\/\/tracker\.gg\/valorant\/profile\/riot\/[^/?#]+\/overview$/);
    ok('Riot ID copy and tracker link: Name#TAG only, one fixed tracker.gg page, never without a tag');

    // ---- friend refs ----
    const sa = new Settings(path.join(dir, 'settings9.json'));
    const salt = sa.friendSalt();
    assert.match(salt, /^[0-9a-f]{32}$/);
    assert.equal(new Settings(path.join(dir, 'settings9.json')).friendSalt(), salt, 'the salt stays, so refs stay');
    const id = '0f3c9a2e-1111-4a4a-9b9b-123456789abc';
    const ref = friendRef(salt, id);
    assert.match(ref, /^[a-z0-9-]{1,40}$/);
    assert.equal(friendRef(salt, id.toUpperCase()), ref);
    assert.notEqual(friendRef('other-salt', id), ref);
    assert.ok(!ref.includes(id.slice(0, 8)));
    assert.equal(friendRef('', id), null);
    assert.equal(friendRef(salt, ''), null);
    ok('friend refs: opaque, stable per install, never the account ID');

    // ---- scrub: nothing ID-like reaches the window ----
    const dirty = {
      name: 'Friend',
      puuid: id,
      Subject: id,
      party: { partyId: 'p-123', size: 3, members: [id, 'x'] },
      note: 'has ' + id.toUpperCase() + ' inside',
      list: [{ accountId: id, ok: 1 }, id],
      token: 'secret',
      fn: () => 1,
      raw: { anything: true },
      when: 5,
      nothing: null,
    };
    const clean = scrub(dirty, [id]);
    assert.deepEqual(clean, { name: 'Friend', party: { size: 3, members: ['x'] }, list: [{ ok: 1 }], when: 5, nothing: null });
    assert.ok(!JSON.stringify(clean).toLowerCase().includes(id));
    assert.equal(scrub('plain', []), 'plain');
    let deep = {};
    const top = deep;
    for (let i = 0; i < 40; i++) deep = deep.next = {};
    assert.doesNotThrow(() => JSON.stringify(scrub(top, [])));
    ok('scrub drops ID keys, ID strings and tokens, bounded depth');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
