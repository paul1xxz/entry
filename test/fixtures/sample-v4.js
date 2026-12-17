'use strict';
// Made-up test fixtures for the v4 pages. main.js loads this only in the
// unpackaged test mode (SCOUTBOARD_FIXTURES=1); nothing under test/ ships.
// Settings sync (saved settings, the one hidden undo copy, the one-button offer), the
// Dodge log (entries, remakes, queue delays), Range in queue and Auto-pause.
// Every name, number and crosshair code here is invented.
// Everything lives in memory and resets when the app restarts.
//
// Each function answers exactly like the preload call of the same name
// (see PLAN-v4.md), so main.js can hand the answer straight to the window:
//   syncList()                → { ok, profiles, defaultId, current: { account, canApply, reason } }
//   syncSave(name)            → { ok, profile }
//   syncApply(id)             → { ok, backupId }   (backupId: the one hidden undo copy)
//   syncUndo(backupId)        → { ok }
//   syncRename(id, name)      → { ok, profile }
//   syncRemove(id)            → { ok }
//   syncSetDefault(id|null)   → { ok, defaultId }
//   syncDismiss()             → { ok }
//   syncOffer(account)        → { profileId, profileName, account } | null   (for the snapshot)
//   dodgeLog()                → { ok, items, penalties, queueDelays, lastGames, projection?, checkedAt }
//   clearDodgeLog()           → { ok }
//   penalties()               → the penalties list alone (for the Accounts page line)
//   rangeQueueStatus()        → { ok, available, reason?, enabled, state, lastAt?, message? }
//   setRangeQueue(on)         → the same
//   autoPauseStatus()         → { ok, available, reason?, settings: { enabled, when, resume, skip }, apps, last? }
//   setAutoPause(partial)     → the same
//   autoPauseApps()           → the same, after "looking again"
// Test switches (environment, read on every call so a test can flip them while running):
//   SCOUTBOARD_FIXTURE_PROJECTION=1            the dodge log answer carries a `projection`
//   SCOUTBOARD_FIXTURE_RANGE=unavailable       Range in queue has no request to use
//   SCOUTBOARD_FIXTURE_AUTOPAUSE=unavailable   Auto-pause can't be used (not Windows)
// Failures are { ok: false, code, message } with the codes from the plan.
// `account` arguments are optional: the fixture player is PaperLantern#moth (sample.js).

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const started = Date.now();

const SAMPLE_ACCOUNT = 'PaperLantern#moth';
const NAME_MAX = 40;

const fail = (code, message) => ({ ok: false, code, message });

// ---------- Settings sync ----------

const profiles = [
  {
    id: 'demo-sync-main',
    name: 'Main',
    kind: 'saved',
    fromAccount: 'Inkwell Otter#draw',
    createdAt: started - 3 * DAY - 2 * HOUR,
    summary: { sensitivity: 0.35, adsSensitivity: 1, scopedSensitivity: 1, crosshairCode: '0;P;c;5;o;1;d;1;z;3;f;0;0t;1;0l;2;0o;2;0a;1;0f;0;1b;0', keybindCount: 38, settingCount: 214 },
  },
  {
    id: 'demo-sync-ops',
    name: 'Operator practice',
    kind: 'saved',
    fromAccount: SAMPLE_ACCOUNT,
    createdAt: started - 9 * DAY,
    summary: { sensitivity: 0.28, adsSensitivity: 0.9, scopedSensitivity: 0.85, crosshairCode: '0;P;h;0;f;0;0l;3;0o;1;0a;1;0f;0;1b;0', keybindCount: 41, settingCount: 220 },
  },
];
let defaultId = 'demo-sync-main';
let nextId = 1;
const appliedTo = new Map(); // account label → profile id last copied to it
// The one hidden undo copy: what the account had before the last copy. Replaced on
// every copy, never listed, used only by Undo right after a copy.
let undoCopy = null; // { id, account, summary }
const dismissed = new Set(); // accounts where the offer was turned down

// What the sample account "has right now".
const sampleCurrent = { sensitivity: 0.42, adsSensitivity: 1, scopedSensitivity: 1, crosshairCode: '0;P;c;1;h;0;0l;4;0o;2;0a;1;0f;0;1b;0', keybindCount: 37, settingCount: 205 };

function shortDate(ts) {
  return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function cleanName(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, NAME_MAX)
    .trim();
}

/** A copy without anything the window doesn't get (the real list has no `settings` either). */
function publicProfile(p) {
  return { id: p.id, name: p.name, kind: p.kind, fromAccount: p.fromAccount, createdAt: p.createdAt, summary: Object.assign({}, p.summary) };
}

const accountOf = (account) => (typeof account === 'string' && account ? account : SAMPLE_ACCOUNT);
const find = (id) => profiles.find((p) => p.id === id) || null;

