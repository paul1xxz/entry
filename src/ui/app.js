(() => {
  'use strict';
  const api = window.scoutboard;
  /** UI text in the chosen language (i18n.js), English when it isn't loaded. */
  const tr = (key, vars, fallback) => (window.ScoutI18n ? window.ScoutI18n.t(key, vars, fallback) : fallback);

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
    ':where(.top-tools){display:flex;align-items:center;gap:10px;flex:none;margin-left:auto;min-width:0}',
    ':where(.update-pill){display:inline-flex;align-items:center;gap:2px;padding:2px 4px 2px 12px;border-radius:var(--pill);background:var(--accent-soft);color:var(--accent-strong);font-size:12.5px;font-weight:600;white-space:nowrap}',
    ':where(.update-pill-open){display:inline-flex;align-items:center;gap:6px;padding:4px 0;border:0;background:none;color:inherit;font:inherit;cursor:pointer}',
    ':where(.update-pill-open:disabled){cursor:default}',
    ':where(.update-pill-close){display:inline-grid;place-items:center;width:24px;height:24px;padding:0;border:0;border-radius:50%;background:none;color:inherit;cursor:pointer}',
    ':where(.update-pill-close:hover){background:var(--accent-soft-hover)}',
    ':where(.update-pill .ico){width:15px;height:15px}',
    ':where(.update-pill-close .ico){width:13px;height:13px}',
    ':where(.match-server){padding:2px 10px;border-radius:var(--pill);background:var(--surface-2);color:var(--muted);font-size:12.5px;font-weight:500;white-space:nowrap}',
    // copy / tracker icons beside a visible player name
    ':where(.id-icons){display:inline-flex;align-items:center;gap:1px;margin-left:5px;vertical-align:middle}',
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
    // Ranked history: rank and rating in one column, three summary figures
    ':where(.rank-after){display:flex;align-items:center;gap:8px;min-width:0}',
    ':where(.session-wl){display:inline-flex;align-items:baseline;gap:6px}',
    ':where(.session-wl-sep){color:var(--muted);font-weight:400}',
    ':where(.stat-sub){font-size:12px}',
  ];
  // These two change a layout the stylesheet already sets, so they need its weight
  // (.stats.stats-3 and .mrow.mrow-ranked in style.css override them, coming later).
  const BASE_CSS_OVER = [
    '.stats.stats-3{grid-template-columns:repeat(3,minmax(0,1fr))}',
    '.mrow.mrow-ranked{grid-template-columns:minmax(140px,1.2fr) minmax(160px,1.2fr) minmax(200px,1fr) 90px}',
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
  const DIVISIONS = [
    ['Iron', '#6e7681'],
    ['Bronze', '#a8754a'],
    ['Silver', '#8e9aa8'],
    ['Gold', '#d0a12a'],
    ['Platinum', '#2a9fa6'],
    ['Diamond', '#a06be6'],
    ['Ascendant', '#1c9e5f'],
    ['Immortal', '#c8375a'],
  ];
  function tierInfo(t) {
    if (!t || t < 3) return { name: 'Unranked', color: '#9a93a3' };
    if (t >= 27) return { name: 'Radiant', color: '#e0b032' };
    const d = DIVISIONS[Math.min(DIVISIONS.length - 1, Math.floor((t - 3) / 3))];
    return { name: `${d[0]} ${((t - 3) % 3) + 1}`, color: d[1] };
  }

  const num = (n) => (n == null ? '–' : Number(n).toLocaleString('en-US'));

  function countdown(ms) {
    if (ms <= 0) return 'now';
    const s = Math.floor(ms / 1000);
    const d = Math.floor(s / 86400);
    const hh = String(Math.floor((s % 86400) / 3600)).padStart(2, '0');
    const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return (d ? `${d}d ` : '') + `${hh}:${mm}:${ss}`;
  }

  function ago(ts) {
    if (!ts) return '';
    const m = Math.max(0, Math.floor((Date.now() - ts) / 60000));
    if (m < 60) return `${m || 1} min ago`;
    const hrs = Math.floor(m / 60);
    if (hrs < 24) return `${hrs} h ago`;
    const days = Math.floor(hrs / 24);
    return days === 1 ? 'yesterday' : `${days} days ago`;
  }

  function fmtDate(ts) {
    return ts ? new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '?';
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
  const TABS = [
    ['games', 'Matches', 'Your recent matches with scoreboards.'],
    ['matches', 'Ranked history', 'Rating changes in your competitive games.'],
    ['dodgelog', 'Dodge log', 'Dodges and queue delays.'],
    ['replays', 'Replays', '2D replays of your matches, with notes.'],
    ['board', 'Strategy board', 'Draw plays on the maps.'],
    ['reaction', 'Reaction test', 'Reaction and aim tests.'],
    ['crosshair', 'Crosshair', 'Make a crosshair and copy its code.'],
    ['aimroutines', 'Aim routines', 'Aim-trainer playlists pros use, with share codes to copy.'],
    ['accounts', 'Accounts', 'Your saved accounts and their match history.'],
    ['friends', 'Friends', 'Who’s online and what they’re doing. Reads only while the page is open.'],
    ['store', 'Store', 'Daily offers and the Night Market.'],
    ['sync', 'Settings sync', 'Copy your game settings to another account.'],
    ['autopause', 'Auto-pause', 'Pause music and videos when a match loads.'],
  ];
  const TAB_KEYS = new Set(TABS.map((t) => t[0]));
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
      if (tabOn(key) || !pagesReady.has(key) || !OWN_PAGES[key]) continue;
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
    const chip = h('span', { class: 'agent' + (agent ? '' : ' agent-empty'), title: agent ? agent.name : 'No agent yet' });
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
      const note = h('div', { class: 'tray-note', role: 'status' }, h('span', { text: tr('tray.note', null, 'Entry is still running in the tray.') }), h('span', { class: 'muted', text: ' Quit from the tray icon’s menu, or turn off Close to tray in Settings.' }), h('button', { class: 'btn btn-quiet', type: 'button', text: 'OK', onclick: () => note.remove() }));
      document.body.append(note);
      setTimeout(() => note.remove(), 12000);
    });
  }

  window.ScoutUI = { h, icon, rankPill, tierIcon, agentChip, mapThumb, tierInfo, ago, fmtDate, num, countdown, go, render, statsCard, formPips, idIcons, rrText, leaderboardPos, tabOn, openSettings: (section) => openSettings(section), snap: () => snap, view: () => view };
  // A new language: the sidebar is re-labelled by i18n.js; the top bar and page are drawn again.
  window.addEventListener('scout:lang', () => {
    try {
      if (snap) render();
    } catch {
      /* the next snapshot draws it */
    }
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
  const openMatch = (id) => {
    if (!id || !canOpenMatch()) return;
    ensurePage('games').then(() => {
      if (window.ScoutMatches && typeof window.ScoutMatches.open === 'function') window.ScoutMatches.open(id);
    });
  };

  const GROUP_COLORS = ['#12a150', '#3b82f6', '#e83e8c', '#d97706', '#8b5cf6', '#ea580c'];

  function groupBadge(g) {
    if (!g) return null;
    const others = g.size - 1;
    const label = g.mine ? 'Your party' : 'Group ' + String.fromCharCode(64 + g.n);
    const title = g.mine ? `Queued together with you (${g.size} in the party)` : `Queued together with ${others} other player${others === 1 ? '' : 's'} in this match`;
    return h('span', { class: 'badge badge-group', title, vars: { '--group': GROUP_COLORS[g.n % GROUP_COLORS.length] } }, h('span', { class: 'group-dot' }), `${label} · ${g.size}`);
  }

  const FORM_GAMES = 10;
  function formPips(all) {
    const form = Array.isArray(all) ? all.slice(-FORM_GAMES) : [];
    if (!form.length) return h('span', { class: 'muted', text: '–' });
    const words = form.map((v) => (v > 0 ? '+' + v : v < 0 ? '−' + Math.abs(v) : '0')).join(', ');
    return h(
      'span',
      { class: 'form', role: 'img', title: `Rating change in the last ${form.length} ranked games, oldest first: ${words}`, 'aria-label': `Last ${form.length} ranked games: ${words}` },
      form.map((v) => h('span', { class: 'pip ' + (v > 0 ? 'pip-up' : v < 0 ? 'pip-down' : 'pip-flat') }))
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
    const copyTitle = `Copy ${id}`;
    const linkTitle = `Open ${id} on tracker.gg (in your browser)`;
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
      btn.title = ok ? 'Copied' : 'Couldn’t copy';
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
        btn.title = 'Couldn’t open tracker.gg';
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
    return (pos ? `#${num(pos)} · ` : '') + `${rank.rr} RR`;
  }
  /** The rating beside a rank picture in a table: the number, with the leaderboard place when known. */
  function rrCell(rank) {
    if (!rank || !(rank.tier >= 3)) return null;
    const pos = leaderboardPos(rank);
    if (!pos) return h('span', { class: 'rr muted', text: `${rank.rr}` });
    return h('span', { class: 'rr-lb muted', title: `Number ${num(pos)} on the leaderboard, ${rank.rr} RR` }, h('span', { class: 'lb-pos', text: `#${num(pos)}` }), ` · ${rank.rr} RR`);
  }

  // ---------- live match ----------
  const expanded = new Set();
  let expandedFor = null;

  function statCell(p, pick) {
    const st = p.stats;
    if (!st || st.status === 'queued' || st.status === 'loading') return h('span', { class: 'muted loading-dots', title: 'Loading recent games', text: '···' });
    if (st.status !== 'ready' || !st.games) return h('span', { class: 'muted', title: st.status === 'failed' ? 'Could not load recent games' : 'No recent competitive games', text: '–' });
    return pick(st);
  }

  function statsCard(p) {
    const st = p.stats;
    if (!st || st.status !== 'ready') {
      return h('div', { class: 'pcard' }, h('p', { class: 'muted', text: st && st.status === 'failed' ? 'Could not load this player’s recent games.' : 'Loading recent games…' }));
    }
    if (!st.games) return h('div', { class: 'pcard' }, h('p', { class: 'muted', text: 'No recent competitive games.' }));
    const tile = (label, value, sub) => h('div', { class: 'ptile' }, h('span', { class: 'stat-label', text: label }), h('strong', { text: value }), sub ? h('span', { class: 'muted ptile-sub', text: sub }) : null);
    const r = p.rank;
    return h(
      'div',
      { class: 'pcard' },
      h(
        'div',
        { class: 'pcard-head' },
        h('span', { class: 'muted', text: `Last ${st.games} competitive game${st.games === 1 ? '' : 's'}` })
      ),
      h(
        'div',
        { class: 'ptiles' },
        tile('K/D', fmt1(st.kd)),
        tile('ACS', Math.round(st.acs)),
        tile('ADR', Math.round(st.adr)),
        tile('Headshot %', pct(st.hs)),
        tile('Won', `${st.wins} of ${st.games}`, r && r.games ? `${Math.round((r.wins / r.games) * 100)}% this act · ${r.games} games` : null)
      ),
      h(
        'div',
        { class: 'pgames' },
        (st.recent || []).map((g) => {
          const kids = [
            h('span', { class: 'pg-res ' + (g.won ? 'up' : 'down'), text: g.won ? 'Win' : 'Loss' }),
            h('span', { class: 'pg-text', text: g.map }),
            h('span', { class: 'pg-text muted', text: g.agent }),
            h('span', { class: 'cell-num' }, h('span', { class: g.kd >= 1 ? 'kd-up' : 'kd-down', text: fmt1(g.kd) }), h('span', { class: 'muted', text: ' K/D' })),
            h('span', { class: 'cell-num muted', text: `${Math.round(g.adr)} ADR` }),
            h('span', { class: 'cell-num muted', text: `${Math.round(g.acs)} ACS` }),
            h('span', { class: 'cell-num muted', text: ago(g.at) }),
          ];
          if (!g.id || !canOpenMatch()) return h('div', { class: 'pgame' }, kids);
          return h(
            'button',
            {
              class: 'pgame pgame-click',
              type: 'button',
              title: `Open the ${g.map} scoreboard`,
              onclick: (e) => {
                e.stopPropagation();
                openMatch(g.id);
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
    return h('span', { class: cls, text: p.name });
  }

  /** A player's rank with the leaderboard place, wherever the snapshot carries it. */
  function leaderRank(p) {
    if (!p || !p.rank) return null;
    return p.rank.leaderboard == null && p.leaderboard != null ? Object.assign({}, p.rank, { leaderboard: p.leaderboard }) : p.rank;
  }

  function playerRow(p, showState, rowKey) {
    const badges = [];
    if (p.isSelf) badges.push(h('span', { class: 'badge badge-you', text: 'You' }));
    if (p.hidden) badges.push(h('span', { class: 'badge badge-hidden', title: 'This player hides their name, so it stays hidden here too', text: 'Name hidden' }));
    const stateText = p.state === 'locked' ? 'Locked in' : p.state === 'selected' ? 'Picking' : 'Not picked';
    const agentName = !p.agent ? 'No agent yet' : p.agent.name !== p.name || showState ? p.agent.name : null;
    const sub = [];
    if (agentName) sub.push(h('span', { text: agentName }));
    if (showState && p.agent) sub.push(h('span', { class: 'state state-' + (p.state || 'none'), text: stateText }));
    // Immortal and above: leaderboard place and rating, on the line under the name (the rank column is narrow)
    if (leaderboardPos(leaderRank(p))) sub.push(rrCell(leaderRank(p)));
    if (p.group) sub.push(groupBadge(p.group));
    else if (p.inParty) sub.push(h('span', { class: 'badge', text: 'Your party' }));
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
        title: open ? 'Hide stats' : 'Show recent stats',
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
      h('div', { class: 'cell cell-num' }, statCell(p, (st) => h('span', { class: st.kd >= 1 ? 'kd-up' : 'kd-down', text: fmt1(st.kd) }))),
      h('div', { class: 'cell cell-num' }, statCell(p, (st) => h('span', { text: String(Math.round(st.adr)) }))),
      h('div', { class: 'cell cell-num' }, statCell(p, (st) => h('span', { text: String(Math.round(st.acs)) }))),
      h('div', { class: 'cell' }, formPips(p.form))
    );
    return open ? [row, statsCard(p)] : [row];
  }

  function teamTable(team, showState) {
    return h(
      'div',
      { class: 'team team-' + team.key },
      h(
        'div',
        { class: 'team-head' },
        h('h3', { text: !window.ScoutI18n || window.ScoutI18n.lang() === 'en' ? team.title : team.key === 'ally' ? tr('page.yourTeam', null, team.title) : team.key === 'enemy' ? tr('page.enemyTeam', null, team.title) : team.title }),
        h('span', { class: 'muted team-hint', text: `${team.players.length} players · click a player for stats` })
      ),
      h(
        'div',
        { class: 'table', role: 'table' },
        h(
          'div',
          { class: 'row row-head', role: 'row' },
          h('div', { class: 'cell' }),
          h('div', { class: 'cell', text: 'Player' }),
          h('div', { class: 'cell cell-num', title: 'Account level', text: 'Lvl' }),
          h('div', { class: 'cell', text: 'Rank · RR' }),
          h('div', { class: 'cell', title: 'Highest rank reached in any act', text: 'Peak' }),
          h('div', { class: 'cell cell-num', title: 'Kills per death, last 10 competitive games', text: 'K/D' }),
          h('div', { class: 'cell cell-num', title: 'Average damage per round, last 10 competitive games', text: 'ADR' }),
          h('div', { class: 'cell cell-num', title: 'Average combat score, last 10 competitive games', text: 'ACS' }),
          h('div', { class: 'cell', title: `Rating gained or lost in the last ${FORM_GAMES} ranked games, oldest first`, text: `Last ${FORM_GAMES}` })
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
    if (snap.status === 'no-game') {
      return emptyState(tr('page.waitingTitle', null, 'Waiting for VALORANT'), 'The Riot Client is open. Start VALORANT and sign in, and this page fills in by itself. Once Entry has seen the game run once, opening just the Riot Client is enough for everything except Live match.', action);
    }
    if (snap.status === 'error') {
      return emptyState(tr('page.wrongTitle', null, 'Something went wrong'), snap.message || 'Entry could not read your game client. It will keep trying.', action);
    }
    return emptyState(
      'VALORANT is not running',
      'Open VALORANT on this PC. Entry connects on its own. Once Entry has seen the game run once, opening just the Riot Client is enough for everything except Live match.',
      action
    );
  }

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
    const fill = h('span', { class: 'dodge-fill', 'aria-hidden': 'true', text: 'Hold to dodge' });
    const labelEl = h('span', { class: 'dodge-label', text: 'Hold to dodge' });
    const label = {
      set textContent(t) {
        labelEl.textContent = t;
        fill.textContent = t;
      },
    };
    const btn = h('button', { class: 'dodge-btn', type: 'button', 'aria-label': 'Dodge: hold for 2 seconds to leave agent select. The normal dodge penalty applies.' }, labelEl, fill);
    const status = h('span', { class: 'dodge-status', role: 'status', 'aria-live': 'polite', text: 'You lose RR and get a queue timeout, as with any dodge.' });
    const wrap = h('div', { class: 'dodge' }, btn, status);
    let timer = null;
    let busy = false;

    const stop = (released) => {
      if (!dodgeHolding) return;
      dodgeHolding = false;
      clearTimeout(timer);
      timer = null;
      btn.classList.remove('holding');
      if (released) label.textContent = 'Hold to dodge';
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
      label.textContent = 'Leaving…';
      let r;
      try {
        r = await api.dodge();
      } catch {
        r = { ok: false, message: 'Could not dodge. Close the game to leave instead.' };
      }
      busy = false;
      btn.classList.remove('firing');
      btn.disabled = false;
      label.textContent = 'Hold to dodge';
      status.textContent = r && r.ok ? 'Dodged. You left agent select.' : (r && r.message) || 'Could not dodge.';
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
    const input = h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: on, disabled: !can, 'aria-label': 'Game mode' });
    input.addEventListener('change', async () => {
      try {
        const next = await api.setGameMode(input.checked);
        if (next && typeof next === 'object') settings = next;
      } catch {
        input.checked = !input.checked;
      }
      render();
    });
    const sub = !on ? 'Off: everything keeps reading in the background while you play.' : playing ? 'On: friends, store, ranked history and the settings-sync offer are paused until this match ends.' : 'On: while you are in a match, only Live match is read. The rest picks up after.';
    return h('label', { class: 'gmode' + (on && playing ? ' gmode-active' : '') }, h('span', { class: 'gmode-text' }, h('strong', { text: 'Game mode' }), h('span', { class: 'muted', text: sub })), input);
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
      { class: 'lock-timer' + (at - Date.now() <= 10000 ? ' lock-low' : ''), 'data-lock-at': String(at), title: 'Time left to lock in your agent', role: 'timer' },
      h('span', { class: 'lock-label', text: 'Lock in' }),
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
      h('h2', { text: (lobby && lobby.queue) || tr('page.noQueue', null, 'No queue picked') }),
      h('span', { class: 'match-meta', text: members.length > 1 ? `Party of ${members.length}` : 'Solo' })
    );
    const rows = members.map((m) =>
      h(
        'li',
        { class: 'lobby-member' },
        h('span', { class: 'lobby-name' }, h('span', { class: 'pname', text: m.name || 'Party member' }), m.tag ? h('span', { class: 'ptag', text: '#' + m.tag }) : null, m.isSelf ? h('span', { class: 'badge badge-you', text: 'You' }) : null, m.owner ? h('span', { class: 'badge', title: 'Party leader', text: 'Leader' }) : null),
        h('span', { class: 'lobby-level muted', text: m.level != null ? `Lvl ${m.level}` : '' }),
        h('span', { class: 'lobby-rank' }, m.rank ? rankPill(m.rank) : h('span', { class: 'muted', text: 'Unrated' }))
      )
    );
    return [head, rows.length ? h('ul', { class: 'lobby-list', 'aria-label': 'Your party' }, rows) : null, h('p', { class: 'note', text: 'Queue up. Your team shows here during agent select, and both teams once the match loads.' })];
  }

  // ---------- Neon Rush on Live match (src/ui/rushlive.js has the rules) ----------
  // A button while you're in the menus or the queue; the game opens only when pressed (or,
  // opt-in, when a queue starts). It closes when agent select starts (or, with "Keep Neon
  // Rush open in agent select", when the match loads), and it is never open in a match.
  const RL = () => window.ScoutRushLive;
  let rushLive = { open: false, queueing: false, dismissed: false };
  let rushPanel = null; // { el, arena, api } once opened
  let rushLoading = false;
  function livePhase() {
    if (!snap || snap.status !== 'connected' || snap.clientOnly) return { phase: 'away', queueing: false };
    const live = snap.live || { phase: 'menus' };
    return { phase: live.phase || 'menus', queueing: !!(live.lobby && live.lobby.queueing) };
  }
  function rushStep(user) {
    if (!RL()) return;
    const next = RL().step(rushLive, livePhase(), RL().load(), user);
    if (next.closed && rushPanel && rushPanel.api) rushPanel.api.stop();
    rushLive = { open: next.open, queueing: next.queueing, dismissed: next.dismissed };
  }
  function openRush() {
    rushStep('open');
    if (rushPanel || rushLoading) {
      render();
      if (rushPanel && rushPanel.el && rushPanel.el.isConnected) rushPanel.el.scrollIntoView({ block: 'nearest' });
      return;
    }
    rushLoading = true;
    render();
    Promise.all(['reaction.css', 'rush.js', 'reaction.js'].map(loadFile)).then(() => {
      rushLoading = false;
      const R = window.ScoutReaction;
      const made = R && typeof R.makeRush === 'function' ? R.makeRush({ compact: true }) : null;
      if (made && made.api) {
        made.arena.classList.add('live-rush-arena');
        rushPanel = { arena: made.arena, api: made.api, el: null };
      }
      render();
      // bring the game into view (it sits under the lobby)
      if (rushPanel && rushPanel.el && rushPanel.el.isConnected) rushPanel.el.scrollIntoView({ block: 'nearest' });
    });
  }
  function closeRush() {
    rushStep('close');
    render();
  }
  /** The Neon Rush button or panel for Live match, or null when it isn't allowed now. */
  function liveRushBlock() {
    if (!RL()) return null;
    rushStep();
    const prefs = RL().load();
    if (!RL().allowed(livePhase().phase, prefs)) return null;
    if (!rushLive.open) {
      return h(
        'div',
        { class: 'live-rush-cta' },
        h('span', { class: 'live-rush-text' }, h('strong', { text: 'Neon Rush' }), h('span', { class: 'muted', text: tr('live.rushWait', null, 'Something to play while you wait. It closes when the match loads.') })),
        h('button', { class: 'btn live-rush-open', type: 'button', text: tr('live.rushPlay', null, 'Play Neon Rush'), onclick: openRush })
      );
    }
    if (!rushPanel) return h('div', { class: 'live-rush-cta' }, h('span', { class: 'muted', text: rushLoading ? 'Loading Neon Rush…' : 'Neon Rush could not load.' }));
    if (!rushPanel.el) {
      rushPanel.el = h(
        'section',
        { class: 'live-rush', 'aria-label': 'Neon Rush' },
        h('div', { class: 'live-rush-head' }, h('strong', { text: 'Neon Rush' }), h('span', { class: 'muted live-rush-note', text: '' }), h('button', { class: 'btn btn-quiet live-rush-close', type: 'button', text: tr('live.rushClose', null, 'Close'), onclick: closeRush })),
        rushPanel.arena
      );
    }
    const note = rushPanel.el.querySelector('.live-rush-note');
    if (note) note.textContent = livePhase().phase === 'pregame' ? tr('live.rushPregame', null, 'Stays open in agent select; closes when the match loads.') : prefs.keepInAgentSelect ? tr('live.rushUntilMatch', null, 'Closes when the match loads.') : tr('live.rushUntilSelect', null, 'Closes when agent select starts.');
    if (!rushPanel.api.running()) rushPanel.api.paint();
    return rushPanel.el;
  }

  // ---------- views ----------
  function viewLive() {
    const bar = gameModeBar();
    const body = viewLiveBody();
    const rush = liveRushBlock();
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
      if (live.lobby) return lobbyView(live.lobby);
      return emptyState(tr('page.inLobby', null, 'In the lobby'), 'Queue up. Your team shows here during agent select, and both teams once the match loads.');
    }
    const pregame = live.phase === 'pregame';
    const matchKey = `${live.phase}|${live.map}|${(live.teams || []).map((t) => t.players.map((p) => p.agent && p.agent.name).join(',')).join('/')}`;
    if (expandedFor !== null && expandedFor.split('|')[0] !== live.phase) expanded.clear();
    expandedFor = matchKey;
    const head = h(
      'div',
      { class: 'match-head' },
      h('span', { class: 'phase phase-' + live.phase, text: pregame ? tr('set.agentSelect', null, 'Agent select') : tr('page.inMatch', null, 'In match') }),
      h('h2', { text: live.map || tr('page.unknownMap', null, 'Unknown map') }),
      h('span', { class: 'match-meta', text: [live.mode, live.side].filter(Boolean).join(' · ') }),
      live.server ? h('span', { class: 'match-server', title: 'The game server this match is played on', text: `Server · ${live.server}` }) : null,
      pregame ? lockCountdown(live.lockEndsAt) : null,
      pregame && dodgeOn() && typeof api.dodge === 'function' ? dodgeControl() : null
    );
    if (!pregame && dodgeEl) {
      dodgeEl.status.textContent = 'You lose RR and get a queue timeout, as with any dodge.';
      dodgeEl.status.classList.remove('dodge-err');
    }
    const out = [head, (live.teams || []).map((t) => teamTable(t, pregame))];
    if (pregame) out.push(h('p', { class: 'note', text: 'The enemy team appears once the match loads. The game does not share it during agent select.' }));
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

  function viewMatches() {
    if (snap.status !== 'connected') return notConnected();
    const items = (snap.matches && snap.matches.items) || [];
    if (!items.length) return emptyState('No ranked games yet', 'Your recent competitive games and rating changes will be listed here.');
    const net = items.reduce((a, m) => a + (m.rrEarned || 0), 0);
    const rank = snap.account && snap.account.rank;
    const session = sessionRecord(items);
    const sessionWords = `${session.wins} win${session.wins === 1 ? '' : 's'} and ${session.losses} loss${session.losses === 1 ? '' : 'es'} in ranked games from the last 6 hours`;
    // Header: the rank picture, rank name and an RR bar, then the rating change and this session's W–L.
    const tier = rank && rank.tier;
    const rr = rank && Number.isFinite(rank.rr) ? rank.rr : null;
    const icon = tier >= 3 && tierIcon(tier) ? h('img', { class: 'rh-icon', src: tierIcon(tier), alt: '', decoding: 'async' }) : h('span', { class: 'rh-icon rh-icon-drawn' }, rankEmblem(tier || 0));
    if (icon.tagName === 'IMG') icon.addEventListener('error', () => icon.replaceWith(h('span', { class: 'rh-icon rh-icon-drawn' }, rankEmblem(tier || 0))));
    const barPct = rr == null ? 0 : tier >= 27 ? 100 : Math.max(0, Math.min(100, rr));
    const summary = h(
      'div',
      { class: 'rh-hero' },
      icon,
      h(
        'div',
        { class: 'rh-rank' },
        h('span', { class: 'stat-label', text: 'Current rank' }),
        h('strong', { class: 'rh-rank-name', text: tier >= 3 ? tierInfo(tier).name : 'Unrated' }, leaderboardPos(rank) ? h('span', { class: 'muted rh-lb', text: ` #${num(leaderboardPos(rank))}` }) : null),
        tier >= 3 && rr != null
          ? h('div', { class: 'rh-bar', role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.min(100, rr)), 'aria-label': `${rr} RR` }, h('span', { class: 'rh-bar-fill', vars: { '--rr': barPct + '%' } }), h('span', { class: 'rh-bar-text', text: tier >= 27 ? `${rr} RR` : `${rr} / 100 RR` }))
          : null
      ),
      h('div', { class: 'rh-side' },
        h('div', { class: 'rh-stat' }, h('span', { class: 'stat-label', text: `Last ${items.length} games` }), h('span', { class: 'rh-num ' + (net >= 0 ? 'up' : 'down'), text: (net > 0 ? '+' : net < 0 ? '−' : '') + Math.abs(net) + ' RR' })),
        h(
          'div',
          { class: 'rh-stat', title: sessionWords.charAt(0).toUpperCase() + sessionWords.slice(1) + '.' },
          h('span', { class: 'stat-label', text: 'This session' }),
          h('span', { class: 'rh-num session-wl', role: 'img', 'aria-label': sessionWords }, h('span', { text: String(session.wins) }), h('span', { class: 'session-wl-sep', text: '–' }), h('span', { text: String(session.losses) }))
        )
      )
    );
    const rows = items.map((m) => {
      const earned = m.rrEarned || 0;
      const cls = earned > 0 ? 'up' : earned < 0 ? 'down' : 'flat';
      const when = m.at ? new Date(m.at) : null;
      const props = { class: 'mrow mrow-ranked rh-row rh-' + cls + (m.id ? ' mrow-click' : ''), role: 'row' };
      if (m.id && canOpenMatch()) Object.assign(clickable(props, () => openMatch(m.id)), { title: `Open the ${m.map} scoreboard` });
      return h(
        'div',
        props,
        h('div', { class: 'cell rh-mapcell' }, mapThumb(m.map), h('strong', { text: m.map }), m.afkPenalty ? h('span', { class: 'badge badge-hidden', text: 'AFK penalty' }) : null),
        h('div', { class: 'cell muted', title: when ? when.toLocaleString() : '', text: when ? `${ago(m.at)} · ${when.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : '–' }),
        // rank and rating after the game, together
        h('div', { class: 'cell rank-after' }, rankPill({ tier: m.tierAfter }), m.tierAfter >= 3 ? h('span', { class: 'rr muted', text: `${m.rrAfter} RR` }) : null),
        h('div', { class: 'cell cell-num' }, h('span', { class: 'delta ' + cls, text: (earned > 0 ? '+' : earned < 0 ? '−' : '') + Math.abs(earned) }))
      );
    });
    return [
      h('div', { class: 'section-head' }, h('h2', { text: tr('page.ranked', null, 'Ranked history') }), h('button', { class: 'btn btn-quiet', type: 'button', text: 'Refresh', onclick: () => api.refresh('matches').then(apply) })),
      summary,
      h(
        'div',
        { class: 'table mtable', role: 'table' },
        h('div', { class: 'mrow mrow-ranked row-head', role: 'row' }, h('div', { class: 'cell', text: 'Map' }), h('div', { class: 'cell', text: 'Played' }), h('div', { class: 'cell', text: 'Rank after' }), h('div', { class: 'cell cell-num', text: 'Change' })),
        rows
      ),
    ];
  }

  // Pages drawn by their own script: [the script's global(s), then the title and text shown if it didn't load].
  const OWN_PAGES = {
    games: ['ScoutMatches', 'Matches are not available', 'The match browser did not load. Restart Entry to try again.'],
    accounts: ['ScoutAccounts', 'Accounts are not available', 'The account list did not load. Restart Entry to try again.'],
    sync: ['ScoutSync', 'Settings sync is not available', 'Settings sync did not load. Restart Entry to try again.'],
    dodgelog: ['ScoutDodgeLog', 'The dodge log is not available', 'The dodge log did not load. Restart Entry to try again.'],
    reaction: ['ScoutReaction', 'The reaction test is not available', 'The reaction test did not load. Restart Entry to try again.'],
    crosshair: ['ScoutCrosshair', 'Crosshair is not available', 'The crosshair page did not load. Restart Entry to try again.'],
    aimroutines: ['ScoutAimRoutines', 'Aim routines are not available', 'The aim routines page did not load. Restart Entry to try again.'],
    friends: ['ScoutFriends', 'Friends are not available', 'The friends list did not load. Restart Entry to try again.'],
    board: ['ScoutBoard', 'The strategy board is not available', 'The strategy board did not load. Restart Entry to try again.'],
    replays: ['ScoutReplay', 'Replays are not available', 'The replays page did not load. Restart Entry to try again.'],
    autopause: [['ScoutAutoPause', 'ScoutAutopause'], 'Auto-pause is not available', 'The Auto-pause page did not load. Restart Entry to try again.'],
  };
  function pageModule(name) {
    const names = [OWN_PAGES[name][0]].flat();
    for (const n of names) if (window[n] && typeof window[n].view === 'function') return window[n];
    return null;
  }
  function viewOwn(name) {
    const [, title, body] = OWN_PAGES[name];
    const mod = pageModule(name);
    if (!mod) return emptyState(title, body);
    try {
      return mod.view();
    } catch {
      // one page failing must not take the window with it
      return emptyState(title, 'This page ran into a problem. Open another tab and come back, or restart Entry.');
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
        h('strong', { text: item.price == null ? '–' : `${num(item.price)} VP` }),
        item.was != null ? h('s', { class: 'muted', text: `${num(item.was)} VP` }) : null,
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
      best ? h('span', { class: 'nm-ribbon', text: 'Best deal' }) : null,
      skinArt(o, 'nm-art'),
      h('h3', { class: 'nm-name', text: o.name }),
      h(
        'div',
        { class: 'nm-price' },
        h('strong', { text: o.price == null ? '–' : `${num(o.price)} VP` }),
        o.was != null ? h('s', { text: `${num(o.was)} VP` }) : null
      ),
      h(
        'div',
        { class: 'nm-meta' },
        off ? h('span', { class: 'nm-off', text: `−${off}%` }) : null,
        saved ? h('span', { class: 'nm-save', text: `You save ${num(saved)} VP` }) : null
      ),
      h('div', { class: 'nm-bar', role: 'img', 'aria-label': `${off}% off`, vars: { '--off': Math.max(0, Math.min(100, off)) + '%' } }, h('span', { class: 'nm-bar-fill' }))
    );
  }

  function nightShowcase(s) {
    const offers = s.nightMarket.slice().sort((a, b) => offOf(b) - offOf(a));
    const total = offers.reduce((t, o) => t + (o.price || 0), 0);
    const totalWas = offers.reduce((t, o) => t + (o.was != null ? o.was : o.price || 0), 0);
    const bestOff = offOf(offers[0]);
    return h(
      'section',
      { class: 'nm', 'aria-label': 'Night Market' },
      h(
        'div',
        { class: 'nm-head' },
        h(
          'div',
          { class: 'nm-titles' },
          h('span', { class: 'nm-kicker' }, icon('moon'), 'Open now'),
          h('h2', { class: 'nm-title', text: tr('page.nightMarket', null, 'Night Market') }),
          h('p', { class: 'nm-sub', text: bestOff ? `Your ${offers.length} personal offers, best deal first · up to ${bestOff}% off` : `Your ${offers.length} personal offers` })
        ),
        s.nightEndsAt
          ? h('div', { class: 'nm-timer' }, h('span', { class: 'nm-timer-label', text: 'Ends in' }), h('span', { class: 'countdown nm-countdown', 'data-ends': s.nightEndsAt, text: countdown(s.nightEndsAt - Date.now()) }))
          : null
      ),
      h('div', { class: 'nm-cards' }, offers.map((o, i) => nightCard(o, i === 0 && offOf(o) > 0))),
      h(
        'div',
        { class: 'nm-foot' },
        h('span', { text: `Everything: ${num(total)} VP` }),
        totalWas > total ? h('s', { text: `${num(totalWas)} VP` }) : null,
        totalWas > total ? h('strong', { class: 'nm-foot-save', text: `${num(totalWas - total)} VP saved` }) : null
      )
    );
  }

  // ---------- Feedback (bottom of the sidebar) ----------
  const feedback = { text: '', status: null, busy: false };
  function viewFeedback() {
    const box = h('textarea', { class: 'fb-text', rows: '8', maxlength: '4000', placeholder: 'What should be better, what broke, what would you like? (Don’t paste passwords or anything private.)', 'aria-label': 'Your feedback', 'data-focus': 'feedback' });
    box.value = feedback.text;
    box.addEventListener('input', () => {
      feedback.text = box.value;
      feedback.status = null;
      sendBtn.disabled = !box.value.trim() || feedback.busy;
      copyBtn.disabled = !box.value.trim() || feedback.busy;
    });
    const act = async (name, okText) => {
      if (typeof api[name] !== 'function') return;
      feedback.busy = true;
      let r;
      try {
        r = await api[name](feedback.text);
      } catch {
        r = { ok: false, message: 'Something went wrong. Try Copy instead.' };
      }
      feedback.busy = false;
      feedback.status = r && r.ok ? ['ok', okText] : ['bad', (r && r.message) || 'Something went wrong.'];
      if (view === 'feedback') render();
    };
    const sendBtn = h('button', { class: 'btn btn-primary', type: 'button', text: 'Send', disabled: !feedback.text.trim() || feedback.busy, onclick: () => act('feedbackOpen', 'Opened a new GitHub issue in your browser. Check it and press “Create”.') });
    const copyBtn = h('button', { class: 'btn btn-quiet', type: 'button', text: 'Copy', disabled: !feedback.text.trim() || feedback.busy, onclick: () => act('feedbackCopy', 'Copied, with the link to open a GitHub issue.') });
    return [
      h('div', { class: 'section-head' }, h('h2', { text: 'Feedback' })),
      h('p', { class: 'muted fb-lead', text: 'Send opens a new issue on GitHub (Paul1xxz/entry) in your browser with your text filled in. Nothing else is added except the app version, and nothing is sent until you press Create on GitHub.' }),
      box,
      h('div', { class: 'fb-actions' }, sendBtn, copyBtn, feedback.status ? h('span', { class: 'fb-status fb-' + feedback.status[0], role: 'status', text: feedback.status[1] }) : null),
    ];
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
      { class: 'whatsnew', role: 'dialog', 'aria-label': `What’s new in ${whatsNew.version}` },
      h('div', { class: 'whatsnew-head' }, h('strong', { text: `What’s new in ${whatsNew.version}` }), h('button', { class: 'btn btn-quiet whatsnew-x', type: 'button', 'aria-label': 'Dismiss', title: 'Dismiss', text: '×', onclick: close })),
      h('ul', {}, whatsNew.items.map((t) => h('li', { text: t }))),
      h('button', { class: 'btn btn-primary whatsnew-ok', type: 'button', text: 'Got it', onclick: close })
    );
    document.body.append(card);
  }

  // ---------- Store extras: wallet, Kingdom Credits store, account worth ----------
  const CURRENCY_LABEL = { vp: ['VP', 'VALORANT Points'], kc: ['KC', 'Kingdom Credits'], rad: ['RP', 'Radianite Points'] };
  function walletRow(w) {
    if (!w || typeof w !== 'object') return null;
    const cells = ['vp', 'kc', 'rad'].filter((k) => Number.isFinite(w[k])).map((k) =>
      h('div', { class: 'wallet-cell wallet-' + k, title: CURRENCY_LABEL[k][1] }, h('span', { class: 'wallet-coin', 'aria-hidden': 'true', text: CURRENCY_LABEL[k][0] }), h('span', { class: 'wallet-num', text: num(w[k]) }), h('span', { class: 'muted wallet-name', text: CURRENCY_LABEL[k][1] }))
    );
    return cells.length ? h('div', { class: 'wallet', role: 'group', 'aria-label': tr('page.wallet', null, 'Wallet') }, cells) : null;
  }
  const KIND_LABEL = { buddy: 'Gun buddy', spray: 'Spray', card: 'Player card', title: 'Player title', skin: 'Skin', item: 'Item' };
  function accessoryStore(acc) {
    if (!acc || !Array.isArray(acc.items) || !acc.items.length) return null;
    return [
      h(
        'div',
        { class: 'section-head' },
        h('h2', { text: tr('page.kcStore', null, 'Kingdom Credits store') }),
        acc.endsAt ? h('span', { class: 'muted' }, 'New items in ', h('span', { class: 'countdown', 'data-ends': acc.endsAt, text: countdown(acc.endsAt - Date.now()) })) : null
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
            h('div', { class: 'skin-price' }, h('strong', { text: it.price == null ? '–' : `${num(it.price)} KC` }), h('span', { class: 'muted', text: KIND_LABEL[it.kind] || 'Item' }))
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
        r = { ok: false, message: 'Couldn’t read your skins right now.' };
      }
      worthState.loading = false;
      if (r && r.ok && r.worth) worthState.worth = r.worth;
      else worthState.error = (r && r.message) || 'Couldn’t read your skins right now.';
      if (view === 'store') render();
    };
    if (!worthState.worth && !worthState.loading && !worthState.error) setTimeout(load, 0);
    const w = worthState.worth;
    const detail = w ? `${w.skins} skins: ${w.fromStore} priced from the store${w.unpriced ? `, ${w.unpriced} not sold in the store (battle pass, contracts, free) counted as 0` : ''}.` : null;
    return h(
      'div',
      { class: 'worth' },
      h('span', { class: 'stat-label', text: 'Account worth (estimate)' }),
      w ? h('strong', { class: 'worth-num', text: `${num(w.vp)} VP` }) : h('span', { class: 'muted', text: worthState.loading ? 'Adding up your skins…' : worthState.error || '' }),
      detail ? h('span', { class: 'muted worth-detail', text: detail }) : null,
      worthState.error ? h('button', { class: 'btn btn-quiet', type: 'button', text: 'Try again', onclick: load }) : null
    );
  }

  function viewStore() {
    if (snap.status !== 'connected') return notConnected();
    const s = snap.store;
    if (!s) return emptyState('Store not loaded yet', snap.message || 'Your daily offers will show here in a moment.');
    const out = [];
    const top = [walletRow(s.wallet), accountWorthBlock()].filter(Boolean);
    if (top.length) out.push(h('div', { class: 'store-top' }, top));
    if (nightActive(s)) out.push(nightShowcase(s));
    out.push(
      h(
        'div',
        { class: 'section-head' },
        h('h2', { text: tr('page.dailyOffers', null, 'Daily offers') }),
        h('span', { class: 'muted' }, 'New offers in ', h('span', { class: 'countdown', 'data-ends': s.dailyEndsAt, text: countdown(s.dailyEndsAt - Date.now()) })),
        h('button', { class: 'btn btn-quiet', type: 'button', text: 'Refresh', onclick: () => api.refresh('store').then(apply) })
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
  const DISCORD_STATUS = {
    off: ['Off.', 'muted'],
    connecting: ['Connecting to Discord…', 'muted'],
    connected: ['Connected to Discord.', 'ok'],
    'no-discord': ['Discord isn’t running on this PC. Open Discord; Entry tries again every few minutes.', 'warn'],
    'bad-id': ['Discord didn’t accept the Application ID. Check it under “Use my own Application ID”.', 'bad'],
    error: ['Couldn’t reach Discord. Entry tries again in a little while.', 'warn'],
  };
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
    if (!I) return h('p', { class: 'set-desc muted', text: 'Languages are not available in this version.' });
    const sel = h(
      'select',
      { class: 'search-input set-input set-lang', 'aria-label': tr('set.language', null, 'Language'), 'data-focus': 'lang' },
      [['auto', tr('set.system', null, 'Match Windows') + ' (' + I.NAMES[I.resolve('auto', navigator.languages)] + ')'], ...I.CODES.map((c) => [c, I.NAMES[c]])].map(([v, label]) => h('option', { value: v, text: label, selected: I.choice() === v }))
    );
    sel.addEventListener('change', () => {
      I.setLang(sel.value);
      const head = document.getElementById('sheetTitle');
      if (head) head.textContent = tr('set.title', null, 'Settings');
      drawBody(body, 'lang');
    });
    return sel;
  }

  // ---------- Settings → Phone companion (off by default) ----------
  let phoneInfo = null;
  let phoneTick = null;
  const canPhone = () => typeof api.phone === 'function';
  async function loadPhone() {
    if (!canPhone()) return null;
    try {
      phoneInfo = await api.phone();
    } catch {
      /* keeps what it had */
    }
    return phoneInfo;
  }
  if (typeof api.onPhone === 'function') {
    // A phone just paired: the QR code is spent, the list grows.
    api.onPhone((info) => {
      phoneInfo = info;
      if (sheetBody && $sheet) drawBody(sheetBody, 'phoneOn');
    });
  }
  function phoneLeft(at) {
    const s = Math.max(0, Math.round((at - Date.now()) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  function syncPhoneTick() {
    const live = phoneInfo && phoneInfo.pairing && $sheet;
    if (!live) {
      if (phoneTick) clearInterval(phoneTick);
      phoneTick = null;
      return;
    }
    if (phoneTick) return;
    phoneTick = setInterval(() => {
      const el = sheetBody && sheetBody.querySelector('[data-phone-left]');
      if (!phoneInfo || !phoneInfo.pairing || !$sheet) return syncPhoneTick();
      if (phoneInfo.pairing.expiresAt <= Date.now()) {
        phoneInfo = Object.assign({}, phoneInfo, { pairing: null });
        syncPhoneTick();
        if (sheetBody) drawBody(sheetBody);
        return;
      }
      if (el) el.textContent = tr('set.phoneLeft', { t: phoneLeft(phoneInfo.pairing.expiresAt) }, `This code works once, for ${phoneLeft(phoneInfo.pairing.expiresAt)}.`);
    }, 1000);
  }
  function qrPicture(rows) {
    const n = rows.length + 8;
    let d = '';
    rows.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        if (row[x] !== '1') continue;
        let w = 1;
        while (row[x + w] === '1') w++;
        d += `M${x + 4} ${y + 4}h${w}v1h-${w}z`;
        x += w - 1;
      }
    });
    return svg('svg', { viewBox: `0 0 ${n} ${n}`, width: '200', height: '200', class: 'phone-qr', role: 'img', 'aria-label': tr('set.phoneQr', null, 'QR code for pairing your phone'), 'shape-rendering': 'crispEdges' }, svg('rect', { width: String(n), height: String(n), fill: '#ffffff' }), svg('path', { d, fill: '#1d1a22' }));
  }
  function phoneSection(body) {
    const p = phoneInfo || {};
    const can = canPhone() && p.available !== false;
    const redraw = (next, focus) => {
      if (next && typeof next === 'object') phoneInfo = next;
      drawBody(body, focus);
      syncPhoneTick();
    };
    const onRow = switchRow(
      tr('set.phoneOn', null, 'Let my phone connect'),
      tr('set.phoneDesc', null, 'Open Entry on your phone over your home Wi-Fi: Live match, rank, matches, store, dodge log and friends. Read-only.'),
      can && p.enabled === true,
      async (on, input) => {
        input.disabled = true;
        let r = null;
        try {
          r = await api.setPhone(on);
        } catch {
          /* unchanged */
        }
        redraw(r, 'phoneOn');
      },
      !can
    );
    onRow.input.dataset.focus = 'phoneOn';
    const kids = [onRow.el];
    if (can && p.enabled) {
      if (!p.running) {
        const why = p.error === 'NO_NETWORK' ? tr('set.phoneNoNet', null, 'This PC isn’t on a home network right now (no private network address). Connect to your Wi-Fi or router and turn this off and on again.') : tr('set.phoneFail', null, 'Couldn’t start. Turn it off and on again.');
        kids.push(h('p', { class: 'set-desc phone-warn', text: why }));
      } else {
        kids.push(h('div', { class: 'set-inline set-between' }, h('span', { class: 'set-desc' }, h('span', { class: 'muted', text: tr('set.phoneAddr', null, 'Address on your network:') + ' ' }), h('strong', { class: 'phone-url', text: p.url })), p.pairing ? null : h('button', { class: 'btn', type: 'button', 'data-focus': 'phonePair', onclick: async () => redraw(await api.phonePair().catch(() => null), 'phoneDone') }, tr('set.phonePair', null, 'Pair a phone'))));
        if (p.pairing) {
          kids.push(
            h(
              'div',
              { class: 'phone-pair' },
              p.pairing.qr ? qrPicture(p.pairing.qr) : null,
              h(
                'div',
                { class: 'phone-pair-text' },
                h('strong', { text: tr('set.phoneScan', null, 'Scan with your phone’s camera') }),
                h('p', { class: 'set-desc muted', text: tr('set.phoneScanBody', null, 'Your phone must be on the same Wi-Fi as this PC. Or open the address above on your phone and type this code:') }),
                h('div', { class: 'phone-code', 'aria-label': tr('set.phoneCode', { c: p.pairing.code.split('').join(' ') }, 'Pairing code {c}') }, p.pairing.code.slice(0, 3), h('span', { class: 'phone-code-gap' }), p.pairing.code.slice(3)),
                h('p', { class: 'set-desc muted', 'data-phone-left': '', text: tr('set.phoneLeft', { t: phoneLeft(p.pairing.expiresAt) }, `This code works once, for ${phoneLeft(p.pairing.expiresAt)}.`) }),
                h('button', { class: 'btn btn-quiet', type: 'button', 'data-focus': 'phoneDone', onclick: async () => redraw(await api.phoneEndPair().catch(() => null), 'phonePair') }, tr('set.phoneCancel', null, 'Cancel'))
              )
            )
          );
        }
      }
      const devs = Array.isArray(p.devices) ? p.devices : [];
      kids.push(
        h('strong', { class: 'phone-list-head', text: devs.length ? tr('set.phoneList', null, 'Paired phones') : tr('set.phoneNone', null, 'No phones paired yet.') }),
        devs.length
          ? h(
              'ul',
              { class: 'phone-list' },
              devs.map((d) =>
                h(
                  'li',
                  { class: 'phone-dev' },
                  h('span', { class: 'phone-dev-text' }, h('strong', { text: d.name || 'Phone' }), h('span', { class: 'muted', text: tr('set.phonePaired', { d: fmtDate(d.addedAt) }, `Paired ${fmtDate(d.addedAt)}`) + (d.lastSeen ? ' · ' + tr('set.phoneUsed', { t: ago(d.lastSeen) }, `last used ${ago(d.lastSeen)}`) : '') })),
                  h('button', { class: 'btn btn-quiet', type: 'button', 'data-focus': 'phoneRm-' + d.id, onclick: async () => redraw(await api.phoneRemove(d.id).catch(() => null), 'phoneOn') }, tr('set.phoneRemove', null, 'Remove'))
                )
              )
            )
          : null
      );
    }
    kids.push(
      h('p', { class: 'set-desc muted', text: canPhone() ? tr('set.phoneAbout', null, 'Off by default. Entry listens on this PC’s home network address only and answers only devices on your home network. Your phone never signs in to Riot: it shows what Entry on this PC shows, read-only. It can’t dodge or change settings, gets no passwords or account IDs, and hidden names stay hidden.') : tr('set.phoneNA', null, 'Phone companion is not available in this version.') }),
      canPhone() ? h('p', { class: 'set-desc muted', text: tr('set.phoneLan', null, 'The connection isn’t encrypted (a home network has no HTTPS certificate), so use it only on a Wi-Fi you trust. The first time, Windows may ask whether Entry can use the network: allow Private networks only.') }) : null
    );
    return settingsSection([tr('set.phone', null, 'Phone companion'), 'Phone companion'], kids);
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
      { class: 'seg set-seg', role: 'radiogroup', 'aria-label': 'Theme', vars: { 'align-self': 'flex-start' } },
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
    const tabRows = TABS.map(([key, label0, what]) => {
      const label = tr('nav.' + (key === 'matches' ? 'ranked' : key), null, label0);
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
      'Switches to this window as soon as agent select starts, once per match.',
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
      'The window’s X keeps Entry running in the system tray. Quit from the tray icon’s menu.',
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
      'Hold it for 2 seconds to leave agent select. You get the same RR loss and queue timeout as closing the game.',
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
    const appIdInput = h('input', { class: 'search-input set-input', type: 'text', inputmode: 'numeric', placeholder: 'Application ID (a long number)', value: discord.appId || '', maxlength: '20', 'aria-label': 'Your own Discord Application ID', autocomplete: 'off', spellcheck: 'false', 'data-focus': 'discordId', disabled: !canDiscord });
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
        tone(discordNote, r.message || 'That didn’t save.', 'bad');
        return;
      }
      discordTested = null;
      settings = Object.assign({}, settings, r && typeof r === 'object' && r.discord ? r : { discord: next, discordStatus: next.enabled ? 'connecting' : 'off' });
      drawBody(body, focusKey);
      if (next.enabled) followDiscordStatus(body);
    }
    const discordOn = switchRow(
      tr('set.discordOn', null, 'Show my status on Discord'),
      'Your rank and whether you’re in the menus, in agent select or in a match, on your Discord profile. Nothing about other players.',
      canDiscord && discord.enabled === true,
      (on, input) => {
        const typed = appIdInput.value.trim();
        if (on && !builtIn && !isAppId(typed || discord.appId)) {
          input.checked = false;
          discordFold = fold.open = true;
          tone(discordNote, 'This needs a Discord Application ID first. The steps are below.', 'warn');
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
        tone(discordNote, 'An Application ID is a number of 17 to 20 digits.', 'bad');
        appIdInput.focus();
        return;
      }
      setDiscord({ appId: typed, useOwnId: true }, 'discordSave');
    };
    appIdInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') saveAppId();
    });
    const showRank = switchRow(tr('set.showRank', null, 'Show my rank'), 'For example “Gold 3 · 47 RR” with the rank picture.', canDiscord && discord.showRank !== false, (on, input) => {
      input.disabled = true;
      setDiscord({ showRank: on }, 'discordRank');
    }, !canDiscord);
    const showMatch = switchRow(tr('set.showMatch', null, 'Show what I’m doing'), 'In the menus, Agent select or In a match, with the map and how long the match has run.', canDiscord && discord.showMatch !== false, (on, input) => {
      input.disabled = true;
      setDiscord({ showMatch: on }, 'discordMatch');
    }, !canDiscord);
    // Test: one try at reaching Discord, answered in plain words.
    const canTest = typeof api.discordTest === 'function';
    const testBtn = h('button', {
      class: 'btn btn-quiet',
      type: 'button',
      'data-focus': 'discordTest',
      text: discordTesting ? 'Testing…' : tr('set.test', null, 'Test'),
      title: 'Check that Entry can reach Discord on this PC',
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
        discordTested = r && typeof r === 'object' ? { status: DISCORD_STATUS[r.status] ? r.status : 'error', message: typeof r.message === 'string' ? r.message : null } : { status: 'error', message: null };
        if ($sheet && sheetBody === body) drawBody(body, 'discordTest');
      },
    });
    const dStatus = discordTested ? discordTested.status : discord.enabled ? st.discordStatus || 'connecting' : 'off';
    const [dText, dCls] = DISCORD_STATUS[dStatus] || DISCORD_STATUS.error;
    tone(
      discordNote,
      !canDiscord
        ? 'Discord status is not available in this version.'
        : discordTesting
          ? 'Trying to reach Discord…'
          : discordTested
            ? (discordTested.status === 'connected' ? 'Test worked: connected to Discord.' : discordTested.status === 'off' ? 'Nothing to test yet.' : discordTested.message || dText)
            : discord.enabled
              ? dText
              : 'Off.',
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
    const startWin = switchRow(tr('set.startWin', null, 'Start Entry with Windows'), 'Opens Entry when you sign in to Windows.', startOn, (on, input) => {
      input.disabled = true;
      setStartup({ startWithWindows: on }, 'startWin');
    }, !canStartup);
    const startMin = startOn
      ? switchRow(tr('set.startMin', null, 'Start minimised'), 'Opens in the taskbar instead of on top of your other windows.', startup.startMinimized === true, (on, input) => {
          input.disabled = true;
          setStartup({ startMinimized: on }, 'startMin');
        })
      : null;

    // Updates: off by default; needs an update source (a GitHub repository) to be set up
    const canUpdates = typeof api.setCheckUpdates === 'function';
    const upd = st.updates && typeof st.updates === 'object' ? st.updates : {};
    // an update source (a GitHub repository) has to be set up before this can be turned on
    const repo = typeof upd.available === 'boolean' ? upd.available : typeof st.updateRepo === 'string' && !!st.updateRepo.trim();
    const updatesOn = typeof upd.checkUpdates === 'boolean' ? upd.checkUpdates : st.checkUpdates === true;
    const version = upd.version || st.version || st.appVersion || api.version || null;
    const updates = switchRow(
      tr('set.updatesCheck', null, 'Check for updates when Entry opens'),
      'Asks GitHub once each time Entry opens. If there’s a newer version, a note shows at the top right for a minute. Nothing is downloaded or installed.',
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

    // Neon Rush on Live match: shown as a button by default, never forced open
    const rl = RL() ? RL().load() : { show: true, keepInAgentSelect: false, openInQueue: false };
    const setRush = (patch, key) => {
      if (RL()) RL().save(patch);
      rushStep();
      if (view === 'live') render();
      drawBody(body, key);
    };
    const rushShow = switchRow(tr('set.rushShow', null, 'Show Neon Rush in Live match'), 'A Play Neon Rush button while you’re in the menus or in the queue. Nothing opens unless you press it.', rl.show, (on) => setRush({ show: on }, 'rushShow'), !RL());
    const rushKeep = switchRow(tr('set.rushKeep', null, 'Keep Neon Rush open in agent select'), 'Off: it closes when agent select starts. On: it stays until the match loads. It always closes in a match.', rl.keepInAgentSelect, (on) => setRush({ keepInAgentSelect: on }, 'rushKeep'), !RL() || !rl.show);
    const rushQueue = switchRow(tr('set.rushQueue', null, 'Open Neon Rush when you start queueing'), 'Opens it for you once per queue. Close it and it stays closed until the next queue.', rl.openInQueue, (on) => setRush({ openInQueue: on }, 'rushQueue'), !RL() || !rl.show);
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
      settingsSection([tr('set.appearance', null, 'Appearance'), 'Appearance'], appearance, h('p', { class: 'set-desc muted', text: canTheme ? tr('set.themeNote', null, 'Match Windows follows the light or dark mode you picked in Windows.') : 'Themes are not available in this version.' })),
      settingsSection([tr('set.language', null, 'Language'), 'Language'], languagePick(body), h('p', { class: 'set-desc muted', text: tr('set.languageNote', null, 'Agent, map and weapon names stay as the game shows them. Some pages are still in English.') })),
      settingsSection([tr('set.tabs', null, 'Tabs'), 'Tabs'], h('div', { class: 'set-tabs' }, tabRows), h('p', { class: 'set-desc muted', text: tr('set.tabsNote', null, 'A tab that’s off leaves the sidebar, isn’t loaded and does nothing in the background. Changes apply straight away. Live match is always on.') })),
      settingsSection([tr('set.liveMatch', null, 'Live match'), 'Live match'], rushShow.el, rushKeep.el, rushQueue.el, h('p', { class: 'set-desc muted', text: tr('set.rushNote', null, 'Neon Rush is the game from Reaction test. It never stays open once a match loads. The last two are off by default.') })),
      settingsSection([tr('set.matchFound', null, 'Match found'), 'Match found'], tabIn.el, h('p', { class: 'set-desc muted', text: canTabIn ? tr('set.offDefault', null, 'Off by default.') : 'Off by default. This setting is not available in this version.' })),
      settingsSection([tr('set.agentSelect', null, 'Agent select'), 'Agent select'], dodgeSwitch.el, h('p', { class: 'set-desc muted', text: canDodge ? 'Off by default. Dodging uses an unofficial part of the Riot Client that Riot has not approved for apps; any risk is to your account.' : 'This setting is not available in this version.' })),
      settingsSection(
        [tr('set.discord', null, 'Discord status'), 'Discord status'],
        discordOn.el,
        h('div', { class: 'set-inline set-between' }, discordNote, testBtn),
        showRank.el,
        showMatch.el,
        (fold.append(
          h('summary', { text: 'Use my own Application ID' }),
          h('p', { class: 'set-desc muted', text: builtIn ? (ownId ? 'Your own ID is in use. Discord shows the name of your application.' : 'Not needed: Entry’s own ID is used. With your own, Discord shows the name you gave your application.') : 'Discord needs an Application ID to show a status. Making one is free and takes a minute:' }),
          h(
            'div',
            { class: 'set-inline' },
            appIdInput,
            h('button', { class: 'btn', type: 'button', 'data-focus': 'discordSave', text: 'Save ID', disabled: !canDiscord, onclick: saveAppId }),
            builtIn && ownId ? h('button', { class: 'btn btn-quiet', type: 'button', 'data-focus': 'discordBuiltIn', text: 'Use Entry’s', onclick: () => setDiscord({ appId: '', useOwnId: false }, 'discordId') }) : null
          ),
          step('1', 'Open discord.com/developers/applications in your browser and sign in with your Discord account.'),
          step('2', 'Press “New Application” and name it Entry. Discord shows this name on your profile.'),
          step('3', 'Copy the Application ID from the General Information page, paste it above and press Save ID.')
        ),
        fold)
      ),
      phoneSection(body),
      settingsSection([tr('set.startup', null, 'Startup'), 'Startup'], trayRow.el, startWin.el, startMin ? startMin.el : null, h('p', { class: 'set-desc muted', text: !canStartup ? 'Off by default. This setting is not available in this version.' : startup.available === false ? 'Off by default. It takes effect in the installed app, not in this development copy.' : 'Off by default.' })),
      settingsSection(
        [tr('set.updates', null, 'Updates'), 'Updates'],
        updates.el,
        !repo ? h('p', { class: 'set-desc muted', text: 'No update source is set up yet.' }) : !canUpdates ? h('p', { class: 'set-desc muted', text: 'This setting is not available in this version.' }) : null,
        h('p', { class: 'set-desc muted', text: version ? tr('set.version', { v: String(version).replace(/^v?/, 'v') }, `You have Entry ${String(version).replace(/^v?/, 'v')}.`) : 'Entry’s version is not known.' })
      ),
      h(
        'section',
        { class: 'set-section set-legal' },
        h('p', { class: 'set-reads', text: 'Entry reads data from your game. It changes only a few things, and only when you ask: the Dodge button while you hold it and your own game settings when you press Copy settings in Settings sync. It never signs in, plays, picks, queues or chats for you.' }),
        h('p', { class: 'legal', text: 'Entry isn’t endorsed by Riot Games and doesn’t reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.' })
      ),
    ];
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
      h('div', { class: 'sheet-head' }, h('h2', { id: 'sheetTitle', text: tr('set.title', null, 'Settings') }), h('button', { class: 'icon-btn', type: 'button', 'aria-label': tr('set.close', null, 'Close settings'), title: tr('set.close', null, 'Close'), onclick: closeSettings }, icon('close'))),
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
    Promise.all([loadSettings(), loadPhone()]).then(() => {
      if (!$sheet) return;
      const active = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.focus : null;
      drawBody(body, active);
      syncPhoneTick();
      if (scrollTo) showSection(scrollTo);
    });
  }

  function showSection(key) {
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
    const gear = h('button', { class: 'icon-btn gear-btn', type: 'button', 'aria-label': tr('nav.settings', null, 'Settings'), title: tr('nav.settings', null, 'Settings'), 'data-i18n-label': 'nav.settings', 'data-i18n-title': 'nav.settings', onclick: openSettings }, icon('gear'));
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
      pill = h('span', { class: 'nav-pill', title: 'The Night Market is open', text: tr('nav.nightMarket', null, 'Night Market') });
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
      r = typeof api.syncApply === 'function' ? await api.syncApply(o.profileId) : { ok: false, message: 'Settings sync is not available in this version.' };
    } catch {
      r = null;
    }
    if (!offerState || offerState.key !== key) return;
    if (r && r.ok) {
      offerDone.add(key);
      offerState = { key, phase: 'done', offer: o, backupId: r.backupId || null, text: `Copied your “${o.profileName}” settings to ${o.account}. They’re in the game the next time VALORANT starts.` };
    } else {
      offerState = { key, phase: 'error', offer: o, text: (r && r.message) || 'Couldn’t copy the settings. Try again in a moment.' };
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
      ? { key: st.key, phase: 'undone', offer: st.offer, text: `Put back the settings ${st.offer.account} had before.` }
      : Object.assign({}, st, { phase: 'done', text: (r && r.message) || 'Couldn’t undo that. Settings sync has the backup.' });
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
      text.append(`Signed in as ${o.account}. Copy your “${o.profileName}” settings to this account?`);
      if (st && st.phase === 'error') {
        const err = h('span', { text: ' ' + st.text });
        err.style.color = 'var(--bad-ink)';
        err.style.fontWeight = '600';
        text.append(err);
      }
      kids.push(text, offerButton(busy ? 'Copying…' : 'Copy settings', () => offerCopy(o), false, busy), offerButton('Not now', () => offerNotNow(o), true, busy));
    } else if (st.phase === 'busy') {
      text.append('Putting the old settings back…');
      kids.push(text);
    } else {
      const ok = h('strong', { text: st.text });
      ok.style.color = st.phase === 'done' ? 'var(--good-ink)' : 'var(--text)';
      text.append(ok);
      kids.push(text);
      if (st.phase === 'done' && st.backupId && typeof api.syncUndo === 'function') kids.push(offerButton('Undo', offerUndo, true));
      kids.push(offerButton('Close', close, true));
    }
    $offer.replaceChildren(...kids);
    $offer.hidden = false;
    $offer.style.display = 'flex';
  }


  // ---------- update note (top right, once per app open, gone after a minute) ----------
  const UPDATE_SHOW_MS = 60 * 1000;
  const UPDATE_SEEN_KEY = 'scoutboard.updateShown'; // per window session: a reload doesn't show it again
  let update = null; // { version, url } while the note is up
  let updateTimer = null;
  let $update = null;

  function updateSeen(version) {
    try {
      return sessionStorage.getItem(UPDATE_SEEN_KEY) === String(version);
    } catch {
      return false;
    }
  }
  function showUpdate(u) {
    if (!u || typeof u !== 'object') return;
    const version = String(u.version || '').replace(/^v/i, '').trim();
    const url = typeof u.url === 'string' && /^https:\/\/github\.com\//.test(u.url) ? u.url : null;
    if (!version || !/^[0-9A-Za-z.+-]{1,40}$/.test(version) || update || updateSeen(version)) return;
    try {
      sessionStorage.setItem(UPDATE_SEEN_KEY, version);
    } catch {
      /* the note still shows once */
    }
    update = { version, url };
    clearTimeout(updateTimer);
    updateTimer = setTimeout(hideUpdate, UPDATE_SHOW_MS);
    if (snap) renderTop();
  }
  function hideUpdate() {
    clearTimeout(updateTimer);
    updateTimer = null;
    if (!update) return;
    update = null;
    if ($update) $update.remove();
    if (snap) renderTop();
  }
  function updateNote() {
    if (!update) return null;
    if (!$update) {
      const open = h('button', {
        class: 'update-pill-open',
        type: 'button',
        onclick: () => {
          const u = update;
          if (!u || !u.url) return;
          const opener = api.openUpdate || api.openRelease;
          if (typeof opener === 'function') opener(u.url).catch(() => {});
        },
      });
      const close = h('button', { class: 'update-pill-close', type: 'button', 'aria-label': 'Hide the update note', title: 'Hide', onclick: hideUpdate }, icon('close'));
      $update = h('div', { class: 'update-pill', role: 'status' }, open, close);
      $update.open = open;
    }
    const canOpen = !!update.url && (typeof api.openUpdate === 'function' || typeof api.openRelease === 'function');
    $update.open.replaceChildren(icon('arrowUp'), h('span', { text: `New update available · v${update.version}` }));
    $update.open.disabled = !canOpen;
    $update.open.title = canOpen ? 'Open the release page in your browser' : '';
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
  function renderTop() {
    const kids = [];
    const a = snap.account;
    if (snap.status === 'connected' && a) {
      const t = a.rank ? tierInfo(a.rank.tier) : null;
      const data = a.rank ? tierData(a.rank.tier) : null;
      kids.push(
        h(
          'div',
          { class: 'me' },
          rankPill(a.rank),
          a.level != null ? h('span', { class: 'chip me-level', title: tr('top.levelTitle', null, 'Account level'), text: tr('top.level', { n: a.level }, `Level ${a.level}`) }) : null,
          a.rank && a.rank.tier >= 3 && a.rank.tier < 24
            ? h('div', { class: 'meter', title: tr('top.rrOf', { rr: a.rank.rr }, `${a.rank.rr} of 100 rating`), vars: { '--rank': (data && data.color) || t.color, '--fill': Math.max(0, Math.min(100, a.rank.rr)) + '%' } }, h('span', { class: 'meter-fill' }), h('span', { class: 'meter-text', text: `${a.rank.rr} / 100 RR` }))
            : a.rank && a.rank.tier >= 24
              ? h('span', { class: 'chip me-rr', title: leaderboardPos(a.rank) ? 'Your place on the leaderboard, and your rating' : 'Your rating', text: rrText(a.rank) })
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
      $topTools.replaceChildren(...tools);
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
      $conn.title = snap.message || (snap.status === 'connected' && snap.clientOnly ? 'VALORANT isn’t running. Store, matches and friends work from the Riot Client; Live match needs the game.' : '');
    }
    if (sheetSync) sheetSync();
  }

  // These pages draw themselves and keep their own state.
  const SELF_DRAWN = new Set(['friends', 'accounts', 'sync', 'dodgelog', 'reaction', 'crosshair', 'aimroutines', 'board', 'replays', 'autopause']);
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
      $view.replaceChildren(h('div', { class: 'page-loading', role: 'status', 'aria-busy': 'true', 'aria-label': 'Loading' }));
      ensurePage(name).then(() => {
        if (view === name && mounted !== name) render();
      });
      return;
    }
    const body = view === 'feedback' ? viewFeedback() : view === 'matches' ? viewMatches() : view === 'store' ? viewStore() : OWN_PAGES[view] ? viewOwn(view) : viewLive();
    const scroll = $view.scrollTop;
    const kids = [body].flat(3).filter(Boolean);
    const keep = rushPanel && rushPanel.el && rushPanel.el.parentNode === $view && kids.includes(rushPanel.el) ? rushPanel.el : null;
    if (keep) {
      // Neon Rush stays where it is, so a run (and its captured mouse) isn't interrupted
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

  const $feedbackNav = document.getElementById('feedbackNav');
  if ($feedbackNav) $feedbackNav.addEventListener('click', () => go('feedback'));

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
