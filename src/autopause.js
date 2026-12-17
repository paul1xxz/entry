'use strict';
// Auto-pause backend: see which apps are playing music or video on this PC and
// pause (or resume) them through Windows' own media controls, the "Global System
// Media Transport Controls" sessions (the same list the volume flyout shows).
// No media key is pressed and nothing is sent to the game.
//
// How it reaches Windows: the session list is a WinRT API
// (Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows 10
// version 1809 and newer). Node can't call WinRT without a native module, so each
// call runs Windows PowerShell once with the short script below and reads one line
// of JSON back. It runs only when asked (a list, a pause, a resume): there is no
// polling, no timer and nothing left running afterwards.
//
// What it can do: list sessions, pause playing ones, resume paused ones. Nothing else.
// Discord is never touched (its sessions are listed so the page can say so).
//
// Exports (names agreed in PLAN-v5 section 9):
//   isSupported()               -> boolean (Windows 10 1809+ / Windows 11)
//   supportReason()             -> null, or a friendly sentence saying why not
//   listSessions()              -> Promise<[{ key, name, playing, discord }]>   (throws a friendly Error off Windows)
//   pauseSessions(keys, opts?)  -> Promise<{ ok, paused: [key], names: [name], sessions } | { ok:false, paused: [], code, message }>
//   resumeSessions(keys)        -> Promise<{ ok, resumed: [key], names: [name], sessions } | { ok:false, resumed: [], code, message }>
//   shouldPause(prev, phase, when) -> boolean (pure)
// `key` is the session's AppUserModelId in lower case. pauseSessions(null) pauses
// everything that is playing; opts.skip is a list of keys to leave alone.

const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const MARK = '##SCOUTBOARD-MEDIA##';
const TIMEOUT_MS = 12000;
const MAX_KEYS = 64;

const MESSAGES = {
  UNSUPPORTED: 'Auto-pause works on Windows 10 (version 1809 or newer) and Windows 11 only.',
  NO_POWERSHELL: "Windows PowerShell wasn't found on this PC, so Scoutboard can't reach Windows' media controls.",
  TIMEOUT: "Windows' media controls didn't answer in time. Try again in a moment.",
  FAILED: "Windows' media controls couldn't be read on this PC.",
  BAD_OUTPUT: "Windows' media controls gave an answer Scoutboard couldn't read.",
};

// ---------------------------------------------------------------------------
// pure helpers
// ---------------------------------------------------------------------------

