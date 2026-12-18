(function () {
  'use strict';
  // Live match games (Neon Rush and the single-player games in minigames.js): when the
  // panel may be open, which game it shows, and its settings.
  //
  //  - It is a row of game buttons on Live match while you are in the menus or in the queue;
  //    a game only opens when you press it (or, if you turned it on, when you start queueing:
  //    then the last game you played opens).
  //  - It closes by itself when agent select starts, unless "Keep games open in agent
  //    select" is on; then it stays through agent select.
  //  - "Play games during a match" (on by default): an open game stays open when the match
  //    loads, and in a match the buttons are there so you can open one yourself (games pause
  //    when you tab back into VALORANT). Off: it closes when the match loads and can't be
  //    opened in a match.
  //  - "Show games in Live match" off: no buttons, no panel.
  // The settings live in this window's localStorage ('scoutboard.rushLive', the key from
  // when Neon Rush was the only game, so the settings carry over).

  const KEY = 'scoutboard.rushLive';
  const GAMES = Object.freeze(['snake', 'breaker', 'blockfall', 'dodge', 'drift', 'runner', 'lanes', 'orbit', 'rush']); // picker order: Neon Rush last
  const DEFAULTS = Object.freeze({ show: true, keepInAgentSelect: true, openInQueue: false, inMatch: true, game: 'snake' }); // the first game in the picker

  /** Settings as stored, anything odd falls back to the default. */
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
    return {
      show: typeof o.show === 'boolean' ? o.show : DEFAULTS.show,
      keepInAgentSelect: typeof o.keepInAgentSelect === 'boolean' ? o.keepInAgentSelect : DEFAULTS.keepInAgentSelect,
      openInQueue: typeof o.openInQueue === 'boolean' ? o.openInQueue : DEFAULTS.openInQueue,
      inMatch: true, // games can always be played in a match (no switch since 1.2.3)
      game: GAMES.includes(o.game) ? o.game : DEFAULTS.game,
    };
  }

  /** May the games be on the Live match page in this phase ('menus' | 'pregame' | 'ingame' | anything else = not in a match)? */
  function allowed(phase, prefs) {
    const p = cleanPrefs(prefs);
    if (!p.show) return false;
    if (phase === 'ingame') return p.inMatch;
    if (phase === 'pregame') return p.keepInAgentSelect;
    return true;
  }

  /**
   * The panel's next state. state: { open, queueing, dismissed }; now: { phase, queueing };
   * user: 'open' | 'close' | undefined (a button press). Returns the new state plus
   * `closed: true` when it was open and has just been closed (the game should stop).
   * Which game is open is prefs.game (see pick()).
   */
  function step(state, now, prefs, user) {
    const s = Object.assign({ open: false, queueing: false, dismissed: false }, state || {});
    const n = now || {};
    const p = cleanPrefs(prefs);
    const ok = allowed(n.phase, p);
    const queueing = !!n.queueing && n.phase !== 'pregame' && n.phase !== 'ingame';
    let open = s.open;
    let dismissed = queueing ? s.dismissed : false; // a new queue starts fresh
    if (user === 'open') open = true;
    if (user === 'close') {
      open = false;
      if (queueing) dismissed = true;
    }
    // opt-in only: open when a queue starts, unless you closed it in this queue
    if (!user && p.openInQueue && queueing && !s.queueing && !dismissed) open = true;
    if (!ok) open = false;
    return { open, queueing, dismissed, closed: s.open && !open };
  }

  /** The prefs after choosing game `id` (unknown ids keep the current game). */
  function pick(prefs, id) {
    const p = cleanPrefs(prefs);
    return Object.assign({}, p, { game: GAMES.includes(id) ? id : p.game });
  }

  const Core = { KEY, GAMES, DEFAULTS, cleanPrefs, allowed, step, pick };
  if (typeof module === 'object' && module && module.exports) module.exports = Core;
  if (typeof window === 'undefined') return;

  function load() {
    try {
      return cleanPrefs(window.localStorage.getItem(KEY));
    } catch {
      return cleanPrefs(null);
    }
  }
  function save(patch) {
    const next = cleanPrefs(Object.assign({}, load(), patch || {}));
    try {
      window.localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* not kept: it still applies until the window closes */
    }
    return next;
  }
  window.ScoutRushLive = Object.assign({ load, save }, Core);
  window.ScoutLiveGames = window.ScoutRushLive;
})();
