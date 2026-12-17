'use strict';
// Standalone checks for the Auto-pause backend (src/autopause.js).
//   node test/autopause.test.js
// Windows' media controls can't be reached here, so PowerShell is replaced by a
// made-up answer (or by a tiny stand-in program) and everything around it is checked.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const AP = require('../src/autopause.js');

let failed = false;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const WIN = { platform: 'win32', release: '10.0.19045' };
const row = (id, status, done) => ({ id, key: id.toLowerCase(), status, done: !!done });
/** A backend whose "Windows" is the given rows; it acts like the script does. */
function fake(rows, calls) {
  return AP.createAutoPause({
    ...WIN,
    run: async (action, opts) => {
      if (calls) calls.push({ action, opts });
      return {
        ok: true,
        rows: rows.map((r) => {
          const wanted = (opts.all || (opts.keys || []).includes(r.key)) && !(opts.skip || []).includes(r.key) && !/discord/.test(r.key);
          const done = wanted && ((action === 'pause' && r.status === 'Playing') || (action === 'resume' && !opts.all && r.status === 'Paused'));
          return { ...r, done };
        }),
      };
    },
  });
}
const ROWS = [row('Spotify.exe', 'Playing'), row('Chrome', 'Playing'), row('com.squirrel.Discord.Discord', 'Playing'), row('Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic', 'Paused')];

test('shouldPause: match loads (default) and match found', () => {
  assert.equal(AP.shouldPause('menus', 'pregame', 'loads'), false);
  assert.equal(AP.shouldPause('pregame', 'ingame', 'loads'), true);
  assert.equal(AP.shouldPause('menus', 'ingame', 'loads'), true);
  assert.equal(AP.shouldPause('pregame', 'ingame', undefined), true);
  assert.equal(AP.shouldPause('menus', 'pregame', 'found'), true);
  assert.equal(AP.shouldPause('pregame', 'ingame', 'found'), false); // already paused at agent select
  assert.equal(AP.shouldPause('menus', 'ingame', 'found'), true); // no agent select (e.g. deathmatch)
  assert.equal(AP.shouldPause('ingame', 'ingame', 'loads'), false); // once per match
  assert.equal(AP.shouldPause(null, 'ingame', 'loads'), false); // first reading after start
  assert.equal(AP.shouldPause('ingame', 'menus', 'loads'), false);
  assert.equal(AP.shouldResume('ingame', 'menus'), true);
  assert.equal(AP.shouldResume('pregame', 'menus'), true);
  assert.equal(AP.shouldResume('menus', 'menus'), false);
  assert.equal(AP.shouldResume('pregame', 'ingame'), false);
});

test('Discord is recognised in every build', () => {
  for (const id of ['com.squirrel.Discord.Discord', 'com.squirrel.DiscordPTB.DiscordPTB', 'com.squirrel.discordcanary.discordcanary', 'Discord.exe']) assert.equal(AP.isDiscord(id), true, id);
  assert.equal(AP.isDiscord('Spotify.exe'), false);
  assert.equal(AP.isDiscord(''), false);
});

test('friendly names', () => {
  assert.equal(AP.friendlyName('Spotify.exe'), 'Spotify');
  assert.equal(AP.friendlyName('SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify'), 'Spotify');
  assert.equal(AP.friendlyName('Chrome'), 'Google Chrome');
  assert.equal(AP.friendlyName('MSEdge'), 'Microsoft Edge');
  assert.equal(AP.friendlyName('308046B0AF4A39CB'), 'Firefox');
  assert.equal(AP.friendlyName('Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic'), 'Media Player');
  assert.equal(AP.friendlyName('com.squirrel.Discord.Discord'), 'Discord');
  assert.equal(AP.friendlyName('C:\\Tools\\some player.exe'), 'Some Player');
  assert.equal(AP.friendlyName('Vendor.CoolPlayer_abc123!App'), 'Cool Player');
  assert.equal(AP.friendlyName(''), 'Unknown app');
  assert.equal(AP.friendlyName(null), 'Unknown app');
  assert.ok(AP.friendlyName('x'.repeat(300)).length <= 40);
});

test('keys are cleaned', () => {
  assert.equal(AP.cleanKey('  Spotify.EXE\n'), 'spotify.exe');
  assert.equal(AP.cleanKey(5), '');
  assert.deepEqual(AP.cleanKeys(['A', 'a', '', null, 'b\u0000']), ['a', 'b']);
  assert.deepEqual(AP.cleanKeys('nope'), []);
  assert.equal(AP.cleanKeys(Array.from({ length: 200 }, (_, i) => 'k' + i)).length, 64);
});

