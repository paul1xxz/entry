(() => {
  'use strict';
  const tr = (k, v, fb) => { const L = typeof window !== 'undefined' && window.ScoutI18n; return L ? L.t(k, v, fb) : fb == null ? k : v ? String(fb).replace(/\{(\w+)\}/g, (m, x) => (v[x] != null ? String(v[x]) : m)) : fb; };
  const kn = (s) => (s && typeof window !== 'undefined' && window.ScoutI18n && window.ScoutI18n.known ? window.ScoutI18n.known(s) : s);
  const loc = () => (typeof window !== 'undefined' && window.ScoutI18n && window.ScoutI18n.locale ? window.ScoutI18n.locale() : undefined);
  // The "Auto-pause" page: pause music and videos playing on this PC when a match
  // starts, through Windows' own media controls. app.js routes the 'autopause' view
  // here (window.ScoutAutoPause.view).
  //
  // The page shows the choices and the media apps Windows reports; the main process
  // does the pausing:
  //   autoPauseStatus()      → { ok, available, reason?, settings: { enabled, when, resume, skip },
  //                              apps: [{ id, name, playing, alwaysSkipped? }], last?: { at, paused, resumed? } }
  //   setAutoPause(partial)  → the same (partial: any of enabled, when, resume, skip)
  //   autoPauseApps()        → the same, after looking for media apps again
  //   onAutoPause(cb)        optional: the main process pushes a new status
  // when: 'found' (match found) | 'loads' (the match has loaded; the default).
  // skip: app ids that are left alone. Discord is always left alone.
  // Nothing here polls: the status is read when the page opens, on "Look again", when
  // the match phase changes while the page is open, and when the main process pushes one.
  // This file is loaded after app.js (the first time the tab opens).
  const api = window.scoutboard || {};
  const UI = () => window.ScoutUI;

  const NOT_LOADED = () => (tr('ap.autoPauseDidntLoad', null, 'Auto-pause didn’t load. Restart Entry to try again.'));
  const MAX_APPS = 40;
  const MAX_SKIP = 60;

  // Plain layout at zero specificity (tokens only), so the page reads well by itself and
  // the page's own stylesheet decides wherever it styles the same class.
  try {
    const sheet = [...document.styleSheets].find((x) => /style\.css$/.test(x.href || '')) || document.styleSheets[0];
    [
      ':where(.ap-root){display:flex;flex-direction:column;gap:16px;max-width:760px}',
      ':where(.ap-body){display:flex;flex-direction:column;gap:16px}',
      ':where(.ap-state){display:flex;align-items:center;gap:10px;padding:20px 4px;color:var(--muted)}',
      ':where(.ap-state-error){flex-direction:column;align-items:flex-start;gap:6px;color:var(--text)}',
      ':where(.ap-row){padding:14px 16px;border:1px solid var(--line);border-radius:var(--radius)}',
      ':where(.ap-notice){color:var(--bad-ink);font-size:12.5px;font-weight:500}',
      ':where(.ap-label){font-size:11.5px;font-weight:600;color:var(--muted)}',
      ':where(.ap-when){display:flex;flex-direction:column;gap:8px}',
      ':where(.ap-dim){opacity:0.55}',
      ':where(.ap-when-opts){display:grid;grid-template-columns:1fr 1fr;gap:10px}',
      ':where(.ap-when-opt){display:flex;flex-direction:column;gap:3px;padding:12px 14px;border:1px solid var(--line);border-radius:var(--radius);background:var(--surface);color:var(--text);font:inherit;font-size:13.5px;text-align:left;cursor:pointer}',
      ':where(.ap-when-opt .muted){font-size:12.5px;line-height:1.45}',
      ':where(.ap-when-opt:hover:not(:disabled)){background:var(--hover)}',
      ':where(.ap-when-opt:disabled){cursor:default}',
      ':where(.ap-when-opt:focus-visible){outline:2px solid var(--accent);outline-offset:2px}',
      ':where(.ap-when-on){border-color:var(--accent);background:var(--accent-tint)}',
      ':where(.ap-last){display:flex;align-items:baseline;gap:10px;font-size:13px}',
      ':where(.ap-apps){display:flex;flex-direction:column;gap:8px}',
      ':where(.ap-sub){display:flex;align-items:center;gap:10px;padding-bottom:8px;border-bottom:1px solid var(--line)}',
      ':where(.ap-look){margin-inline-start:auto;padding:5px 12px;font-size:12.5px}',
      ':where(.ap-app-list){display:flex;flex-direction:column;margin:0;padding:0;list-style:none}',
      ':where(.ap-app){display:grid;grid-template-columns:9px minmax(0,1fr) auto auto;align-items:center;gap:14px;padding:10px}',
      ':where(.ap-app + .ap-app){border-top:1px solid var(--line-soft)}',
      ':where(.ap-app-dot){width:9px;height:9px;border-radius:50%;background:var(--line)}',
      ':where(.ap-app-playing .ap-app-dot){background:var(--good-ink)}',
      ':where(.ap-app-main){display:flex;flex-direction:column;gap:1px;min-width:0}',
      ':where(.ap-app-name){font-size:13.5px}',
      ':where(.ap-app-state,.ap-app-rule,.ap-apps-note,.ap-empty){font-size:12.5px}',
      ':where(.ap-app-missing .ap-app-name){font-weight:500;color:var(--muted)}',
      ':where(.ap-unavailable){display:flex;flex-direction:column;gap:8px;padding:16px;border-radius:var(--radius);background:var(--surface-2);font-size:13.5px;line-height:1.5}',
    ].forEach((rule) => sheet.insertRule(rule, 0));
  } catch {
    /* the page still works unstyled */
  }

  const S = {
    data: null, // cleaned status
    error: null, // why the first read failed
    loading: false,
    looking: false, // "Look again" is on its way
    busy: null, // which choice is on its way
    notice: null, // a failed change
    seq: 0,
    phase: null,
  };

  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  const sentence = (m) => (m && !/[.!?…]$/.test(m) ? m + '.' : m);
  const validId = (v) => typeof v === 'string' && v.length > 0 && v.length <= 200;
  const isDiscord = (id, name) => /discord/i.test(id) || /^discord\b/i.test(name || '');

  /** A readable name for an app id Windows gives ("Spotify.exe", "Chrome", a store id…). */
  function nameFromId(id) {
    const base = id.split(/[\\/]/).pop().replace(/\.exe$/i, '');
    const store = base.match(/^[^.!]+\.([A-Za-z][A-Za-z0-9]+)_[a-z0-9]+!/); // SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify
    const word = store ? store[1] : base;
    return word ? word.charAt(0).toUpperCase() + word.slice(1) : tr('ap.unknownApp', null, 'Unknown app');
  }

  function clean(r) {
    const st = r.settings && typeof r.settings === 'object' ? r.settings : {};
    const skip = [...new Set((Array.isArray(st.skip) ? st.skip : []).filter(validId))].slice(0, MAX_SKIP);
    const seen = new Set();
    const apps = [];
    for (const a of Array.isArray(r.apps) ? r.apps : []) {
      if (!a || typeof a !== 'object' || !validId(a.id) || seen.has(a.id)) continue;
      seen.add(a.id);
      const name = str(a.name).slice(0, 60) || nameFromId(a.id);
      apps.push({ id: a.id, name, playing: a.playing === true, alwaysSkipped: a.alwaysSkipped === true || isDiscord(a.id, name) });
      if (apps.length >= MAX_APPS) break;
    }
    const l = r.last && typeof r.last === 'object' ? r.last : null;
    const last = l && numOrNull(l.at) ? { at: l.at, paused: (Array.isArray(l.paused) ? l.paused : []).map(str).filter(Boolean).slice(0, 12), resumed: l.resumed === true } : null;
    return {
      available: r.available === true,
      reason: sentence(str(r.reason)) || null,
      settings: { enabled: st.enabled === true, when: st.when === 'found' ? 'found' : 'loads', resume: st.resume === true, skip },
      apps,
      last,
    };
  }

  function failText(r, fallback) {
    if (r && r.code === 'MISSING') return NOT_LOADED();
    return sentence(kn(str(r && r.message))) || fallback;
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

  function take(r) {
    if (r && typeof r === 'object' && r.ok !== false && ('available' in r || 'settings' in r)) {
      S.data = clean(r);
      S.error = null;
      return true;
    }
    return false;
  }

  async function load(again) {
    const seq = ++S.seq;
    S.loading = true;
    S.looking = !!again;
    S.phase = phaseOf(currentSnap());
    if (again) paint();
    const r = await call(again && typeof api.autoPauseApps === 'function' ? 'autoPauseApps' : 'autoPauseStatus');
    if (seq !== S.seq) return;
    S.loading = false;
    S.looking = false;
    if (!take(r)) {
      if (S.data === null) S.error = failText(r, tr('ap.couldntReadTheAuto', null, 'Couldn’t read the Auto-pause status. Try again.'));
      else if (again) S.notice = failText(r, tr('ap.couldntLookForMedia', null, 'Couldn’t look for media apps. Try again.'));
    } else if (again) S.notice = null;
    refresh();
  }

  /** Change one choice; the page shows it at once and puts it back if it didn't save. */
  async function change(key, partial) {
    if (S.busy || !S.data) return;
    const before = S.data.settings;
    S.data.settings = Object.assign({}, before, partial);
    S.busy = key;
    S.notice = null;
    S.seq++; // a read still on its way is older than this change
    S.loading = false;
    S.looking = false;
    paint();
    const r = await call('setAutoPause', partial);
    S.busy = null;
    if (!take(r)) {
      S.data.settings = before;
      S.notice = failText(r, tr('ap.couldntSaveThatTry', null, 'Couldn’t save that. Try again.'));
    }
    refresh();
  }

  function setSkipped(id, skipped) {
    const now = S.data.settings.skip;
    const next = skipped ? (now.includes(id) ? now : now.concat(id)) : now.filter((x) => x !== id);
    change('app:' + id, { skip: next });
  }

  if (typeof api.onAutoPause === 'function') {
    api.onAutoPause((r) => {
      if (S.busy) return;
      S.seq++;
      S.loading = false;
      S.looking = false;
      if (take(r)) refresh(true);
    });
  }
  // A match starting or ending changes "last time" and what is playing: read again while the page is open.
  if (typeof api.onSnapshot === 'function') {
    api.onSnapshot((snap) => {
      if (!root || !root.isConnected || S.loading || S.busy) return;
      if (phaseOf(snap) !== S.phase) load();
    });
  }

  // ---------- pieces ----------
  const list = (names) => (names.length <= 1 ? names.join('') : tr('ap.and', { v: names.slice(0, -1).join(', '), v2: names[names.length - 1] }, '{v} and {v2}'));

  function switchRow(key, title, sub, checked, onchange, disabled) {
    const { h } = UI();
    const input = h('input', { type: 'checkbox', class: 'switch', role: 'switch', 'data-fk': key, disabled: !!disabled });
    input.checked = !!checked;
    input.addEventListener('change', () => onchange(input.checked));
    return h('label', { class: 'set-row ap-row' + (disabled ? ' set-row-off' : '') }, h('span', { class: 'set-text' }, h('strong', { text: title }), sub ? h('span', { class: 'muted', text: sub }) : null), input);
  }

  function whenChoice(d) {
    const { h } = UI();
    const off = !d.settings.enabled || !!S.busy;
    const option = (value, title, sub) => {
      const on = d.settings.when === value;
      return h(
        'button',
        {
          class: 'ap-when-opt' + (on ? ' ap-when-on' : ''),
          type: 'button',
          role: 'radio',
          'aria-checked': on ? 'true' : 'false',
          'data-fk': 'when-' + value,
          disabled: off,
          onclick: () => {
            if (!on) change('when', { when: value });
          },
        },
        h('strong', { text: title }),
        h('span', { class: 'muted', text: sub })
      );
    };
    return h(
      'div',
      { class: 'ap-when' + (d.settings.enabled ? '' : ' ap-dim') },
      h('span', { class: 'ap-label', id: 'ap-when-label', text: tr('ap.pauseWhen', null, 'Pause when') }),
      h(
        'div',
        { class: 'ap-when-opts', role: 'radiogroup', 'aria-labelledby': 'ap-when-label' },
        option('loads', tr('ap.theMatchLoads', null, 'The match loads'), tr('ap.atTheStartOf', null, 'At the start of the first buy phase, so your music plays through agent select.')),
        option('found', tr('ap.aMatchIsFound', null, 'A match is found'), tr('ap.asSoonAsAgent', null, 'As soon as agent select opens.'))
      )
    );
  }

  function appRow(a, d) {
    const { h } = UI();
    const skipped = a.alwaysSkipped || d.settings.skip.includes(a.id);
    const state = a.missing ? tr('ap.notOpenRightNow', null, 'Not open right now') : a.playing ? tr('ap.playingNow', null, 'Playing now') : tr('ap.openNotPlaying', null, 'Open, not playing');
    const input = h('input', { type: 'checkbox', class: 'switch', role: 'switch', 'data-fk': 'app-' + a.id, disabled: a.alwaysSkipped || !!S.busy, 'aria-label': a.alwaysSkipped ? tr('ap.isAlwaysLeftAlone', { name: a.name }, '{name} is always left alone') : tr('ap.pause', { name: a.name }, 'Pause {name}') });
    input.checked = !skipped;
    input.addEventListener('change', () => setSkipped(a.id, !input.checked));
    return h(
      'li',
      { class: 'ap-app' + (a.playing ? ' ap-app-playing' : '') + (skipped ? ' ap-app-skipped' : '') + (a.missing ? ' ap-app-missing' : '') },
      h('span', { class: 'ap-app-dot', 'aria-hidden': 'true' }),
      h('span', { class: 'ap-app-main' }, h('strong', { class: 'ap-app-name', text: a.name }), h('span', { class: 'muted ap-app-state', text: state })),
      h('span', { class: 'ap-app-rule' + (skipped ? ' muted' : ''), text: a.alwaysSkipped ? tr('ap.alwaysLeftAlone', null, 'Always left alone') : skipped ? tr('ap.leftAlone', null, 'Left alone') : tr('ap.willBePaused', null, 'Will be paused') }),
      input
    );
  }

  function appsBlock(d) {
    const { h } = UI();
    // Apps you chose to leave alone stay listed while they are closed, so the choice can be undone.
    const known = new Set(d.apps.map((a) => a.id));
    const rows = d.apps.concat(d.settings.skip.filter((id) => !known.has(id) && !isDiscord(id)).map((id) => ({ id, name: nameFromId(id), playing: false, alwaysSkipped: false, missing: true })));
    const hasDiscord = rows.some((a) => a.alwaysSkipped);
    return h(
      'section',
      { class: 'ap-apps' },
      h(
        'div',
        { class: 'ap-sub' },
        h('h3', { text: tr('ap.mediaApps', null, 'Media apps') }),
        rows.length ? h('span', { class: 'muted', text: String(rows.length) }) : null,
        h('button', { class: 'btn btn-quiet ap-look', type: 'button', 'data-fk': 'look', disabled: S.loading || !!S.busy, text: S.looking ? tr('ap.looking', null, 'Looking…') : tr('ap.lookAgain', null, 'Look again'), onclick: () => load(true) })
      ),
      rows.length
        ? h('ul', { class: 'ap-app-list', 'aria-label': tr('ap.mediaAppsWindowsReports', null, 'Media apps Windows reports') }, rows.map((a) => appRow(a, d)))
        : h('p', { class: 'muted ap-empty', text: tr('ap.nothingIsPlayingRight', null, 'Nothing is playing right now. Start some music or a video, then press Look again: it shows here with a switch.') }),
      h('p', { class: 'muted ap-apps-note', text: hasDiscord ? tr('ap.discordIsAlwaysLeft', null, 'Discord is always left alone, so voice chat is never touched.') : tr('ap.discordIsAlwaysLeft2', null, 'Discord is always left alone, so voice chat is never touched. Other apps appear here while they have something to play.') })
    );
  }

  function lastLine(d) {
    const { h, ago } = UI();
    const l = d.last;
    if (!l) return null;
    const what = l.paused.length ? tr('ap.paused', { paused: list(l.paused) }, 'paused {paused}') : tr('ap.nothingWasPlaying', null, 'nothing was playing');
    return h(
      'p',
      { class: 'ap-last', role: 'status' },
      h('span', { class: 'ap-label', text: tr('ap.lastMatch', null, 'Last match') }),
      h('span', { title: new Date(l.at).toLocaleString(loc()), text: `${what.charAt(0).toUpperCase() + what.slice(1)} · ${ago(l.at)}` + (l.paused.length && l.resumed ? tr('ap.resumedAfterTheMatch', null, ' · resumed after the match') : '') })
    );
  }

  // ---------- page ----------
  let root = null;
  let body = null;

  function bodyKids() {
    const { h } = UI();
    if (S.data === null) {
      if (S.error) {
        return [
          h(
            'div',
            { class: 'ap-state ap-state-error', role: 'alert' },
            h('strong', { text: tr('ap.couldntLoadAutoPause', null, 'Couldn’t load Auto-pause') }),
            h('p', { text: S.error }),
            h('button', {
              class: 'btn btn-quiet',
              type: 'button',
              'data-fk': 'retry',
              text: tr('ac.tryAgain', null, 'Try again'),
              onclick: () => {
                S.error = null;
                load();
                paint();
              },
            })
          ),
        ];
      }
      return [h('div', { class: 'ap-state', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', { text: tr('ap.checking', null, 'Checking…') }))];
    }
    const d = S.data;
    if (!d.available) {
      return [
        h(
          'div',
          { class: 'ap-unavailable', role: 'status' },
          h('strong', { class: 'ap-unavailable-title', text: tr('ap.autoPauseCantBe', null, 'Auto-pause can’t be used on this PC') }),
          h('p', { class: 'ap-reason', text: d.reason || tr('ap.itNeedsWindowsMedia', null, 'It needs Windows’ media controls, which this PC doesn’t offer.') })
        ),
      ];
    }
    const s = d.settings;
    return [
      switchRow('enabled', tr('ap.pauseMusicAndVideos', null, 'Pause music and videos when a match starts'), tr('ap.offUnlessYouSwitch', null, 'Off unless you switch it on.'), s.enabled, (on) => change('enabled', { enabled: on }), !!S.busy),
      S.notice ? h('p', { class: 'ap-notice', role: 'alert', text: S.notice }) : null,
      whenChoice(d),
      switchRow('resume', tr('ap.resumeWhatWasPaused', null, 'Resume what was paused when the match ends'), tr('ap.onlyWhatEntryPaused', null, 'Only what Entry paused itself is started again.'), s.resume, (on) => change('resume', { resume: on }), !s.enabled || !!S.busy),
      lastLine(d),
      appsBlock(d),
      h('p', { class: 'note ap-how', text: tr('ap.entryUsesWindowsOwn', null, 'Entry uses Windows’ own media controls, the ones behind the volume pop-up, to pause each app. It never presses a media key, and it only reads what is playing and pauses or resumes it.') }),
    ];
  }

  function build() {
    const { h } = UI();
    body = h('div', { class: 'ap-body' });
    root = h(
      'div',
      { class: 'ap-root' },
      h('div', { class: 'section-head ap-head' }, h('h2', { text: tr('nav.autopause', null, 'Auto-pause') })),
      h('p', { class: 'note ap-intro', text: tr('ap.spotifyYoutubeTwitchAnd', null, 'Spotify, YouTube, Twitch and anything else playing on this PC goes quiet when your match starts, so you hear the game.') }),
      body
    );
  }

  function paint() {
    if (!root) return;
    const act = document.activeElement;
    const fk = act && root.contains(act) ? act.getAttribute('data-fk') : null;
    body.replaceChildren(...bodyKids().filter(Boolean));
    if (fk && !root.contains(act)) {
      const el = [...root.querySelectorAll('[data-fk]')].find((x) => x.getAttribute('data-fk') === fk);
      if (el && !el.disabled) el.focus({ preventScroll: true });
    }
  }

  /** Bring the page in line with the state. `quiet`: only if it is on screen. */
  function refresh(quiet) {
    if (root && root.isConnected) paint();
    else if (!quiet && UI() && UI().view && UI().view() === 'autopause') UI().render();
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

  // A new language: the page is built again (app.js draws it a tick later).
  window.addEventListener('scout:lang', () => {
    root = null;
  });
  window.ScoutAutoPause = { view };
})();
