'use strict';
// The only bridge between the window and the rest of the app.
// The page gets display data and a few harmless actions; no tokens, no account IDs, no Node.
const { contextBridge, ipcRenderer } = require('electron');

const argv = (typeof process !== 'undefined' && Array.isArray(process.argv) && process.argv) || [];
const themeArg = argv.find((a) => typeof a === 'string' && a.startsWith('--sb-theme='));
/** 'light' or 'dark', known before the first paint (main.js passes it in). */
const initialTheme = themeArg && themeArg.slice('--sb-theme='.length) === 'dark' ? 'dark' : 'light';
// Development test runs with made-up fixtures only; never in the built app.
const fixtures = argv.includes('--sb-fixtures');

const api = {
  initialTheme,
  getSnapshot: () => ipcRenderer.invoke('snapshot:get'),
  onSnapshot: (cb) => {
    ipcRenderer.on('snapshot', (_event, snap) => cb(snap));
  },
  refresh: (what) => ipcRenderer.invoke('refresh', what),
  search: (q) => ipcRenderer.invoke('search', q),
  clearHistory: () => ipcRenderer.invoke('history:clear'),
  matches: (page) => ipcRenderer.invoke('matches', page),
  match: (id) => ipcRenderer.invoke('match', id),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  // Copy a player's Riot ID / open their tracker.gg profile in the browser. Takes an opaque player
  // or friend ref, a visible "Name#TAG", or a player object ({ ref, name, tag }). Never hidden players.
  copyRiotId: (player) => ipcRenderer.invoke('player:copyId', playerArg(player)),
  openTracker: (player) => ipcRenderer.invoke('player:tracker', playerArg(player)),
  setAlerts: (obj) => ipcRenderer.invoke('settings:alerts', obj),
  // Appearance: 'light' | 'dark' | 'system'. onTheme gets 'light' | 'dark' whenever the look changes.
  setTheme: (t) => ipcRenderer.invoke('settings:theme', t),
  onTheme: (cb) => {
    ipcRenderer.on('theme', (_event, t) => cb(t === 'dark' ? 'dark' : 'light'));
  },
  // Discord status (off by default): { enabled, appId, showRank, showMatch }, any of them.
  setDiscord: (obj) => ipcRenderer.invoke('settings:discord', obj),
  onDiscordStatus: (cb) => {
    ipcRenderer.on('discord:status', (_event, s) => cb(s));
  },
  // The Test button: { ok, status: off|connecting|connected|no-discord|bad-id|error, message }.
  discordTest: () => ipcRenderer.invoke('discord:test'),
  // Settings → Tabs: { [tab]: boolean }; a tab that is off stops its background work.
  setTabs: (patch) => ipcRenderer.invoke('settings:tabs', patch),
  // Range in queue: { ok, available, reason?, enabled, state, lastAt?, message? }.
  rangeQueueStatus: () => ipcRenderer.invoke('rangequeue:status'),
  setRangeQueue: (on) => ipcRenderer.invoke('rangequeue:set', on === true),
  onRangeQueue: (cb) => {
    ipcRenderer.on('rangequeue', (_event, s) => cb(s));
  },
  // Auto-pause: { ok, available, reason?, settings: { enabled, when, resume, skip }, apps, last? }.
  autoPauseStatus: () => ipcRenderer.invoke('autopause:status'),
  setAutoPause: (partial) => ipcRenderer.invoke('autopause:set', partial),
  autoPauseApps: () => ipcRenderer.invoke('autopause:apps'),
  onAutoPause: (cb) => {
    ipcRenderer.on('autopause', (_event, s) => cb(s));
  },
  // Player search and profiles (players are named by opaque refs only).
  playersSearch: (q) => ipcRenderer.invoke('players:search', q),
  playerProfile: (ref) => ipcRenderer.invoke('players:profile', ref),
  playerTags: (ref, tags) => ipcRenderer.invoke('players:tags', ref, tags),
  // Bring Scoutboard to the front when a match is found (off unless switched on).
  setTabIn: (on) => ipcRenderer.invoke('settings:tabIn', on),
  // Dodge: leave agent select (normal dodge penalty). Shown only when switched on.
  setDodge: (on) => ipcRenderer.invoke('settings:dodge', on),
  dodge: () => ipcRenderer.invoke('live:dodge'),
  // Dodge log: entries, penalties and clearing the log.
  dodgeLog: () => ipcRenderer.invoke('dodgelog:get'),
  clearDodgeLog: () => ipcRenderer.invoke('dodgelog:clear'),
  // Settings sync: save your VALORANT settings and copy them to another account on a button press.
  syncList: () => ipcRenderer.invoke('sync:list'),
  syncSave: (name) => ipcRenderer.invoke('sync:save', name),
  syncApply: (id) => ipcRenderer.invoke('sync:apply', id),
  syncUndo: (backupId) => ipcRenderer.invoke('sync:undo', backupId),
  syncRename: (id, name) => ipcRenderer.invoke('sync:rename', id, name),
  syncRemove: (id) => ipcRenderer.invoke('sync:remove', id),
  syncSetDefault: (id) => ipcRenderer.invoke('sync:setDefault', id),
  syncDismiss: () => ipcRenderer.invoke('sync:dismiss'),
  // The last five player searches.
  recentSearches: () => ipcRenderer.invoke('searches:get'),
  addRecentSearch: (text) => ipcRenderer.invoke('searches:add', text),
  clearRecentSearches: () => ipcRenderer.invoke('searches:clear'),
  // Saved accounts. Lists never carry a password (only hasPassword); copying happens in
  // the main process, which clears the clipboard again after 30 s.
  accountsList: () => ipcRenderer.invoke('accounts:list'),
  accountSave: (account) => ipcRenderer.invoke('accounts:save', account),
  accountRemove: (id) => ipcRenderer.invoke('accounts:remove', id),
  accountCopyLogin: (id, field) =>
    ipcRenderer.invoke('accounts:copyLogin', id && typeof id === 'object' ? { id: id.id, field: id.field } : { id, field }),
  accountReveal: (id) => ipcRenderer.invoke('accounts:reveal', id),
  // An account's match history: { id, page } and { id, matchId }, like matches()/match().
  accountMatches: (id, page) =>
    ipcRenderer.invoke('accounts:matches', id && typeof id === 'object' ? { id: id.id, page: id.page } : { id, page }),
  accountMatch: (id, matchId) =>
    ipcRenderer.invoke('accounts:match', id && typeof id === 'object' ? { id: id.id, matchId: id.matchId } : { id, matchId }),

  // Start with Windows: { startWithWindows, startMinimized } (both off by default; built app only).
  setStartup: (obj) => ipcRenderer.invoke('settings:startup', obj),
  // Update check (off by default): one look at GitHub when Scoutboard opens. Never downloads anything.
  setCheckUpdates: (on) => ipcRenderer.invoke('settings:updates', on),
  getUpdate: () => ipcRenderer.invoke('update:get'),
  onUpdate: (cb) => {
    ipcRenderer.on('update', (_event, u) => cb(u));
  },
  openUpdate: (url) => ipcRenderer.invoke('update:open', url),

  // Appear offline: start VALORANT through Scoutboard's chat proxy. Status is { active, mode, available }.
  launchValorant: (mode) => ipcRenderer.invoke('offline:launch', mode),
  setOfflineMode: (mode) => ipcRenderer.invoke('offline:mode', mode),
  offlineStatus: () => ipcRenderer.invoke('offline:status'),
  onOffline: (cb) => {
    ipcRenderer.on('offline:status', (_event, s) => cb(s));
  },
  // Only from its clearly labelled button, after the window has asked.
  closeRiotClient: () => ipcRenderer.invoke('offline:closeRiot'),

  // Friends (read-only; friends are named by opaque refs). friendsWatch(true) while the page is open.
  friends: () => ipcRenderer.invoke('friends:get'),
  friendsWatch: (on) => ipcRenderer.invoke('friends:watch', on === true),
  onFriends: (cb) => {
    ipcRenderer.on('friends', (_event, r) => cb(r));
  },
  friendDetail: (ref) => ipcRenderer.invoke('friends:detail', ref),
  friendMatches: (ref, page) =>
    ipcRenderer.invoke('friends:matches', ref && typeof ref === 'object' ? { ref: ref.ref, page: ref.page } : { ref, page }),
  friendMatch: (ref, matchId) =>
    ipcRenderer.invoke('friends:match', ref && typeof ref === 'object' ? { ref: ref.ref, matchId: ref.matchId } : { ref, matchId }),
  friendTags: (ref, tags) => ipcRenderer.invoke('friends:tags', ref, tags),

  // Maps and agents for the Strategy board and Replays: kind 'maps' | 'agents'.
  catalog: (kind) => ipcRenderer.invoke('catalog', kind),

  // Strategy board: saved boards.
  boardsList: () => ipcRenderer.invoke('boards:list'),
  boardGet: (id) => ipcRenderer.invoke('boards:get', id),
  boardSave: (board) => ipcRenderer.invoke('boards:save', board),
  boardRename: (id, name) => ipcRenderer.invoke('boards:rename', id, name),
  boardDuplicate: (id) => ipcRenderer.invoke('boards:duplicate', id),
  boardRemove: (id) => ipcRenderer.invoke('boards:remove', id),

  // Replays: a 2D replay of a match ({ matchId } yours, { matchId, account: id }, { matchId, friend: ref }),
  // saved replays, and your notes and drawings on them (a separate layer).
  replaySource: (obj) => ipcRenderer.invoke('replays:source', replayArg(obj)),
  replaySave: (obj) => ipcRenderer.invoke('replays:save', replayArg(obj)),
  replaysList: () => ipcRenderer.invoke('replays:list'),
  replayGet: (id) => ipcRenderer.invoke('replays:get', id),
  replayRename: (id, name) => ipcRenderer.invoke('replays:rename', id, name),
  replayRemove: (id) => ipcRenderer.invoke('replays:remove', id),
  replaySaveEdits: (id, edits) => ipcRenderer.invoke('replays:saveEdits', id, edits),
};

/** A player as main.js takes it: only a ref and the name and tag the window already shows. */
function playerArg(p) {
  if (typeof p === 'string') return p.slice(0, 80);
  const o = p && typeof p === 'object' ? p : {};
  const out = {};
  for (const k of ['ref', 'playerRef', 'name', 'tag']) if (typeof o[k] === 'string') out[k] = o[k].slice(0, 80);
  if (o.hidden === true) out.hidden = true;
  return out;
}

/** { matchId, account?, friend? } from an object or a bare match ID. */
function replayArg(obj) {
  if (typeof obj === 'string') return { matchId: obj };
  const o = obj && typeof obj === 'object' ? obj : {};
  const out = { matchId: o.matchId };
  if (o.account !== undefined) out.account = o.account;
  if (o.friend !== undefined) out.friend = o.friend;
  return out;
}
if (fixtures) {
  api.fixturePhase = (phase) => ipcRenderer.invoke('fixtures:phase', phase);
  api.fixtureOfflineEnd = () => ipcRenderer.invoke('fixtures:offlineEnd');
}

contextBridge.exposeInMainWorld('scoutboard', api);
