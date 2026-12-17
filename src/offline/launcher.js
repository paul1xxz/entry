'use strict';
// Appear offline: starts the Riot Client (and VALORANT) through Scoutboard's two local
// proxies, so your chat presence can be shown as Online, Offline or Mobile.
//   1. a certificate for 127.0.0.1 is made in memory (./cert)
//   2. the chat proxy (./chat-proxy) and the config proxy (./config-proxy) listen on
//      127.0.0.1, on free ports picked by the system
//   3. RiotClientServices.exe (found through RiotClientInstalls.json) is started with
//      --client-config-url=http://127.0.0.1:{port} --launch-product=valorant --launch-patchline=live
// It refuses while the Riot Client is already running (it would not pick up the config URL).
// Windows only. Nothing here logs, stores or reads chat.
//
// Written for Scoutboard from Deceive's publicly documented approach; no Deceive code.

const fs = require('node:fs');
const path = require('node:path');
const tls = require('node:tls');
const { EventEmitter } = require('node:events');
const { execFile, spawn } = require('node:child_process');
const { ChatProxy } = require('./chat-proxy');
const { ConfigProxy } = require('./config-proxy');
const { localCertificate } = require('./cert');
const { isMode } = require('./presence');

const INSTALLS_FILE = 'C:\\ProgramData\\Riot Games\\RiotClientInstalls.json';
const RIOT_PROCESSES = ['riotclientservices.exe', 'riotclientux.exe', 'riotclientuxrender.exe', 'riot client.exe'];
const GAME_PROCESSES = ['valorant-win64-shipping.exe', 'valorant.exe'];

const MSG = {
  NOT_WINDOWS: 'Appear offline works on Windows only.',
  RIOT_RUNNING: 'The Riot Client is open. Close it first, then press Launch VALORANT again.',
  NOT_INSTALLED: 'Couldn’t find the Riot Client on this PC. Install VALORANT, or start it once from the Riot Client, then try again.',
  START_FAILED: 'Couldn’t start the Riot Client. Try again, or start VALORANT the normal way.',
  PROXY_FAILED: 'Couldn’t get Appear offline ready. Try again in a moment.',
  ALREADY_ACTIVE: 'VALORANT is already running through Scoutboard.',
  GAME_OPEN: 'VALORANT is still running. Close the game first, then close the Riot Client.',
  CHECK_FAILED: 'Couldn’t check whether the Riot Client is running. Close it yourself (right-click its icon by the clock and pick Exit), then try again.',
};
const fail = (code) => ({ ok: false, code, message: MSG[code] });

// What can go wrong after the Riot Client has started. Shown by the window as plain text.
const PROBLEMS = {
  CERT_REFUSED:
    'The Riot Client didn’t accept Scoutboard’s local chat connection, so chat is not connected. Close the Riot Client and start VALORANT the normal way; Appear offline doesn’t work with this Riot Client version.',
  CHAT_UNREACHABLE: 'Couldn’t reach Riot’s chat server. The Riot Client keeps trying; if it stays like this, close it and start VALORANT the normal way.',
  NO_CHAT_SERVER: 'The Riot Client didn’t say which chat server to use, so chat is not connected. Close it and start VALORANT the normal way.',
};

/**
 * Certificate authorities for the connection to Riot's chat server: Node's own list plus
 * the ones Windows trusts (when this Node can read them), so the check is the same one
 * Windows itself would make. Checks are never turned off. Returns undefined to use Node's default.
 */
function upstreamAuthorities({ getCACertificates = tls.getCACertificates } = {}) {
  if (typeof getCACertificates !== 'function') return undefined;
  try {
    const system = getCACertificates('system');
    if (!Array.isArray(system) || !system.length) return undefined;
    return [...new Set([...tls.rootCertificates, ...system])];
  } catch {
    return undefined;
  }
}

/** The command-line arguments for the Riot Client. Pure. */
function launchArgs(configUrl) {
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(String(configUrl || ''))) throw new Error('config URL must be http://127.0.0.1:{port}');
  return [`--client-config-url=${configUrl}`, '--launch-product=valorant', '--launch-patchline=live'];
}

/**
 * The RiotClientServices.exe paths listed in RiotClientInstalls.json, best first. Pure.
 * The file is a small JSON object such as { "rc_default": "C:/Riot Games/Riot Client/RiotClientServices.exe", "rc_live": "...", ... }.
 */
