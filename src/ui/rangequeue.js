(() => {
  'use strict';
  // The "Range in queue" page: one switch. When it is on and you start a matchmaking
  // queue, Scoutboard asks the Riot Client to put you in The Range while you wait.
  // app.js routes the 'rangequeue' view here (window.ScoutRangeQueue.view).
  //
  // The page only shows the switch and what the main process says is happening:
  //   rangeQueueStatus()  → { ok, available, reason?, enabled, state, lastAt?, message? }
  //   setRangeQueue(on)   → the same
  //   onRangeQueue(cb)    optional: the main process pushes a new status
  // state: 'off' | 'waiting' | 'queueing' | 'entering' | 'in-range' | 'unavailable' | 'error'.
  // When `available` is false there is no switch at all: the page says why and offers
  // nothing automated. Nothing here polls: the status is read when the page opens, when
  // the match phase changes while it is open, and when the main process pushes one.
  // This file is loaded after app.js (the first time the tab opens).
  const api = window.scoutboard || {};
  const UI = () => window.ScoutUI;

  const NOT_LOADED = 'Range in queue didn’t load. Restart Scoutboard to try again.';
  const STATES = new Set(['off', 'waiting', 'queueing', 'entering', 'in-range', 'unavailable', 'error']);

  // Plain layout at zero specificity (tokens only), so the page reads well by itself and
  // the page's own stylesheet decides wherever it styles the same class.
  try {
    const sheet = [...document.styleSheets].find((x) => /style\.css$/.test(x.href || '')) || document.styleSheets[0];
    [
      ':where(.rq-root){display:flex;flex-direction:column;gap:16px;max-width:760px}',
      ':where(.rq-body){display:flex;flex-direction:column;gap:16px}',
      ':where(.rq-state){display:flex;align-items:center;gap:10px;padding:20px 4px;color:var(--muted)}',
      ':where(.rq-state-error){flex-direction:column;align-items:flex-start;gap:6px;color:var(--text)}',
      ':where(.rq-row){padding:14px 16px;border:1px solid var(--line);border-radius:var(--radius)}',
      ':where(.rq-notice){color:var(--bad-ink);font-size:12.5px;font-weight:500}',
      ':where(.rq-status){display:flex;align-items:center;gap:12px;padding:12px 16px;border-radius:var(--radius);background:var(--surface-2);font-size:13.5px}',
      ':where(.rq-status-good){background:var(--good-soft)}',
      ':where(.rq-status-bad){background:var(--bad-soft)}',
      ':where(.rq-status-wait,.rq-status-busy){background:var(--accent-tint)}',
      ':where(.rq-dot){flex:none;width:9px;height:9px;border-radius:50%;background:var(--muted)}',
      ':where(.rq-status-good .rq-dot){background:var(--good-ink)}',
      ':where(.rq-status-bad .rq-dot){background:var(--bad-ink)}',
      ':where(.rq-status-wait .rq-dot,.rq-status-busy .rq-dot){background:var(--accent)}',
      ':where(.rq-status-text){display:flex;flex-direction:column;gap:2px;min-width:0}',
      ':where(.rq-status-sub){color:var(--muted);font-size:12.5px}',
      ':where(.rq-last){margin-left:auto;font-size:12px;white-space:nowrap}',
      ':where(.rq-facts){display:flex;flex-direction:column;gap:6px;margin:0;padding-left:18px;color:var(--muted);font-size:12.5px;line-height:1.5}',
      ':where(.rq-unavailable){display:flex;flex-direction:column;gap:8px;padding:16px;border-radius:var(--radius);background:var(--surface-2);font-size:13.5px;line-height:1.5}',
      ':where(.rq-reason-note,.rq-self p){font-size:12.5px;line-height:1.5}',
      ':where(.rq-self){display:flex;flex-direction:column;gap:6px}',
    ].forEach((rule) => sheet.insertRule(rule, 0));
  } catch {
    /* the page still works unstyled */
  }

  const S = {
    data: null, // cleaned status
    error: null, // why the first read failed
    loading: false,
    busy: false, // the switch is on its way
    notice: null, // a failed switch
    seq: 0,
    phase: null,
  };

  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  const sentence = (m) => (m && !/[.!?…]$/.test(m) ? m + '.' : m);

  function clean(r) {
    const available = r.available === true;
    const enabled = available && r.enabled === true;
    let state = STATES.has(r.state) ? r.state : enabled ? 'waiting' : 'off';
    if (!available) state = 'unavailable';
    else if (!enabled && state !== 'error' && state !== 'unavailable') state = 'off';
    return { available, reason: sentence(str(r.reason)) || null, enabled, state, lastAt: numOrNull(r.lastAt), message: sentence(str(r.message)) || null };
  }

  function failText(r, fallback) {
    if (r && r.code === 'MISSING') return NOT_LOADED;
    return sentence(str(r && r.message)) || fallback;
  }

  async function call(name, ...args) {
    if (typeof api[name] !== 'function') return { ok: false, code: 'MISSING' };
    try {
      const r = await api[name](...args);
      return r && typeof r === 'object' ? r : { ok: false, code: 'ERROR' };
    } catch {
      return { ok: false, code: 'ERROR' };
    }
  }

  const currentSnap = () => {
    const ui = UI();
    return ui && typeof ui.snap === 'function' ? ui.snap() : null;
  };
  const phaseOf = (snap) => (snap ? [snap.status, (snap.live && snap.live.phase) || 'none'].join('|') : 'none');

  /** A status arrived (asked for, or pushed). */
  function take(r) {
    if (r && r.ok !== false && typeof r === 'object' && ('available' in r || 'state' in r)) {
      S.data = clean(r);
      S.error = null;
      return true;
    }
    return false;
  }

  async function load() {
    const seq = ++S.seq;
    S.loading = true;
    S.phase = phaseOf(currentSnap());
    const r = await call('rangeQueueStatus');
    if (seq !== S.seq) return;
    S.loading = false;
    if (!take(r) && S.data === null) S.error = failText(r, 'Couldn’t read the Range in queue status. Try again.');
    refresh();
  }

  async function setOn(on, input) {
    if (S.busy) return;
    S.busy = true;
    S.notice = null;
    S.seq++; // a read still on its way is older than this change
    S.loading = false;
    paint();
    const r = await call('setRangeQueue', on === true);
    S.busy = false;
    if (!take(r)) {
      S.notice = failText(r, on ? 'Couldn’t switch it on. Try again.' : 'Couldn’t switch it off. Try again.');
      if (input) input.checked = !!(S.data && S.data.enabled);
    }
    refresh();
  }

  if (typeof api.onRangeQueue === 'function') {
    api.onRangeQueue((r) => {
      if (S.busy) return;
      S.seq++;
      S.loading = false;
      if (take(r)) refresh(true);
    });
  }
  // Starting or leaving a queue changes what the status says: read it again while the page is open.
  if (typeof api.onSnapshot === 'function') {
    api.onSnapshot((snap) => {
      if (!root || !root.isConnected || S.loading || S.busy) return;
      if (phaseOf(snap) !== S.phase) load();
    });
  }

  // ---------- wording ----------
  function stateLine(d) {
    switch (d.state) {
      case 'waiting':
        return ['wait', 'On', 'Start a queue in VALORANT and you’ll be put in The Range while you wait.'];
      case 'queueing':
        return ['busy', 'In a queue', 'Getting The Range ready for you.'];
      case 'entering':
        return ['busy', 'Going to The Range', 'The Riot Client is loading The Range. Your queue keeps running.'];
      case 'in-range':
        return ['good', 'In The Range', 'Your queue keeps running. When a match is found the game takes you to it as usual.'];
      case 'unavailable':
        return ['off', 'Can’t be used right now', d.message || d.reason || 'Open VALORANT and try again.'];
      case 'error':
        return ['bad', 'That didn’t work', d.message || 'The Riot Client didn’t accept the request. It will be tried again on your next queue.'];
      default:
        return ['off', 'Off', 'Nothing happens when you queue.'];
    }
  }

  // ---------- page ----------
  let root = null;
  let body = null;
  let intro = null;

  function unavailable(d) {
    const { h } = UI();
    return [
      h(
        'div',
        { class: 'rq-unavailable', role: 'status' },
        h('strong', { class: 'rq-unavailable-title', text: 'Scoutboard can’t do this automatically' }),
        h('p', { class: 'rq-reason', text: d.reason || 'The Riot Client has no request of its own for entering The Range while you are in a queue.' }),
        h('p', { class: 'muted rq-reason-note', text: 'The only other way would be to press keys or click inside the game for you. Scoutboard never does that: it is the kind of thing anti-cheat looks for. So there is nothing to switch on here.' })
      ),
      h(
        'div',
        { class: 'rq-self' },
        h('h3', { text: 'Doing it yourself' }),
        h('p', { class: 'muted', text: 'VALORANT lets you play in The Range while you wait: start your queue, then open The Range from the game’s own menu. The game pulls you out when a match is found.' })
      ),
    ];
  }

  function bodyKids() {
    const { h, ago } = UI();
    if (S.data === null) {
      if (S.error) {
        return [
          h(
            'div',
            { class: 'rq-state rq-state-error', role: 'alert' },
            h('strong', { text: 'Couldn’t load Range in queue' }),
            h('p', { text: S.error }),
            h('button', {
              class: 'btn btn-quiet',
              type: 'button',
              'data-fk': 'retry',
              text: 'Try again',
              onclick: () => {
                S.error = null;
                load();
                paint();
              },
            })
          ),
        ];
      }
      return [h('div', { class: 'rq-state', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', { text: 'Checking…' }))];
    }
    const d = S.data;
    if (!d.available) return unavailable(d);

    const input = h('input', { type: 'checkbox', class: 'switch rq-switch', role: 'switch', 'data-fk': 'switch', disabled: S.busy });
    input.checked = d.enabled;
    input.addEventListener('change', () => setOn(input.checked, input));
    const [tone, title, text] = stateLine(d);
    return [
      h(
        'label',
        { class: 'set-row rq-row' },
        h('span', { class: 'set-text' }, h('strong', { text: 'Go to The Range while I’m in a queue' }), h('span', { class: 'muted', text: 'Off unless you switch it on. Works for any queue.' })),
        input
      ),
      S.notice ? h('p', { class: 'rq-notice', role: 'alert', text: S.notice }) : null,
      h(
        'div',
        { class: `rq-status rq-status-${tone}`, role: 'status' },
        h('span', { class: 'rq-dot', 'aria-hidden': 'true' }),
        h('span', { class: 'rq-status-text' }, h('strong', { class: 'rq-status-title', text: title }), h('span', { class: 'rq-status-sub', text: text })),
        d.lastAt ? h('span', { class: 'muted rq-last', title: new Date(d.lastAt).toLocaleString(), text: `Last used ${ago(d.lastAt)}` }) : null
      ),
      h(
        'ul',
        { class: 'rq-facts' },
        h('li', { text: 'Scoutboard asks the Riot Client with the client’s own request, the same way the game’s menu does. It never presses keys or clicks inside the game.' }),
        h('li', { text: 'Your queue is not touched: it keeps running, and a found match takes you out of The Range as usual.' }),
        h('li', { text: 'It only does something while VALORANT is open and you are in a queue.' })
      ),
    ];
  }

  function build() {
    const { h } = UI();
    body = h('div', { class: 'rq-body' });
    root = h(
      'div',
      { class: 'rq-root' },
      h('div', { class: 'section-head rq-head' }, h('h2', { text: 'Range in queue' })),
      (intro = h('p', { class: 'note rq-intro' })),
      body
    );
  }

  function paint() {
    if (!root) return;
    const act = document.activeElement;
    const fk = act && root.contains(act) ? act.getAttribute('data-fk') : null;
    intro.textContent =
      S.data && !S.data.available
        ? 'Warming up in The Range while you wait in a queue.'
        : 'Warm up instead of watching the queue timer: when you start a queue, you’re put in The Range until a match is found.';
    body.replaceChildren(...bodyKids().filter(Boolean));
    if (fk && !root.contains(act)) {
      const el = root.querySelector(`[data-fk="${fk}"]`);
      if (el && !el.disabled) el.focus({ preventScroll: true });
    }
  }

  /** Bring the page in line with the state. `quiet`: only if it is on screen. */
  function refresh(quiet) {
    if (root && root.isConnected) paint();
    else if (!quiet && UI() && UI().view && UI().view() === 'rangequeue') UI().render();
  }

  function view() {
    const ui = UI();
    if (!ui) return null;
    if (!root) build();
    const arriving = !root.isConnected;
    if (arriving) S.notice = null;
    if (!S.loading && !S.busy && (arriving || (S.data === null && !S.error))) load();
    paint();
    return root;
  }

  window.ScoutRangeQueue = { view };
})();