test('supported only on Windows 10 1809 and newer', () => {
  assert.equal(AP.supportedOn('win32', '10.0.19045'), true);
  assert.equal(AP.supportedOn('win32', '10.0.22631'), true);
  assert.equal(AP.supportedOn('win32', '10.0.17763'), true);
  assert.equal(AP.supportedOn('win32', '10.0.17134'), false);
  assert.equal(AP.supportedOn('win32', '6.1.7601'), false);
  assert.equal(AP.supportedOn('linux', '6.1.0'), false);
  assert.equal(AP.supportedOn('darwin', '23.0.0'), false);
});

test('off Windows: friendly errors, nothing is started', async () => {
  let spawned = 0;
  const ap = AP.createAutoPause({ platform: 'linux', release: '6.1.0', spawnFn: () => { spawned++; throw new Error('no'); } });
  assert.equal(ap.isSupported(), false);
  assert.match(ap.supportReason(), /Windows 10/);
  await assert.rejects(ap.listSessions(), (e) => e.code === 'UNSUPPORTED' && /Windows/.test(e.message));
  assert.deepEqual(await ap.pauseSessions(null), { ok: false, code: 'UNSUPPORTED', message: AP.MESSAGES.UNSUPPORTED, paused: [] });
  assert.deepEqual(await ap.resumeSessions(['spotify.exe']), { ok: false, code: 'UNSUPPORTED', message: AP.MESSAGES.UNSUPPORTED, resumed: [] });
  assert.equal(spawned, 0);
  if (process.platform !== 'win32') {
    assert.equal(AP.isSupported(), false);
    assert.equal((await AP.pauseSessions(['x'])).code, 'UNSUPPORTED');
  }
});

