(function () {
  'use strict';
  // Neon Rush on the Live match page: when the panel may be open, and its settings.
  //
  //  - It is a button on Live match while you are in the menus or in the queue; the game
  //    only opens when you press it (or, if you turned it on, when you start queueing).
  //  - It closes by itself when agent select starts, unless "Keep Neon Rush open in agent
  //    select" is on; then it closes when the match loads. It is never open in a match.
  //  - "Show Neon Rush in Live match" off: no button, no panel.
  // The settings live in this window's localStorage ('scoutboard.rushLive').

  const KEY = 'scoutboard.rushLive';
  const DEFAULTS = Object.freeze({ show: true, keepInAgentSelect: false, openInQueue: false });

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
    };
  }

  /** May Neon Rush be on the Live match page in this phase ('menus' | 'pregame' | 'ingame' | anything else = not in a match)? */
  function allowed(phase, prefs) {
    const p = cleanPrefs(prefs);
    if (!p.show) return false;
    if (phase === 'ingame') return false;
    if (phase === 'pregame') return p.keepInAgentSelect;
    return true;
  }

  /**
   * The panel's next state. state: { open, queueing, dismissed }; now: { phase, queueing };
   * user: 'open' | 'close' | undefined (a button press). Returns the new state plus
   * `closed: true` when it was open and has just been closed (the run should stop).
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

  const Core = { KEY, DEFAULTS, cleanPrefs, allowed, step };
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
})();
