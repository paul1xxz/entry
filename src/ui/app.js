(() => {
  'use strict';
  const api = window.scoutboard;
  /** UI text in the chosen language (i18n.js), English when it isn't loaded. */
  const tr = (key, vars, fallback) => (window.ScoutI18n ? window.ScoutI18n.t(key, vars, fallback) : fallback);
  const loc = () => (typeof window !== 'undefined' && window.ScoutI18n && window.ScoutI18n.locale ? window.ScoutI18n.locale() : undefined);
  const kn = (s) => (s && typeof window !== 'undefined' && window.ScoutI18n && window.ScoutI18n.known ? window.ScoutI18n.known(s) : s);

  // ---------- theme (light / dark), applied before anything is drawn ----------
  const darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  let themeChoice = null; // 'light' | 'dark' | 'system', as saved in settings
  function applyTheme(resolved) {
    const t = resolved === 'dark' ? 'dark' : 'light';
    if (document.documentElement.dataset.theme !== t) document.documentElement.dataset.theme = t;
  }
  /** The theme to show for a settings object (or the startup hint), 'light' or 'dark'. */
  function resolveTheme(st) {
    if (st && (st.themeResolved === 'dark' || st.themeResolved === 'light')) return st.themeResolved;
    const choice = st && st.theme;
    if (choice === 'dark') return 'dark';
    if (choice === 'system') return darkQuery && darkQuery.matches ? 'dark' : 'light';
    return 'light';
  }
  applyTheme(api && (api.initialTheme === 'dark' || api.initialTheme === 'light') ? api.initialTheme : 'light');
  if (api && typeof api.onTheme === 'function') {
    api.onTheme((t) => {
      // the main process tells us when "Match Windows" flips, or the choice changed elsewhere
      const resolved = t && typeof t === 'object' ? resolveTheme(t) : t;
      applyTheme(resolved);
    });
  } else if (darkQuery && darkQuery.addEventListener) {
    darkQuery.addEventListener('change', () => {
      if (themeChoice === 'system') applyTheme(darkQuery.matches ? 'dark' : 'light');
    });
  }

  // ---------- base look for the shell's v5 parts ----------
  // Zero-specificity rules (:where) put first in style.css, so the real stylesheet always wins;
  // they only keep the update note and the server line usable if a rule is missing.
  // Tokens only, so dark mode follows. (CSSOM rules are allowed by the page's CSP.)
  const BASE_CSS = [
    ':where(.top-tools){display:flex;align-items:center;gap:10px;flex:none;margin-inline-start:auto;min-width:0}',
    ':where(.update-pill){display:inline-flex;align-items:center;gap:2px;padding:2px 4px 2px 12px;border-radius:var(--pill);background:var(--accent-soft);color:var(--accent-strong);font-size:12.5px;font-weight:600;white-space:nowrap}',
    ':where(.update-pill-action){padding:4px 10px;border:0;border-radius:var(--pill);background:#fff;color:var(--accent-strong);font:inherit;font-weight:700;cursor:pointer}',
    ':where(.update-pill-action:disabled){cursor:default}',
    ':where(.update-pill-close){display:inline-grid;place-items:center;width:24px;height:24px;padding:0;border:0;border-radius:50%;background:none;color:inherit;cursor:pointer}',
    ':where(.update-pill-close:hover){background:var(--accent-soft-hover)}',
    ':where(.update-pill .ico){width:15px;height:15px}',
    ':where(.update-pill-close .ico){width:13px;height:13px}',
    ':where(.match-server){padding:2px 10px;border-radius:var(--pill);background:var(--surface-2);color:var(--muted);font-size:12.5px;font-weight:500;white-space:nowrap}',
    // copy / tracker icons beside a visible player name
    ':where(.id-icons){display:inline-flex;align-items:center;gap:1px;margin-inline-start:5px;vertical-align:middle}',
    ':where(.id-icon){display:inline-grid;place-items:center;width:20px;height:20px;padding:0;border:0;border-radius:var(--radius-sm);background:none;color:var(--muted);cursor:pointer;opacity:0.55}',
    ':where(.id-icon:hover,.id-icon:focus-visible){opacity:1;color:var(--accent-strong);background:var(--hover-strong)}',
    ':where(.id-icon:focus-visible){outline:2px solid var(--accent);outline-offset:-2px}',
    ':where(.id-icon .ico){width:12px;height:12px}',
    ':where(.id-icon-done){opacity:1;color:var(--good-ink)}',
    ':where(.id-icon-failed){opacity:1;color:var(--bad-ink)}',
    // leaderboard position of an Immortal+ player ("#312 · 187 RR")
    ':where(.lb-pos){color:var(--text);font-weight:600}',
    // Settings → Tabs: two columns of small switches
    ':where(.set-tabs){display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 28px}',
    ':where(.set-tab){gap:10px}',
    ':where(.set-tab .set-text strong){font-size:13px;font-weight:500}',
    ':where(.set-tab-fixed){cursor:default}',
    // Settings → Discord: "Use my own Application ID", folded away
    ':where(.set-fold){display:flex;flex-direction:column;gap:10px}',
    ':where(.set-fold > summary){align-self:flex-start;color:var(--accent-strong);font-size:12.5px;font-weight:600;cursor:pointer}',
    ':where(.set-fold > summary:focus-visible){outline:2px solid var(--accent);outline-offset:3px;border-radius:var(--radius-sm)}',
    ':where(.set-fold[open] > summary){margin-bottom:2px}',
    // the top bar's session record
    ':where(.session-wl){display:inline-flex;align-items:baseline;gap:6px}',
    ':where(.session-wl-sep){color:var(--muted);font-weight:400}',
    ':where(.stat-sub){font-size:12px}',
  ];
  // This changes a layout the stylesheet already sets, so they need its weight
  // (.stats.stats-3 in style.css overrides it, coming later).
  const BASE_CSS_OVER = [
    '.stats.stats-3{grid-template-columns:repeat(3,minmax(0,1fr))}',
  ];
  try {
    const sheet = [...document.styleSheets].find((x) => /style\.css$/.test(x.href || '')) || document.styleSheets[0];
    if (sheet) [...BASE_CSS, ...BASE_CSS_OVER].reverse().forEach((rule) => sheet.insertRule(rule, 0));
  } catch {
    /* the stylesheet's own rules still apply */
  }

  // ---------- small helpers ----------
  // All text goes in through textContent, so a player name can never inject markup.
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'vars') for (const [name, val] of Object.entries(v)) el.style.setProperty(name, val);
        else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  // SVG elements (attributes only, no inline styles, so the page's CSP is happy).
  const SVGNS = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs, ...kids) {
    const el = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
    for (const kid of kids) if (kid) el.append(kid);
    return el;
  }

  // Line icons (24px grid, drawn with currentColor).
  const ICONS = {
    gear: [
      ['circle', { cx: 12, cy: 12, r: 3 }],
      ['path', { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z' }],
    ],
    close: [['path', { d: 'M18 6 6 18M6 6l12 12' }]],
    warning: [
      ['path', { d: 'M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z' }],
      ['path', { d: 'M12 9v4M12 17h.01' }],
    ],
    moon: [['path', { d: 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z' }]],
    play: [['path', { d: 'M7 4.5v15l12-7.5z' }]],
    arrowUp: [
      ['circle', { cx: 12, cy: 12, r: 9 }],
      ['path', { d: 'M12 16V8M8.5 11.5 12 8l3.5 3.5' }],
    ],
    chevron: [['path', { d: 'M6 9l6 6 6-6' }]],
    // two sheets: "copy"
    copy: [
      ['rect', { x: 9, y: 9, width: 12, height: 12, rx: 2 }],
      ['path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' }],
    ],
    // a box with an arrow leaving it: "opens in your browser"
    link: [
      ['path', { d: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6' }],
      ['path', { d: 'M15 3h6v6M10 14 21 3' }],
    ],
    check: [['path', { d: 'M20 6 9 17l-5-5' }]],
  };
  function icon(name, cls, filled) {
    const box = svg('svg', { viewBox: '0 0 24 24', width: '18', height: '18', fill: filled ? 'currentColor' : 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'ico' + (cls ? ' ' + cls : '') });
    for (const [tag, attrs] of ICONS[name]) box.append(svg(tag, attrs));
    return box;
  }

  // Fallback colours for when the game's rank pictures aren't loaded (chosen to read on white).
  const DIVISIONS = () => ([
    [tr('app.iron', null, 'Iron'), '#6e7681'],
    [tr('app.bronze', null, 'Bronze'), '#a8754a'],
    [tr('app.silver', null, 'Silver'), '#8e9aa8'],
    [tr('app.gold', null, 'Gold'), '#d0a12a'],
    [tr('app.platinum', null, 'Platinum'), '#2a9fa6'],
    [tr('app.diamond', null, 'Diamond'), '#a06be6'],
    [tr('app.ascendant', null, 'Ascendant'), '#1c9e5f'],
    [tr('app.immortal', null, 'Immortal'), '#c8375a'],
  ]);
  function tierInfo(t) {
    if (!t || t < 3) return { name: tr('app.unranked', null, 'Unranked'), color: '#9a93a3' };
    if (t >= 27) return { name: tr('app.radiant', null, 'Radiant'), color: '#e0b032' };
    const d = DIVISIONS()[Math.min(DIVISIONS().length - 1, Math.floor((t - 3) / 3))];
    return { name: `${d[0]} ${((t - 3) % 3) + 1}`, color: d[1] };
  }

  const num = (n) => (n == null ? '–' : Number(n).toLocaleString(loc()));

  function countdown(ms) {
    if (ms <= 0) return tr('app.now', null, 'now');
    const s = Math.floor(ms / 1000);
    const d = Math.floor(s / 86400);
    const hh = String(Math.floor((s % 86400) / 3600)).padStart(2, '0');
    const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return (d ? tr('app.daysShort', { d: d }, '{d}d') + ' ' : '') + `${hh}:${mm}:${ss}`;
  }

  function ago(ts) {
    if (!ts) return '';
    const m = Math.max(0, Math.floor((Date.now() - ts) / 60000));
    if (m < 60) return tr('app.minAgo', { v: m || 1 }, '{v} min ago');
    const hrs = Math.floor(m / 60);
    if (hrs < 24) return tr('app.hAgo', { hrs: hrs }, '{hrs} h ago');
    const days = Math.floor(hrs / 24);
    return days === 1 ? tr('app.yesterday', null, 'yesterday') : tr('app.daysAgo', { days: days }, '{days} days ago');
  }

  function fmtDate(ts) {
    return ts ? new Date(ts).toLocaleDateString(loc(), { year: 'numeric', month: 'short', day: 'numeric' }) : '?';
  }

  function initials(name) {
    const clean = String(name || '?').replace(/[^\p{L}\p{N} ]/gu, '').trim();
    return (clean.slice(0, 2) || '?').toUpperCase();
  }

  const fmt1 = (n) => (n == null ? '–' : (Math.round(n * 100) / 100).toFixed(2));
  const pct = (n) => (n == null ? '–' : `${Math.round(n * 100)}%`);

  // ---------- state ----------
  let snap = null;
  let view = 'live';
  let settings = null; // { tabInOnMatch, closeToTray, dodgeButton, theme, themeResolved, discord, discordStatus }
  const $view = document.getElementById('view');
  const $top = document.getElementById('top');
  const $conn = document.getElementById('conn');
  const $offer = document.getElementById('syncOffer');
  const $nav = document.querySelector('.nav');

  // ---------- tabs: which are on, and each page's files loaded the first time it opens ----------
  // Every tab but Live match can be turned off in Settings → Tabs. A tab that's off is hidden
  // from the sidebar and its script and stylesheet are never loaded (so it can't do any work).
  const TABS = () => ([
    ['games', tr('nav.games', null, 'Career'), tr('app.yourMatchHistoryWith', null, 'Your match history with scoreboards, like the game’s Career page.')],
    ['dodgelog', tr('nav.dodgelog', null, 'Dodge log'), tr('app.dodgesAndQueueDelays', null, 'Dodges and queue delays.')],
    ['accounts', tr('nav.accounts', null, 'Accounts'), tr('app.yourSavedAccountsAnd', null, 'Your saved accounts and their match history.')],
    ['friends', tr('nav.friends', null, 'Friends'), tr('app.whosOnlineAndWhat', null, 'Who’s online and what they’re doing. Reads only while the page is open.')],
    ['store', tr('nav.store', null, 'Store'), tr('app.dailyOffersAndThe', null, 'Daily offers and the Night Market.')],
    ['reaction', tr('nav.reaction', null, 'Reaction test'), tr('app.reactionAndAimTests', null, 'Reaction and aim tests.')],
    ['crosshair', tr('nav.crosshair', null, 'Crosshair'), tr('app.makeACrosshairAnd', null, 'Make a crosshair and copy its code.')],
    ['aimroutines', tr('nav.aimroutines', null, 'Aim routines'), tr('app.aimTrainerPlaylistsPros', null, 'Aim-trainer playlists pros use, with share codes to copy.')],
    ['replays', tr('nav.replays', null, 'Replays'), '2D replays of your matches, with notes.'],
    ['board', tr('nav.board', null, 'Strategy board'), tr('app.drawPlaysOnThe', null, 'Draw plays on the maps.')],
    ['sync', tr('nav.sync', null, 'Settings sync'), tr('app.copyYourGameSettings', null, 'Copy your game settings to another account.')],
    ['autopause', tr('nav.autopause', null, 'Auto-pause'), tr('app.pauseMusicAndVideos', null, 'Pause music and videos when a match loads.')],
    ['pastnames', tr('nav.pastnames', null, 'Past names'), tr('app.pastNamesDesc', null, 'Every Riot ID an account has gone by.')],
  ]);
  const TAB_KEYS = new Set(TABS().map((t) => t[0]));
  const canTabs = () => typeof api.setTabs === 'function';
  const LOCAL_TABS_KEY = 'scoutboard.tabs'; // only used if this version's main process can't save them
  function localTabs() {
    try {
      const t = JSON.parse(localStorage.getItem(LOCAL_TABS_KEY) || '{}');
      return t && typeof t === 'object' ? t : {};
    } catch {
      return {};
    }
  }
  function tabsState() {
    if (settings && settings.tabs && typeof settings.tabs === 'object') return settings.tabs;
    return canTabs() ? {} : localTabs();
  }
  /** Is this tab turned on? Live match (and anything that isn't a tab) always is. */
  function tabOn(key) {
    if (!TAB_KEYS.has(key)) return true;
    return tabsState()[key] !== false;
  }

  // Files each page needs, in load order. matches.js also draws the match history inside
  // Accounts and Friends, so those load it too (it does nothing by itself until asked).
  const PAGE_FILES = {
    games: { js: ['matches.js'], css: [] },
    friends: { js: ['matches.js', 'friends.js'], css: ['friends.css'] },
    accounts: { js: ['matches.js', 'accounts.js'], css: ['accounts.css'] },
    sync: { js: ['syncpage.js'], css: ['syncpage.css'] },
    dodgelog: { js: ['dodgelog.js'], css: ['dodgelog.css'] },
    reaction: { js: ['rush.js', 'reaction.js'], css: ['reaction.css'] },
    crosshair: { js: ['crosshair.js'], css: ['crosshair.css'] },
    aimroutines: { js: ['aimroutines-data.js', 'aimroutines.js'], css: ['aimroutines.css'] },
    board: { js: ['draw.js', 'board.js'], css: ['board.css'] },
    replays: { js: ['draw.js', 'replay.js'], css: ['replay.css'] },
    autopause: { js: ['autopause.js'], css: ['autopause.css'] },
    pastnames: { js: ['pastnames.js'], css: ['pastnames.css'] },
  };
  // Pages whose links lead into another page: that page comes along when it's turned on,
  // so the links (player names, scoreboards, "Open in Strategy board") are there at once.
  const PAGE_LINKS = {
    replays: ['board'],
  };
  const fileLoads = new Map(); // file → Promise (settles when loaded or failed)
  const pageLoads = new Map(); // page → Promise
  const pagesReady = new Set(); // pages whose files have all settled

  function loadFile(file) {
    if (fileLoads.has(file)) return fileLoads.get(file);
    const p = new Promise((resolve) => {
      let el;
      if (file.endsWith('.css')) {
        el = h('link', { rel: 'stylesheet', href: file, 'data-page-file': file });
        document.head.append(el);
      } else {
        el = document.createElement('script');
        el.src = file;
        el.async = false; // run in the order they were added (draw.js before board.js)
        el.dataset.pageFile = file;
        document.body.append(el);
      }
      // A missing or broken file must not stop the window: its page says it didn't load.
      el.addEventListener('load', () => resolve(true), { once: true });
      el.addEventListener('error', () => resolve(false), { once: true });
    });
    fileLoads.set(file, p);
    return p;
  }

  /** Loads a page's script and stylesheet (once), plus the turned-on pages it links to. */
  function ensurePage(name) {
    if (!PAGE_FILES[name]) return Promise.resolve(true);
    if (!tabOn(name)) return Promise.resolve(false);
    if (pageLoads.has(name)) return pageLoads.get(name);
    const own = PAGE_FILES[name];
    const linked = (PAGE_LINKS[name] || []).filter((k) => tabOn(k) && PAGE_FILES[k] && !pageLoads.has(k));
    const files = [];
    for (const k of [name, ...linked]) for (const f of [...PAGE_FILES[k].css, ...PAGE_FILES[k].js]) if (!files.includes(f)) files.push(f);
    const p = Promise.all(files.map(loadFile)).then(() => {
      for (const k of [name, ...linked]) pagesReady.add(k);
      return true;
    });
    pageLoads.set(name, p);
    for (const k of linked) pageLoads.set(k, p);
    return p;
  }
  const pageReady = (name) => !PAGE_FILES[name] || pagesReady.has(name);

  /** Shows or hides the sidebar items to match Settings → Tabs, and leaves a page that was turned off. */
  function applyTabs() {
    document.querySelectorAll('.nav-item[data-view]').forEach((b) => {
      const on = tabOn(b.dataset.view);
      if (b.hidden === on) b.hidden = !on;
    });
    // a group whose tabs are all off loses its label too
    document.querySelectorAll('.nav-group').forEach((g) => {
      const any = [...g.querySelectorAll('.nav-item[data-view]')].some((b) => !b.hidden);
      if (g.hidden === any) g.hidden = !any;
    });
    if ($nav) $nav.style.visibility = '';
    if (!tabOn(view)) {
      if (snap) go('live');
      else view = 'live';
    }
    // A loaded page that was turned off stops whatever it was doing (optional stop()).
    for (const key of TAB_KEYS) {
      if (tabOn(key) || !pagesReady.has(key) || !OWN_PAGES()[key]) continue;
      try {
        const mod = pageModule(key);
        if (mod && typeof mod.stop === 'function') mod.stop();
      } catch {
        /* a page failing to stop must not break the others */
      }
    }
    try {
      window.dispatchEvent(new CustomEvent('scout:tabs', { detail: { tabs: Object.fromEntries([...TAB_KEYS].map((k) => [k, tabOn(k)])) } }));
    } catch {
      /* listeners are a nicety */
    }
  }
  // The sidebar waits for the saved tab choices so turned-off tabs never flash in (at most a moment).
  if ($nav) $nav.style.visibility = 'hidden';
  setTimeout(() => {
    if ($nav && $nav.style.visibility === 'hidden') $nav.style.visibility = '';
  }, 1500);

  // ---------- rank pictures ----------
  function tierData(tier) {
    const all = snap && snap.tiers;
    return (all && all[tier]) || null;
  }
  /** The game's own pictures for a tier, sharpest first. Empty when they aren't loaded. */
  function tierSources(tier) {
    const t = tierData(tier);
    if (!t) return [];
    return [t.large, t.icon].filter((src, i, all) => typeof src === 'string' && src && all.indexOf(src) === i);
  }
  /** URL of the game's own picture for a tier (the large one when there is one), or null. */
  function tierIcon(tier) {
    return tierSources(tier)[0] || null;
  }

  // A drawn emblem in the rank's colour, used until the game's pictures load.
  function rankEmblem(tier) {
    const t = tierInfo(tier);
    const data = tierData(tier);
    const color = (data && data.color) || t.color;
    const box = svg('svg', { viewBox: '0 0 24 24', class: 'rank-emblem', 'aria-hidden': 'true' });
    if (!tier || tier < 3) {
      box.append(svg('path', { d: 'M12 3 20 9.5 12 21 4 9.5Z', fill: 'none', stroke: color, 'stroke-width': '1.8', 'stroke-linejoin': 'round' }));
      return box;
    }
    if (tier >= 27) {
      box.append(svg('path', { d: 'M12 1.8l3.1 6.3 6.9 1-5 4.9 1.2 6.9L12 17.6l-6.2 3.3L7 14l-5-4.9 6.9-1z', fill: color }));
      box.append(svg('path', { d: 'M12 1.8l3.1 6.3L12 12 8.9 8.1z', fill: '#ffffff', 'fill-opacity': '0.45' }));
      return box;
    }
    box.append(svg('path', { d: 'M12 1.5 21.5 9 12 22.5 2.5 9Z', fill: color }));
    box.append(svg('path', { d: 'M12 1.5 21.5 9 12 11 2.5 9Z', fill: '#ffffff', 'fill-opacity': '0.38' }));
    const division = ((tier - 3) % 3) + 1;
    for (let i = 0; i < division; i++) {
      box.append(svg('rect', { x: String(12 - (division * 3.4) / 2 + i * 3.4 + 0.6), y: '13.4', width: '2.2', height: '3.6', rx: '0.6', fill: '#ffffff' }));
    }
    return box;
  }

  function rankPill(rank) {
    if (!rank) return h('span', { class: 'rank rank-none', text: '–' });
    const t = tierInfo(rank.tier);
    const data = tierData(rank.tier);
    const pill = h('span', { class: 'rank', title: t.name, vars: { '--rank': (data && data.color) || t.color } });
    const sources = tierSources(rank.tier);
    if (sources.length) {
      const img = h('img', { class: 'rank-icon', src: sources[0], alt: '', loading: 'lazy', decoding: 'async' });
      let at = 0;
      // The drawn emblem only steps in when none of the game's pictures load.
      img.addEventListener('error', () => {
        at++;
        if (at < sources.length) img.src = sources[at];
        else img.replaceWith(rankEmblem(rank.tier));
      });
      pill.append(img);
    } else {
      pill.append(rankEmblem(rank.tier));
    }
    pill.append(h('span', { class: 'rank-name', text: t.name }));
    return pill;
  }

  function agentChip(agent, fallbackName) {
    const chip = h('span', { class: 'agent' + (agent ? '' : ' agent-empty'), title: agent ? agent.name : tr('app.noAgentYet', null, 'No agent yet') });
    chip.append(h('span', { class: 'agent-initials', text: agent ? initials(agent.name) : initials(fallbackName) }));
    if (agent && agent.icon) {
      const img = h('img', { src: agent.icon, alt: '', loading: 'lazy', decoding: 'async' });
      img.addEventListener('error', () => img.remove());
      chip.append(img);
    }
    return chip;
  }

  // A small picture of a map (valorant-api.com's list-view art) for match rows. Fixed size, so rows
  // don't grow; loaded lazily; the map's initials on a tinted tile show until it loads, or if it can't.
  const MAP_IDS = {
    Ascent: '7eaecc1b-4337-bbf6-6ab9-04b8f06b3319', Split: 'd960549e-485c-e861-8d71-aa9d1aed12a2', Fracture: 'b529448b-4d60-346e-e89e-00a4c527a405',
    Bind: '2c9d57ec-4431-9c5e-2939-8f9ef6dd5cba', Breeze: '2fb9a4fd-47b8-4e7d-a969-74b4046ebd53', Abyss: '224b0a95-48b9-f703-1bd8-67aca101a61f',
    Lotus: '2fe4ed3a-450a-948b-6d6b-e89a78e680a9', Sunset: '92584fbe-486a-b1b2-9faa-39b0f486b498', Pearl: 'fd267378-4d1d-484f-ff52-77821ed10dc2',
    Summit: '756da597-416b-c0f2-f47b-afbdf28670bc', Icebox: 'e2ad5c54-4114-a870-9641-8ea21279579a', Corrode: '1c18ab1f-420d-0d8b-71d0-77ad3c439115',
    Haven: '2bee0dc9-4ffe-519b-1cbd-7fbe763a6047',
  };
  function mapThumb(name) {
    const label = typeof name === 'string' && name.trim() ? name.trim() : '';
    const tile = h('span', { class: 'map-thumb', 'aria-hidden': 'true' }, h('span', { class: 'map-thumb-initials', text: label ? label.slice(0, 2).toUpperCase() : '?' }));
    const id = MAP_IDS[label];
    if (id) {
      const img = h('img', { src: `https://media.valorant-api.com/maps/${id}/listviewicon.png`, alt: '', loading: 'lazy', decoding: 'async' });
      img.addEventListener('error', () => img.remove());
      img.addEventListener('load', () => tile.classList.add('map-thumb-loaded'));
      tile.append(img);
    }
    return tile;
  }

  // Shared with the other window scripts (matches.js, search.js). go and render are
  // function declarations further down, so they already exist here.
  // statsCard(player) is the expanded player card from Live match (Friends reuses it);
  // idIcons(player) is the copy + tracker pair that goes right of a visible name (null for a
  // hidden one); rrText(rank) is "187 RR", or "#312 · 187 RR" for a ranked Immortal+ player;
  // tabOn(key) says whether a tab is on in Settings → Tabs;
  // view() is the page on screen now, and a 'scout:view' event on window says when it changes
  // ('scout:tabs' when a tab is turned on or off).
  // The one-time note after the first close to the tray (no Windows notification).
  if (typeof api.onTrayNote === 'function') {
    api.onTrayNote(() => {
      const note = h('div', { class: 'tray-note', role: 'status' }, h('span', { text: tr('tray.note', null, 'Entry is still running in the tray.') }), h('span', { class: 'muted', text: tr('app.quitFromTheTray', null, ' Quit from the tray icon’s menu, or turn off Close to tray in Settings.') }), h('button', { class: 'btn btn-quiet', type: 'button', text: 'OK', onclick: () => note.remove() }));
      document.body.append(note);
      setTimeout(() => note.remove(), 12000);
    });
  }

  window.ScoutUI = { h, icon, rankPill, tierIcon, agentChip, mapThumb, tierInfo, ago, fmtDate, num, countdown, go, render, statsCard, formPips, idIcons, rrText, leaderboardPos, tabOn, openSettings: (section) => openSettings(section), snap: () => snap, view: () => view };
  // A new language: the sidebar is re-labelled by i18n.js; the top bar and page are drawn again.
  // Pages built by their own scripts drop their old elements on the same event, so draw a tick later.
  window.addEventListener('scout:lang', () => {
    setTimeout(() => {
      try {
        if (snap) render();
      } catch {
        /* the next snapshot draws it */
      }
    }, 0);
  });

  // Make a non-button element act like a button: focusable, Enter/Space work.
  // Table rows keep their row role, like the live match rows do.
  function clickable(props, action) {
    return Object.assign(props, {
      role: props.role || 'button',
      tabindex: '0',
      onclick: action,
      onkeydown: (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          action();
        }
      },
    });
  }

  // Opening a scoreboard or a profile from here loads that page first (if its tab is on).
  const canOpenMatch = () => tabOn('games');
  // A game from a Live match player's recent games opens on the Career page with the same
  // scoreboard as your own games, seen from that player's side (recent: the match IDs shown
  // for them, so the main process knows whose games these are); Back returns to Live match.
  const openMatch = (id, recent) => {
    if (!id || !canOpenMatch()) return;
    ensurePage('games').then(() => {
      if (!window.ScoutMatches || typeof window.ScoutMatches.open !== 'function') return;
      const from =
        typeof api.liveMatch === 'function'
          ? { fetch: (mid) => api.liveMatch(mid, recent), back: () => go('live'), backLabel: (document.documentElement.dir === 'rtl' ? '→ ' : '← ') + tr('nav.live', null, 'Live match') }
          : null;
      window.ScoutMatches.open(id, from);
    });
  };

  const GROUP_COLORS = ['#12a150', '#3b82f6', '#e83e8c', '#d97706', '#8b5cf6', '#ea580c'];

  function groupBadge(g) {
    if (!g) return null;
    const others = g.size - 1;
    const label = g.mine ? tr('app.yourParty', null, 'Your party') : tr('app.groupN', { n: String.fromCharCode(64 + g.n) }, 'Group {n}');
    const title = g.mine ? tr('app.queuedTogetherWithYou', { size: g.size }, 'Queued together with you ({size} in the party)') : others === 1 ? tr('app.queuedWithOne', null, 'Queued together with 1 other player in this match') : tr('app.queuedWithOthers', { n: others }, 'Queued together with {n} other players in this match');
    return h('span', { class: 'badge badge-group', title, vars: { '--group': GROUP_COLORS[g.n % GROUP_COLORS.length] } }, h('span', { class: 'group-dot' }), `${label} · ${g.size}`);
  }

  const FORM_GAMES = 10;
  // Last 10 ranked games as W / L boxes, NEWEST ON THE LEFT (like Tracker), then the RR they
  // added up to. The data comes oldest first. Hovering a box shows that game's RR.
  function formPips(all) {
    const form = (Array.isArray(all) ? all.slice(-FORM_GAMES) : []).filter((v) => Number.isFinite(v));
    if (!form.length) return h('span', { class: 'muted', text: '–' });
    const shown = form.slice().reverse(); // newest first
    const words = shown.map((v) => (v > 0 ? '+' + v : v < 0 ? '−' + Math.abs(v) : '0')).join(', ');
    const net = form.reduce((a, b) => a + b, 0);
    const wins = form.filter((v) => v > 0).length;
    const losses = form.filter((v) => v < 0).length;
    const W = tr('app.winLetter', null, 'W');
    const L = tr('app.lossLetter', null, 'L');
    const rr = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + ' RR';
    return h(
      'span',
      {
        class: 'form',
        role: 'img',
        title: tr('app.formTitleNewest', { w: wins, l: losses, net: rr(net), words }, '{w} wins, {l} losses, {net} in total. Newest on the left: {words}'),
        'aria-label': tr('app.lastRankedGames', { length: form.length, words: words }, 'Last {length} ranked games: {words}'),
      },
      h(
        'span',
        { class: 'form-games' },
        shown.map((v, i) =>
          h('span', {
            class: 'fgame ' + (v > 0 ? 'fgame-win' : v < 0 ? 'fgame-loss' : 'fgame-flat') + (i === 0 ? ' fgame-newest' : ''),
            title: (i === 0 ? tr('app.newestGame', null, 'Newest game') + ': ' : '') + rr(v),
            text: v > 0 ? W : v < 0 ? L : '–',
          })
        )
      ),
      h('span', { class: 'form-net ' + (net > 0 ? 'up' : net < 0 ? 'down' : ''), text: (net > 0 ? '+' : net < 0 ? '−' : '') + Math.abs(net) })
    );
  }

  // ---------- copy and tracker icons, right of a visible name ----------
  /** 'Name#TAG' of a player whose name is showing, or null (hidden names never get one). */
  function riotIdOf(p) {
    if (!p || p.hidden) return null;
    const name = typeof p.name === 'string' ? p.name.trim() : '';
    const tag = typeof p.tag === 'string' ? p.tag.trim().replace(/^#/, '') : '';
    return name && tag ? `${name}#${tag}` : null;
  }
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* try the older way below */
    }
    try {
      const ta = h('textarea', { 'aria-hidden': 'true', tabindex: '-1' });
      ta.value = text;
      Object.assign(ta.style, { position: 'fixed', top: '0', left: '0', opacity: '0' });
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
  const saidYes = (r) => r === true || !!(r && typeof r === 'object' && r.ok === true);
  /**
   * Two tiny buttons for a player whose name is visible: copy "Name#TAG", and open their
   * tracker.gg profile in the browser. Returns null for hidden names and for players without
   * a tag, so nothing about a hidden player can be copied or looked up.
   * `p` needs { name, tag }, and may carry { ref, hidden }.
   */
  function idIcons(p) {
    const id = riotIdOf(p);
    if (!id) return null;
    const ref = typeof p.ref === 'string' && p.ref ? p.ref : null;
    const flash = (btn, ok, glyph, title) => {
      btn.classList.add(ok ? 'id-icon-done' : 'id-icon-failed');
      btn.replaceChildren(icon(ok ? 'check' : 'close'));
      setTimeout(() => {
        btn.classList.remove('id-icon-done', 'id-icon-failed');
        btn.replaceChildren(icon(glyph));
        btn.title = title;
      }, 1400);
    };
    const quiet = (fn) => (e) => {
      // inside a row that opens on click: these buttons act alone
      e.stopPropagation();
      if (e.type === 'click') {
        e.preventDefault();
        fn(e.currentTarget);
      }
    };
    const copyTitle = tr('app.copy', { id: id }, 'Copy {id}');
    const linkTitle = tr('app.openOnTrackerGg', { id: id }, 'Open {id} on tracker.gg (in your browser)');
    const copy = h('button', { class: 'id-icon id-copy', type: 'button', title: copyTitle, 'aria-label': copyTitle }, icon('copy'));
    const link = h('button', { class: 'id-icon id-link', type: 'button', title: linkTitle, 'aria-label': linkTitle }, icon('link'));
    const doCopy = async (btn) => {
      let ok = false;
      // the main process copies when it knows the player; the name is on screen either way
      if (ref && typeof api.copyRiotId === 'function') {
        try {
          ok = saidYes(await api.copyRiotId(ref));
        } catch {
          ok = false;
        }
      }
      if (!ok) ok = await copyText(id);
      btn.title = ok ? tr('ac.copied', null, 'Copied') : tr('app.couldntCopy', null, 'Couldn’t copy');
      flash(btn, ok, 'copy', copyTitle);
    };
    const doOpen = async (btn) => {
      let ok = false;
      if (typeof api.openTracker === 'function') {
        // the main process builds the tracker.gg address itself, from the ref or the Riot ID
        for (const arg of ref && typeof api.copyRiotId === 'function' ? [ref, id] : [id]) {
          try {
            ok = saidYes(await api.openTracker(arg));
          } catch {
            ok = false;
          }
          if (ok) break;
        }
      }
      if (!ok) {
        btn.title = tr('app.couldntOpenTrackerGg', null, 'Couldn’t open tracker.gg');
        flash(btn, false, 'link', linkTitle);
      }
    };
    for (const [btn, fn] of [[copy, doCopy], [link, doOpen]]) {
      btn.addEventListener('click', quiet(fn));
      btn.addEventListener('keydown', quiet(fn)); // Enter/Space stay with the button, not the row
    }
    return h('span', { class: 'id-icons' }, copy, link);
  }

  // ---------- Immortal and above: leaderboard position ----------
  const IMMORTAL = 24; // tier of Immortal 1
  /** A ranked Immortal+ player's place on the leaderboard (a whole number), or null. */
  function leaderboardPos(rank) {
    if (!rank || !(rank.tier >= IMMORTAL)) return null;
    for (const v of [rank.leaderboard, rank.leaderboardRank, rank.leaderboardPosition, rank.position]) {
      const n = v && typeof v === 'object' ? Number(v.rank != null ? v.rank : v.position) : Number(v);
      if (Number.isInteger(n) && n > 0) return n;
    }
    return null;
  }
  /** "187 RR", or "#312 · 187 RR" for an Immortal+ player whose leaderboard place is known. */
  function rrText(rank) {
    if (!rank || !(rank.tier >= 3)) return '';
    const pos = leaderboardPos(rank);
    return (pos ? `#${num(pos)} · ` : '') + tr('ac.rr', { rr: rank.rr }, '{rr} RR');
  }
  /** The rating beside a rank picture in a table: the number, with the leaderboard place when known. */
  function rrCell(rank) {
    if (!rank || !(rank.tier >= 3)) return null;
    const pos = leaderboardPos(rank);
    if (!pos) return h('span', { class: 'rr muted', text: `${rank.rr}` });
    return h('span', { class: 'rr-lb muted', title: tr('app.numberOnTheLeaderboard', { pos: num(pos), rr: rank.rr }, 'Number {pos} on the leaderboard, {rr} RR') }, h('span', { class: 'lb-pos', text: `#${num(pos)}` }), tr('app.rr', { rr: rank.rr }, ' · {rr} RR'));
  }

  // ---------- live match ----------
  const expanded = new Set();
  let expandedFor = null;

  // Stats come from each player's last games of the match's own mode (1.2.1). Round modes show
  // K/D, ADR and ACS; modes without rounds (Deathmatch, Team Deathmatch, Escalation...) show
  // K/D, headshot % and kills per game instead.
  const ROUND_FIELDS = ['kd', 'acs', 'adr', 'hs', 'win'];
  let liveStatsMode = { queue: 'competitive', get label() { return tr('app.competitive', null, 'Competitive'); }, fields: ROUND_FIELDS, games: 10 };
  const hasField = (f, mode) => ((mode && mode.fields) || ROUND_FIELDS).includes(f);
  /** The three stat columns of a Live match table for this mode: [label, title, pick(stats)]. */
  function statColumns(mode) {
    const of = tr('app.lastGames', { v: mode.games || 10, label: mode.label }, 'last {v} {label} games');
    const kd = ['K/D', tr('app.killsPerDeath', { of: of }, 'Kills per death, {of}'), (st) => h('span', { class: st.kd >= 1 ? 'kd-up' : 'kd-down', text: fmt1(st.kd) })];
    if (hasField('acs', mode)) {
      return [kd, ['ADR', tr('app.averageDamagePerRound', { of: of }, 'Average damage per round, {of}'), (st) => h('span', { text: String(Math.round(st.adr)) })], ['ACS', tr('app.averageCombatScore', { of: of }, 'Average combat score, {of}'), (st) => h('span', { text: String(Math.round(st.acs)) })]];
    }
    const out = [kd];
    if (hasField('hs', mode)) out.push(['HS%', tr('app.headshot', { of: of }, 'Headshot %, {of}'), (st) => h('span', { text: pct(st.hs) })]);
    out.push([tr('app.kills', null, 'Kills'), tr('app.killsPerGame', { of: of }, 'Kills per game, {of}'), (st) => h('span', { text: st.kpg == null ? '–' : String(Math.round(st.kpg)) })]);
    while (out.length < 3) out.push(['', '', () => h('span', { class: 'muted', text: '' })]);
    return out;
  }

  function statCell(p, pick) {
    const st = p.stats;
    if (!st || st.status === 'queued' || st.status === 'loading') return h('span', { class: 'muted loading-dots', title: tr('app.loadingRecentGames', null, 'Loading recent games'), text: '···' });
    if (st.status !== 'ready' || !st.games) return h('span', { class: 'muted', title: st.status === 'failed' ? tr('app.couldNotLoadRecent', null, 'Could not load recent games') : tr('app.noRecentGames', { v: st.mode || liveStatsMode.label }, 'No recent {v} games'), text: '–' });
    return pick(st);
  }

  function statsCard(p) {
    const st = p.stats;
    if (!st || st.status !== 'ready') {
      return h('div', { class: 'pcard' }, h('p', { class: 'muted', text: st && st.status === 'failed' ? tr('app.couldNotLoadThis', null, 'Could not load this player’s recent games.') : tr('app.loadingRecentGames2', null, 'Loading recent games…') }));
    }
    const mode = st.fields ? { label: kn(st.mode) || liveStatsMode.label, fields: st.fields } : liveStatsMode;
    if (!st.games) return h('div', { class: 'pcard' }, h('p', { class: 'muted', text: tr('app.noRecentGames2', { label: mode.label }, 'No recent {label} games.') }));
    const tile = (label, value, sub) => h('div', { class: 'ptile' }, h('span', { class: 'stat-label', text: label }), h('strong', { text: value }), sub ? h('span', { class: 'muted ptile-sub', text: sub }) : null);
    const r = p.rank;
    return h(
      'div',
      { class: 'pcard' },
      h(
        'div',
        { class: 'pcard-head' },
        h('span', { class: 'muted', text: st.games === 1 ? tr('app.modeLastOne', { mode: mode.label }, '{mode} · last 1 game') : tr('app.modeLastN', { mode: mode.label, n: st.games }, '{mode} · last {n} games') })
      ),
      h(
        'div',
        { class: 'ptiles' },
        tile('K/D', fmt1(st.kd)),
        hasField('acs', mode) ? tile('ACS', Math.round(st.acs)) : null,
        hasField('adr', mode) ? tile('ADR', Math.round(st.adr)) : null,
        hasField('kpg', mode) ? tile(tr('app.killsPerGame2', null, 'Kills per game'), st.kpg == null ? '–' : Math.round(st.kpg)) : null,
        hasField('hs', mode) ? tile(tr('app.headshot2', null, 'Headshot %'), pct(st.hs)) : null,
        hasField('win', mode) ? tile(tr('app.won', null, 'Won'), tr('app.of', { wins: st.wins, games: st.games }, '{wins} of {games}'), r && r.games ? tr('app.rankedThisActGames', { v: Math.round((r.wins / r.games) * 100), games: r.games }, '{v}% ranked this act · {games} games') : null) : null
      ),
      h(
        'div',
        { class: 'pgames' },
        (st.recent || []).map((g) => {
          const rounds = hasField('acs', mode);
          const kids = [
            hasField('win', mode) ? h('span', { class: 'pg-res ' + (g.won ? 'up' : 'down'), text: g.won ? tr('app.win', null, 'Win') : tr('app.loss', null, 'Loss') }) : h('span', { class: 'pg-res muted', text: '·' }),
            h('span', { class: 'pg-text', text: g.map }),
            h('span', { class: 'pg-text muted', text: g.agent }),
            h('span', { class: 'cell-num' }, h('span', { class: g.kd >= 1 ? 'kd-up' : 'kd-down', text: fmt1(g.kd) }), h('span', { class: 'muted', text: ' K/D' })),
            h('span', { class: 'cell-num muted', text: rounds ? tr('app.adr', { adr: Math.round(g.adr) }, '{adr} ADR') : tr('app.kills2', { v: g.kills == null ? '–' : g.kills }, '{v} kills') }),
            h('span', { class: 'cell-num muted', text: rounds ? tr('app.acs', { acs: Math.round(g.acs) }, '{acs} ACS') : '' }),
            h('span', { class: 'cell-num muted', text: ago(g.at) }),
          ];
          if (!g.id || !canOpenMatch()) return h('div', { class: 'pgame' }, kids);
          return h(
            'button',
            {
              class: 'pgame pgame-click',
              type: 'button',
              title: tr('app.openTheScoreboard', { map: g.map }, 'Open the {map} scoreboard'),
              onclick: (e) => {
                e.stopPropagation();
                openMatch(g.id, (st.recent || []).map((x) => x && x.id).filter(Boolean));
              },
            },
            kids
          );
        })
      )
    );
  }

  function playerName(p) {
    const cls = 'pname' + (p.hidden ? ' pname-hidden' : '');
    // a hidden player in agent select is "Player 3" from the main process: shown in the chosen language
    const n = p.hidden && /^Player (\d+)$/.exec(String(p.name || ''));
    return h('span', { class: cls, text: n ? tr('app.playerN', { n: n[1] }, 'Player {n}') : p.name });
  }

  /** A player's rank with the leaderboard place, wherever the snapshot carries it. */
  function leaderRank(p) {
    if (!p || !p.rank) return null;
    return p.rank.leaderboard == null && p.leaderboard != null ? Object.assign({}, p.rank, { leaderboard: p.leaderboard }) : p.rank;
  }

  function playerRow(p, showState, rowKey) {
    const badges = [];
    if (p.isSelf) badges.push(h('span', { class: 'badge badge-you', text: tr('app.you', null, 'You') }));
    if (p.hidden) badges.push(h('span', { class: 'badge badge-hidden', title: tr('app.thisPlayerHidesTheir', null, 'This player hides their name, so it stays hidden here too'), text: tr('app.nameHidden', null, 'Name hidden') }));
    const stateText = p.state === 'locked' ? tr('app.lockedIn', null, 'Locked in') : p.state === 'selected' ? tr('app.picking', null, 'Picking') : tr('app.notPicked', null, 'Not picked');
    const agentName = !p.agent ? tr('app.noAgentYet', null, 'No agent yet') : p.agent.name !== p.name || showState ? p.agent.name : null;
    const sub = [];
    if (agentName) sub.push(h('span', { text: agentName }));
    if (showState && p.agent) sub.push(h('span', { class: 'state state-' + (p.state || 'none'), text: stateText }));
    // Immortal and above: leaderboard place and rating, on the line under the name (the rank column is narrow)
    if (leaderboardPos(leaderRank(p))) sub.push(rrCell(leaderRank(p)));
    if (p.group) sub.push(groupBadge(p.group));
    else if (p.inParty) sub.push(h('span', { class: 'badge', text: tr('app.yourParty', null, 'Your party') }));
    const ranked = p.rank && p.rank.tier >= 3;
    const open = expanded.has(rowKey);
    const toggle = () => {
      if (expanded.has(rowKey)) expanded.delete(rowKey);
      else expanded.add(rowKey);
      render();
    };
    const row = h(
      'div',
      {
        class: 'row row-click' + (p.isSelf ? ' row-self' : '') + (open ? ' row-open' : ''),
        role: 'row',
        tabindex: '0',
        'aria-expanded': open ? 'true' : 'false',
        title: open ? tr('app.hideStats', null, 'Hide stats') : tr('app.showRecentStats', null, 'Show recent stats'),
        onclick: toggle,
        onkeydown: (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggle();
          }
        },
      },
      h('div', { class: 'cell cell-agent' }, agentChip(p.agent, p.name)),
      h(
        'div',
        { class: 'cell cell-name' },
        h('div', { class: 'pline' }, playerName(p), p.tag ? h('span', { class: 'ptag', text: '#' + p.tag }) : null, idIcons(p), badges),
        sub.length ? h('div', { class: 'psub' }, sub) : null
      ),
      h('div', { class: 'cell cell-num', text: p.level == null ? '–' : p.level }),
      h('div', { class: 'cell' }, rankPill(p.rank), ranked ? h('span', { class: 'rr muted', text: `${p.rank.rr}` }) : null),
      h('div', { class: 'cell cell-peak' }, p.rank && p.rank.peak >= 3 ? rankPill({ tier: p.rank.peak }) : h('span', { class: 'muted', text: '–' })),
      statColumns(liveStatsMode).map(([, , pick]) => h('div', { class: 'cell cell-num' }, statCell(p, pick))),
      h('div', { class: 'cell' }, formPips(p.form))
    );
    return open ? [row, statsCard(p)] : [row];
  }

  function teamTable(team, showState) {
    return h(
      'div',
      { class: 'team team-' + team.key + (team.players.length > 10 ? ' team-dense' : '') },
      h(
        'div',
        { class: 'team-head' },
        h('h3', { text: kn(team.title) }),
        h('span', { class: 'muted team-hint', text: tr('app.playersStatsLastClick', { length: team.players.length, label: liveStatsMode.label, v: liveStatsMode.games || 10 }, '{length} players · stats: {label} · last {v} · click a player for more') })
      ),
      h(
        'div',
        { class: 'table', role: 'table' },
        h(
          'div',
          { class: 'row row-head', role: 'row' },
          h('div', { class: 'cell' }),
          h('div', { class: 'cell', text: tr('app.player', null, 'Player') }),
          h('div', { class: 'cell cell-num', title: tr('top.levelTitle', null, 'Account level'), text: tr('app.lvl', null, 'Lvl') }),
          h('div', { class: 'cell', text: tr('app.rankRr', null, 'Rank · RR') }),
          h('div', { class: 'cell', title: tr('app.highestRankReachedIn', null, 'Highest rank reached in any act'), text: tr('app.peak', null, 'Peak') }),
          statColumns(liveStatsMode).map(([label, title]) => h('div', { class: 'cell cell-num', title, text: label })),
          h('div', { class: 'cell', title: tr('app.ratingGainedOrLostNewest', { FORM_GAMES: FORM_GAMES }, 'Rating gained or lost in the last {FORM_GAMES} ranked games, newest first'), text: liveStatsMode.queue === 'competitive' ? tr('app.last', { FORM_GAMES: FORM_GAMES }, 'Last {FORM_GAMES}') : tr('app.rankedLast', { FORM_GAMES: FORM_GAMES }, 'Ranked · last {FORM_GAMES}') })
        ),
        team.players.map((p, i) => playerRow(p, showState, `${team.key}-${i}`))
      )
    );
  }

  function emptyState(title, body, action) {
    return h('div', { class: 'empty' }, h('div', { class: 'empty-mark', 'aria-hidden': 'true' }), h('h2', { text: title }), h('p', { text: body }), action || null);
  }

  /** The page shown when the game can't be read. `action` (optional) goes under the text. */
  function notConnected(action) {
    const fix = connActions(action);
    if (snap.status === 'no-game' && snap.reason === 'no-tokens') {
      return emptyState(tr('conn.noTokensTitle', null, 'VALORANT is open, but Entry can’t sign in'), tr('conn.noTokensBody', null, 'Entry found the game, but the Riot Client didn’t hand over your sign-in. Press Reconnect. If that doesn’t help, close VALORANT and the Riot Client and open them again.'), fix);
    }
    if (snap.status === 'no-game' && snap.reason === 'no-region') {
      return emptyState(tr('conn.noRegionTitle', null, 'Your region is unknown'), tr('conn.noRegionBody', null, 'Entry found the game, but couldn’t work out which region you play in. Wait until the game reaches the main menu, then press Reconnect.'), fix);
    }
    if (snap.status === 'no-game') {
      return emptyState(tr('page.waitingTitle', null, 'Waiting for VALORANT'), tr('app.theRiotClientIs', null, 'The Riot Client is open. Start VALORANT and sign in, and this page fills in by itself. Once Entry has seen the game run once, opening just the Riot Client is enough for everything except Live match.'), fix);
    }
    if (snap.status === 'error') {
      return emptyState(tr('page.wrongTitle', null, 'Something went wrong'), kn(snap.message) || tr('app.entryCouldNotRead', null, 'Entry could not read your game client. It will keep trying.'), fix);
    }
    return emptyState(
      tr('app.valorantIsNotRunning', null, 'VALORANT is not running'),
      tr('app.openValorantOnThis', null, 'Open VALORANT on this PC. Entry connects on its own. Once Entry has seen the game run once, opening just the Riot Client is enough for everything except Live match.'),
      fix
    );
  }

  // ---------- connection problems (1.3.4) ----------
  /** Seconds left until `at` (ms since 1970), at least 1. */
  const secsTo = (at) => Math.max(1, Math.ceil((at - Date.now()) / 1000));

  /** A page error ({ code, status, riotCode, retryAt, message }) in plain words. */
  function errorReason(err) {
    if (!err) return '';
    const st = Number(err.status) || 0;
    if (err.code === 'RATE_LIMITED') {
      return err.retryAt && err.retryAt > Date.now() ? tr('conn.rateIn', { s: secsTo(err.retryAt) }, 'Riot is limiting requests. Retrying in {s}s.') : tr('conn.rate', null, 'Riot is limiting requests. Entry waits and tries again by itself.');
    }
    if (err.code === 'AUTH' || st === 401 || st === 403) return tr('conn.auth', null, 'Riot refused Entry’s sign-in, even after reading it again. Press Reconnect. If that doesn’t help, restart the Riot Client.');
    if (err.code === 'NETWORK') return tr('conn.network', null, 'Entry couldn’t reach Riot’s servers. Check your internet connection; Entry keeps trying.');
    if (st >= 500) return tr('conn.server', null, 'Riot’s servers had a problem. Entry tries again by itself.');
    if (st === 400) return tr('conn.badRequest', null, 'Riot turned the request down. Press Reconnect to read the game’s version and your sign-in again.');
    if (err.code === 'NO_GAME' || err.code === 'NO_CLIENT') return tr('conn.lost', null, 'Entry lost the connection to the game. Press Reconnect.');
    return kn(err.message) || tr('conn.unknown', null, 'Something went wrong while reading from Riot.');
  }

  /** "AUTH · 403 · BAD_CLAIMS": the technical part, for bug reports. */
  const errorCodeLine = (err) => [err.code, err.status, err.riotCode].filter(Boolean).join(' · ');

  /** The Reconnect button: reads the lockfile, sign-in, region and version again. */
  function reconnectButton(after) {
    const btn = h('button', { class: 'btn', type: 'button', 'data-focus': 'reconnect', text: tr('conn.reconnect', null, 'Reconnect') });
    btn.onclick = async () => {
      if (typeof api.reconnect !== 'function') return;
      btn.disabled = true;
      btn.textContent = tr('conn.reconnecting', null, 'Reconnecting…');
      let d = null;
      try {
        d = await api.reconnect();
      } catch {
        d = null;
      }
      try {
        const next = await api.getSnapshot();
        if (next) snap = next;
      } catch {
        /* the next push redraws */
      }
      if (typeof after === 'function') after(d);
      else render();
    };
    return btn;
  }

  /** Reconnect and Troubleshooting buttons, plus the page's own action if any. */
  function connActions(action) {
    return h(
      'div',
      { class: 'conn-actions' },
      action || null,
      typeof api.reconnect === 'function' ? reconnectButton() : null,
      h('button', { class: 'btn btn-quiet', type: 'button', text: tr('diag.title', null, 'Troubleshooting'), onclick: () => openSettings('troubleshooting') })
    );
  }

  const AREA_TITLES = () => ({
    live: tr('conn.liveFailed', null, 'Live match couldn’t load'),
    career: tr('conn.careerFailed', null, 'Career couldn’t load'),
    store: tr('conn.storeFailed', null, 'Store couldn’t load'),
  });

  /** The error state for a page with nothing to show: why, and Reconnect. null when there is no error. */
  function pageError(area) {
    const err = snap.errors && snap.errors[area];
    if (!err) return null;
    return h(
      'div',
      { class: 'empty conn-error', role: 'alert' },
      h('div', { class: 'empty-mark', 'aria-hidden': 'true' }),
      h('h2', { text: AREA_TITLES()[area] }),
      h('p', { class: 'conn-reason', 'data-retry-at': err.code === 'RATE_LIMITED' && err.retryAt ? String(err.retryAt) : null, text: errorReason(err) }),
      h('p', { class: 'muted conn-code', text: errorCodeLine(err) }),
      connActions()
    );
  }

  /** A slim warning above a page that still shows older data. */
  function errorBanner(area) {
    const err = snap.errors && snap.errors[area];
    if (!err) return null;
    return h(
      'div',
      { class: 'conn-banner', role: 'status' },
      h('span', { 'data-retry-at': err.code === 'RATE_LIMITED' && err.retryAt ? String(err.retryAt) : null, text: errorReason(err) }),
      typeof api.reconnect === 'function' ? reconnectButton() : null
    );
  }

  // Rate-limit countdowns tick down without waiting for the next snapshot.
  setInterval(() => {
    for (const el of document.querySelectorAll('[data-retry-at]')) {
      const at = Number(el.getAttribute('data-retry-at'));
      if (!at) continue;
      el.textContent = at > Date.now() ? tr('conn.rateIn', { s: secsTo(at) }, 'Riot is limiting requests. Retrying in {s}s.') : tr('conn.retrying', null, 'Trying again…');
    }
  }, 1000);
  window.EntryConn = { errorReason, errorCodeLine, reconnectButton };

  // ---------- dodge (hold to leave agent select) ----------
  // One button, kept across redraws so a hold in progress is never interrupted.
  const DODGE_HOLD_MS = 2000;
  let dodgeEl = null;
  let dodgeHolding = false;
  let dodgePending = false; // a redraw waited for the hold to end
  const dodgeOn = () => !settings || settings.dodgeButton !== false;

  function dodgeControl() {
    if (dodgeEl) return dodgeEl.wrap;
    // The fill is a white-on-red copy of the label, revealed left to right while held.
    const fill = h('span', { class: 'dodge-fill', 'aria-hidden': 'true', text: tr('app.holdToDodge', null, 'Hold to dodge') });
    const labelEl = h('span', { class: 'dodge-label', text: tr('app.holdToDodge', null, 'Hold to dodge') });
    const label = {
      set textContent(t) {
        labelEl.textContent = t;
        fill.textContent = t;
      },
    };
    const btn = h('button', { class: 'dodge-btn', type: 'button', 'aria-label': tr('app.dodgeHoldForSeconds', null, 'Dodge: hold for 2 seconds to leave agent select. The normal dodge penalty applies.') }, labelEl, fill);
    const status = h('span', { class: 'dodge-status', role: 'status', 'aria-live': 'polite', text: tr('app.youLoseRrAnd', null, 'You lose RR and get a queue timeout, as with any dodge.') });
    const wrap = h('div', { class: 'dodge' }, btn, status);
    let timer = null;
    let busy = false;

    const stop = (released) => {
      if (!dodgeHolding) return;
      dodgeHolding = false;
      clearTimeout(timer);
      timer = null;
      btn.classList.remove('holding');
      if (released) label.textContent = tr('app.holdToDodge', null, 'Hold to dodge');
      if (dodgePending) {
        dodgePending = false;
        render();
      }
    };
    const start = () => {
      if (busy || dodgeHolding) return;
      dodgeHolding = true;
      btn.classList.add('holding');
      timer = setTimeout(fire, DODGE_HOLD_MS);
    };
    async function fire() {
      timer = null;
      busy = true;
      dodgeHolding = false;
      btn.classList.remove('holding');
      btn.classList.add('firing');
      btn.disabled = true;
      label.textContent = tr('app.leaving', null, 'Leaving…');
      let r;
      try {
        r = await api.dodge();
      } catch {
        r = { ok: false, message: tr('app.couldNotDodgeClose', null, 'Could not dodge. Close the game to leave instead.') };
      }
      busy = false;
      btn.classList.remove('firing');
      btn.disabled = false;
      label.textContent = tr('app.holdToDodge', null, 'Hold to dodge');
      status.textContent = r && r.ok ? tr('app.dodgedYouLeftAgent', null, 'Dodged. You left agent select.') : kn(r && r.message) || tr('app.couldNotDodge', null, 'Could not dodge.');
      status.classList.toggle('dodge-err', !(r && r.ok));
      if (dodgePending) {
        dodgePending = false;
        render();
      }
    }

    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      try {
        btn.setPointerCapture(e.pointerId);
      } catch {
        /* capture is a nicety */
      }
      start();
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) btn.addEventListener(ev, () => stop(true));
    btn.addEventListener('keydown', (e) => {
      if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
        e.preventDefault();
        start();
      }
    });
    btn.addEventListener('keyup', (e) => {
      if (e.key === ' ' || e.key === 'Enter') stop(true);
    });
    btn.addEventListener('blur', () => stop(true));
    window.addEventListener('blur', () => stop(true));
    btn.addEventListener('click', (e) => e.preventDefault()); // a click alone never dodges

    dodgeEl = { wrap, status };
    return wrap;
  }

  // ---------- Game mode: the switch that is always on the Live match page ----------
  const gameModeOn = () => !settings || settings.gameMode !== false;
  function gameModeBar() {
    const live = snap && snap.live;
    const playing = snap && snap.status === 'connected' && live && (live.phase === 'pregame' || live.phase === 'ingame');
    const on = gameModeOn();
    const can = typeof api.setGameMode === 'function';
    const input = h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: on, disabled: !can, 'aria-label': tr('top.gameMode', null, 'Game mode') });
    input.addEventListener('change', async () => {
      try {
        const next = await api.setGameMode(input.checked);
        if (next && typeof next === 'object') settings = next;
      } catch {
        input.checked = !input.checked;
      }
      render();
    });
    const sub = !on ? tr('app.offEntryKeepsEvery', null, 'Off: Entry keeps every tab updating in the background while you play.') : tr('app.entryGoesQuietWhile', null, 'Entry goes quiet while you play, so nothing slows your game down. Live match keeps updating; everything else catches up after the match.');
    return h('label', { class: 'gmode' + (on && playing ? ' gmode-active' : '') }, h('span', { class: 'gmode-text' }, h('strong', { text: tr('top.gameMode', null, 'Game mode') }), h('span', { class: 'muted', text: sub })), input);
  }

  // ---------- Agent select: time left to lock in ----------
  let lockTimer = null;
  function lockLeftText(at) {
    const left = Math.max(0, Math.round((at - Date.now()) / 1000));
    return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  }
  function tickLock() {
    const el = $view.querySelector('[data-lock-at]');
    if (!el) {
      clearInterval(lockTimer);
      lockTimer = null;
      return;
    }
    const at = Number(el.dataset.lockAt);
    el.querySelector('.lock-left').textContent = lockLeftText(at);
    el.classList.toggle('lock-low', at - Date.now() <= 10000);
    if (at <= Date.now()) {
      clearInterval(lockTimer);
      lockTimer = null;
    }
  }
  function lockCountdown(at) {
    if (typeof at !== 'number' || !Number.isFinite(at) || at <= Date.now()) return null;
    // Runs only while agent select is on screen; stops by itself once the countdown is gone.
    if (!lockTimer) lockTimer = setInterval(tickLock, 1000);
    return h(
      'span',
      { class: 'lock-timer' + (at - Date.now() <= 10000 ? ' lock-low' : ''), 'data-lock-at': String(at), title: tr('app.timeLeftToLock', null, 'Time left to lock in your agent'), role: 'timer' },
      h('span', { class: 'lock-label', text: tr('app.lockIn', null, 'Lock in') }),
      h('span', { class: 'lock-left', text: lockLeftText(at) })
    );
  }

  // ---------- Lobby (menus): your queue and party ----------
  function lobbyView(lobby) {
    const members = (lobby && Array.isArray(lobby.members) ? lobby.members : []).slice(0, 5);
    const head = h(
      'div',
      { class: 'match-head' },
      h('span', { class: 'phase phase-menus', text: lobby && lobby.queueing ? tr('page.inQueue', null, 'In queue') : tr('page.inLobby', null, 'In the lobby') }),
      h('h2', { text: kn(lobby && lobby.queue) || tr('page.noQueue', null, 'No queue picked') }),
      h('span', { class: 'match-meta', text: members.length > 1 ? tr('app.partyOf', { length: members.length }, 'Party of {length}') : tr('app.solo', null, 'Solo') })
    );
    const rows = members.map((m) =>
      h(
        'li',
        { class: 'lobby-member' },
        h('span', { class: 'lobby-name' }, h('span', { class: 'pname', text: (m.tag ? m.name : kn(m.name)) || tr('app.partyMember', null, 'Party member') }), m.tag ? h('span', { class: 'ptag', text: '#' + m.tag }) : null, m.isSelf ? h('span', { class: 'badge badge-you', text: tr('app.you', null, 'You') }) : null, m.owner ? h('span', { class: 'badge', title: tr('app.partyLeader', null, 'Party leader'), text: tr('app.leader', null, 'Leader') }) : null),
        h('span', { class: 'lobby-level muted', text: m.level != null ? tr('app.lvl2', { level: m.level }, 'Lvl {level}') : '' }),
        h('span', { class: 'lobby-rank' }, m.rank ? rankPill(m.rank) : h('span', { class: 'muted', text: tr('app.unrated', null, 'Unrated') }))
      )
    );
    return [head, rows.length ? h('ul', { class: 'lobby-list', 'aria-label': tr('app.yourParty', null, 'Your party') }, rows) : null, h('p', { class: 'note', text: tr('app.queueUpYourTeam', null, 'Queue up. Your team shows here during agent select, and both teams once the match loads.') })];
  }

  // ---------- Live match games (src/ui/rushlive.js has the rules) ----------
  // A row of game buttons while you're in the menus or the queue: Neon Rush and the
  // single-player games (minigames.js). A game opens only when pressed (or, opt-in, the last
  // one when a queue starts). The panel closes when agent select starts (or, with "Keep
  // games open in agent select", it stays). With "Play games during a match" (on by default)
  // an open game stays open when the match loads and the buttons are there in the match;
  // off, it closes when the match loads and can't be opened in a match.
  const RL = () => window.ScoutRushLive;
  let rushLive = { open: false, queueing: false, dismissed: false };
  let lgPanel = null; // the panel element, kept between renders
  const lgGames = {}; // id → { root, api } once made
  let lgLoading = false;
  const lgFailed = new Set(); // games whose files didn't load (not tried again until Entry restarts)
  const LG_NAMES = {
    rush: ['lg.rush', 'Neon Rush'],
    snake: ['lg.snake', 'Snake'],
    breaker: ['lg.breaker', 'Block breaker'],
    blockfall: ['lg.blockfall', 'Blockfall'],
    dodge: ['lg.dodge', 'Bullet dodge'],
    drift: ['lg.drift', 'Drifter'],
    runner: ['lg.runner', 'Runner'],
    lanes: ['lg.lanes', 'Lanes'],
    orbit: ['lg.orbit', 'Orbit'],
  };
  const lgName = (id) => tr(LG_NAMES[id][0], null, LG_NAMES[id][1]);
  // Small original glyphs for the picker (24px grid).
  const LG_ICONS = {
    rush: () => [svg('path', { d: 'M12 3l3 6 6 1-4.5 4.2L18 21l-6-3.3L6 21l1.5-6.8L3 10l6-1z', fill: '#ff4d9d' })],
    snake: () => [svg('path', { d: 'M4 17h6a3 3 0 0 0 0-6H8a3 3 0 0 1 0-6h9', fill: 'none', stroke: '#9b7bff', 'stroke-width': '3', 'stroke-linecap': 'round' }), svg('circle', { cx: '19.5', cy: '5', r: '2', fill: '#ffd166' })],
    breaker: () => [svg('rect', { x: '3', y: '3', width: '5', height: '3', rx: '1', fill: '#2fd9ff' }), svg('rect', { x: '9.5', y: '3', width: '5', height: '3', rx: '1', fill: '#9b7bff' }), svg('rect', { x: '16', y: '3', width: '5', height: '3', rx: '1', fill: '#ff4d9d' }), svg('rect', { x: '6', y: '7.5', width: '5', height: '3', rx: '1', fill: '#9b7bff' }), svg('circle', { cx: '13', cy: '14', r: '2', fill: '#ffffff' }), svg('rect', { x: '7', y: '19', width: '10', height: '2.5', rx: '1.25', fill: '#ff4d9d' })],
    blockfall: () => [svg('path', { d: 'M3 15h6v6H3zM9 15h6v6H9z', fill: '#2fd9ff' }), svg('path', { d: 'M15 9h6v12h-6z', fill: '#ff4d9d' }), svg('path', { d: 'M6 3h6v6H6zM12 3h6v6h-6zM9 9h6v6H9z', fill: '#9b7bff' })],
    dodge: () => [svg('circle', { cx: '12', cy: '13', r: '3', fill: '#ffffff', stroke: '#2fd9ff', 'stroke-width': '2' }), svg('circle', { cx: '4', cy: '5', r: '1.8', fill: '#ff4d9d' }), svg('circle', { cx: '20', cy: '7', r: '1.8', fill: '#ff4d9d' }), svg('circle', { cx: '18', cy: '19', r: '1.8', fill: '#ff4d9d' }), svg('circle', { cx: '5', cy: '19', r: '1.8', fill: '#ff4d9d' }), svg('circle', { cx: '12', cy: '3', r: '1.8', fill: '#ff4d9d' })],
    drift: () => [svg('path', { d: 'M12 3l5 14-5-3-5 3z', fill: 'none', stroke: '#ffffff', 'stroke-width': '1.8', 'stroke-linejoin': 'round' }), svg('path', { d: 'M17 17l4 2-1 3-4-1z', fill: '#9b7bff' }), svg('circle', { cx: '12', cy: '21', r: '1.5', fill: '#ff8f6b' })],
    runner: () => [svg('rect', { x: '5', y: '6', width: '5', height: '9', rx: '2', fill: '#ff4d9d' }), svg('path', { d: 'M2 19h20', stroke: '#ff4d9d', 'stroke-width': '2' }), svg('rect', { x: '15', y: '13', width: '4', height: '6', rx: '1', fill: '#2fd9ff' })],
    lanes: () => [svg('path', { d: 'M8 2v20M16 2v20', stroke: '#ffffff', 'stroke-width': '1.5', 'stroke-dasharray': '3 3', opacity: '0.6' }), svg('rect', { x: '9.5', y: '14', width: '5', height: '7', rx: '1.5', fill: '#ff4d9d' }), svg('rect', { x: '17.5', y: '3', width: '5', height: '7', rx: '1.5', fill: '#9b7bff' }), svg('rect', { x: '1.5', y: '6', width: '5', height: '7', rx: '1.5', fill: '#2fd9ff' })],
    orbit: () => [svg('circle', { cx: '12', cy: '12', r: '3', fill: '#ffd166' }), svg('circle', { cx: '12', cy: '12', r: '8.5', fill: 'none', stroke: '#9b7bff', 'stroke-width': '1.5' }), svg('circle', { cx: '20.5', cy: '12', r: '2.2', fill: '#2fd9ff' }), svg('circle', { cx: '6', cy: '6', r: '1.8', fill: '#ff4d9d' })],
  };
  const lgIcon = (id) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, ...LG_ICONS[id]());
  function livePhase() {
    if (!snap || snap.status !== 'connected' || snap.clientOnly) return { phase: 'away', queueing: false };
    const live = snap.live || { phase: 'menus' };
    return { phase: live.phase || 'menus', queueing: !!(live.lobby && live.lobby.queueing) };
  }
  function lgStopAll() {
    for (const g of Object.values(lgGames)) if (g && g.api) g.api.stop();
  }
  function rushStep(user) {
    if (!RL()) return;
    const next = RL().step(rushLive, livePhase(), RL().load(), user);
    if (next.closed) lgStopAll();
    rushLive = { open: next.open, queueing: next.queueing, dismissed: next.dismissed };
  }
  /** Loads and makes game `id` once (Neon Rush lives in the Reaction test's files). */
  function lgEnsure(id) {
    if (lgGames[id]) return Promise.resolve(lgGames[id]);
    const files = id === 'rush' ? ['reaction.css', 'rush.js', 'reaction.js'] : ['minigames.css', 'minigames-core.js', 'minigames.js'];
    return Promise.all(files.map(loadFile)).then(() => {
      if (id === 'rush') {
        const R = window.ScoutReaction;
        const made = R && typeof R.makeRush === 'function' ? R.makeRush({ compact: true }) : null;
        if (made && made.api) {
          made.arena.classList.add('live-rush-arena');
          lgGames.rush = { root: made.arena, api: made.api };
        }
      } else if (window.ScoutMiniGames) {
        const g = window.ScoutMiniGames.make(id, h);
        if (g) lgGames[id] = { root: g.root, api: g };
      }
      return lgGames[id] || null;
    });
  }
  // A new language: the single-player games are made again (in the new language) the next
  // time they're shown; Neon Rush translates itself.
  window.addEventListener('scout:lang', () => {
    for (const id of Object.keys(lgGames)) {
      if (id === 'rush') continue;
      if (lgGames[id] && lgGames[id].api) lgGames[id].api.stop();
      delete lgGames[id];
    }
    if (rushLive.open && view === 'live') openGames();
  });
  // Screenshots (test fixtures only): put game `id` in a mid-game state.
  if (typeof api.fixturePhase === 'function') window.__lgDemo = (id, end) => lgGames[id] && lgGames[id].api._demo && (end && lgGames[id].api._demoEnd ? lgGames[id].api._demoEnd() : lgGames[id].api._demo());
  /** Opens the panel on game `id` (or the last one played). */
  function openGames(id) {
    if (RL() && id) RL().save(RL().pick(RL().load(), id));
    const game = RL() ? RL().load().game : 'snake';
    // switching games stops the one that was running
    for (const [k, g] of Object.entries(lgGames)) if (k !== game && g && g.api) g.api.stop();
    rushStep('open');
    render(); // liveGamesBlock loads the game if it isn't made yet
    if (lgPanel && lgPanel.isConnected) lgPanel.scrollIntoView({ block: 'nearest' });
  }
  function closeGames() {
    rushStep('close');
    render();
  }
  function lgPicker(current, compact) {
    const bests = window.ScoutMiniGames ? window.ScoutMiniGames.loadBests() : {};
    return h(
      'div',
      { class: compact ? 'lg-cta-games' : 'lg-pick', role: 'group', 'aria-label': tr('lg.pick', null, 'Choose a game') },
      RL().GAMES.map((id) =>
        h(
          'button',
          { class: 'lg-chip', type: 'button', 'data-game': id, 'aria-pressed': !compact && id === current ? 'true' : 'false', onclick: () => openGames(id) },
          lgIcon(id),
          lgName(id),
          !compact && bests[id] ? h('span', { class: 'lg-best', text: window.ScoutMiniGames.fmtBest ? window.ScoutMiniGames.fmtBest(id, bests[id]) : String(bests[id]) }) : null
        )
      )
    );
  }
  /** The line beside the game buttons: what happens to a game you open now. */
  function lgCtaText(prefs) {
    const ph = livePhase().phase;
    if (ph === 'ingame') return tr('lg.waitMatch', null, 'Something to play during the match. Pauses when you tab back into the game.');
    if (prefs.inMatch && (prefs.keepInAgentSelect || ph === 'pregame')) return tr('lg.waitShort', null, 'Something to play while you wait.');
    return tr('lg.wait', null, 'Something to play while you wait. It closes when the match loads.');
  }
  /** The note in the open panel's head: when it will close (or that it won't). */
  function lgNote(prefs) {
    const ph = livePhase().phase;
    if (ph === 'ingame') return tr('lg.inMatch', null, 'Open during the match. Pauses when you tab back into the game.');
    if (ph === 'pregame') return prefs.inMatch ? tr('lg.stays', null, 'Stays open into the match.') : tr('lg.pregame', null, 'Stays open in agent select; closes when the match loads.');
    if (!prefs.keepInAgentSelect) return tr('lg.untilSelect', null, 'Closes when agent select starts.');
    return prefs.inMatch ? tr('lg.stays', null, 'Stays open into the match.') : tr('lg.untilMatch', null, 'Closes when the match loads.');
  }
  /** The game buttons or the open panel for Live match, or null when they aren't allowed now. */
  function liveGamesBlock() {
    if (!RL()) return null;
    rushStep();
    const prefs = RL().load();
    if (!RL().allowed(livePhase().phase, prefs)) return null;
    if (!rushLive.open) {
      return h(
        'div',
        { class: 'live-rush-cta lg-cta' },
        h('span', { class: 'live-rush-text' }, h('strong', { text: tr('lg.title', null, 'Games') }), h('span', { class: 'muted', text: lgCtaText(prefs) })),
        lgPicker(prefs.game, true)
      );
    }
    // the open panel
    const game = prefs.game;
    // Built once and updated in place: the open game's element is never taken out of the page
    // while it's shown, so a run (and Neon Rush's captured mouse) isn't interrupted.
    if (!lgPanel) {
      lgPanel = h(
        'section',
        { class: 'live-rush live-games', 'aria-label': tr('lg.title', null, 'Games') },
        h('div', { class: 'live-rush-head' }, h('strong', { class: 'lg-head-title' }), h('span', { class: 'muted live-rush-note' }), h('button', { class: 'btn btn-quiet live-rush-close', type: 'button', onclick: closeGames })),
        h('div', { class: 'lg-pick-slot' }),
        h('div', { class: 'lg-body' })
      );
    }
    const note = lgNote(prefs);
    lgPanel.querySelector('.lg-head-title').textContent = tr('lg.title', null, 'Games');
    lgPanel.querySelector('.live-rush-note').textContent = note;
    lgPanel.querySelector('.live-rush-close').textContent = tr('lg.close', null, 'Close');
    const slot = lgPanel.querySelector('.lg-pick-slot');
    const running = Object.values(lgGames).some((x) => x && x.api && x.api.running());
    if (!running || slot.dataset.game !== game || slot.dataset.lang !== (window.ScoutI18n ? window.ScoutI18n.lang() : 'en')) {
      slot.dataset.game = game;
      slot.dataset.lang = window.ScoutI18n ? window.ScoutI18n.lang() : 'en';
      slot.replaceChildren(lgPicker(game, false));
    }
    const g = lgGames[game];
    if (!g && !lgLoading && !lgFailed.has(game)) {
      // not made yet (or made again after a language change): load it, then draw again
      lgLoading = true;
      lgEnsure(game).then((made) => {
        lgLoading = false;
        if (!made) lgFailed.add(game);
        render();
      });
    }
    const bodyEl = lgPanel.querySelector('.lg-body');
    const want = g ? g.root : null;
    if (want) {
      if (bodyEl.firstChild !== want || bodyEl.childNodes.length !== 1) bodyEl.replaceChildren(want);
    } else bodyEl.replaceChildren(h('div', { class: 'live-rush-cta' }, h('span', { class: 'muted', text: lgLoading ? tr('lg.loading', null, 'Loading…') : tr('lg.noLoad', null, 'This game could not load.') })));
    if (g && g.api && !g.api.running()) g.api.paint();
    return lgPanel;
  }

  // ---------- views ----------
  function viewLive() {
    const bar = gameModeBar();
    const body = viewLiveBody();
    const rush = liveGamesBlock();
    return [bar].concat(Array.isArray(body) ? body : [body], rush ? [rush] : []);
  }
  function viewLiveBody() {
    if (snap.status !== 'connected') return notConnected();
    const live = snap.live || { phase: 'menus' };
    if (snap.clientOnly) {
      // Signed in through the Riot Client only: everything but this page works.
      return emptyState(tr('page.needsGame', null, 'Live match needs the game'), tr('page.needsGameBody', null, 'VALORANT isn’t running. Your store, matches and friends still work from the Riot Client.'));
    }
    if (live.phase === 'menus') {
      const failed = !live.lobby ? pageError('live') : null;
      if (failed) return failed;
      if (live.lobby) return [errorBanner('live'), lobbyView(live.lobby)];
      return emptyState(tr('page.inLobby', null, 'In the lobby'), tr('app.queueUpYourTeam', null, 'Queue up. Your team shows here during agent select, and both teams once the match loads.'));
    }
    const pregame = live.phase === 'pregame';
    const sm = live.statsMode;
    liveStatsMode = sm && typeof sm.label === 'string' && Array.isArray(sm.fields) ? sm : { queue: 'competitive', label: tr('app.competitive', null, 'Competitive'), fields: ROUND_FIELDS, games: 10 };
    const matchKey = `${live.phase}|${live.map}|${(live.teams || []).map((t) => t.players.map((p) => p.agent && p.agent.name).join(',')).join('/')}`;
    if (expandedFor !== null && expandedFor.split('|')[0] !== live.phase) expanded.clear();
    expandedFor = matchKey;
    const head = h(
      'div',
      { class: 'match-head' },
      h('span', { class: 'phase phase-' + live.phase, text: pregame ? tr('set.agentSelect', null, 'Agent select') : tr('page.inMatch', null, 'In match') }),
      h('h2', { text: live.map || tr('page.unknownMap', null, 'Unknown map') }),
      h('span', { class: 'match-meta', text: [kn(live.mode), kn(live.side)].filter(Boolean).join(' · ') }),
      live.server ? h('span', { class: 'match-server', title: tr('app.theGameServerThis', null, 'The game server this match is played on'), text: tr('app.server', { server: live.server }, 'Server · {server}') }) : null,
      pregame ? lockCountdown(live.lockEndsAt) : null,
      pregame && dodgeOn() && typeof api.dodge === 'function' ? dodgeControl() : null,
      // Switched off: a quiet pointer to where it is turned back on.
      pregame && !dodgeOn() && typeof api.dodge === 'function'
        ? h('button', { class: 'btn btn-quiet dodge-off', type: 'button', title: tr('app.settingsLiveMatchShow', null, 'Settings → Live match → Show the Dodge button in agent select'), text: tr('app.dodgeIsOffSettings', null, 'Dodge is off · Settings'), onclick: () => openSettings('live-match') })
        : null
    );
    if (!pregame && dodgeEl) {
      dodgeEl.status.textContent = tr('app.youLoseRrAnd', null, 'You lose RR and get a queue timeout, as with any dodge.');
      dodgeEl.status.classList.remove('dodge-err');
    }
    const out = [head, (live.teams || []).map((t) => teamTable(t, pregame))];
    if (pregame) out.push(h('p', { class: 'note', text: tr('app.theEnemyTeamAppears', null, 'The enemy team appears once the match loads. The game does not share it during agent select.') }));
    return out;
  }

  // "This session" means the same everywhere: games from the last 6 hours.
  const SESSION_MS = 6 * 60 * 60 * 1000;
  /** Wins and losses among the ranked games of the last 6 hours. */
  function sessionRecord(items) {
    const since = Date.now() - SESSION_MS;
    let wins = 0;
    let losses = 0;
    for (const m of items) {
      if (!m || !m.at || m.at < since) continue;
      // the game's own result when the list carries it, else whether rating went up or down
      const won = typeof m.won === 'boolean' ? m.won : m.result === 'win' ? true : m.result === 'loss' ? false : null;
      if (won === true || (won === null && m.rrEarned > 0)) wins++;
      else if (won === false || (won === null && m.rrEarned < 0)) losses++;
    }
    return { wins, losses };
  }

  // Pages drawn by their own script: [the script's global(s), then the title and text shown if it didn't load].
  const OWN_PAGES = () => ({
    games: ['ScoutMatches', tr('app.careerIsNotAvailable', null, 'Career is not available'), tr('app.theMatchBrowserDid', null, 'The match browser did not load. Restart Entry to try again.')],
    accounts: ['ScoutAccounts', tr('app.accountsAreNotAvailable', null, 'Accounts are not available'), tr('ac.theAccountListDid', null, 'The account list did not load. Restart Entry to try again.')],
    sync: ['ScoutSync', tr('app.settingsSyncIsNot2', null, 'Settings sync is not available'), tr('app.settingsSyncDidNot', null, 'Settings sync did not load. Restart Entry to try again.')],
    dodgelog: ['ScoutDodgeLog', tr('app.theDodgeLogIs', null, 'The dodge log is not available'), tr('app.theDodgeLogDid', null, 'The dodge log did not load. Restart Entry to try again.')],
    reaction: ['ScoutReaction', tr('app.theReactionTestIs', null, 'The reaction test is not available'), tr('app.theReactionTestDid', null, 'The reaction test did not load. Restart Entry to try again.')],
    crosshair: ['ScoutCrosshair', tr('app.crosshairIsNotAvailable', null, 'Crosshair is not available'), tr('app.theCrosshairPageDid', null, 'The crosshair page did not load. Restart Entry to try again.')],
    aimroutines: ['ScoutAimRoutines', tr('app.aimRoutinesAreNot', null, 'Aim routines are not available'), tr('app.theAimRoutinesPage', null, 'The aim routines page did not load. Restart Entry to try again.')],
    friends: ['ScoutFriends', tr('app.friendsAreNotAvailable', null, 'Friends are not available'), tr('app.theFriendsListDid', null, 'The friends list did not load. Restart Entry to try again.')],
    board: ['ScoutBoard', tr('app.theStrategyBoardIs', null, 'The strategy board is not available'), tr('app.theStrategyBoardDid', null, 'The strategy board did not load. Restart Entry to try again.')],
    replays: ['ScoutReplay', tr('app.replaysAreNotAvailable', null, 'Replays are not available'), tr('app.theReplaysPageDid', null, 'The replays page did not load. Restart Entry to try again.')],
    autopause: [['ScoutAutoPause', 'ScoutAutopause'], tr('app.autoPauseIsNot', null, 'Auto-pause is not available'), tr('app.theAutoPausePage', null, 'The Auto-pause page did not load. Restart Entry to try again.')],
    pastnames: ['ScoutPastNames', tr('app.pastNamesNotAvailable', null, 'Past names are not available'), tr('pn.didntLoad', null, 'Past names didn’t load. Restart Entry to try again.')],
  });
  function pageModule(name) {
    const names = [OWN_PAGES()[name][0]].flat();
    for (const n of names) if (window[n] && typeof window[n].view === 'function') return window[n];
    return null;
  }
  function viewOwn(name) {
    const [, title, body] = OWN_PAGES()[name];
    const mod = pageModule(name);
    if (!mod) return emptyState(title, body);
    try {
      return mod.view();
    } catch {
      // one page failing must not take the window with it
      return emptyState(title, tr('app.thisPageRanInto', null, 'This page ran into a problem. Open another tab and come back, or restart Entry.'));
    }
  }

  // ---------- store ----------
  function skinArt(item, cls) {
    const art = h('div', { class: cls || 'skin-art' });
    if (item.icon) {
      const img = h('img', { src: item.icon, alt: '', loading: 'lazy', decoding: 'async' });
      img.addEventListener('error', () => img.remove());
      art.append(img);
    }
    return art;
  }

  function skinCard(item) {
    return h(
      'article',
      { class: 'skin' },
      skinArt(item),
      h('h3', { text: item.name }),
      h(
        'div',
        { class: 'skin-price' },
        h('strong', { text: item.price == null ? '–' : tr('app.vp', { price: num(item.price) }, '{price} VP') }),
        item.was != null ? h('s', { class: 'muted', text: tr('app.vp2', { was: num(item.was) }, '{was} VP') }) : null,
        item.off != null ? h('span', { class: 'delta up', text: `−${item.off}%` }) : null
      )
    );
  }

  function nightActive(s) {
    return !!(s && s.nightMarket && s.nightMarket.length && (!s.nightEndsAt || s.nightEndsAt > Date.now()));
  }

  const offOf = (o) => (o.off != null ? o.off : o.was && o.price != null ? Math.round((1 - o.price / o.was) * 100) : 0);

  function nightCard(o, best) {
    const off = offOf(o);
    const saved = o.was != null && o.price != null ? o.was - o.price : null;
    return h(
      'article',
      { class: 'nm-card' + (best ? ' nm-best' : '') },
      best ? h('span', { class: 'nm-ribbon', text: tr('app.bestDeal', null, 'Best deal') }) : null,
      skinArt(o, 'nm-art'),
      h('h3', { class: 'nm-name', text: o.name }),
      h(
        'div',
        { class: 'nm-price' },
        h('strong', { text: o.price == null ? '–' : tr('app.vp', { price: num(o.price) }, '{price} VP') }),
        o.was != null ? h('s', { text: tr('app.vp2', { was: num(o.was) }, '{was} VP') }) : null
      ),
      h(
        'div',
        { class: 'nm-meta' },
        off ? h('span', { class: 'nm-off', text: `−${off}%` }) : null,
        saved ? h('span', { class: 'nm-save', text: tr('app.youSaveVp', { saved: num(saved) }, 'You save {saved} VP') }) : null
      ),
      h('div', { class: 'nm-bar', role: 'img', 'aria-label': tr('app.off', { off: off }, '{off}% off'), vars: { '--off': Math.max(0, Math.min(100, off)) + '%' } }, h('span', { class: 'nm-bar-fill' }))
    );
  }

  function nightShowcase(s) {
    const offers = s.nightMarket.slice().sort((a, b) => offOf(b) - offOf(a));
    const total = offers.reduce((t, o) => t + (o.price || 0), 0);
    const totalWas = offers.reduce((t, o) => t + (o.was != null ? o.was : o.price || 0), 0);
    const bestOff = offOf(offers[0]);
    return h(
      'section',
      { class: 'nm', 'aria-label': tr('nav.nightMarket', null, 'Night Market') },
      h(
        'div',
        { class: 'nm-head' },
        h(
          'div',
          { class: 'nm-titles' },
          h('span', { class: 'nm-kicker' }, icon('moon'), tr('app.openNow', null, 'Open now')),
          h('h2', { class: 'nm-title', text: tr('page.nightMarket', null, 'Night Market') }),
          h('p', { class: 'nm-sub', text: bestOff ? tr('app.yourPersonalOffersBest', { length: offers.length, bestOff: bestOff }, 'Your {length} personal offers, best deal first · up to {bestOff}% off') : tr('app.yourPersonalOffers', { length: offers.length }, 'Your {length} personal offers') })
        ),
        s.nightEndsAt
          ? h('div', { class: 'nm-timer' }, h('span', { class: 'nm-timer-label', text: tr('app.endsIn', null, 'Ends in') }), h('span', { class: 'countdown nm-countdown', 'data-ends': s.nightEndsAt, text: countdown(s.nightEndsAt - Date.now()) }))
          : null
      ),
      h('div', { class: 'nm-cards' }, offers.map((o, i) => nightCard(o, i === 0 && offOf(o) > 0))),
      h(
        'div',
        { class: 'nm-foot' },
        h('span', { text: tr('app.everythingVp', { total: num(total) }, 'Everything: {total} VP') }),
        totalWas > total ? h('s', { text: tr('app.vp3', { totalWas: num(totalWas) }, '{totalWas} VP') }) : null,
        totalWas > total ? h('strong', { class: 'nm-foot-save', text: tr('app.vpSaved', { v: num(totalWas - total) }, '{v} VP saved') }) : null
      )
    );
  }

  // ---------- What's new: a small card the first time a new version opens ----------
  let whatsNew = null;
  if (typeof api.whatsNew === 'function') {
    api.whatsNew().then(
      (w) => {
        if (w && Array.isArray(w.items) && w.items.length) {
          whatsNew = w;
          showWhatsNew();
        }
      },
      () => {}
    );
  }
  function showWhatsNew() {
    if (!whatsNew || document.querySelector('.whatsnew')) return;
    const close = () => {
      card.remove();
      whatsNew = null;
      if (typeof api.dismissWhatsNew === 'function') api.dismissWhatsNew().catch(() => {});
    };
    const card = h(
      'aside',
      { class: 'whatsnew', role: 'dialog', 'aria-label': tr('app.whatsNewIn', { version: whatsNew.version }, 'What’s new in {version}') },
      h('div', { class: 'whatsnew-head' }, h('strong', { text: tr('app.whatsNewIn', { version: whatsNew.version }, 'What’s new in {version}') }), h('button', { class: 'btn btn-quiet whatsnew-x', type: 'button', 'aria-label': tr('app.dismiss', null, 'Dismiss'), title: tr('app.dismiss', null, 'Dismiss'), text: '×', onclick: close })),
      h('ul', {}, whatsNew.items.map((t) => h('li', { text: t }))),
      h('button', { class: 'btn btn-primary whatsnew-ok', type: 'button', text: tr('app.gotIt', null, 'Got it'), onclick: close })
    );
    document.body.append(card);
  }

  // ---------- Store extras: wallet, Kingdom Credits store, account worth ----------
  const CURRENCY_LABEL = () => ({ vp: ['VP', tr('app.valorantPoints', null, 'VALORANT Points')], kc: ['KC', tr('app.kingdomCredits', null, 'Kingdom Credits')], rad: ['RP', tr('app.radianitePoints', null, 'Radianite Points')] });
  function walletRow(w) {
    if (!w || typeof w !== 'object') return null;
    const cells = ['vp', 'kc', 'rad'].filter((k) => Number.isFinite(w[k])).map((k) =>
      h('div', { class: 'wallet-cell wallet-' + k, title: CURRENCY_LABEL()[k][1] }, h('span', { class: 'wallet-coin', 'aria-hidden': 'true', text: CURRENCY_LABEL()[k][0] }), h('span', { class: 'wallet-num', text: num(w[k]) }), h('span', { class: 'muted wallet-name', text: CURRENCY_LABEL()[k][1] }))
    );
    return cells.length ? h('div', { class: 'wallet', role: 'group', 'aria-label': tr('page.wallet', null, 'Wallet') }, cells) : null;
  }
  const KIND_LABEL = { get buddy() { return tr('app.gunBuddy', null, 'Gun buddy'); }, get spray() { return tr('app.spray', null, 'Spray'); }, get card() { return tr('app.playerCard', null, 'Player card'); }, get title() { return tr('app.playerTitle', null, 'Player title'); }, get skin() { return tr('app.skin', null, 'Skin'); }, get item() { return tr('app.item', null, 'Item'); } };
  function accessoryStore(acc) {
    if (!acc || !Array.isArray(acc.items) || !acc.items.length) return null;
    return [
      h(
        'div',
        { class: 'section-head' },
        h('h2', { text: tr('page.kcStore', null, 'Kingdom Credits store') }),
        acc.endsAt ? h('span', { class: 'muted' }, tr('app.newItemsIn', null, 'New items in '), h('span', { class: 'countdown', 'data-ends': acc.endsAt, text: countdown(acc.endsAt - Date.now()) })) : null
      ),
      h(
        'div',
        { class: 'skins acc-items' },
        acc.items.map((it) =>
          h(
            'article',
            { class: 'skin acc-item acc-' + (it.kind || 'item') },
            it.kind === 'title' ? h('div', { class: 'skin-art acc-title-art' }, h('span', { text: it.name })) : skinArt(it),
            h('h3', { text: it.name }),
            h('div', { class: 'skin-price' }, h('strong', { text: it.price == null ? '–' : tr('app.kc', { price: num(it.price) }, '{price} KC') }), h('span', { class: 'muted', text: KIND_LABEL[it.kind] || tr('app.item', null, 'Item') }))
          )
        )
      ),
    ];
  }
  let worthState = { loading: false, worth: null, error: null, for: null };
  function accountWorthBlock() {
    if (typeof api.storeWorth !== 'function') return null;
    const who = snap.account ? `${snap.account.name}#${snap.account.tag}` : '';
    if (worthState.for !== who) worthState = { loading: false, worth: null, error: null, for: who };
    const load = async () => {
      worthState.loading = true;
      worthState.error = null;
      render();
      let r;
      try {
        r = await api.storeWorth();
      } catch {
        r = { ok: false, message: tr('app.couldntReadYourSkins', null, 'Couldn’t read your skins right now.') };
      }
      worthState.loading = false;
      if (r && r.ok && r.worth) worthState.worth = r.worth;
      else worthState.error = kn(r && r.message) || tr('app.couldntReadYourSkins', null, 'Couldn’t read your skins right now.');
      if (view === 'store') render();
    };
    if (!worthState.worth && !worthState.loading && !worthState.error) setTimeout(load, 0);
    const w = worthState.worth;
    const detail = w ? tr('app.skinsPricedFromThe', { skins: w.skins, fromStore: w.fromStore, v: w.unpriced ? tr('app.notSoldInThe', { unpriced: w.unpriced }, ', {unpriced} not sold in the store (battle pass, contracts, free) counted as 0') : '' }, '{skins} skins: {fromStore} priced from the store{v}.') : null;
    return h(
      'div',
      { class: 'worth' },
      h('span', { class: 'stat-label', text: tr('app.accountWorthEstimate', null, 'Account worth (estimate)') }),
      w ? h('strong', { class: 'worth-num', text: tr('app.vp4', { vp: num(w.vp) }, '{vp} VP') }) : h('span', { class: 'muted', text: worthState.loading ? tr('app.addingUpYourSkins', null, 'Adding up your skins…') : worthState.error || '' }),
      detail ? h('span', { class: 'muted worth-detail', text: detail }) : null,
      worthState.error ? h('button', { class: 'btn btn-quiet', type: 'button', text: tr('ac.tryAgain', null, 'Try again'), onclick: load }) : null
    );
  }

  function viewStore() {
    if (snap.status !== 'connected') return notConnected();
    const s = snap.store;
    if (!s) return pageError('store') || emptyState(tr('app.storeNotLoadedYet', null, 'Store not loaded yet'), kn(snap.message) || tr('app.yourDailyOffersWill', null, 'Your daily offers will show here in a moment.'));
    const out = [];
    const warn = errorBanner('store');
    if (warn) out.push(warn);
    const top = [walletRow(s.wallet), accountWorthBlock()].filter(Boolean);
    if (top.length) out.push(h('div', { class: 'store-top' }, top));
    if (nightActive(s)) out.push(nightShowcase(s));
    out.push(
      h(
        'div',
        { class: 'section-head' },
        h('h2', { text: tr('page.dailyOffers', null, 'Daily offers') }),
        h('span', { class: 'muted' }, tr('app.newOffersIn', null, 'New offers in '), h('span', { class: 'countdown', 'data-ends': s.dailyEndsAt, text: countdown(s.dailyEndsAt - Date.now()) })),
        h('button', { class: 'btn btn-quiet', type: 'button', text: tr('ac.refresh', null, 'Refresh'), onclick: () => api.refresh('store').then(apply) })
      ),
      h('div', { class: 'skins' }, (s.daily || []).map(skinCard))
    );
    const acc = accessoryStore(s.accessories);
    if (acc) out.push(acc);
    return out;
  }

  // ---------- settings sheet ----------
  let $sheet = null;
  let sheetReturn = null;
  let sheetSync = null; // redraws the parts of the sheet that follow the snapshot
  const sheetOpen = () => !!$sheet;

  function switchRow(title, sub, checked, onchange, disabled) {
    const input = h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: !!checked, disabled: !!disabled });
    input.addEventListener('change', () => onchange(input.checked, input));
    return {
      input,
      el: h('label', { class: 'set-row' + (disabled ? ' set-row-off' : '') }, h('span', { class: 'set-text' }, h('strong', { text: title }), sub ? h('span', { class: 'muted', text: sub }) : null), input),
    };
  }

  /** A section of the Settings sheet. `title` is text, or [text, English text] so the
   * section keeps its English key (openSettings('discord-status')) in every language. */
  function settingsSection(title, ...kids) {
    const en = Array.isArray(title) ? title[1] : title;
    if (Array.isArray(title)) title = title[0];
    const key = en.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');
    return h('section', { class: 'set-section', 'data-section': key }, h('h3', { class: 'set-head', text: title }), kids);
  }

  async function loadSettings() {
    try {
      settings = await api.getSettings();
    } catch {
      settings = settings || null;
    }
    if (settings && settings.theme) {
      themeChoice = settings.theme;
      applyTheme(resolveTheme(settings));
    }
    applyTabs();
    return settings;
  }

  // Discord: what each connection state means, in plain words.
  const DISCORD_STATUS = () => ({
    off: [tr('app.off2', null, 'Off.'), 'muted'],
    connecting: [tr('app.connectingToDiscord', null, 'Connecting to Discord…'), 'muted'],
    connected: [tr('app.connectedToDiscord', null, 'Connected to Discord.'), 'ok'],
    'no-discord': [tr('app.discordIsntRunningOn', null, 'Discord isn’t running on this PC. Open Discord; Entry tries again every few minutes.'), 'warn'],
    'bad-id': [tr('app.discordDidntAcceptThe', null, 'Discord didn’t accept the Application ID. Check it under “Use my own Application ID”.'), 'bad'],
    error: [tr('app.couldntReachDiscordEntry', null, 'Couldn’t reach Discord. Entry tries again in a little while.'), 'warn'],
  });
  let discordFold = null; // whether "Use my own Application ID" is unfolded (kept across redraws)
  let discordTesting = false;
  let discordTested = null; // the last Test answer, until something changes
  /** A status line in the sheet: tone is 'muted', 'ok', 'warn' or 'bad' (colours from the theme tokens). */
  function tone(el, text, kind) {
    el.textContent = text;
    el.className = 'set-status ' + (kind === 'ok' ? 'set-ok' : kind === 'warn' ? 'set-warn' : kind === 'bad' ? 'set-bad' : 'muted');
    el.style.color = kind === 'warn' ? 'var(--warn-ink)' : kind === 'bad' ? 'var(--bad-ink)' : '';
  }
  const DISCORD_DEFAULTS = { enabled: false, appId: '', showRank: true, showMatch: true };
  const isAppId = (v) => /^\d{17,20}$/.test(String(v || '').trim());
  let discordFollow = []; // one-shot re-reads of the status after a change (only while the sheet is open)

  let sheetBody = null; // the open Settings sheet's body, for status updates
  const pushedStatus = typeof api.onDiscordStatus === 'function';
  if (pushedStatus) {
    // The main process says when Discord connects, drops or refuses the ID.
    api.onDiscordStatus((status) => {
      if (typeof status !== 'string') return;
      settings = Object.assign({}, settings, { discordStatus: status });
      if ($sheet && sheetBody) {
        const active = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.focus : null;
        // never redraw under someone typing the ID
        if (active !== 'discordId') drawBody(sheetBody, active);
      }
    });
  }

  function followDiscordStatus(body) {
    if (pushedStatus) return; // pushed instead: no re-reads needed
    for (const t of discordFollow) clearTimeout(t);
    discordFollow = [1500, 5000, 12000].map((ms) =>
      setTimeout(async () => {
        if (!$sheet) return;
        const before = settings && settings.discordStatus;
        await loadSettings();
        if ($sheet && settings && settings.discordStatus !== before) {
          const active = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.focus : null;
          drawBody(body, active);
        }
      }, ms)
    );
  }

  /** Settings → Language: Match Windows or one of the languages in i18n.js. */
  function languagePick(body) {
    const I = window.ScoutI18n;
    if (!I) return h('p', { class: 'set-desc muted', text: tr('app.languagesAreNotAvailable', null, 'Languages are not available in this version.') });
    const sel = h(
      'select',
      { class: 'search-input set-input set-lang', 'aria-label': tr('set.language', null, 'Language'), 'data-focus': 'lang' },
      [['auto', tr('set.system', null, 'Match Windows') + ' (' + I.NAMES[I.resolve('auto', navigator.languages)] + ')'], ...I.CODES.map((c) => [c, I.NAMES[c]])].map(([v, label]) => h('option', { value: v, text: label, selected: I.choice() === v }))
    );
    sel.addEventListener('change', () => {
      I.setLang(sel.value);
      const head = document.getElementById('sheetTitle');
      if (head) head.textContent = tr('set.title', null, 'Settings');
      const close = head && head.parentNode.querySelector('.icon-btn');
      if (close) close.setAttribute('aria-label', tr('set.close', null, 'Close settings')), close.setAttribute('title', tr('lg.close', null, 'Close'));
      drawBody(body, 'lang');
    });
    return sel;
  }

  function buildSheetBody(body) {
    const st = settings || { tabInOnMatch: false };

    // Appearance: Light / Dark / Match Windows
    const canTheme = typeof api.setTheme === 'function';
    const choice = st.theme === 'dark' || st.theme === 'system' ? st.theme : 'light';
    const themes = [
      ['light', tr('set.light', null, 'Light')],
      ['dark', tr('set.dark', null, 'Dark')],
      ['system', tr('set.system', null, 'Match Windows')],
    ];
    const appearance = h(
      'div',
      { class: 'seg set-seg', role: 'radiogroup', 'aria-label': tr('app.theme', null, 'Theme'), vars: { 'align-self': 'flex-start' } },
      themes.map(([key, label]) =>
        h('button', {
          type: 'button',
          class: 'seg-btn' + (choice === key ? ' on' : ''),
          role: 'radio',
          'aria-checked': choice === key ? 'true' : 'false',
          'data-focus': 'theme-' + key,
          text: label,
          disabled: !canTheme,
          onclick: () => setTheme(key),
        })
      )
    );
    async function setTheme(key) {
      themeChoice = key;
      let next = { theme: key };
      try {
        const r = await api.setTheme(key);
        if (r && typeof r === 'object') next = Object.assign(next, r);
      } catch {
        /* not saved: show it anyway for now */
      }
      settings = Object.assign({}, settings, next);
      applyTheme(resolveTheme(settings));
      drawBody(body, 'theme-' + key);
    }

    // Tabs: a switch for every tab except Live match (Settings is the gear, always there)
    async function setTab(key, on) {
      if (canTabs()) {
        try {
          const r = await api.setTabs({ [key]: on });
          settings = Object.assign({}, settings, r && typeof r === 'object' && r.tabs ? r : { tabs: Object.assign({}, tabsState(), { [key]: on }) });
        } catch {
          /* nothing was saved: the redraw shows the stored value again */
        }
      } else {
        try {
          localStorage.setItem(LOCAL_TABS_KEY, JSON.stringify(Object.assign({}, localTabs(), { [key]: on })));
        } catch {
          /* stays as it was */
        }
      }
      applyTabs(); // the sidebar follows at once; a tab turned on loads when it's first opened
      drawBody(body, 'tab-' + key);
    }
    const tabRows = TABS().map(([key, label0, what]) => {
      const label = tr('nav.' + key, null, label0);
      const row = switchRow(label, null, tabOn(key), (on, input) => {
        input.disabled = true;
        setTab(key, on);
      });
      row.input.dataset.focus = 'tab-' + key;
      row.el.classList.add('set-tab');
      row.el.title = what;
      return row.el;
    });

    // Match found: come to the front as soon as agent select starts. Off unless the user turns it on.
    const canTabIn = typeof api.setTabIn === 'function';
    const tabIn = switchRow(
      tr('set.tabIn', null, 'Bring Entry to the front when a match is found'),
      tr('app.switchesToThisWindow', null, 'Switches to this window as soon as agent select starts, once per match.'),
      canTabIn && st.tabInOnMatch === true,
      async (on, input) => {
        input.disabled = true;
        try {
          const r = await api.setTabIn(on);
          settings = Object.assign({}, settings, r && typeof r === 'object' && 'tabInOnMatch' in r ? r : { tabInOnMatch: on });
        } catch {
          /* nothing was saved: the redraw below shows the stored value again */
        }
        drawBody(body, 'tabIn');
      },
      !canTabIn
    );

    // Close to tray (on by default): the window's X hides Entry in the tray.
    const canTray = typeof api.setCloseToTray === 'function';
    const trayRow = switchRow(
      tr('set.closeToTray', null, 'Close to tray'),
      tr('app.theWindowsXKeeps', null, 'The window’s X keeps Entry running in the system tray. Quit from the tray icon’s menu.'),
      canTray && st.closeToTray !== false,
      async (on, input) => {
        input.disabled = true;
        try {
          const r = await api.setCloseToTray(on);
          settings = Object.assign({}, settings, r && typeof r === 'object' && 'closeToTray' in r ? r : { closeToTray: on });
        } catch {
          /* nothing was saved */
        }
        drawBody(body, 'closeToTray');
      },
      !canTray
    );

    // Dodge button in agent select (on while it is being tested).
    const canDodge = typeof api.setDodge === 'function';
    const dodgeSwitch = switchRow(
      tr('set.dodge', null, 'Show the Dodge button in agent select'),
      tr('app.holdItForSeconds', null, 'Hold it for 2 seconds to leave agent select. You get the same RR loss and queue timeout as closing the game.'),
      canDodge && st.dodgeButton !== false,
      async (on, input) => {
        input.disabled = true;
        try {
          const r = await api.setDodge(on);
          settings = Object.assign({}, settings, r && typeof r === 'object' && 'dodgeButton' in r ? r : { dodgeButton: on });
        } catch {
          /* nothing was saved: the redraw below shows the stored value again */
        }
        render();
        drawBody(body, 'dodge');
      },
      !canDodge
    );

    // Discord status (off by default). With an Application ID built in, it's one switch.
    const canDiscord = typeof api.setDiscord === 'function';
    const discord = Object.assign({}, DISCORD_DEFAULTS, st.discord || {});
    const builtIn = st.discordBuiltIn === true;
    const ownId = isAppId(discord.appId) ? String(discord.appId).trim() : '';
    const hasId = builtIn || !!ownId;
    const appIdInput = h('input', { class: 'search-input set-input', type: 'text', inputmode: 'numeric', placeholder: tr('app.applicationIdALong', null, 'Application ID (a long number)'), value: discord.appId || '', maxlength: '20', 'aria-label': tr('app.yourOwnDiscordApplication', null, 'Your own Discord Application ID'), autocomplete: 'off', spellcheck: 'false', 'data-focus': 'discordId', disabled: !canDiscord });
    const discordNote = h('p', { class: 'set-status muted', role: 'status' });
    const fold = h('details', { class: 'set-fold' });
    fold.open = discordFold === true;
    fold.addEventListener('toggle', () => {
      discordFold = fold.open;
    });
    async function setDiscord(patch, focusKey) {
      const next = Object.assign({}, discord, patch);
      let r = null;
      try {
        r = await api.setDiscord(next);
      } catch {
        r = null;
      }
      if (r && r.ok === false) {
        tone(discordNote, kn(r.message) || tr('app.thatDidntSave', null, 'That didn’t save.'), 'bad');
        return;
      }
      discordTested = null;
      settings = Object.assign({}, settings, r && typeof r === 'object' && r.discord ? r : { discord: next, discordStatus: next.enabled ? 'connecting' : 'off' });
      drawBody(body, focusKey);
      if (next.enabled) followDiscordStatus(body);
    }
    const discordOn = switchRow(
      tr('set.discordOn', null, 'Show my status on Discord'),
      tr('app.yourRankAndWhether', null, 'Your rank and whether you’re in the menus, in agent select or in a match, on your Discord profile. Nothing about other players.'),
      canDiscord && discord.enabled === true,
      (on, input) => {
        const typed = appIdInput.value.trim();
        if (on && !builtIn && !isAppId(typed || discord.appId)) {
          input.checked = false;
          discordFold = fold.open = true;
          tone(discordNote, tr('app.thisNeedsADiscord', null, 'This needs a Discord Application ID first. The steps are below.'), 'warn');
          appIdInput.focus();
          return;
        }
        input.disabled = true;
        setDiscord(Object.assign({ enabled: on }, isAppId(typed) && typed !== ownId ? { appId: typed } : {}), 'discordOn');
      },
      !canDiscord
    );
    const saveAppId = () => {
      const typed = appIdInput.value.trim();
      if (!isAppId(typed)) {
        tone(discordNote, tr('app.anApplicationIdIs', null, 'An Application ID is a number of 17 to 20 digits.'), 'bad');
        appIdInput.focus();
        return;
      }
      setDiscord({ appId: typed, useOwnId: true }, 'discordSave');
    };
    appIdInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') saveAppId();
    });
    const showRank = switchRow(tr('set.showRank', null, 'Show my rank'), tr('app.forExampleGoldRr', null, 'For example “Gold 3 · 47 RR” with the rank picture.'), canDiscord && discord.showRank !== false, (on, input) => {
      input.disabled = true;
      setDiscord({ showRank: on }, 'discordRank');
    }, !canDiscord);
    const showMatch = switchRow(tr('set.showMatch', null, 'Show what I’m doing'), tr('app.inTheMenusAgent', null, 'In the menus, Agent select or In a match, with the map and how long the match has run.'), canDiscord && discord.showMatch !== false, (on, input) => {
      input.disabled = true;
      setDiscord({ showMatch: on }, 'discordMatch');
    }, !canDiscord);
    // Test: one try at reaching Discord, answered in plain words.
    const canTest = typeof api.discordTest === 'function';
    const testBtn = h('button', {
      class: 'btn btn-quiet',
      type: 'button',
      'data-focus': 'discordTest',
      text: discordTesting ? tr('app.testing', null, 'Testing…') : tr('set.test', null, 'Test'),
      title: tr('app.checkThatEntryCan', null, 'Check that Entry can reach Discord on this PC'),
      disabled: !canTest || !hasId || discordTesting,
      onclick: async () => {
        discordTesting = true;
        discordTested = null;
        drawBody(body, null);
        let r = null;
        try {
          r = await api.discordTest();
        } catch {
          r = null;
        }
        discordTesting = false;
        discordTested = r && typeof r === 'object' ? { status: DISCORD_STATUS()[r.status] ? r.status : 'error', message: typeof r.message === 'string' ? r.message : null } : { status: 'error', message: null };
        if ($sheet && sheetBody === body) drawBody(body, 'discordTest');
      },
    });
    const dStatus = discordTested ? discordTested.status : discord.enabled ? st.discordStatus || 'connecting' : 'off';
    const [dText, dCls] = DISCORD_STATUS()[dStatus] || DISCORD_STATUS().error;
    tone(
      discordNote,
      !canDiscord
        ? tr('app.discordStatusIsNot', null, 'Discord status is not available in this version.')
        : discordTesting
          ? tr('app.tryingToReachDiscord', null, 'Trying to reach Discord…')
          : discordTested
            ? (discordTested.status === 'connected' ? tr('app.testWorkedConnectedTo', null, 'Test worked: connected to Discord.') : discordTested.status === 'off' ? tr('app.nothingToTestYet', null, 'Nothing to test yet.') : discordTested.message || dText)
            : discord.enabled
              ? dText
              : tr('app.off2', null, 'Off.'),
      discordTesting ? 'muted' : discordTested || discord.enabled ? dCls : 'muted'
    );

    // Startup: start with Windows (off), and start minimised (shown only when that's on)
    const canStartup = typeof api.setStartup === 'function';
    const startup = Object.assign({ startWithWindows: st.startWithWindows === true, startMinimized: st.startMinimized === true }, st.startup && typeof st.startup === 'object' ? st.startup : {});
    const startOn = canStartup && startup.startWithWindows === true;
    async function setStartup(patch, focusKey) {
      const next = Object.assign({ startWithWindows: startup.startWithWindows === true, startMinimized: startup.startMinimized === true }, patch);
      if (!next.startWithWindows) next.startMinimized = false;
      try {
        const r = await api.setStartup(next);
        settings = Object.assign({}, settings, r && typeof r === 'object' && (r.startup || 'startWithWindows' in r) ? r : { startup: Object.assign({}, startup, next) });
      } catch {
        /* nothing was saved: the redraw shows the stored value again */
      }
      drawBody(body, focusKey);
    }
    const startWin = switchRow(tr('set.startWin', null, 'Start Entry with Windows'), tr('app.opensEntryWhenYou', null, 'Opens Entry when you sign in to Windows.'), startOn, (on, input) => {
      input.disabled = true;
      setStartup({ startWithWindows: on }, 'startWin');
    }, !canStartup);
    const startMin = startOn
      ? switchRow(tr('set.startMin', null, 'Start minimised'), tr('app.opensInTheTaskbar', null, 'Opens in the taskbar instead of on top of your other windows.'), startup.startMinimized === true, (on, input) => {
          input.disabled = true;
          setStartup({ startMinimized: on }, 'startMin');
        })
      : null;

    // Updates: on by default; needs an update source (a GitHub repository) to be set up
    const canUpdates = typeof api.setCheckUpdates === 'function';
    const upd = st.updates && typeof st.updates === 'object' ? st.updates : {};
    // an update source (a GitHub repository) has to be set up before this can be turned on
    const repo = typeof upd.available === 'boolean' ? upd.available : typeof st.updateRepo === 'string' && !!st.updateRepo.trim();
    const updatesOn = typeof upd.checkUpdates === 'boolean' ? upd.checkUpdates : st.checkUpdates === true;
    const version = upd.version || st.version || st.appVersion || api.version || null;
    const updates = switchRow(
      tr('set.updatesCheck', null, 'Check for updates when Entry opens'),
      tr('set.updatesDesc', null, 'The installed version updates itself: new versions download in the background and install when you restart Entry. The portable version shows a note with a download link instead.'),
      canUpdates && repo && updatesOn,
      async (on, input) => {
        input.disabled = true;
        try {
          const r = await api.setCheckUpdates(on);
          settings = Object.assign({}, settings, r && typeof r === 'object' && ('checkUpdates' in r || r.updates) ? r : { checkUpdates: on, updates: Object.assign({}, upd, { checkUpdates: on }) });
        } catch {
          /* nothing was saved */
        }
        drawBody(body, 'updates');
      },
      !canUpdates || !repo
    );

    // Live match games: shown as buttons by default, never forced open
    const rl = RL() ? RL().load() : { show: true, keepInAgentSelect: true, openInQueue: false, inMatch: true };
    const setRush = (patch, key) => {
      if (RL()) RL().save(patch);
      rushStep();
      if (view === 'live') render();
      drawBody(body, key);
    };
    const rushShow = switchRow(tr('set.lgShow', null, 'Show games in Live match'), tr('set.lgShowDesc', null, 'Snake, Block breaker, Blockfall, Neon Rush and more while you’re in the menus or in the queue. Nothing opens unless you press it.'), rl.show, (on) => setRush({ show: on }, 'rushShow'), !RL());
    const rushKeep = switchRow(tr('set.lgKeep', null, 'Keep games open in agent select'), tr('set.lgKeepDesc', null, 'On: they stay open through agent select and into the match. Off: they close when agent select starts, and you can open them again in the match.'), rl.keepInAgentSelect, (on) => setRush({ keepInAgentSelect: on }, 'rushKeep'), !RL() || !rl.show);
    const rushQueue = switchRow(tr('set.lgQueue', null, 'Open your last game when you start queueing'), tr('set.lgQueueDesc', null, 'Opens it for you once per queue. Close it and it stays closed until the next queue.'), rl.openInQueue, (on) => setRush({ openInQueue: on }, 'rushQueue'), !RL() || !rl.show);
    rushShow.input.dataset.focus = 'rushShow';
    rushKeep.input.dataset.focus = 'rushKeep';
    rushQueue.input.dataset.focus = 'rushQueue';

    tabIn.input.dataset.focus = 'tabIn';
    trayRow.input.dataset.focus = 'closeToTray';
    dodgeSwitch.input.dataset.focus = 'dodge';
    discordOn.input.dataset.focus = 'discordOn';
    showRank.input.dataset.focus = 'discordRank';
    showMatch.input.dataset.focus = 'discordMatch';
    startWin.input.dataset.focus = 'startWin';
    if (startMin) startMin.input.dataset.focus = 'startMin';
    updates.input.dataset.focus = 'updates';

    const step = (n, text) => h('p', { class: 'set-desc set-step' }, h('strong', { text: n + '  ' }), text);
    return [
      settingsSection([tr('set.appearance', null, 'Appearance'), 'Appearance'], appearance, h('p', { class: 'set-desc muted', text: canTheme ? tr('set.themeNote', null, 'Match Windows follows the light or dark mode you picked in Windows.') : tr('app.themesAreNotAvailable', null, 'Themes are not available in this version.') })),
      settingsSection([tr('set.language', null, 'Language'), 'Language'], languagePick(body), h('p', { class: 'set-desc muted', text: tr('set.languageNote', null, 'Agent, map, weapon and skin names are shown in English, as Riot’s data gives them.') })),
      settingsSection([tr('set.tabs', null, 'Tabs'), 'Tabs'], h('div', { class: 'set-tabs' }, tabRows), h('p', { class: 'set-desc muted', text: tr('set.tabsNote', null, 'A tab that’s off leaves the sidebar, isn’t loaded and does nothing in the background. Changes apply straight away. Live match is always on.') })),
      settingsSection(
        [tr('set.liveMatch', null, 'Live match'), 'Live match'],
        dodgeSwitch.el,
        h('p', { class: 'set-desc muted', text: canDodge ? tr('set.dodgeNote', null, 'On by default. Shown in agent select of every mode that has one (Deathmatch and some event modes have none). Dodging uses an unofficial part of the Riot Client that Riot has not approved for apps; any risk is to your account.') : tr('app.thisSettingIsNot', null, 'This setting is not available in this version.') }),
        rushShow.el, rushKeep.el, rushQueue.el, h('p', { class: 'set-desc muted', text: tr('set.lgNote', null, 'Neon Rush is the game from Reaction test; the others are quick single-player games. Best scores stay on this PC. Opening a game when you start queueing is off by default.') })),
      settingsSection([tr('set.matchFound', null, 'Match found'), 'Match found'], tabIn.el, h('p', { class: 'set-desc muted', text: canTabIn ? tr('set.offDefault', null, 'Off by default.') : tr('app.offByDefaultThis', null, 'Off by default. This setting is not available in this version.') })),
      settingsSection(
        [tr('set.discord', null, 'Discord status'), 'Discord status'],
        discordOn.el,
        h('div', { class: 'set-inline set-between' }, discordNote, testBtn),
        showRank.el,
        showMatch.el,
        (fold.append(
          h('summary', { text: tr('app.useMyOwnApplication', null, 'Use my own Application ID') }),
          h('p', { class: 'set-desc muted', text: builtIn ? (ownId ? tr('app.yourOwnIdIs', null, 'Your own ID is in use. Discord shows the name of your application.') : tr('app.notNeededEntrysOwn', null, 'Not needed: Entry’s own ID is used. With your own, Discord shows the name you gave your application.')) : tr('app.discordNeedsAnApplication', null, 'Discord needs an Application ID to show a status. Making one is free and takes a minute:') }),
          h(
            'div',
            { class: 'set-inline' },
            appIdInput,
            h('button', { class: 'btn', type: 'button', 'data-focus': 'discordSave', text: tr('app.saveId', null, 'Save ID'), disabled: !canDiscord, onclick: saveAppId }),
            builtIn && ownId ? h('button', { class: 'btn btn-quiet', type: 'button', 'data-focus': 'discordBuiltIn', text: tr('app.useEntrys', null, 'Use Entry’s'), onclick: () => setDiscord({ appId: '', useOwnId: false }, 'discordId') }) : null
          ),
          step('1', tr('app.openDiscordComDevelopers', null, 'Open discord.com/developers/applications in your browser and sign in with your Discord account.')),
          step('2', tr('app.pressNewApplicationAnd', null, 'Press “New Application” and name it Entry. Discord shows this name on your profile.')),
          step('3', tr('app.copyTheApplicationId', null, 'Copy the Application ID from the General Information page, paste it above and press Save ID.'))
        ),
        fold)
      ),
      settingsSection([tr('set.startup', null, 'Startup'), 'Startup'], trayRow.el, startWin.el, startMin ? startMin.el : null, h('p', { class: 'set-desc muted', text: !canStartup ? tr('app.offByDefaultThis', null, 'Off by default. This setting is not available in this version.') : startup.available === false ? tr('app.offByDefaultIt', null, 'Off by default. It takes effect in the installed app, not in this development copy.') : tr('set.offDefault', null, 'Off by default.') })),
      settingsSection(
        [tr('set.updates', null, 'Updates'), 'Updates'],
        updates.el,
        !repo ? h('p', { class: 'set-desc muted', text: tr('app.noUpdateSourceIs', null, 'No update source is set up yet.') }) : !canUpdates ? h('p', { class: 'set-desc muted', text: tr('app.thisSettingIsNot', null, 'This setting is not available in this version.') }) : null,
        upd.kind ? h('p', { class: 'set-desc muted', 'data-copy-kind': upd.kind, text: tr('set.updatesKind', { kind: upd.kind === 'installed' ? tr('set.kindInstalled', null, 'Installed') : upd.kind === 'portable' ? tr('set.kindPortable', null, 'Portable') : tr('set.kindDev', null, 'Development copy') }, 'This copy: ' + upd.kind) }) : null,
        h('p', { class: 'set-desc muted', text: version ? tr('set.version', { v: String(version).replace(/^v?/, 'v') }, `You have Entry ${String(version).replace(/^v?/, 'v')}.`) : tr('app.entrysVersionIsNot', null, 'Entry’s version is not known.') })
      ),
      troubleshootingSection(),
      h(
        'section',
        { class: 'set-section set-legal' },
        h('p', { class: 'set-reads', text: tr('app.entryReadsDataFrom', null, 'Entry reads data from your game. It changes only a few things, and only when you ask: the Dodge button while you hold it and your own game settings when you press Copy settings in Settings sync. It never signs in, plays, picks, queues or chats for you.') }),
        h('p', { class: 'legal', text: tr('app.entryIsntEndorsedBy', null, 'Entry isn’t endorsed by Riot Games and doesn’t reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.') })
      ),
    ];
  }

  // ---------- Settings → Troubleshooting (1.3.4) ----------
  let diagNote = null; // the last button's result, kept across redraws of the sheet

  function diagStatus(d) {
    if (d.status === 'connected') return d.clientOnly ? tr('diag.connectedClient', null, 'Connected (Riot Client only)') : tr('diag.connected', null, 'Connected');
    if (d.status === 'no-game' && d.reason === 'no-tokens') return tr('diag.noTokens', null, 'VALORANT found, sign-in unavailable');
    if (d.status === 'no-game' && d.reason === 'no-region') return tr('diag.noRegion', null, 'VALORANT found, region unknown');
    if (d.status === 'no-game') return tr('diag.noGame', null, 'Riot Client open, VALORANT not found');
    if (d.status === 'no-client') return tr('diag.noClient', null, 'Riot Client not found');
    return tr('diag.error', null, 'Error');
  }

  function diagSource(kind, v) {
    const names = {
      'launch-args': tr('diag.srcLaunch', null, 'game launch'),
      'game-log': tr('diag.srcLog', null, 'game log'),
      'riot-client': tr('diag.srcClient', null, 'Riot Client'),
      saved: tr('diag.srcSaved', null, 'remembered'),
      session: tr('diag.srcGame', null, 'running game'),
      'session-raw': tr('diag.srcClient', null, 'Riot Client'),
      'valorant-api': 'valorant-api.com',
      entitlements: tr('diag.srcClient', null, 'Riot Client'),
      'access-token': tr('diag.srcExchange', null, 'token exchange'),
    };
    return v ? names[v] || v : null;
  }

  function diagTable(d) {
    const c = d.client || {};
    const none = '–';
    const row = (label, value, extra) => h('div', { class: 'diag-row' }, h('dt', { text: label }), h('dd', { text: value || none }, extra ? h('span', { class: 'muted', text: ' (' + extra + ')' }) : null));
    const names = { live: tr('nav.live', null, 'Live match'), career: tr('nav.games', null, 'Career'), store: tr('nav.store', null, 'Store') };
    const errRow = (area) => {
      const e = d.errors && d.errors[area];
      return row(tr('diag.lastError', { page: names[area] }, 'Last error · {page}'), e ? errorReason(e) : tr('diag.noErrors', null, 'None'), e ? errorCodeLine(e) : null);
    };
    const rl = c.rateLimitedUntil && c.rateLimitedUntil > Date.now() ? tr('conn.rateIn', { s: secsTo(c.rateLimitedUntil) }, 'Riot is limiting requests. Retrying in {s}s.') : tr('diag.noErrors', null, 'None');
    const lf = c.lastFailure;
    return h(
      'dl',
      { class: 'diag-table' },
      row(tr('diag.connection', null, 'Connection'), diagStatus(d)),
      row(tr('diag.riotClient', null, 'Riot Client'), c.lockfile ? tr('diag.found', null, 'Found') : tr('diag.notFound', null, 'Not found')),
      row(tr('diag.signIn', null, 'Sign-in'), c.signedIn ? tr('diag.yes', null, 'Yes') : tr('diag.no', null, 'No'), c.signedIn ? diagSource('t', c.tokenSource) : null),
      row(tr('diag.region', null, 'Region / shard'), c.region ? `${String(c.region).toUpperCase()} / ${String(c.shard || '').toUpperCase()}` : null, diagSource('r', c.regionSource)),
      row(tr('diag.version', null, 'Game version'), c.clientVersion, diagSource('v', c.versionSource)),
      row(tr('diag.rateLimit', null, 'Rate limit'), rl),
      lf ? row(tr('diag.lastProblem', null, 'Last connection problem'), kn(lf.message) || lf.code, [lf.step, lf.code].filter(Boolean).join(' · ')) : null,
      errRow('live'),
      errRow('career'),
      errRow('store')
    );
  }

  function troubleshootingSection() {
    const box = h('div', { class: 'diag', 'aria-live': 'polite' }, h('p', { class: 'muted', text: tr('diag.loading', null, 'Checking the connection…') }));
    const note = h('p', { class: 'set-desc diag-note', text: diagNote || '' });
    const fill = (d) => {
      if (!d || typeof d !== 'object') {
        box.replaceChildren(h('p', { class: 'muted', text: tr('diag.unavailable', null, 'Troubleshooting isn’t available in this version.') }));
        return;
      }
      box.replaceChildren(diagTable(d));
    };
    const say = (text) => {
      diagNote = text;
      note.textContent = text;
    };
    if (typeof api.diagnostics === 'function') api.diagnostics().then(fill, () => fill(null));
    else fill(null);
    const reconnect = reconnectButton((d) => {
      fill(d);
      say(d && d.status === 'connected' ? tr('diag.reconnected', null, 'Reconnected.') : tr('diag.stillNot', null, 'Still not connected. The table above says which step failed.'));
      render();
    });
    const openLogs = h('button', {
      class: 'btn btn-quiet',
      type: 'button',
      text: tr('diag.openLogs', null, 'Open log folder'),
      disabled: typeof api.openLogFolder !== 'function',
      onclick: async () => {
        const r = await api.openLogFolder().catch(() => null);
        if (!r || !r.ok) say(tr('diag.openFailed', null, 'Couldn’t open the log folder.'));
      },
    });
    const copy = h('button', {
      class: 'btn btn-quiet',
      type: 'button',
      text: tr('diag.copy', null, 'Copy diagnostics'),
      disabled: typeof api.copyDiagnostics !== 'function',
      onclick: async () => {
        const r = await api.copyDiagnostics().catch(() => null);
        say(r && r.ok ? tr('diag.copied', null, 'Copied. Paste it into your bug report; it has no passwords, tokens or account IDs.') : tr('diag.copyFailed', null, 'Couldn’t copy the diagnostics.'));
      },
    });
    return settingsSection(
      [tr('diag.title', null, 'Troubleshooting'), 'Troubleshooting'],
      box,
      h('div', { class: 'set-inline diag-actions' }, reconnect, openLogs, copy),
      note,
      h('p', { class: 'set-desc muted', text: tr('diag.about', null, 'Reconnect reads the Riot Client, your sign-in, region and game version again. Entry keeps a short log of how connecting went in its log folder, without passwords, tokens or account IDs.') })
    );
  }

  function drawBody(body, focusKey) {
    body.replaceChildren(...buildSheetBody(body).flat(3).filter(Boolean));
    if (focusKey) {
      const el = body.querySelector(`[data-focus="${focusKey}"]`);
      if (el && !el.disabled) el.focus();
    }
  }

  function focusables() {
    if (!$sheet) return [];
    return [...$sheet.querySelectorAll('button, input, textarea, select, a[href], [tabindex]:not([tabindex="-1"])')].filter((el) => !el.disabled && el.getClientRects().length);
  }

  function sheetKeys(e) {
    if (!$sheet) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeSettings();
      return;
    }
    if (e.key !== 'Tab') return;
    const list = focusables();
    if (!list.length) return;
    const first = list[0];
    const last = list[list.length - 1];
    if (!$sheet.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
    } else if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  /** Opens the Settings sheet; `section` (e.g. 'discord') scrolls to that part. */
  function openSettings(section) {
    const scrollTo = typeof section === 'string' ? section : null;
    if ($sheet) {
      if (scrollTo) showSection(scrollTo);
      return;
    }
    sheetReturn = document.activeElement;
    const body = h('div', { class: 'sheet-body' });
    sheetBody = body;
    const panel = h(
      'div',
      { class: 'sheet panel', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sheetTitle' },
      h('div', { class: 'sheet-head' }, h('h2', { id: 'sheetTitle', text: tr('set.title', null, 'Settings') }), h('button', { class: 'icon-btn', type: 'button', 'aria-label': tr('set.close', null, 'Close settings'), title: tr('lg.close', null, 'Close'), onclick: closeSettings }, icon('close'))),
      body
    );
    $sheet = h('div', {
      class: 'sheet-backdrop',
      onmousedown: (e) => {
        if (e.target === $sheet) closeSettings();
      },
    }, panel);
    document.body.append($sheet);
    document.addEventListener('keydown', sheetKeys);
    for (const el of document.querySelectorAll('body > .side, body > .main')) el.setAttribute('aria-hidden', 'true');
    drawBody(body);
    const first = focusables()[1] || focusables()[0];
    if (first) first.focus();
    if (scrollTo) showSection(scrollTo);
    loadSettings().then(() => {
      if (!$sheet) return;
      const active = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.focus : null;
      drawBody(body, active);
      if (scrollTo) showSection(scrollTo);
    });
  }

  function showSection(key) {
    if (key === 'agent-select') key = 'live-match'; // the Dodge switch moved to Live match in 1.2.1
    const el = sheetBody && sheetBody.querySelector(`[data-section="${key}"]`);
    if (el) el.scrollIntoView({ block: 'start' });
  }

  function closeSettings() {
    if (!$sheet) return;
    document.removeEventListener('keydown', sheetKeys);
    $sheet.remove();
    $sheet = null;
    sheetSync = null;
    sheetBody = null;
    for (const t of discordFollow) clearTimeout(t);
    discordFollow = [];
    for (const el of document.querySelectorAll('body > .side, body > .main')) el.removeAttribute('aria-hidden');
    if (sheetReturn && document.contains(sheetReturn)) sheetReturn.focus();
    sheetReturn = null;
  }

  // ---------- sidebar extras (added here so index.html stays simple) ----------
  document.querySelectorAll('.nav-item[data-view="about"], .nav-item[data-view="lineups"], .nav-item[data-view="proto"], .demo-toggle').forEach((b) => b.remove());
  const $foot = document.querySelector('.side-foot');
  if ($foot) {
    const gear = h('button', { class: 'gear-btn gear-labelled', type: 'button', title: tr('nav.settings', null, 'Settings'), 'data-i18n-title': 'nav.settings', onclick: openSettings }, icon('gear'), h('span', { class: 'gear-text', 'data-i18n': 'nav.settings', text: tr('nav.settings', null, 'Settings') }));
    $foot.append(h('div', { class: 'side-tools' }, gear));
  }

  const STORE_TIMER_MS = 2 * 60 * 60 * 1000; // the sidebar timer shows for the last two hours

  /** Time left as h:mm:ss, for the sidebar's store timer. */
  function shortClock(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  const $storeNav = document.querySelector('.nav-item[data-view="store"]');

  function renderNavExtras() {
    const store = $storeNav;
    if (!store) return;
    const connected = !!(snap && snap.status === 'connected');
    const active = connected && nightActive(snap.store);
    let pill = store.querySelector('.nav-pill');
    if (active && !pill) {
      pill = h('span', { class: 'nav-pill', title: tr('app.theNightMarketIs', null, 'The Night Market is open'), text: tr('nav.nightMarket', null, 'Night Market') });
      // the pill sits before the timer when both show
      store.insertBefore(pill, store.querySelector('.nav-timer'));
    } else if (!active && pill) pill.remove();
    if (pill && pill.textContent !== tr('nav.nightMarket', null, 'Night Market')) pill.textContent = tr('nav.nightMarket', null, 'Night Market');

    // Daily store reset: a timer for the last two hours, gone otherwise.
    const ends = connected && snap.store ? Number(snap.store.dailyEndsAt) : NaN;
    const left = ends - Date.now();
    let timer = store.querySelector('.nav-timer');
    if (left > 0 && left <= STORE_TIMER_MS) {
      const text = shortClock(left);
      if (!timer) {
        timer = h('span', { class: 'nav-timer', title: tr('top.storeResetsTitle', null, 'Time until the daily store resets') });
        store.append(timer);
      }
      if (timer.textContent !== text) timer.textContent = text;
    } else if (timer) timer.remove();
  }

  // ---------- "copy your settings to this account?" bar (under the top bar) ----------
  // Shown when the main process offers it (snapshot.syncOffer): another account signed in and a
  // default settings profile exists that hasn't been copied to it. One button copies everything.
  const offerDone = new Set(); // offers answered in this session ("Not now" or copied)
  let offerState = null; // { key, phase: 'busy'|'done'|'undone'|'error', text, backupId, offer }

  if ($offer) {
    const stack = $offer.parentElement;
    if (stack) stack.style.minWidth = '0';
    // Slim, flat, theme tokens only (so dark mode follows).
    Object.assign($offer.style, {
      display: '',
      alignItems: 'center',
      gap: '12px',
      flexWrap: 'wrap',
      padding: '8px 24px',
      background: 'var(--accent-tint)',
      borderBottom: '1px solid var(--accent-line)',
      color: 'var(--text)',
      fontSize: '13px',
    });
  }

  const offerKey = (o) => `${o.profileId}|${o.account}`;

  function offerButton(text, onclick, quiet, disabled) {
    const b = h('button', { class: 'btn' + (quiet ? ' btn-quiet' : ''), type: 'button', text, onclick, disabled: !!disabled });
    b.style.padding = '5px 14px';
    b.style.fontSize = '12.5px';
    return b;
  }

  async function offerCopy(o) {
    const key = offerKey(o);
    offerState = { key, phase: 'busy', offer: o };
    renderOffer();
    let r = null;
    try {
      r = typeof api.syncApply === 'function' ? await api.syncApply(o.profileId) : { ok: false, message: tr('app.settingsSyncIsNot', null, 'Settings sync is not available in this version.') };
    } catch {
      r = null;
    }
    if (!offerState || offerState.key !== key) return;
    if (r && r.ok) {
      offerDone.add(key);
      offerState = { key, phase: 'done', offer: o, backupId: r.backupId || null, text: tr('app.copiedYourSettingsTo', { profileName: o.profileName, account: o.account }, 'Copied your “{profileName}” settings to {account}. They’re in the game the next time VALORANT starts.') };
    } else {
      offerState = { key, phase: 'error', offer: o, text: kn(r && r.message) || tr('app.couldntCopyTheSettings', null, 'Couldn’t copy the settings. Try again in a moment.') };
    }
    renderOffer();
  }

  async function offerUndo() {
    const st = offerState;
    if (!st || !st.backupId || typeof api.syncUndo !== 'function') return;
    offerState = Object.assign({}, st, { phase: 'busy' });
    renderOffer();
    let r = null;
    try {
      r = await api.syncUndo(st.backupId);
    } catch {
      r = null;
    }
    offerState = r && r.ok
      ? { key: st.key, phase: 'undone', offer: st.offer, text: tr('app.putBackTheSettings', { account: st.offer.account }, 'Put back the settings {account} had before.') }
      : Object.assign({}, st, { phase: 'done', text: kn(r && r.message) || tr('app.couldntUndoThatSettings', null, 'Couldn’t undo that. Settings sync has the backup.') });
    renderOffer();
  }

  function offerNotNow(o) {
    offerDone.add(offerKey(o));
    offerState = null;
    if (typeof api.syncDismiss === 'function') api.syncDismiss().catch(() => {});
    renderOffer();
  }

  function renderOffer() {
    if (!$offer) return;
    const live = snap && snap.status === 'connected' && snap.syncOffer && snap.syncOffer.profileId ? snap.syncOffer : null;
    // A finished copy keeps its message until closed; anything else follows the snapshot.
    let st = offerState;
    if (st && st.phase !== 'done' && st.phase !== 'undone' && (!live || offerKey(live) !== st.key)) st = offerState = null;
    const o = st ? st.offer : live && !offerDone.has(offerKey(live)) ? live : null;
    if (!o) {
      if (!$offer.hidden) {
        $offer.hidden = true;
        $offer.style.display = 'none';
        $offer.replaceChildren();
      }
      return;
    }
    const kids = [];
    const text = h('span', { role: 'status' });
    text.style.flex = '1 1 320px';
    text.style.minWidth = '0';
    const close = () => {
      offerState = null;
      renderOffer();
    };
    if (!st || st.phase === 'error' || (st.phase === 'busy' && !st.backupId)) {
      const busy = st && st.phase === 'busy';
      text.append(tr('app.signedInAsCopy', { account: o.account, profileName: o.profileName }, 'Signed in as {account}. Copy your “{profileName}” settings to this account?'));
      if (st && st.phase === 'error') {
        const err = h('span', { text: ' ' + st.text });
        err.style.color = 'var(--bad-ink)';
        err.style.fontWeight = '600';
        text.append(err);
      }
      kids.push(text, offerButton(busy ? tr('app.copying', null, 'Copying…') : tr('app.copySettings', null, 'Copy settings'), () => offerCopy(o), false, busy), offerButton(tr('app.notNow', null, 'Not now'), () => offerNotNow(o), true, busy));
    } else if (st.phase === 'busy') {
      text.append(tr('app.puttingTheOldSettings', null, 'Putting the old settings back…'));
      kids.push(text);
    } else {
      const ok = h('strong', { text: st.text });
      ok.style.color = st.phase === 'done' ? 'var(--good-ink)' : 'var(--text)';
      text.append(ok);
      kids.push(text);
      if (st.phase === 'done' && st.backupId && typeof api.syncUndo === 'function') kids.push(offerButton(tr('app.undo', null, 'Undo'), offerUndo, true));
      kids.push(offerButton(tr('lg.close', null, 'Close'), close, true));
    }
    $offer.replaceChildren(...kids);
    $offer.hidden = false;
    $offer.style.display = 'flex';
  }


  // ---------- update card (top right) ----------
  // Portable copy: "New update available" with Download (the release page), once per app open,
  // gone after a minute. Installed copy: "Downloading update · 42%", then "Update ready" with
  // Restart; both stay until closed (the update installs when Entry quits anyway).
  const UPDATE_SHOW_MS = 60 * 1000;
  const UPDATE_SEEN_KEY = 'scoutboard.updateShown'; // per window session: a reload doesn't show it again
  const UN = () => window.ScoutUpdateNote || null;
  let update = null; // the normalized state while the card is up
  let updateTimer = null;
  let updateClosed = ''; // "state:version" the user closed
  let $update = null;

  function updateSeen(version) {
    try {
      return sessionStorage.getItem(UPDATE_SEEN_KEY) === String(version);
    } catch {
      return false;
    }
  }
  function showUpdate(u) {
    if (!UN()) return;
    const n = UN().normalize(u);
    if (!n) return;
    if (n.state === 'note') {
      if (update || updateSeen(n.version)) return;
      try {
        sessionStorage.setItem(UPDATE_SEEN_KEY, n.version);
      } catch {
        /* the note still shows once */
      }
      clearTimeout(updateTimer);
      updateTimer = setTimeout(hideUpdate, UPDATE_SHOW_MS);
    } else {
      if (updateClosed === n.state + ':' + n.version) return;
      clearTimeout(updateTimer); // never auto-hidden while downloading or ready
      updateTimer = null;
    }
    const same = update && update.state === n.state && update.version === n.version && $update && $update.isConnected;
    update = n;
    if (same) updateNote(); // progress: change the text in place (no re-insert, no replayed animation)
    else if (snap) renderTop();
  }
  function hideUpdate() {
    clearTimeout(updateTimer);
    updateTimer = null;
    if (!update) return;
    if (update.state !== 'note') updateClosed = update.state + ':' + update.version;
    update = null;
    if ($update) $update.remove();
    if (snap) renderTop();
  }
  function updateAction() {
    const u = update;
    if (!u) return;
    if (u.state === 'ready') {
      if (typeof api.installUpdate === 'function') api.installUpdate().catch(() => {});
      return;
    }
    if (u.state === 'note' && u.url) {
      const opener = api.openUpdate || api.openRelease;
      if (typeof opener === 'function') opener(u.url).catch(() => {});
    }
  }
  function updateNote() {
    if (!update || !UN()) return null;
    if (!$update) {
      const label = h('span', { class: 'update-pill-label' });
      const action = h('button', { class: 'update-pill-action', type: 'button', onclick: updateAction });
      const close = h('button', { class: 'update-pill-close', type: 'button', onclick: hideUpdate }, icon('close'));
      $update = h('div', { class: 'update-pill', role: 'status' }, icon('arrowUp'), label, action, close);
      Object.assign($update, { label, action, close });
    }
    const txt = UN().noteText(update, tr);
    $update.dataset.state = update.state;
    $update.label.textContent = txt.text;
    const canAct = txt.action === 'restart' ? typeof api.installUpdate === 'function' : txt.action === 'download' && (typeof api.openUpdate === 'function' || typeof api.openRelease === 'function');
    $update.action.hidden = !txt.action;
    $update.action.textContent = txt.actionText || '';
    $update.action.disabled = !canAct;
    $update.action.title = txt.action === 'restart' ? tr('upd.restartTitle', null, 'Restart Entry and install the update') : canAct ? tr('upd.downloadTitle', null, 'Open the release page in your browser') : '';
    const hide = tr('upd.hide', null, 'Hide');
    $update.close.title = hide;
    $update.close.setAttribute('aria-label', hide);
    return $update;
  }
  if (typeof api.onUpdate === 'function') api.onUpdate(showUpdate);
  if (typeof api.getUpdate === 'function') {
    // in case the check finished before this window was listening
    Promise.resolve()
      .then(() => api.getUpdate())
      .then((u) => u && showUpdate(u))
      .catch(() => {});
  }

  // ---------- chrome ----------
  /** The rank in the top bar: your own match history on the Competitive tab. Nothing if Matches is off. */
  function openCareer() {
    if (!tabOn('games')) return;
    ensurePage('games').then((ok) => {
      if (!ok) return;
      if (window.ScoutMatches && typeof window.ScoutMatches.career === 'function') window.ScoutMatches.career();
      if (view === 'games') render();
      else go('games');
    });
  }
  function renderTop() {
    const kids = [];
    const a = snap.account;
    if (snap.status === 'connected' && a) {
      const t = a.rank ? tierInfo(a.rank.tier) : null;
      const data = a.rank ? tierData(a.rank.tier) : null;
      // Your rank opens your career: Matches on the Competitive tab. Off in Settings → not a button.
      const careerOn = tabOn('games');
      kids.push(
        h(
          careerOn ? 'button' : 'div',
          careerOn ? { class: 'me me-career', type: 'button', 'aria-label': tr('top.career', null, 'Open your career'), title: tr('top.career', null, 'Open your career'), onclick: openCareer } : { class: 'me' },
          rankPill(a.rank),
          a.level != null ? h('span', { class: 'chip me-level', title: tr('top.levelTitle', null, 'Account level'), text: tr('top.level', { n: a.level }, `Level ${a.level}`) }) : null,
          a.rank && a.rank.tier >= 3 && a.rank.tier < 24
            ? h('div', { class: 'meter', title: tr('top.rrOf', { rr: a.rank.rr }, `${a.rank.rr} of 100 rating`), vars: { '--rank': (data && data.color) || t.color, '--fill': Math.max(0, Math.min(100, a.rank.rr)) + '%' } }, h('span', { class: 'meter-fill' }), h('span', { class: 'meter-text', text: tr('app.rr2', { rr: a.rank.rr }, '{rr} / 100 RR') }))
            : a.rank && a.rank.tier >= 24
              ? h('span', { class: 'chip me-rr', title: leaderboardPos(a.rank) ? tr('app.yourPlaceOnThe', null, 'Your place on the leaderboard, and your rating') : tr('app.yourRating', null, 'Your rating'), text: rrText(a.rank) })
              : null
        )
      );
      // A2: the rest of the bar, compact: session W–L, wallet VP, store reset, Game mode.
      const info = [];
      const ranked = (snap.matches && snap.matches.items) || [];
      if (ranked.length) {
        const ses = sessionRecord(ranked);
        if (ses.wins || ses.losses) info.push(h('span', { class: 'chip top-chip top-wl', title: tr('top.sessionTitle', null, 'Ranked wins and losses in the last 6 hours') }, h('span', { class: 'top-k', text: tr('top.session', null, 'Session') }), h('span', { class: 'session-wl' }, h('span', { text: String(ses.wins) }), h('span', { class: 'session-wl-sep', text: '–' }), h('span', { text: String(ses.losses) }))));
      }
      const st = snap.store;
      if (st && st.wallet && Number.isFinite(st.wallet.vp)) info.push(h('span', { class: 'chip top-chip', title: tr('top.vpTitle', null, 'VALORANT Points in your wallet') }, h('span', { class: 'top-k', text: 'VP' }), h('strong', { text: num(st.wallet.vp) })));
      if (st && st.dailyEndsAt > Date.now()) info.push(h('span', { class: 'chip top-chip', title: tr('top.storeResetsTitle', null, 'Time until the daily store resets') }, h('span', { class: 'top-k', text: tr('top.storeResets', null, 'Store resets') }), h('span', { class: 'countdown', 'data-ends': st.dailyEndsAt, text: countdown(st.dailyEndsAt - Date.now()) })));
      const live = snap.live;
      if (gameModeOn() && live && (live.phase === 'pregame' || live.phase === 'ingame')) info.push(h('span', { class: 'chip top-chip top-game', title: tr('top.gameModeTitle', null, 'Game mode: background work is paused until the match ends') }, tr('top.gameMode', null, 'Game mode')));
      if (info.length) kids.push(h('div', { class: 'top-info' }, info));
    } else {
      kids.push(h('div', { class: 'me' }, h('span', { class: 'muted me-off', text: tr('top.notConnected', null, 'Not connected') })));
    }
    const tools = [];
    const note = updateNote();
    if (note) tools.push(note);
    if (tools.length) {
      // right-hand group: update note (top right)
      if (!$topTools) {
        $topTools = h('div', { class: 'top-tools' });
      }
      // only when something changed: re-inserting the card would replay its animation
      const cur = Array.from($topTools.children);
      if (cur.length !== tools.length || cur.some((c, i) => c !== tools[i])) $topTools.replaceChildren(...tools);
      kids.push($topTools);
    }
    $top.replaceChildren(...kids);
  }
  let $topTools = null;

  function renderConn() {
    let cls = 'off';
    let text = tr('conn.off', null, 'VALORANT not running');
    if (snap.status === 'connected') {
      cls = snap.message ? 'warn' : 'on';
      text = snap.clientOnly ? tr('conn.clientOnly', null, 'Riot Client only') : tr('conn.connected', null, 'Connected') + (snap.account && snap.account.region ? ' · ' + snap.account.region.toUpperCase() : '');
    } else if (snap.status === 'no-game' && (snap.reason === 'no-tokens' || snap.reason === 'no-region')) {
      // VALORANT is there, but Entry can't use it yet: not the same as waiting for it.
      cls = 'warn';
      text = tr('conn.trouble', null, 'Having trouble');
    } else if (snap.status === 'no-game') {
      cls = 'warn';
      text = tr('conn.waiting', null, 'Waiting for VALORANT');
    } else if (snap.status === 'error') {
      cls = 'warn';
      text = tr('conn.trouble', null, 'Having trouble');
    }
    if ($conn) {
      $conn.className = 'conn conn-' + cls;
      const label = $conn.querySelector('.conn-text');
      if (label) label.textContent = text;
      $conn.title = kn(snap.message) || (snap.status === 'connected' && snap.clientOnly ? tr('app.valorantIsntRunningStore', null, 'VALORANT isn’t running. Store, matches and friends work from the Riot Client; Live match needs the game.') : '');
    }
    if (sheetSync) sheetSync();
  }

  // These pages draw themselves and keep their own state.
  const SELF_DRAWN = new Set(['friends', 'accounts', 'sync', 'dodgelog', 'reaction', 'crosshair', 'aimroutines', 'board', 'replays', 'autopause', 'pastnames']);
  // Pages that show something about the signed-in account: drawn again when it changes.
  const ACCOUNT_PAGES = new Set(['accounts', 'sync', 'dodgelog', 'friends']);
  let mounted = null; // the view that is in the page right now

  /**
   * Redraw the window. A snapshot arriving while a self-drawn page (Friends, Lineups,
   * Accounts) is open only updates the top bar and sidebar, so typing and whatever
   * is open there aren't disturbed; those pages call ScoutUI.render() themselves when their
   * own content changes.
   */
  function render(opts) {
    if (!snap) return;
    const fromSnapshot = !!(opts && opts.fromSnapshot === true);
    document.querySelectorAll('.nav-item[data-view]').forEach((b) => {
      const on = b.dataset.view === view;
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    renderTop();
    renderConn();
    renderNavExtras();
    renderOffer();
    // Another account signed in: the account pages show other data now, so they are drawn
    // again unless the user is in the middle of typing.
    const act = document.activeElement;
    const typing = !!act && $view.contains(act) && (act.tagName === 'INPUT' || act.tagName === 'TEXTAREA' || act.tagName === 'SELECT');
    const redrawOwn = sourceChanged && ACCOUNT_PAGES.has(view) && !typing;
    sourceChanged = false;
    if (fromSnapshot && SELF_DRAWN.has(view) && mounted === view && $view.childElementCount && !redrawOwn) return;
    if (dodgeHolding && view === 'live') {
      dodgePending = true; // redraw once the button is let go
      return;
    }
    if (!pageReady(view)) {
      // First time this tab is opened: fetch its script and stylesheet, then draw it.
      const name = view;
      mounted = null;
      $view.replaceChildren(h('div', { class: 'page-loading', role: 'status', 'aria-busy': 'true', 'aria-label': tr('app.loading', null, 'Loading') }));
      ensurePage(name).then(() => {
        if (view === name && mounted !== name) render();
      });
      return;
    }
    const body = view === 'store' ? viewStore() : OWN_PAGES()[view] ? viewOwn(view) : viewLive();
    const scroll = $view.scrollTop;
    const kids = [body].flat(3).filter(Boolean);
    const keep = lgPanel && lgPanel.parentNode === $view && kids.includes(lgPanel) ? lgPanel : null;
    if (keep) {
      // the games panel stays where it is, so a run (and Neon Rush's captured mouse) isn't interrupted
      for (const c of [...$view.childNodes]) if (c !== keep) c.remove();
      const i = kids.indexOf(keep);
      keep.before(...kids.slice(0, i));
      keep.after(...kids.slice(i + 1));
    } else $view.replaceChildren(...kids);
    $view.scrollTop = scroll;
    mounted = view;
  }

  // What a snapshot shows, without its timestamp: polling often brings the same thing again.
  let lastShown = null;
  let lastSource = null; // which account is signed in ('Name#TAG', or '' for none)
  let sourceChanged = false;
  function signature(s) {
    try {
      return JSON.stringify(Object.assign({}, s, { updatedAt: undefined }));
    } catch {
      return null;
    }
  }

  function apply(next) {
    if (next) {
      const sig = signature(next);
      snap = next;
      // Nothing changed since the last one: leave the page as it is.
      if (sig !== null && sig === lastShown) return;
      lastShown = sig;
      const source = next.status === 'connected' && next.account ? `${next.account.name || ''}#${next.account.tag || ''}` : '';
      if (lastSource !== null && source !== lastSource) sourceChanged = true;
      lastSource = source;
      rushStep(); // Neon Rush on Live match follows the game even while another tab is open
    }
    render({ fromSnapshot: true });
  }

  // ---------- wiring ----------
  function go(next) {
    const from = view;
    const to = next === 'about' ? 'live' : next;
    if (to !== 'live' && !tabOn(to)) return false; // that tab is turned off in Settings
    view = to;
    mounted = null;
    $view.scrollTop = 0;
    render();
    // Pages that poll or animate (Friends, Replays) stop when they're left.
    if (from !== view) {
      try {
        window.dispatchEvent(new CustomEvent('scout:view', { detail: { view, from } }));
      } catch {
        /* a page's listener failing must not break navigation */
      }
    }
    return true;
  }
  // One listener on the sidebar: it runs after a page's own listener on its item (Accounts and
  // Friends go back to their list there), whenever that page's script was loaded.
  if ($nav) {
    $nav.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('.nav-item[data-view]') : null;
      if (!b || !$nav.contains(b)) return;
      // The Matches item always goes back to the list, even from an open scoreboard.
      if (b.dataset.view === 'games' && window.ScoutMatches && typeof window.ScoutMatches.reset === 'function') window.ScoutMatches.reset();
      go(b.dataset.view);
    });
  }


  // The one clock in the window: countdowns on the page and the store timer in the sidebar.
  // It only runs while the window can be seen.
  function tick() {
    document.querySelectorAll('.countdown[data-ends]').forEach((el) => {
      const text = countdown(Number(el.dataset.ends) - Date.now());
      if (el.textContent !== text) el.textContent = text;
    });
    // the Night Market pill and the store timer come and go by themselves
    if (snap) renderNavExtras();
  }
  let ticker = null;
  function syncTicker() {
    if (document.hidden) {
      if (ticker !== null) clearInterval(ticker);
      ticker = null;
    } else if (ticker === null) {
      tick(); // catch up straight away after being hidden
      ticker = setInterval(tick, 1000);
    }
  }
  document.addEventListener('visibilitychange', syncTicker);
  syncTicker();

  loadSettings().then(() => {
    if (snap) apply();
  });
  api.onSnapshot(apply);
  api.getSnapshot().then(apply);
})();