function clientPathsFromInstalls(text) {
  let json;
  try {
    json = JSON.parse(String(text || '').replace(/^\uFEFF/, ''));
  } catch {
    return [];
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return [];
  const order = ['rc_default', 'rc_live', 'rc_beta'];
  const keys = [...order.filter((k) => k in json), ...Object.keys(json).filter((k) => !order.includes(k))];
  const out = [];
  for (const k of keys) {
    const v = json[k];
    if (typeof v !== 'string') continue;
    const p = v.trim();
    if (!/^[a-zA-Z]:[\\/]/.test(p)) continue; // absolute Windows path only
    if (!/[\\/]RiotClientServices\.exe$/i.test(p)) continue;
    if (p.includes('..')) continue;
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

/** Finds RiotClientServices.exe on this PC, or null. */
function findRiotClient({ file = INSTALLS_FILE, readFile = (f) => fs.readFileSync(f, 'utf8'), exists = (f) => fs.existsSync(f) } = {}) {
  let text;
  try {
    text = readFile(file);
  } catch {
    return null;
  }
  for (const p of clientPathsFromInstalls(text)) {
    try {
      if (exists(p)) return path.win32.normalize(p);
    } catch {
      /* next */
    }
  }
  return null;
}

/** Image names (lower case) from `tasklist /FO CSV /NH`. Pure. */
function parseTasklist(csv) {
  const names = new Set();
  for (const line of String(csv || '').split(/\r?\n/)) {
    const m = /^"([^"]+)"/.exec(line.trim());
    if (m) names.add(m[1].toLowerCase());
  }
  return names;
}

function defaultExec(cmd, args) {
  return new Promise((resolve, reject) =>
    execFile(cmd, args, { windowsHide: true, timeout: 10000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))))
  );
}

async function runningProcesses({ exec = defaultExec } = {}) {
  return parseTasklist(await exec('tasklist', ['/FO', 'CSV', '/NH']));
}

/** Is any Riot Client process running? null when it can't be told (or not on Windows). */
async function riotClientRunning({ exec = defaultExec, platform = process.platform } = {}) {
  if (platform !== 'win32') return null;
  try {
    const names = await runningProcesses({ exec });
    return RIOT_PROCESSES.some((n) => names.has(n));
  } catch {
    return null;
  }
}

/** Promise<bool>: true only when a Riot Client process is seen. */
async function isRiotClientRunning(deps = {}) {
  return (await riotClientRunning(deps)) === true;
}

/**
 * Closes the Riot Client. Only called from the window's clearly labelled button, which asks
 * first. Refuses while VALORANT itself runs (the game would be cut off mid-match).
 */
async function closeRiotClient({ exec = defaultExec, platform = process.platform } = {}) {
  if (platform !== 'win32') return fail('NOT_WINDOWS');
  let names;
  try {
    names = await runningProcesses({ exec });
  } catch {
    return fail('CHECK_FAILED');
  }
  if (GAME_PROCESSES.some((n) => names.has(n))) return fail('GAME_OPEN');
  const targets = RIOT_PROCESSES.filter((n) => names.has(n));
  for (const n of targets) {
    try {
      await exec('taskkill', ['/IM', n, '/T', '/F']);
    } catch {
      /* already gone, or another one took it down */
    }
  }
  return { ok: true, closed: targets.length };
}

/**
 * Starts everything. Resolves to the controller, or { ok: false, code, message }.
 * The controller is an EventEmitter with ok === true:
 *   setMode(mode) → Promise<bool>   'online' | 'offline' | 'mobile', applied at once
 *   stop() → Promise                closes both proxies (chat disconnects in the Riot Client)
 *   status() → { active, mode, stage, problem, message }
 *   'status' (the same object) on every change. stage: 'starting' → 'connected' → 'stopped';
 *            'problem' while chat can't connect (problem: 'CERT_REFUSED' | 'CHAT_UNREACHABLE' |
 *            'NO_CHAT_SERVER', with a message for the window; back to 'connected' when it works)
 *   'exit' once, when Appear offline ends (Riot Client closed, or stop()).
 * The status never holds ports, host names, certificates or anything from chat.
 * deps (tests only): platform, exec, spawn, findClient, certificate, fetch, upstreamTls, connectUpstream,
 * configBase, pasUrl, checkAfterMs.
 */
let current = null; // the one running controller (two would fight over the Riot Client)