function syncList(account) {
  const list = profiles
    .slice()
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(publicProfile);
  return { ok: true, profiles: list, defaultId: find(defaultId) ? defaultId : null, current: { account: accountOf(account), canApply: true, reason: null } };
}

function syncSave(name, account) {
  const clean = cleanName(name);
  if (!clean) return fail('BAD_INPUT', 'Give these settings a name');
  const p = { id: 'demo-sync-' + nextId++, name: clean, kind: 'saved', fromAccount: accountOf(account), createdAt: Date.now(), summary: Object.assign({}, sampleCurrent) };
  profiles.push(p);
  return { ok: true, profile: publicProfile(p) };
}

function syncApply(id, account) {
  const p = find(id);
  if (!p) return fail('NOT_FOUND', 'Those saved settings are gone');
  const who = accountOf(account);
  // one hidden copy of what the account had, replacing the one before it
  undoCopy = { id: 'demo-sync-undo-' + nextId++, account: who, summary: Object.assign({}, sampleCurrent) };
  Object.assign(sampleCurrent, p.summary);
  appliedTo.set(who, p.id);
  return { ok: true, backupId: undoCopy.id };
}

function syncUndo(backupId, account) {
  if (!undoCopy || undoCopy.id !== backupId) return fail('NOT_FOUND', 'There is nothing to undo any more');
  if (undoCopy.account !== accountOf(account)) return fail('NOT_FOUND', 'That copy went to another account');
  Object.assign(sampleCurrent, undoCopy.summary);
  appliedTo.delete(undoCopy.account);
  undoCopy = null;
  return { ok: true };
}

function syncRename(id, name) {
  const p = find(id);
  if (!p) return fail('NOT_FOUND', 'Those saved settings are gone');
  const clean = cleanName(name);
  if (!clean) return fail('BAD_INPUT', 'Give these settings a name');
  p.name = clean;
  return { ok: true, profile: publicProfile(p) };
}

function syncRemove(id) {
  const at = profiles.findIndex((p) => p.id === id);
  if (at >= 0) profiles.splice(at, 1);
  if (defaultId === id) defaultId = null;
  return { ok: true };
}

function syncSetDefault(id) {
  if (id === null || id === '') {
    defaultId = null;
    return { ok: true, defaultId: null };
  }
  const p = find(id);
  if (!p || p.kind !== 'saved') return fail('NOT_FOUND', 'Those saved settings are gone');
  defaultId = id;
  return { ok: true, defaultId };
}

function syncDismiss(account) {
  dismissed.add(accountOf(account));
  return { ok: true };
}

/** The "copy your Main settings to this account?" offer for the snapshot, or null. */
function syncOffer(account) {
  const who = accountOf(account);
  const p = find(defaultId);
  if (!p || p.kind !== 'saved' || p.fromAccount === who || dismissed.has(who) || appliedTo.get(who) === p.id) return null;
  return { profileId: p.id, profileName: p.name, account: who };
}

// ---------- Dodge log ----------

let items = [
  { id: 'demo-dodge-1', at: started - 38 * MIN, how: 'button', map: 'Ascent', mode: 'Competitive', rrChange: -3, likelyYou: true },
  { id: 'demo-dodge-2', at: started - 5 * HOUR - 12 * MIN, how: 'agent-select-ended', map: 'Lotus', mode: 'Competitive', rrChange: 0, likelyYou: false },
  { id: 'demo-dodge-r1', at: started - 9 * HOUR - 40 * MIN, how: 'remake', map: 'Sunset', mode: 'Competitive', rrChange: null, likelyYou: null },
  { id: 'demo-dodge-3', at: started - 1 * DAY - 3 * HOUR, how: 'agent-select-ended', map: 'Bind', mode: 'Competitive', rrChange: -5, likelyYou: true },
  { id: 'demo-dodge-4', at: started - 3 * DAY - 7 * HOUR, how: 'agent-select-ended', map: 'Split', mode: 'Unrated', rrChange: null, likelyYou: null },
  { id: 'demo-dodge-r2', at: started - 4 * DAY - 2 * HOUR, how: 'remake', map: 'Haven', mode: 'Unrated', rrChange: null, likelyYou: null },
  { id: 'demo-dodge-5', at: started - 6 * DAY - 1 * HOUR, how: 'button', map: 'Haven', mode: 'Competitive', rrChange: -3, likelyYou: true },
];

// One short queue restriction that runs out a few minutes after the app starts. It is a
// delay on every queue; the other penalty kind is there to show the page leaves it out.
const penaltyList = [
  { kind: 'queue', queue: 'all', endsAt: started + 7 * MIN, gamesLeft: null, text: 'Queue restriction' },
  { kind: 'other', endsAt: started + 3 * DAY, gamesLeft: null, text: 'Premier restriction' },
];

function penalties() {
  const now = Date.now();
  return penaltyList.filter((p) => p.endsAt === null || p.endsAt > now).map((p) => Object.assign({}, p));
}