/** An AppUserModelId as a key: one line, lower case, at most 200 characters, or ''. */
function cleanKey(v) {
  if (typeof v !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return v.replace(/[\u0000-\u001f\u007f]+/g, '').trim().toLowerCase().slice(0, 200);
}

/** A list of keys, cleaned, without doubles or empties, at most 64. */
function cleanKeys(list) {
  const out = [];
  for (const v of Array.isArray(list) ? list : []) {
    const k = cleanKey(v);
    if (k && !out.includes(k)) out.push(k);
    if (out.length >= MAX_KEYS) break;
  }
  return out;
}

/** Discord (stable, PTB, Canary) is always left alone. */
function isDiscord(key) {
  return /discord/i.test(String(key || ''));
}

// Known apps, matched against the lower-case AppUserModelId. First match wins.
const KNOWN_APPS = [
  [/discord/, 'Discord'],
  [/spotify/, 'Spotify'],
  [/msedge|microsoftedge/, 'Microsoft Edge'],
  [/chrome/, 'Google Chrome'],
  [/firefox|^308046b0af4a39cb$/, 'Firefox'],
  [/brave/, 'Brave'],
  [/opera/, 'Opera'],
  [/vivaldi/, 'Vivaldi'],
  [/zunemusic/, 'Media Player'],
  [/zunevideo/, 'Movies & TV'],
  [/applemusic/, 'Apple Music'],
  [/appletv/, 'Apple TV'],
  [/itunes/, 'iTunes'],
  [/amazonmusic|amazon music/, 'Amazon Music'],
  [/tidal/, 'TIDAL'],
  [/deezer/, 'Deezer'],
  [/youtube ?music/, 'YouTube Music'],
  [/foobar2000/, 'foobar2000'],
  [/musicbee/, 'MusicBee'],
  [/aimp/, 'AIMP'],
  [/winamp/, 'Winamp'],
  [/vlc|videolan/, 'VLC'],
  [/mpc-hc|mpc-be/, 'Media Player Classic'],
  [/potplayer/, 'PotPlayer'],
  [/\bmpv\b/, 'mpv'],
  [/plex/, 'Plex'],
  [/netflix/, 'Netflix'],
  [/twitch/, 'Twitch'],
  [/wmplayer/, 'Windows Media Player'],
];

/**
 * A name to show for an AppUserModelId: a known app, else the program name
 * ("Some Player.exe" -> "Some Player"), else the app part of a Store package ID
 * ("Vendor.CoolPlayer_abc123!App" -> "Cool Player"), else the ID itself.
 */
function friendlyName(appId) {
  const raw = typeof appId === 'string' ? appId.trim() : '';
  if (!raw) return 'Unknown app';
  const low = raw.toLowerCase();
  for (const [re, name] of KNOWN_APPS) if (re.test(low)) return name;
  let base = raw;
  const exe = /([^\\/]+)\.exe$/i.exec(raw);
  if (exe) base = exe[1];
  else if (/_[a-z0-9]+!/i.test(raw) || /^[\w-]+(\.[\w-]+)+$/.test(raw)) {
    // a Store package family ("Vendor.App_hash!Entry") or a dotted ID ("com.vendor.App")
    base = raw.split('!')[0].split('_')[0];
    const parts = base.split('.').filter(Boolean);
    base = parts[parts.length - 1] || base;
  }
  // eslint-disable-next-line no-control-regex
  base = base.replace(/[\u0000-\u001f\u007f]+/g, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!base) return 'Unknown app';
  if (base === base.toLowerCase()) base = base.replace(/(^|\s)([a-z])/g, (m, a, b) => a + b.toUpperCase());
  return base.slice(0, 40);
}

/**
 * The match phase moved from `prev` to `phase` ('menus' | 'pregame' | 'ingame'):
 * should the media be paused now?  `when` is the setting: 'found' pauses when
 * agent select opens (the match was found), anything else ('loads', the default)
 * pauses when the match itself loads. Each match pauses once: nothing happens while
 * the phase stays the same, or on the first reading after Scoutboard starts.
 */
function shouldPause(prev, phase, when) {
  if (!prev || prev === phase) return false;
  const inMatch = (p) => p === 'pregame' || p === 'ingame';
  if (when === 'found') return phase === 'pregame' || (phase === 'ingame' && !inMatch(prev));
  return phase === 'ingame';
}

/** Back in the menus after agent select or a match: time to resume what was paused. */
function shouldResume(prev, phase) {
  return phase === 'menus' && (prev === 'pregame' || prev === 'ingame');
}

/** Windows 10 version 1809 (build 17763) or newer. `release` is os.release(), e.g. "10.0.19045". */
function supportedOn(platform, release) {
  if (platform !== 'win32') return false;
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(release || ''));
  if (!m) return true; // an odd version string: let Windows answer for itself
  const major = Number(m[1]);
  const build = Number(m[3]);
  if (major > 10) return true;
  return major === 10 && build >= 17763;
}

/**
 * The PowerShell script (plain ASCII). It reads what to do from environment
 * variables, never from its own text, so nothing typed anywhere can become code:
 *   SCOUTBOARD_MEDIA_ACTION  list | pause | resume
 *   SCOUTBOARD_MEDIA_KEYS    base64 of a JSON list of lower-case app IDs to act on
 *   SCOUTBOARD_MEDIA_SKIP    base64 of a JSON list of lower-case app IDs to leave alone
 *   SCOUTBOARD_MEDIA_ALL     1 = act on every session (pause only), still minus the skip list
 * It prints one line: the marker and JSON { ok, sessions: [{ id, status, done }] } or { ok:false, error }.
 * No loops that wait, no sleeping: it asks Windows once and ends.
 */
const SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  'try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }',
  `function Send-Result($obj) { [Console]::Out.WriteLine('${MARK}' + (ConvertTo-Json -InputObject $obj -Compress -Depth 5)) }`,
  'function Read-List($value) {',
  '  if (-not $value) { return @() }',
  '  $json = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($value))',
  '  return @(ConvertFrom-Json -InputObject $json | ForEach-Object { [string]$_ })',
  '}',
  'try {',
  '  $action = [string]$env:SCOUTBOARD_MEDIA_ACTION',
  '  $keys = @(Read-List $env:SCOUTBOARD_MEDIA_KEYS)',
  '  $skip = @(Read-List $env:SCOUTBOARD_MEDIA_SKIP)',
  "  $all = ($env:SCOUTBOARD_MEDIA_ALL -eq '1')",
  '  Add-Type -AssemblyName System.Runtime.WindowsRuntime',
  "  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1",
  '  function Wait-WinRT($operation, $resultType) {',
  '    $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))',
  "    if (-not $task.Wait(5000)) { throw 'Windows did not answer in time.' }",
  '    return $task.Result',
  '  }',
  '  $managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]',
  '  $manager = Wait-WinRT ($managerType::RequestAsync()) $managerType',
  '  $rows = @()',
  '  foreach ($session in $manager.GetSessions()) {',
  '    $id = [string]$session.SourceAppUserModelId',
  '    $key = $id.ToLowerInvariant()',
  "    $status = 'Unknown'",
  '    try { $status = [string]$session.GetPlaybackInfo().PlaybackStatus } catch { }',
  '    $done = $false',
  "    $wanted = (($all -or ($keys -contains $key)) -and -not ($skip -contains $key) -and ($key -notlike '*discord*'))",
  "    if ($wanted -and $action -eq 'pause' -and $status -eq 'Playing') {",
  '      try { $done = [bool](Wait-WinRT ($session.TryPauseAsync()) ([bool])) } catch { }',
  "    } elseif ($wanted -and -not $all -and $action -eq 'resume' -and $status -eq 'Paused') {",
  '      try { $done = [bool](Wait-WinRT ($session.TryPlayAsync()) ([bool])) } catch { }',
  '    }',
  '    $rows += @{ id = $id; status = $status; done = $done }',
  '  }',
  '  Send-Result @{ ok = $true; sessions = @($rows) }',
  '} catch {',
  '  Send-Result @{ ok = $false; error = [string]$_.Exception.Message }',
  '}',
  '',
].join('\r\n');

// PowerShell is started with this one fixed line: it reads the script above from its
// input and runs it. Nothing is written to disk, so it also works from inside the
// packed app, and no script file means no execution-policy prompt.
const BOOTSTRAP = '& ([scriptblock]::Create([Console]::In.ReadToEnd()))';