test('the script: plain ASCII, asks once, only pauses and plays, never waits in a loop', () => {
  assert.ok(/^[\x09\x0a\x0d\x20-\x7e]*$/.test(AP.SCRIPT));
  assert.ok(AP.SCRIPT.includes('GlobalSystemMediaTransportControlsSessionManager'));
  assert.ok(AP.SCRIPT.includes('TryPauseAsync') && AP.SCRIPT.includes('TryPlayAsync'));
  assert.ok(AP.SCRIPT.includes("-notlike '*discord*'"));
  for (const bad of ['Start-Sleep', 'while', 'SendKeys', 'keybd_event', 'TrySkip', 'TryStop', 'TryToggle', 'Invoke-WebRequest', 'Set-Content', 'Out-File']) assert.ok(!AP.SCRIPT.includes(bad), bad);
  const cmd = AP.powershellCommand({ SystemRoot: 'C:\\Windows' });
  assert.equal(cmd.exe, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  assert.ok(cmd.args.includes('-NoProfile') && cmd.args.includes('-NonInteractive'));
  assert.ok(!cmd.args.some((a) => /encodedcommand|bypass|-file/i.test(a)));
  assert.equal(cmd.args[cmd.args.length - 1], AP.BOOTSTRAP);
});

test('the request travels as data in environment variables', () => {
  const dec = (v) => JSON.parse(Buffer.from(v, 'base64').toString('utf8'));
  assert.deepEqual(AP.requestEnv('list', {}), { SCOUTBOARD_MEDIA_ACTION: 'list' });
  assert.deepEqual(AP.requestEnv('format-disk', {}), { SCOUTBOARD_MEDIA_ACTION: 'list' });
  const e = AP.requestEnv('pause', { keys: ['Spotify.exe', 'com.squirrel.Discord.Discord', "x'; Remove-Item y"], skip: ['Chrome'], all: true });
  assert.equal(e.SCOUTBOARD_MEDIA_ACTION, 'pause');
  assert.deepEqual(dec(e.SCOUTBOARD_MEDIA_KEYS), ['spotify.exe', "x'; remove-item y"]); // Discord dropped; odd text stays data
  assert.deepEqual(dec(e.SCOUTBOARD_MEDIA_SKIP), ['chrome']);
  assert.equal(e.SCOUTBOARD_MEDIA_ALL, '1');
  assert.equal(AP.requestEnv('resume', { keys: ['a'], all: true }).SCOUTBOARD_MEDIA_ALL, undefined); // never "resume everything"
});

test('reading the answer', () => {
  const ok = AP.parseOutput(`noise\r\n${AP.MARK}{"ok":true,"sessions":[{"id":"Spotify.exe","status":"Playing","done":false},{"id":5},null,{"id":"Chrome","status":"Paused","done":true}]}\r\n`);
  assert.deepEqual(ok, { ok: true, rows: [row('Spotify.exe', 'Playing'), row('Chrome', 'Paused', true)] });
  assert.deepEqual(AP.parseOutput(`${AP.MARK}{"ok":true,"sessions":{"id":"Spotify.exe","status":"Playing","done":false}}`).rows.length, 1); // one session, not a list
  assert.deepEqual(AP.parseOutput(`${AP.MARK}{"ok":true,"sessions":null}`), { ok: true, rows: [] });
  assert.equal(AP.parseOutput(`${AP.MARK}{"ok":false,"error":"Unable to find type"}`).code, 'FAILED');
  assert.equal(AP.parseOutput('').code, 'BAD_OUTPUT');
  assert.equal(AP.parseOutput(`${AP.MARK}{not json`).code, 'BAD_OUTPUT');
  assert.equal(AP.parseOutput(undefined).code, 'BAD_OUTPUT');
});

test('listSessions: one entry per app, Discord marked', async () => {
  const list = await fake([...ROWS, row('Chrome', 'Paused')]).listSessions();
  assert.deepEqual(list, [
    { key: 'spotify.exe', name: 'Spotify', playing: true, discord: false },
    { key: 'chrome', name: 'Google Chrome', playing: true, discord: false },
    { key: 'com.squirrel.discord.discord', name: 'Discord', playing: true, discord: true },
    { key: 'microsoft.zunemusic_8wekyb3d8bbwe!microsoft.zunemusic', name: 'Media Player', playing: false, discord: false },
  ]);
});

test('pauseSessions: only what is asked, only what is playing, never Discord', async () => {
  const calls = [];
  const ap = fake(ROWS, calls);
  const one = await ap.pauseSessions(['Spotify.exe', 'com.squirrel.Discord.Discord']);
  assert.deepEqual(one.paused, ['spotify.exe']);
  assert.deepEqual(one.names, ['Spotify']);
  assert.equal(one.sessions.find((s) => s.key === 'spotify.exe').playing, false);
  assert.equal(one.sessions.find((s) => s.discord).playing, true);
  assert.deepEqual(calls[0].opts.keys, ['spotify.exe']);
  const all = await ap.pauseSessions(null, { skip: ['Chrome'] });
  assert.deepEqual(all.paused, ['spotify.exe']); // Chrome skipped, Discord never, Media Player wasn't playing
  const everything = await ap.pauseSessions();
  assert.deepEqual(everything.paused, ['spotify.exe', 'chrome']);
  // nothing to do: Windows isn't asked at all
  const n = calls.length;
  assert.deepEqual(await ap.pauseSessions([]), { ok: true, paused: [], names: [], sessions: [] });
  assert.deepEqual((await ap.pauseSessions(['com.squirrel.Discord.Discord'])).paused, []);
  assert.equal(calls.length, n);
});

test('a script that misbehaves still cannot make Discord count as paused', async () => {
  const ap = AP.createAutoPause({ ...WIN, run: async () => ({ ok: true, rows: [row('com.squirrel.Discord.Discord', 'Playing', true), row('Chrome', 'Playing', true), row('Spotify.exe', 'Playing', true)] }) });
  assert.deepEqual((await ap.pauseSessions(['spotify.exe'])).paused, ['spotify.exe']);
  assert.deepEqual((await ap.pauseSessions(null, { skip: ['chrome'] })).paused, ['spotify.exe']);
});

test('resumeSessions: only the given apps and only if still paused', async () => {
  const calls = [];
  const ap = fake(ROWS, calls);
  const r = await ap.resumeSessions(['microsoft.zunemusic_8wekyb3d8bbwe!microsoft.zunemusic', 'spotify.exe', 'com.squirrel.discord.discord']);
  assert.deepEqual(r.resumed, ['microsoft.zunemusic_8wekyb3d8bbwe!microsoft.zunemusic']); // Spotify is already playing
  assert.deepEqual(r.names, ['Media Player']);
  assert.equal(calls[0].opts.all, undefined);
  assert.deepEqual(await ap.resumeSessions([]), { ok: true, resumed: [], names: [], sessions: [] });
  assert.deepEqual(await ap.resumeSessions(null), { ok: true, resumed: [], names: [], sessions: [] });
  assert.equal(calls.length, 1);
});

test('failures become friendly messages and never throw from pause or resume', async () => {
  for (const code of ['TIMEOUT', 'NO_POWERSHELL', 'FAILED', 'BAD_OUTPUT']) {
    const ap = AP.createAutoPause({ ...WIN, run: async () => ({ ok: false, code }) });
    const p = await ap.pauseSessions(null);
    assert.deepEqual(p, { ok: false, code, message: AP.MESSAGES[code], paused: [] });
    await assert.rejects(ap.listSessions(), (e) => e.code === code && e.message === AP.MESSAGES[code]);
  }
  const boom = AP.createAutoPause({ ...WIN, run: async () => { throw new Error('secret detail'); } });
  const r = await boom.resumeSessions(['a']);
  assert.equal(r.code, 'FAILED');
  assert.ok(!/secret/.test(r.message));
});

test('calls run one at a time, in order', async () => {
  let running = 0;
  let most = 0;
  const order = [];
  const ap = AP.createAutoPause({
    ...WIN,
    run: async (action) => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 15));
      order.push(action);
      running--;
      return { ok: true, rows: [] };
    },
  });
  await Promise.all([ap.listSessions(), ap.pauseSessions(null), ap.resumeSessions(['a']), ap.listSessions()]);
  assert.equal(most, 1);
  assert.deepEqual(order, ['list', 'pause', 'resume', 'list']);
});