/** Only the short matchmaking delays: [{ queue: 'all'|'competitive', endsAt, text }]. */
function queueDelays() {
  const now = Date.now();
  return penaltyList.filter((p) => p.kind === 'queue' && p.endsAt > now).map((p) => ({ queue: p.queue, endsAt: p.endsAt, text: p.text }));
}

function dodgeLog() {
  const out = {
    ok: true,
    items: items.map((x) => Object.assign({}, x)),
    penalties: penalties(),
    queueDelays: queueDelays(),
    // "in your last 10 games": counted from the match list by the main process
    lastGames: items.length ? { games: 10, dodges: 3, remakes: 2, dodgeLevel: 'bad', remakeLevel: 'warn' } : { games: 10, dodges: 0, remakes: 0 },
    lastLoss: items.length ? { rr: -3, at: started - 38 * MIN, gamesAgo: 1 } : null,
    checkedAt: Date.now(),
  };
  // The real app sends a projection only when a credible, recent public description of
  // the escalation exists; test runs switch it on to see the line.
  if (process.env.SCOUTBOARD_FIXTURE_PROJECTION === '1') {
    out.projection = { text: 'about 10 min queue delay', source: 'made-up test source', asOf: started - 30 * DAY };
  }
  return out;
}

function clearDodgeLog() {
  items = [];
  return { ok: true };
}

// ---------- Range in queue ----------

const range = { enabled: false, lastAt: started - 2 * DAY - 4 * HOUR };

function rangeQueueStatus() {
  if (process.env.SCOUTBOARD_FIXTURE_RANGE === 'unavailable') {
    return { ok: true, available: false, reason: 'The Riot Client has no request of its own for entering The Range while you are in a queue', enabled: false, state: 'unavailable' };
  }
  const state = !range.enabled ? 'off' : process.env.SCOUTBOARD_FIXTURE_RANGE_STATE || 'waiting';
  return { ok: true, available: true, enabled: range.enabled, state, lastAt: range.lastAt };
}

function setRangeQueue(on) {
  if (process.env.SCOUTBOARD_FIXTURE_RANGE !== 'unavailable') range.enabled = on === true;
  return rangeQueueStatus();
}

// ---------- Auto-pause ----------

const autoPause = { enabled: false, when: 'loads', resume: false, skip: ['vlc.exe'] };
const mediaApps = [
  { id: 'Spotify.exe', name: 'Spotify', playing: true },
  { id: 'chrome.exe', name: 'Google Chrome', playing: true },
  { id: 'Discord.exe', name: 'Discord', playing: false, alwaysSkipped: true },
  { id: 'firefox.exe', name: 'Firefox', playing: false },
];
let looks = 0;

function autoPauseStatus() {
  if (process.env.SCOUTBOARD_FIXTURE_AUTOPAUSE === 'unavailable') {
    return { ok: true, available: false, reason: 'Auto-pause uses Windows’ media controls, so it only works on Windows 10 and 11', settings: { enabled: false, when: 'loads', resume: false, skip: [] }, apps: [] };
  }
  return {
    ok: true,
    available: true,
    settings: { enabled: autoPause.enabled, when: autoPause.when, resume: autoPause.resume, skip: autoPause.skip.slice() },
    // after "Look again" one more app has started playing
    apps: mediaApps.concat(looks ? [{ id: 'Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic', name: 'Media Player', playing: true }] : []).map((a) => Object.assign({}, a)),
    last: { at: started - 52 * MIN, paused: ['Spotify', 'Google Chrome'], resumed: autoPause.resume },
  };
}

function setAutoPause(partial) {
  const p = partial && typeof partial === 'object' ? partial : {};
  if (process.env.SCOUTBOARD_FIXTURE_AUTOPAUSE === 'unavailable') return autoPauseStatus();
  if (typeof p.enabled === 'boolean') autoPause.enabled = p.enabled;
  if (p.when === 'found' || p.when === 'loads') autoPause.when = p.when;
  if (typeof p.resume === 'boolean') autoPause.resume = p.resume;
  if (Array.isArray(p.skip)) autoPause.skip = [...new Set(p.skip.filter((x) => typeof x === 'string' && x && !/discord/i.test(x)))].slice(0, 50);
  return autoPauseStatus();
}

function autoPauseApps() {
  looks++;
  return autoPauseStatus();
}

module.exports = {
  SAMPLE_ACCOUNT,
  syncList,
  syncSave,
  syncApply,
  syncUndo,
  syncRename,
  syncRemove,
  syncSetDefault,
  syncDismiss,
  syncOffer,
  dodgeLog,
  clearDodgeLog,
  penalties,
  queueDelays,
  rangeQueueStatus,
  setRangeQueue,
  autoPauseStatus,
  setAutoPause,
  autoPauseApps,
};