/** The program and arguments used to start Windows PowerShell 5.1 (WinRT needs that one, not PowerShell 7). */
function powershellCommand(env) {
  const e = env || process.env;
  const rootDir = e.SystemRoot || e.SYSTEMROOT || e.windir || 'C:\\Windows';
  return {
    exe: path.win32.join(rootDir, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', BOOTSTRAP],
  };
}

const b64 = (list) => Buffer.from(JSON.stringify(list), 'utf8').toString('base64');

/** The environment variables that tell the script what to do. Pure. */
function requestEnv(action, opts) {
  const o = opts || {};
  const env = { SCOUTBOARD_MEDIA_ACTION: action === 'pause' || action === 'resume' ? action : 'list' };
  const keys = cleanKeys(o.keys).filter((k) => !isDiscord(k));
  const skip = cleanKeys(o.skip);
  if (keys.length) env.SCOUTBOARD_MEDIA_KEYS = b64(keys);
  if (skip.length) env.SCOUTBOARD_MEDIA_SKIP = b64(skip);
  if (o.all === true && env.SCOUTBOARD_MEDIA_ACTION === 'pause') env.SCOUTBOARD_MEDIA_ALL = '1';
  return env;
}

/**
 * Read what the script printed: { ok:true, rows: [{ id, key, status, done }] } or
 * { ok:false, code, detail }. Only the marked line counts; everything is checked.
 */
function parseOutput(stdout) {
  const text = typeof stdout === 'string' ? stdout : '';
  const line = text.split(/\r?\n/).reverse().find((l) => l.includes(MARK));
  if (!line) return { ok: false, code: 'BAD_OUTPUT', detail: '' };
  let data = null;
  try {
    data = JSON.parse(line.slice(line.indexOf(MARK) + MARK.length));
  } catch {
    return { ok: false, code: 'BAD_OUTPUT', detail: '' };
  }
  if (!data || typeof data !== 'object') return { ok: false, code: 'BAD_OUTPUT', detail: '' };
  if (data.ok !== true) return { ok: false, code: 'FAILED', detail: typeof data.error === 'string' ? data.error.slice(0, 300) : '' };
  // one session comes back as an object, several as a list, none as null or []
  const list = Array.isArray(data.sessions) ? data.sessions : data.sessions && typeof data.sessions === 'object' ? [data.sessions] : [];
  const rows = [];
  for (const s of list) {
    if (!s || typeof s !== 'object' || typeof s.id !== 'string') continue;
    const key = cleanKey(s.id);
    if (!key) continue;
    rows.push({ id: s.id.slice(0, 200), key, status: typeof s.status === 'string' ? s.status : 'Unknown', done: s.done === true });
    if (rows.length >= MAX_KEYS) break;
  }
  return { ok: true, rows };
}

/**
 * Rows -> the session list: one entry per app (an app with two sessions counts as
 * playing when either is). `action` says what the rows' `done` flags mean, so the
 * list shows the state after the pause or resume.
 */
function sessionsFromRows(rows, action) {
  const map = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    let playing = r.status === 'Playing';
    if (action === 'pause' && r.done) playing = false;
    if (action === 'resume' && r.done) playing = true;
    const cur = map.get(r.key);
    if (cur) cur.playing = cur.playing || playing;
    else map.set(r.key, { key: r.key, name: friendlyName(r.id), playing, discord: isDiscord(r.key) });
  }
  return [...map.values()];
}

// ---------------------------------------------------------------------------
// running PowerShell (one short-lived process per call, one at a time)
// ---------------------------------------------------------------------------

/**
 * Start the program, hand it the script, and collect what it prints.
 * Resolves { ok:true, stdout } or { ok:false, code: 'NO_POWERSHELL'|'TIMEOUT'|'FAILED' }.
 */
function runProcess({ exe, args, env, input, timeoutMs, spawnFn }) {
  return new Promise((resolve) => {
    let child;
    let done = false;
    let stdout = '';
    let timer = null;
    const finish = (res) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      resolve(res);
    };
    try {
      child = (spawnFn || spawn)(exe, args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    } catch (err) {
      finish({ ok: false, code: err && err.code === 'ENOENT' ? 'NO_POWERSHELL' : 'FAILED' });
      return;
    }
    timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* already gone */
      }
      finish({ ok: false, code: 'TIMEOUT' });
    }, timeoutMs);
    child.on('error', (err) => finish({ ok: false, code: err && err.code === 'ENOENT' ? 'NO_POWERSHELL' : 'FAILED' }));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      if (stdout.length < 200000) stdout += chunk;
    });
    child.on('close', () => finish({ ok: true, stdout }));
    child.stdin.on('error', () => {}); // the program ended before reading: 'close' reports it
    child.stdin.end(input);
  });
}

/**
 * Make an Auto-pause backend. Everything it needs can be swapped for tests:
 *   platform, release  what os reports
 *   command            { exe, args } to run instead of Windows PowerShell
 *   run(action, opts)  replaces the whole PowerShell call; resolves what parseOutput returns
 *   timeoutMs, env, spawnFn
 */
