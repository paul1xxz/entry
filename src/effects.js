'use strict';
// What the main process does when a new snapshot arrives, decided without
// touching Electron so it can be tested on its own.
//
// One effect exists, and it only brings the Scoutboard window to the front:
//   tabIn - a match was found (live.matchKey) and the "bring Scoutboard to the
//           front when a match is found" setting is on, once per match.
// No system notifications. (The suspicious-account popup moved to vault/suspect-alert.)

/**
 * @param {{ matchKeys?: string[] }|null} prev  what was already handled
 * @param {object} snap   the snapshot being sent
 * @param {{ tabInOnMatch?: boolean }|null} settings  the tab-in switch (off unless it is exactly true)
 * @returns {{ tabIn: boolean, remember: { matchKey: string|null } }}
 */
function decideEffects(prev, snap, settings) {
  const live = snap && snap.live && typeof snap.live === 'object' ? snap.live : null;
  const remember = { matchKey: null };
  // A match was found. The key counts as handled whether or not the setting is
  // on, so switching it on in the middle of a match doesn't move the window.
  let tabIn = false;
  const seenMatches = (prev && Array.isArray(prev.matchKeys) && prev.matchKeys) || [];
  const matchKey = live && typeof live.matchKey === 'string' && live.matchKey ? live.matchKey : null;
  if (matchKey && !seenMatches.includes(matchKey)) {
    remember.matchKey = matchKey;
    tabIn = !!(settings && settings.tabInOnMatch === true);
  }
  return { tabIn, remember };
}

/** Small memory of handled match keys (bounded). */
class EffectState {
  constructor(limit = 50) {
    this.limit = limit;
    this.matchKeys = [];
  }

  apply(remember) {
    if (!remember) return;
    const k = remember.matchKey;
    if (typeof k === 'string' && k && !this.matchKeys.includes(k)) {
      this.matchKeys.push(k);
      if (this.matchKeys.length > this.limit) this.matchKeys.shift();
    }
  }
}

/**
 * The "copy your settings to this account?" offer for the snapshot, or null.
 * Offered when you are signed in, a default saved profile exists, it was not
 * saved from this account, it has not been copied to this account yet, and you
 * did not press "Not now" for it on this account. Never carries an account ID
 * or fingerprint: only the profile's id and name and the "Name#TAG" label.
 * @param {{ account: string|null, fp: string|null, profile: { id, name, kind, fromFp }|null,
 *           applied: boolean|string|string[]|{ profileId?: string }|null, dismissed: boolean }} s
 */
function decideSyncOffer(s) {
  const o = s && typeof s === 'object' ? s : {};
  const p = o.profile && typeof o.profile === 'object' ? o.profile : null;
  if (typeof o.account !== 'string' || !o.account || typeof o.fp !== 'string' || !o.fp) return null;
  if (!p || typeof p.id !== 'string' || !p.id || (p.kind && p.kind !== 'saved')) return null;
  if (p.fromFp && p.fromFp === o.fp) return null;
  if (o.dismissed === true) return null;
  const a = o.applied;
  let applied = false;
  if (a === true) applied = true;
  else if (typeof a === 'string') applied = a === p.id;
  else if (Array.isArray(a)) applied = a.includes(p.id);
  else if (a && typeof a === 'object') applied = a.profileId === p.id || a.id === p.id;
  if (applied) return null;
  return { profileId: p.id, profileName: typeof p.name === 'string' && p.name ? p.name.slice(0, 40) : 'Saved settings', account: o.account.slice(0, 30) };
}

/**
 * Bring the window forward: restore, show, briefly always-on-top, focus.
 * `timers` is injectable for tests.
 */
function bringToFront(win, { ms = 8000, timers = { setTimeout, clearTimeout } } = {}) {
  if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) return null;
  if (win.isMinimized()) win.restore();
  win.show();
  win.setAlwaysOnTop(true);
  win.focus();
  if (typeof win.moveTop === 'function') win.moveTop();
  return timers.setTimeout(() => {
    if (!(typeof win.isDestroyed === 'function' && win.isDestroyed())) win.setAlwaysOnTop(false);
  }, ms);
}

module.exports = { decideEffects, EffectState, bringToFront, decideSyncOffer };
