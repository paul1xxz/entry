(function () {
  'use strict';
  // The games on Live match: when they show. (app.js builds the panel: a screen of game icons,
  // one click plays. mobilegames.js and minigames.js are the games.)
  //
  //  - In the lobby and the queue the icons are on the page. Nothing moves or runs until you
  //    click one.
  //  - "Hide" folds it all into one line, and it stays that way until you press Show.
  //  - In agent select and in a match it is that one line too, so the players come first. A
  //    game you were playing when the match was found pauses and stays; Show opens it as well.
  //  - Settings → Live match → "Show games in Live match" off: none of it.
  // Kept in this window's localStorage ('scoutboard.rushLive', the key it has always had).

  const KEY = 'scoutboard.rushLive';
  const GAMES = Object.freeze(['flight', 'tower', 'snake', 'breaker', 'blockfall']); // in the order of the icons
  const DEFAULTS = Object.freeze({ v: 3, show: true, hidden: false });

  /** Settings as stored; anything odd falls back to the default. */
  function cleanPrefs(raw) {
    let d = raw;
    if (typeof raw === 'string') {
      try {
        d = JSON.parse(raw);
      } catch {
        d = null;
      }
    }
    const o = d && typeof d === 'object' ? d : {};
    return { v: 3, show: typeof o.show === 'boolean' ? o.show : DEFAULTS.show, hidden: o.hidden === true };
  }

  const busy = (phase) => phase === 'pregame' || phase === 'ingame';

  /**
   * The panel's next state. state: { phase, opened }; now: { phase, running }; user: 'show' |
   * 'hide' | undefined. Returns { phase, opened, open, paused, prefs }: `open` is whether the icons
   * (or the game) are on the page, `paused` that the match was just found with a game running (pause it).
   */
  function step(state, now, prefs, user) {
    const s = Object.assign({ phase: null, opened: false }, state || {});
    const p = cleanPrefs(prefs);
    const phase = (now && now.phase) || 'away';
    const running = !!(now && now.running);
    let opened = busy(phase) ? s.opened : false;
    let paused = false;
    if (busy(phase) && !busy(s.phase) && running) {
      opened = true;
      paused = true;
    }
    if (user === 'show') {
      if (busy(phase)) opened = true;
      else p.hidden = false;
    }
    if (user === 'hide') {
      if (busy(phase)) opened = false;
      else p.hidden = true;
    }
    return { phase, opened, open: p.show && (busy(phase) ? opened : !p.hidden), paused, prefs: p };
  }

  const Core = { KEY, GAMES, DEFAULTS, cleanPrefs, step };
  if (typeof module === 'object' && module && module.exports) module.exports = Core;
  if (typeof window === 'undefined') return;

  let kept = null; // used when localStorage is blocked: the choice lasts until the window closes
  function load() {
    try {
      const raw = window.localStorage.getItem(KEY);
      return cleanPrefs(raw === null && kept ? kept : raw);
    } catch {
      return cleanPrefs(kept);
    }
  }
  function save(patch) {
    const next = cleanPrefs(Object.assign({}, load(), patch || {}));
    kept = next;
    try {
      window.localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* kept above */
    }
    return next;
  }
  window.ScoutLiveGames = Object.assign({ load, save }, Core);
})();