async function launch({ mode = 'offline', deps = {} } = {}) {
  const platform = deps.platform || process.platform;
  if (platform !== 'win32') return fail('NOT_WINDOWS');
  if (current) return fail('ALREADY_ACTIVE');
  const exec = deps.exec || defaultExec;
  const running = await riotClientRunning({ exec, platform });
  if (running === true) return fail('RIOT_RUNNING');
  if (running === null) return fail('CHECK_FAILED');
  const exe = (deps.findClient || findRiotClient)();
  if (!exe) return fail('NOT_INSTALLED');

  let chat = null;
  let config = null;
  const state = { active: false, mode: isMode(mode) ? mode : 'offline', stage: 'starting', problem: null };
  const checkAfterMs = Number.isFinite(deps.checkAfterMs) ? deps.checkAfterMs : 10000;
  let checkTimer = null;
  let watchTimer = null;
  let stopped = false;
  const ctl = new EventEmitter();
  ctl.on('error', () => {}); // never crash main on a listener-less error

  const view = () => ({ active: state.active, mode: state.mode, stage: state.stage, problem: state.problem, message: state.problem ? PROBLEMS[state.problem] : null });
  const report = () => ctl.emit('status', view());
  const setStage = (stage, problem = null) => {
    if (stopped || (state.stage === stage && state.problem === problem)) return;
    state.stage = stage;
    state.problem = problem;
    report();
  };

  // When chat is gone and the Riot Client has exited, Appear offline is over.
  const checkSoon = (ms) => {
    if (stopped || checkTimer) return;
    checkTimer = setTimeout(async () => {
      checkTimer = null;
      if (stopped || (chat && chat.connections > 0)) return;
      const still = await riotClientRunning({ exec, platform });
      if (still === false) ctl.stop();
    }, ms);
    if (checkTimer.unref) checkTimer.unref();
  };

  const onEvent = (e) => {
    if (stopped || !e) return;
    const open = chat ? chat.connections : 0;
    if (e.type === 'chat-connected') setStage('connected');
    // problems only count while no chat connection is working
    else if (e.type === 'client-refused' && state.stage !== 'connected') setStage('problem', 'CERT_REFUSED');
    else if (e.type === 'chat-error' && state.stage !== 'connected') setStage('problem', 'CHAT_UNREACHABLE');
    else if (e.type === 'no-server' && state.stage !== 'connected') setStage('problem', 'NO_CHAT_SERVER');
    else if (e.type === 'chat-closed' && state.stage === 'connected' && open === 0) setStage('starting'); // the client reconnects by itself
    if (e.type === 'chat-closed' || e.type === 'no-server' || e.type === 'chat-error') checkSoon(checkAfterMs);
  };

  ctl.ok = true;
  ctl.status = view;
  ctl.setMode = async (next) => {
    if (!isMode(next) || stopped) return false;
    state.mode = next;
    if (chat) chat.setMode(next);
    report();
    return true;
  };
  ctl.stop = async () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(checkTimer);
    clearInterval(watchTimer);
    if (current === ctl) current = null;
    const wasActive = state.active;
    state.active = false;
    state.stage = 'stopped';
    state.problem = null;
    const c = chat;
    const k = config;
    chat = null;
    config = null;
    await Promise.all([c && c.close(), k && k.close()]).catch(() => {});
    if (wasActive) {
      report();
      ctl.emit('exit');
    }
  };

  current = ctl;
  try {
    const { cert, key } = deps.certificate || (await localCertificate());
    let upstreamTls = deps.upstreamTls;
    if (!upstreamTls) {
      const ca = upstreamAuthorities();
      upstreamTls = ca ? { ca } : undefined;
    }
    chat = ChatProxy({ cert, key, mode: state.mode, upstreamTls, connectUpstream: deps.connectUpstream, onEvent });
    await chat.listen();
    config = ConfigProxy({
      chatPort: () => chat && chat.port,
      onChatServer: (target) => chat && chat.setServer(target),
      fetch: deps.fetch,
      configBase: deps.configBase,
      pasUrl: deps.pasUrl,
      onEvent,
    });
    await config.listen();
  } catch {
    await ctl.stop();
    return fail('PROXY_FAILED');
  }

  try {
    const child = (deps.spawn || spawn)(exe, launchArgs(config.url), { detached: true, stdio: 'ignore', windowsHide: false });
    if (child && typeof child.on === 'function') child.on('error', () => ctl.stop());
    if (child && typeof child.unref === 'function') child.unref();
  } catch {
    await ctl.stop();
    return fail('START_FAILED');
  }

  state.active = true;
  setImmediate(report); // after the caller has attached its listeners
  // Light watch: once a minute while no chat connection is open (e.g. the Riot Client was
  // closed before it connected), check whether the Riot Client is still there.
  watchTimer = setInterval(() => {
    if (!chat || chat.connections === 0) checkSoon(0);
  }, 60000);
  if (watchTimer.unref) watchTimer.unref();
  return ctl;
}

module.exports = {
  launch,
  isRiotClientRunning,
  closeRiotClient,
  riotClientRunning,
  findRiotClient,
  upstreamAuthorities,
  PROBLEMS,
  clientPathsFromInstalls,
  parseTasklist,
  launchArgs,
  INSTALLS_FILE,
  RIOT_PROCESSES,
  GAME_PROCESSES,
};