// A stand-in for powershell.exe: a node script that reads the script text and the
// environment and prints an answer, so the real process plumbing is exercised.
test('the real process path: script on stdin, request in the environment, one line back', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-autopause-'));
  const stub = path.join(dir, 'fake-powershell.js');
  fs.writeFileSync(
    stub,
    `let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{
      const e=process.env;const keys=e.SCOUTBOARD_MEDIA_KEYS?JSON.parse(Buffer.from(e.SCOUTBOARD_MEDIA_KEYS,'base64').toString()):[];
      if(e.FAKE_MODE==='hang'){setTimeout(()=>{},60000);return;}
      if(e.FAKE_MODE==='junk'){console.log('hello');return;}
      const gotScript=s.includes('TryPauseAsync');
      const rows=[{id:'Spotify.exe',status:'Playing',done:gotScript&&e.SCOUTBOARD_MEDIA_ACTION==='pause'&&(e.SCOUTBOARD_MEDIA_ALL==='1'||keys.includes('spotify.exe'))}];
      console.log('some banner');console.log('${AP.MARK}'+JSON.stringify({ok:true,sessions:rows}));});`
  );
  const mk = (mode, timeoutMs) => AP.createAutoPause({ ...WIN, command: { exe: process.execPath, args: [stub] }, env: { ...process.env, FAKE_MODE: mode }, timeoutMs });
  try {
    const ap = mk('ok');
    assert.deepEqual(await ap.listSessions(), [{ key: 'spotify.exe', name: 'Spotify', playing: true, discord: false }]);
    assert.deepEqual((await ap.pauseSessions(['Spotify.exe'])).paused, ['spotify.exe']);
    assert.deepEqual((await ap.pauseSessions(['other.exe'])).paused, []);
    assert.deepEqual((await ap.pauseSessions(null)).paused, ['spotify.exe']);
    assert.equal((await mk('junk').pauseSessions(null)).code, 'BAD_OUTPUT');
    const t0 = Date.now();
    assert.equal((await mk('hang', 300).pauseSessions(null)).code, 'TIMEOUT');
    assert.ok(Date.now() - t0 < 5000);
    const missing = AP.createAutoPause({ ...WIN, command: { exe: path.join(dir, 'no-such-program'), args: [] } });
    assert.equal((await missing.pauseSessions(null)).code, 'NO_POWERSHELL');
    await assert.rejects(missing.listSessions(), (e) => e.code === 'NO_POWERSHELL');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

(async () => {
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log('ok', name);
    } catch (err) {
      failed = true;
      console.error('FAILED', name);
      console.error(err);
    }
  }
  if (failed) {
    console.error('autopause tests FAILED');
    process.exit(1);
  }
  console.log('autopause tests passed');
})();