function createAutoPause(options) {
  const o = options || {};
  const platform = o.platform || process.platform;
  const release = o.release !== undefined ? o.release : os.release();
  const timeoutMs = Number.isFinite(o.timeoutMs) && o.timeoutMs > 0 ? o.timeoutMs : TIMEOUT_MS;
  let queue = Promise.resolve();

  const isSupported = () => supportedOn(platform, release);
  const supportReason = () => (isSupported() ? null : MESSAGES.UNSUPPORTED);
  const failure = (code) => ({ ok: false, code, message: MESSAGES[code] || MESSAGES.FAILED });

  async function callWindows(action, opts) {
    if (typeof o.run === 'function') return o.run(action, opts);
    const baseEnv = o.env || process.env;
    const cmd = o.command || powershellCommand(baseEnv);
    const res = await runProcess({
      exe: cmd.exe,
      args: cmd.args || [],
      env: { ...baseEnv, ...requestEnv(action, opts) },
      input: SCRIPT,
      timeoutMs,
      spawnFn: o.spawnFn,
    });
    if (!res.ok) return res;
    return parseOutput(res.stdout);
  }

  /** One call at a time, in order; never throws. */
  function ask(action, opts) {
    if (!isSupported()) return Promise.resolve(failure('UNSUPPORTED'));
    const job = queue.then(async () => {
      try {
        const res = await callWindows(action, opts);
        if (!res || res.ok !== true) return failure((res && res.code) || 'FAILED');
        return { ok: true, rows: Array.isArray(res.rows) ? res.rows : [] };
      } catch {
        return failure('FAILED');
      }
    });
    queue = job.then(() => undefined, () => undefined);
    return job;
  }

  /** The media apps Windows knows about right now: [{ key, name, playing, discord }]. */
  async function listSessions() {
    const res = await ask('list', {});
    if (!res.ok) {
      const err = new Error(res.message);
      err.code = res.code;
      throw err;
    }
    return sessionsFromRows(res.rows, 'list');
  }

  /**
   * Pause what is playing. `keys`: the apps to pause, or null/undefined for every
   * app. `opts.skip`: apps to leave alone. Discord is never paused. Only sessions
   * that are playing are touched. Resolves { ok, paused: [key], names: [name], sessions }.
   */
  async function pauseSessions(keys, opts) {
    const all = keys === null || keys === undefined;
    const skip = cleanKeys(opts && opts.skip);
    const want = all ? [] : cleanKeys(keys).filter((k) => !isDiscord(k) && !skip.includes(k));
    if (!isSupported()) return { ...failure('UNSUPPORTED'), paused: [] };
    if (!all && !want.length) return { ok: true, paused: [], names: [], sessions: [] };
    const res = await ask('pause', { keys: want, skip, all });
    if (!res.ok) return { ...res, paused: [] };
    // belt and braces: only report apps that were asked for and aren't Discord
    const done = res.rows.filter((r) => r.done && !isDiscord(r.key) && !skip.includes(r.key) && (all || want.includes(r.key)));
    const paused = [...new Set(done.map((r) => r.key))];
    return { ok: true, paused, names: paused.map((k) => friendlyName(done.find((r) => r.key === k).id)), sessions: sessionsFromRows(res.rows, 'pause') };
  }

  /**
   * Resume apps that Scoutboard paused earlier (pass pauseSessions' `paused` list).
   * Only sessions that are still paused are started again; Discord never.
   * Resolves { ok, resumed: [key], names: [name], sessions }.
   */
  async function resumeSessions(keys) {
    const want = cleanKeys(keys).filter((k) => !isDiscord(k));
    if (!isSupported()) return { ...failure('UNSUPPORTED'), resumed: [] };
    if (!want.length) return { ok: true, resumed: [], names: [], sessions: [] };
    const res = await ask('resume', { keys: want });
    if (!res.ok) return { ...res, resumed: [] };
    const done = res.rows.filter((r) => r.done && want.includes(r.key));
    const resumed = [...new Set(done.map((r) => r.key))];
    return { ok: true, resumed, names: resumed.map((k) => friendlyName(done.find((r) => r.key === k).id)), sessions: sessionsFromRows(res.rows, 'resume') };
  }

  return { isSupported, supportReason, listSessions, pauseSessions, resumeSessions };
}

const shared = createAutoPause();

module.exports = {
  // the agreed surface
  isSupported: shared.isSupported,
  supportReason: shared.supportReason,
  listSessions: shared.listSessions,
  pauseSessions: shared.pauseSessions,
  resumeSessions: shared.resumeSessions,
  shouldPause,
  shouldResume,
  // pure helpers
  isDiscord,
  friendlyName,
  cleanKey,
  cleanKeys,
  supportedOn,
  // for tests
  createAutoPause,
  parseOutput,
  sessionsFromRows,
  requestEnv,
  powershellCommand,
  runProcess,
  MESSAGES,
  SCRIPT,
  BOOTSTRAP,
  MARK,
  TIMEOUT_MS,
};
