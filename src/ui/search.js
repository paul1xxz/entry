(() => {
  'use strict';
  // The "Player search" page: instant search over the players you've met,
  // your last five searches, a profile for each remembered player (tags, rank,
  // recent stats, matches together). app.js routes the 'search' view here.
  //
  // Players are only ever known by an opaque `ref` from the main process; no
  // account IDs reach this page. Only players whose names were visible are
  // remembered, so nothing here can name someone who hides their name.
  // Helpers come from window.ScoutUI (set by app.js, which loads after this
  // file), so they are looked up when needed, never at load time.
  const api = window.scoutboard || {};
  const UI = () => window.ScoutUI;

  const RECENT_KEY = 'scoutboard.recentSearches'; // only used when the app can't keep the list itself
  const RECENT_MAX = 5;
  const TAG_SUGGESTIONS = ['Good teammate', 'Shotcaller', 'Duo partner', 'Smurf?', 'Toxic', 'Leaves games'];
  const TAG_TONE = {
    'good teammate': 'good',
    shotcaller: 'good',
    'duo partner': 'good',
    'smurf?': 'warn',
    toxic: 'bad',
    'leaves games': 'bad',
    throws: 'bad',
  };
  const SHARED_PAGE = 8;
  const MAX_TAGS = 8; // the main process accepts up to 8 tags of up to 20 characters

  // ---------- state ----------
  const S = {
    mode: 'search', // 'search' | 'profile' | 'unknown' (a Riot ID you haven't met)
    q: '',
    results: null, // last answer for q (array) or null before the first answer
    total: null, // players remembered
    searchSeq: 0,
    active: -1, // keyboard-highlighted item in the result list
    items: [], // what the arrow keys move through: { kind: 'player', ref }
    recent: null, // the last searched players ('Name#TAG', newest first), or null before they are read
    // profile
    ref: null,
    profile: null,
    profileLoading: false,
    profileError: null,
    profileSeq: 0,
    pollTimer: null,
    pollTries: 0,
    pollWaiting: null, // a profile whose stats check is on hold while the window is hidden
    recordRef: null, // a profile that was just opened and still has to go into the recent searches
    tagDraft: '',
    sharedAll: false,
    riotId: '', // the Riot ID shown on the "not met" page
    resolving: false, // openRiotId is checking whether you've met this player
  };

  let root = null;
  let $results = null;

  // ---------- small helpers ----------
  async function call(name, ...args) {
    if (typeof api[name] !== 'function') return { ok: false, code: 'MISSING', message: 'This needs a newer Scoutboard.' };
    try {
      const r = await api[name](...args);
      return r == null ? { ok: false, message: 'No answer.' } : r;
    } catch (e) {
      return { ok: false, code: 'IPC', message: 'Scoutboard could not reach its own background process. Try again.' };
    }
  }

  function parseRiotId(q) {
    const s = String(q || '').trim();
    const i = s.lastIndexOf('#');
    if (i <= 0) return null;
    const name = s.slice(0, i).trim();
    const tag = s.slice(i + 1).trim();
    if (!name || !tag || name.length > 16 || tag.length > 5) return null;
    return { name, tag };
  }

  const riotIdOf = (p) => (p.tag ? `${p.name}#${p.tag}` : p.name);
  const sameId = (p, rid) => !!rid && String(p.name).toLowerCase() === rid.name.toLowerCase() && String(p.tag || '').toLowerCase() === rid.tag.toLowerCase();
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
  const two = (n) => (n == null || !Number.isFinite(n) ? '–' : (Math.round(n * 100) / 100).toFixed(2));
  const whole = (n) => (n == null || !Number.isFinite(n) ? '–' : String(Math.round(n)));
  const pct = (n) => (n == null || !Number.isFinite(n) ? '–' : `${Math.round(n * 100)}%`);

  function initials(name) {
    const clean = String(name || '?').replace(/[^\p{L}\p{N} ]/gu, '').trim();
    const words = clean.split(/\s+/).filter(Boolean);
    const s = words.length > 1 ? words[0][0] + words[1][0] : clean.slice(0, 2);
    return (s || '?').toUpperCase();
  }

  // A stable soft colour per player, within the pink family.
  function hueFor(text) {
    let x = 0;
    for (const ch of String(text || '')) x = (x * 31 + ch.codePointAt(0)) >>> 0;
    return 300 + (x % 60); // 300..359: violet-pink to rose
  }

  function avatar(name, tag, big) {
    const { h } = UI();
    return h('span', { class: 'sp-avatar' + (big ? ' sp-avatar-lg' : ''), 'aria-hidden': 'true', vars: { '--hue': String(hueFor(`${name}#${tag}`)) }, text: initials(name) });
  }

  // The part of a name that matched the query, highlighted. Text only, no markup.
  function marked(text, q) {
    const { h } = UI();
    const s = String(text || '');
    const needle = String(q || '').trim().toLowerCase().split('#')[0];
    const i = needle ? s.toLowerCase().indexOf(needle) : -1;
    if (i < 0) return [s];
    return [s.slice(0, i), h('mark', { class: 'sp-mark', text: s.slice(i, i + needle.length) }), s.slice(i + needle.length)].filter((x) => x !== '');
  }

  function tagChip(tag, extra) {
    const { h } = UI();
    const tone = TAG_TONE[String(tag).toLowerCase()] || 'pink';
    return h('span', Object.assign({ class: `chip sp-tag sp-tag-${tone}` }, extra || {}), tag);
  }

  function rankPill(rank) {
    const ui = UI();
    return ui && ui.rankPill ? ui.rankPill(rank) : document.createTextNode('–');
  }

  // A large rank icon if app.js offers one (tierIcon may give a URL or an element).
  function bigRankIcon(tier) {
    const ui = UI();
    if (!tier || !ui || typeof ui.tierIcon !== 'function') return null;
    let got = null;
    try {
      got = ui.tierIcon(tier);
    } catch {
      got = null;
    }
    if (!got) return null;
    if (typeof got === 'string') {
      const img = ui.h('img', { class: 'rank-icon rank-icon-lg sp-rank-big', src: got, alt: '', decoding: 'async' });
      img.addEventListener('error', () => img.remove());
      return img;
    }
    if (got.nodeType) {
      got.classList.add('rank-icon-lg', 'sp-rank-big');
      return got;
    }
    return null;
  }

  // Go to this page and draw it fresh, even if a text box on it has focus.
  function show() {
    const act = document.activeElement;
    if (act && root && root.contains(act) && typeof act.blur === 'function') act.blur();
    const ui = UI();
    if (ui) ui.go('search');
  }

  const openMatch = (id) => {
    if (id && window.ScoutMatches) window.ScoutMatches.open(id);
  };

  // ---------- recent searches (the last 5 players, kept by the app on this PC) ----------
  const hasRecentApi = typeof api.recentSearches === 'function' && typeof api.addRecentSearch === 'function';
  const cleanRecent = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).slice(0, RECENT_MAX) : []);

  function localRecent() {
    try {
      return cleanRecent(JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'));
    } catch {
      return [];
    }
  }

  // The list came back from the app (or changed here): show it if the search home is open.
  function setRecent(list) {
    const next = cleanRecent(list);
    const same = S.recent && S.recent.length === next.length && S.recent.every((x, i) => x === next[i]);
    S.recent = next;
    if (!same && S.mode === 'search' && !S.q.trim() && root && root.isConnected) drawResults();
  }

  let recentSeq = 0;
  async function loadRecent() {
    if (!hasRecentApi) return setRecent(localRecent());
    const seq = ++recentSeq;
    const r = await call('recentSearches');
    if (seq === recentSeq) setRecent(r && r.items);
  }

  /** Put a player ('Name#TAG') at the top of the recent searches. */
  async function remember(text) {
    const t = String(text || '').trim().slice(0, 40);
    if (!t) return;
    if (hasRecentApi) {
      const seq = ++recentSeq;
      const r = await call('addRecentSearch', t);
      if (seq === recentSeq && r && Array.isArray(r.items)) setRecent(r.items);
      return;
    }
    try {
      const list = localRecent().filter((x) => x.toLowerCase() !== t.toLowerCase());
      list.unshift(t);
      localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_MAX)));
    } catch {
      /* storage is a nicety */
    }
    setRecent(localRecent());
  }

  async function forgetRecent() {
    if (typeof api.clearRecentSearches === 'function') {
      const seq = ++recentSeq;
      setRecent([]);
      const r = await call('clearRecentSearches');
      if (seq === recentSeq && r && Array.isArray(r.items)) setRecent(r.items);
      return;
    }
    try {
      localStorage.removeItem(RECENT_KEY);
    } catch {
      /* nothing to do */
    }
    setRecent([]);
  }

  // ---------- drawing with focus kept ----------
  // Anything the user types into has a data-fk key, so a redraw can put the
  // caret back where it was.
  function draw() {
    if (!root) return;
    const act = document.activeElement;
    const fk = act && root.contains(act) ? act.getAttribute('data-fk') : null;
    let sel = null;
    try {
      if (fk && typeof act.selectionStart === 'number') sel = [act.selectionStart, act.selectionEnd];
    } catch {
      sel = null;
    }
    root.replaceChildren(...[build()].flat(3).filter(Boolean));
    if (fk) {
      const el = root.querySelector(`[data-fk="${fk}"]`);
      if (el) {
        el.focus({ preventScroll: true });
        if (sel && el.setSelectionRange) {
          try {
            el.setSelectionRange(sel[0], sel[1]);
          } catch {
            /* not a text field */
          }
        }
      }
    }
  }

  function build() {
    if (S.mode === 'profile') return buildProfile();
    if (S.mode === 'unknown') return buildUnknownPage();
    return buildSearch();
  }

  // ---------- search ----------
  let searchTimer = null;

  async function runSearch(q) {
    const seq = ++S.searchSeq;
    const r = await call('playersSearch', q);
    if (seq !== S.searchSeq) return; // a newer search is on its way
    if (r.ok === false && r.code === 'MISSING') {
      // older main process: fall back to the plain name search
      const old = await call('search', q);
      if (seq !== S.searchSeq) return;
      S.results = old.results || [];
      S.total = old.total != null ? old.total : S.total;
    } else {
      S.results = Array.isArray(r.results) ? r.results : [];
      if (r.total != null) S.total = r.total;
    }
    S.active = -1;
    if (S.mode === 'search') drawResults();
  }

  function onType(value) {
    S.q = value;
    S.active = -1;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => runSearch(S.q), 110);
  }

  function chooseActive() {
    const item = S.items[S.active];
    if (!item) return false;
    if (item.kind === 'player') openProfile(item.ref);
    return true;
  }

  function onKey(e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!S.items.length) return;
      e.preventDefault();
      const n = S.items.length;
      if (e.key === 'ArrowDown') S.active = S.active < n - 1 ? S.active + 1 : 0;
      else S.active = S.active > 0 ? S.active - 1 : n - 1;
      markActive();
      return;
    }
    if (e.key === 'Escape') {
      if (S.q) {
        e.preventDefault();
        e.target.value = '';
        onType('');
        runSearch('');
      }
      return;
    }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    clearTimeout(searchTimer);
    const q = e.target.value.trim();
    S.q = e.target.value;
    if (chooseActive()) return;
    const rid = parseRiotId(q);
    const list = S.results || [];
    const exact = rid ? list.find((p) => sameId(p, rid)) : null;
    if (exact) return openProfile(exact.ref);
    if (rid) {
      // Answers can lag behind typing: ask once more.
      return openRiotId(q);
    }
    if (list.length === 1) return openProfile(list[0].ref);
    runSearch(q);
  }

  function markActive() {
    if (!$results) return;
    const input = root && root.querySelector('.sp-input');
    $results.querySelectorAll('[data-i]').forEach((el) => {
      const on = Number(el.dataset.i) === S.active;
      el.classList.toggle('sp-active', on);
      el.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on) {
        el.scrollIntoView({ block: 'nearest' });
        if (input) input.setAttribute('aria-activedescendant', el.id);
      }
    });
    if (input && S.active < 0) input.removeAttribute('aria-activedescendant');
  }

  function buildSearch() {
    const { h, num } = UI();
    const input = h('input', {
      class: 'search-input sp-input',
      type: 'search',
      placeholder: 'Search players you’ve met by name or tag',
      value: S.q,
      maxlength: '40',
      spellcheck: 'false',
      autocomplete: 'off',
      role: 'combobox',
      'aria-label': 'Search players',
      'aria-autocomplete': 'list',
      'aria-controls': 'sp-listbox',
      'aria-expanded': 'true',
      'data-fk': 'q',
      oninput: (e) => onType(e.target.value),
      onkeydown: onKey,
    });
    // The DOM keeps a typed value over the value attribute; make them agree.
    input.value = S.q;
    setTimeout(() => {
      if (root && root.isConnected && S.mode === 'search' && !root.contains(document.activeElement)) input.focus({ preventScroll: true });
    }, 0);

    const sub =
      S.total == null
        ? 'Players you meet are remembered on this PC'
        : S.total
          ? `${num(S.total)} ${S.total === 1 ? 'player' : 'players'} remembered from your matches`
          : 'Nobody remembered yet';
    $results = h('div', { class: 'sp-results', id: 'sp-results' });
    drawResults();
    return h(
      'div',
      { class: 'sp-page' },
      h('div', { class: 'sp-hero' }, h('div', null, h('h2', { text: 'Player search' }), h('p', { class: 'muted sp-sub', text: sub }))),
      h(
        'div',
        { class: 'sp-box' },
        h('span', { class: 'sp-glass', 'aria-hidden': 'true' }),
        input,
        h('span', { class: 'sp-keys', 'aria-hidden': 'true' }, h('kbd', { text: '↑' }), h('kbd', { text: '↓' }), h('kbd', { text: 'Enter' }))
      ),
      $results
    );
  }

  function drawResults() {
    if (!$results) return;
    const { h } = UI();
    const q = S.q.trim();
    const out = [];
    S.items = [];

    if (S.results === null) {
      runSearch(S.q);
      out.push(h('div', { class: 'sp-quiet', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', { text: 'Loading…' })));
      $results.replaceChildren(...out);
      return;
    }

    if (!q) {
      out.push(...emptyBoxContent());
    } else {
      const rid = parseRiotId(q);
      const list = S.results || [];
      const exact = rid ? list.find((p) => sameId(p, rid)) : null;
      const options = [];
      list.forEach((p) => {
        S.items.push({ kind: 'player', ref: p.ref });
        options.push(resultCard(p, S.items.length - 1, q));
      });
      if (list.length) {
        out.push(h('div', { class: 'sp-label' }, h('span', { text: 'Players you’ve met' }), h('span', { class: 'sp-count', text: String(list.length) })));
      }
      if (options.length) out.push(h('div', { class: 'sp-list', id: 'sp-listbox', role: 'listbox', 'aria-label': 'Search results' }, options));
      if (!list.length) out.push(noMatches(q));
    }
    $results.replaceChildren(...out);
    if (S.active >= S.items.length) S.active = -1;
    markActive();
  }

  function resultCard(p, i, q) {
    const { h, ago } = UI();
    const sides = [p.ally ? `${p.ally} with you` : null, p.enemy ? `${p.enemy} against` : null].filter(Boolean).join(' · ');
    const pastHit = p.hit === 'past' ? (p.past || []).find((n) => riotIdOf(n).toLowerCase().includes(q.toLowerCase().split('#')[0])) : null;
    const lines = [];
    if (pastHit) lines.push(h('div', { class: 'sp-line' }, h('span', { class: 'muted', text: 'Was ' }), h('span', { class: 'sp-was' }, marked(riotIdOf(pastHit), q))));
    else if (p.past && p.past.length) lines.push(h('div', { class: 'sp-line muted', text: 'Was ' + p.past.slice(0, 3).map(riotIdOf).join(', ') + (p.past.length > 3 ? ` +${p.past.length - 3}` : '') }));
    lines.push(h('div', { class: 'sp-line muted', text: [`Met ${p.met}×`, sides, p.lastAt ? `last ${ago(p.lastAt)}` : null].filter(Boolean).join(' · ') }));
    const tags = (p.tags || []).slice(0, 4).map((t) => tagChip(t));
    return h(
      'div',
      {
        class: 'sp-card',
        role: 'option',
        id: `sp-opt-${i}`,
        'data-i': String(i),
        'aria-selected': 'false',
        tabindex: '-1',
        title: `Open ${riotIdOf(p)}`,
        onclick: () => openProfile(p.ref),
        onmousemove: () => {
          if (S.active !== i) {
            S.active = i;
            markActive();
          }
        },
      },
      avatar(p.name, p.tag),
      h(
        'div',
        { class: 'sp-card-main' },
        h(
          'div',
          { class: 'sp-name-line' },
          h('strong', { class: 'sp-name' }, p.hit === 'name' ? marked(p.name, q) : p.name),
          p.tag ? h('span', { class: 'ptag', text: '#' + p.tag }) : null
        ),
        lines,
        tags.length ? h('div', { class: 'sp-tags-mini' }, tags) : null
      ),
      meetStrip(p.recent),
      h('span', { class: 'sp-chev', 'aria-hidden': 'true', text: '›' })
    );
  }

  // Last few meetings as little marks: pink with you, grey against you.
  function meetStrip(recent) {
    const { h, ago } = UI();
    if (!recent || !recent.length) return h('span', { class: 'sp-strip sp-strip-empty' });
    const words = recent.map((m) => `${m.side === 'ally' ? 'with you' : 'against you'}${m.map ? ' on ' + m.map : ''}, ${ago(m.at)}`);
    return h(
      'span',
      { class: 'sp-strip', role: 'img', title: 'Recent matches together, newest first:\n' + words.join('\n'), 'aria-label': 'Recent matches together: ' + words.join('; ') },
      recent
        .slice(0, 5)
        .reverse()
        .map((m) => h('span', { class: 'sp-pip sp-pip-' + (m.side === 'ally' ? 'ally' : 'enemy') }))
    );
  }

  function noMatches(q) {
    const { h } = UI();
    return h(
      'div',
      { class: 'sp-none' },
      h('strong', { text: 'No one you’ve met matches “' + q + '”' }),
      h('p', { class: 'muted', text: 'Part of a name works, and so do your tags (like Toxic or Smurf?).' })
    );
  }

  function emptyBoxContent() {
    const { h } = UI();
    const out = [];
    if (S.recent === null) loadRecent();
    const recent = S.recent || [];
    if (recent.length) {
      out.push(
        h(
          'div',
          { class: 'sp-label' },
          h('span', { text: 'Recent searches' }),
          h('span', { class: 'sp-count', text: String(recent.length) }),
          h('button', { class: 'linklike sp-clear', type: 'button', title: 'Forget these searches', text: 'Clear', onclick: () => forgetRecent() })
        ),
        h(
          'div',
          { class: 'sp-recent' },
          recent.map((t) => h('button', { class: 'chip sp-recent-chip', type: 'button', title: `Open ${t}`, text: t, onclick: () => openRiotId(t) }))
        )
      );
    } else if (S.total) {
      out.push(h('div', { class: 'sp-label' }, h('span', { text: 'Recent searches' })), h('p', { class: 'muted sp-recent-none', text: 'The last 5 players you open are kept here.' }));
    }

    if (!S.total) {
      out.push(
        h(
          'div',
          { class: 'sp-welcome' },
          h('div', { class: 'sp-welcome-art', 'aria-hidden': 'true' }, h('span'), h('span'), h('span')),
          h('h3', { text: 'Find anyone you’ve played with' }),
          h('p', { class: 'muted', text: 'With VALORANT open, Scoutboard remembers the players whose names you could see in your matches. Then part of a name is enough to find them here.' }),
          h('p', { class: 'muted', text: 'Players who hide their name are never remembered.' })
        )
      );
    }
    return out;
  }

  function setQuery(t) {
    S.q = t;
    S.mode = 'search';
    S.results = null;
    if (root && root.isConnected) draw();
    else show();
    runSearch(t);
  }

  // ---------- profile ----------
  function stopPoll() {
    clearTimeout(S.pollTimer);
    S.pollTimer = null;
    S.pollWaiting = null;
  }

  async function loadProfile(ref, quiet) {
    const seq = ++S.profileSeq;
    if (!quiet) {
      S.profileLoading = true;
      S.profileError = null;
    }
    const r = await call('playerProfile', ref);
    if (seq !== S.profileSeq || S.ref !== ref || S.mode !== 'profile') return;
    S.profileLoading = false;
    if (r.ok !== false && r.profile) {
      S.profile = r.profile;
      S.profileError = null;
      if (S.recordRef === ref) {
        // just opened: this player goes to the top of the recent searches
        S.recordRef = null;
        remember(riotIdOf(r.profile));
      }
    } else {
      S.profile = null;
      S.profileError = r.ok === false ? r : { message: 'Scoutboard doesn’t remember this player any more. They may have been forgotten in Settings.' };
    }
    if (root && root.isConnected) {
      const act = document.activeElement;
      const typingNow = act && root.contains(act) && (act.tagName === 'TEXTAREA' || act.tagName === 'INPUT');
      if (!quiet || !typingNow) draw();
      else updateLiveParts();
    }
    // Stats load in the background while VALORANT is open: look again shortly.
    const st = S.profile && S.profile.stats;
    stopPoll();
    if (S.profile && S.profile.live && (!st || st.status === 'queued' || st.status === 'loading') && S.pollTries < 40) {
      S.pollTries++;
      S.pollTimer = setTimeout(() => {
        S.pollTimer = null;
        if (!(root && root.isConnected && S.mode === 'profile' && S.ref === ref)) return;
        // No work while the window can't be seen: pick up again when it's back.
        if (document.hidden) S.pollWaiting = ref;
        else loadProfile(ref, true);
      }, 1500);
    }
  }
  document.addEventListener('visibilitychange', () => {
    const ref = S.pollWaiting;
    if (document.hidden || !ref) return;
    S.pollWaiting = null;
    if (root && root.isConnected && S.mode === 'profile' && S.ref === ref && !S.pollTimer) loadProfile(ref, true);
  });

  // While someone types a tag, only refresh the stats area.
  function updateLiveParts() {
    const box = root && root.querySelector('.sp-stats-slot');
    if (box) box.replaceChildren(statsPanel(S.profile));
  }

  function openProfile(ref) {
    if (!ref) return;
    stopPoll();
    S.mode = 'profile';
    S.recordRef = ref;
    if (S.ref !== ref) {
      S.profile = null;
      S.sharedAll = false;
      S.tagDraft = '';
    }
    S.ref = ref;
    S.pollTries = 0;
    S.profileLoading = true;
    S.profileError = null;
    loadProfile(ref);
    show();
  }

  function backToSearch() {
    stopPoll();
    S.mode = 'search';
    S.results = null; // tags may have changed
    draw();
    const v = document.getElementById('view');
    if (v) v.scrollTop = 0;
  }

  async function saveTags(tags) {
    if (!S.profile) return;
    const before = S.profile.tags.slice();
    S.profile.tags = tags;
    draw();
    const r = await call('playerTags', S.profile.ref, tags);
    if (r.ok === false && S.profile) {
      S.profile.tags = before;
      draw();
    }
  }

  function addTag(text) {
    const t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 20);
    if (!t || !S.profile) return;
    if (S.profile.tags.some((x) => x.toLowerCase() === t.toLowerCase())) return;
    if (S.profile.tags.length >= MAX_TAGS) return;
    S.tagDraft = '';
    saveTags(S.profile.tags.concat(t));
  }

  function removeTag(t) {
    if (!S.profile) return;
    saveTags(S.profile.tags.filter((x) => x !== t));
  }

  function backButton() {
    const { h } = UI();
    return h('button', { class: 'btn btn-quiet sp-back', type: 'button', text: '← Search', onclick: backToSearch });
  }

  function buildProfile() {
    const { h } = UI();
    const p = S.profile;
    if (!p) {
      if (S.profileError) {
        return h(
          'div',
          { class: 'sp-page' },
          backButton(),
          h('div', { class: 'empty' }, h('div', { class: 'empty-mark', 'aria-hidden': 'true' }), h('h2', { text: 'Player not found' }), h('p', { text: S.profileError.message || 'Something went wrong.' }))
        );
      }
      return h('div', { class: 'sp-page' }, backButton(), h('div', { class: 'sp-quiet', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', { text: 'Opening profile…' })));
    }
    return h(
      'div',
      { class: 'sp-page sp-profile' },
      backButton(),
      profileHeader(p),
      h(
        'div',
        { class: 'sp-grid' },
        h('div', { class: 'sp-col' }, h('div', { class: 'sp-stats-slot sp-o-stats' }, statsPanel(p)), sharedPanel(p)),
        h('div', { class: 'sp-col sp-col-side' }, togetherPanel(p), namesPanel(p))
      )
    );
  }

  function profileHeader(p) {
    const { h, tierInfo } = UI();
    const r = p.rank;
    const rankBits = [];
    if (r) {
      rankBits.push(h('span', { class: 'sp-rank' }, rankPill(r), r.tier >= 3 ? h('span', { class: 'muted', text: `${r.rr} RR` }) : null));
      if (r.peak >= 3 && r.peak !== r.tier) rankBits.push(h('span', { class: 'sp-peak' }, h('span', { class: 'muted', text: 'Peak' }), rankPill({ tier: r.peak })));
      if (r.games) rankBits.push(h('span', { class: 'muted', text: `${Math.round((r.wins / r.games) * 100)}% won · ${plural(r.games, 'game')} this act` }));
    } else if (!p.live) {
      rankBits.push(h('span', { class: 'muted', text: 'Open VALORANT to see rank and stats' }));
    }
    const tierColor = r && r.tier >= 3 && tierInfo ? tierInfo(r.tier).color : null;
    return h(
      'div',
      { class: 'panel sp-head', vars: tierColor ? { '--tier': tierColor } : null },
      h('div', { class: 'sp-head-id' }, bigRankIcon(r && r.tier) || avatar(p.name, p.tag, true)),
      h(
        'div',
        { class: 'sp-head-main' },
        h('div', { class: 'sp-head-name' }, h('h2', { text: p.name }), p.tag ? h('span', { class: 'ptag sp-head-tag', text: '#' + p.tag }) : null),
        rankBits.length ? h('div', { class: 'sp-head-rank' }, rankBits) : null,
        tagEditor(p)
      ),
      h(
        'div',
        { class: 'sp-head-actions' },
        h('button', { class: 'btn btn-quiet', type: 'button', title: 'Opens tracker.gg in your browser.', text: 'Open on tracker.gg', onclick: () => call('openTracker', riotIdOf(p)) })
      )
    );
  }

  function tagEditor(p) {
    const { h } = UI();
    const chips = p.tags.map((t) =>
      tagChip(t, { class: `chip sp-tag sp-tag-${TAG_TONE[t.toLowerCase()] || 'pink'} sp-tag-edit` })
    );
    chips.forEach((chip, i) => {
      const t = p.tags[i];
      chip.append(h('button', { class: 'sp-tag-x', type: 'button', title: `Remove tag ${t}`, 'aria-label': `Remove tag ${t}`, text: '×', onclick: () => removeTag(t) }));
    });
    const input = h('input', {
      class: 'sp-tag-input',
      type: 'text',
      placeholder: p.tags.length ? 'Add tag' : 'Add a tag…',
      maxlength: '20',
      value: S.tagDraft,
      'aria-label': 'Add a tag',
      'data-fk': 'tag',
      spellcheck: 'false',
      oninput: (e) => {
        S.tagDraft = e.target.value;
      },
      onkeydown: (e) => {
        if (e.key === 'Enter' || e.key === ',') {
          e.preventDefault();
          addTag(e.target.value);
        } else if (e.key === 'Backspace' && !e.target.value && p.tags.length) {
          removeTag(p.tags[p.tags.length - 1]);
        }
      },
    });
    input.value = S.tagDraft;
    const have = new Set(p.tags.map((t) => t.toLowerCase()));
    const ideas = TAG_SUGGESTIONS.filter((t) => !have.has(t.toLowerCase())).slice(0, 4);
    return h(
      'div',
      { class: 'sp-tagbar' },
      chips,
      p.tags.length < MAX_TAGS ? input : null,
      ideas.length
        ? h(
            'span',
            { class: 'sp-ideas' },
            ideas.map((t) => h('button', { class: 'chip sp-idea', type: 'button', title: `Tag as ${t}`, text: '+ ' + t, onclick: () => addTag(t) }))
          )
        : null
    );
  }

  function statsPanel(p) {
    const { h, ago } = UI();
    const head = (sub) => h('div', { class: 'sp-panel-head' }, h('h3', { text: 'Last 10 competitive games' }), sub ? h('span', { class: 'muted', text: sub }) : null);
    if (!p.live) {
      return h(
        'section',
        { class: 'panel sp-panel sp-offline' },
        head(null),
        h('div', { class: 'sp-offline-body' }, h('span', { class: 'sp-offline-dot', 'aria-hidden': 'true' }), h('p', { class: 'muted', text: 'Open VALORANT to see this player’s rank and recent stats. Everything else on this page works without the game.' }))
      );
    }
    const st = p.stats;
    if (!st || st.status === 'queued' || st.status === 'loading') {
      return h('section', { class: 'panel sp-panel' }, head(null), h('div', { class: 'sp-quiet', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', { text: 'Reading their recent games…' })));
    }
    if (st.status !== 'ready') return h('section', { class: 'panel sp-panel' }, head(null), h('p', { class: 'muted', text: 'Couldn’t load this player’s recent games. Riot may be busy; try again later.' }));
    if (!st.games) return h('section', { class: 'panel sp-panel' }, head(null), h('p', { class: 'muted', text: 'No recent competitive games.' }));
    const tile = (label, value, cls, sub) => h('div', { class: 'sp-tile' }, h('span', { class: 'sp-tile-label', text: label }), h('strong', { class: cls || '', text: value }), sub ? h('span', { class: 'sp-tile-sub', text: sub }) : null);
    const games = (st.recent || []).map((g) => {
      const kids = [
        h('span', { class: 'sp-res ' + (g.won ? 'sp-win' : 'sp-loss'), text: g.won ? 'W' : 'L' }),
        h('span', { class: 'sp-g-map', text: g.map || 'Unknown map' }),
        h('span', { class: 'muted sp-g-agent', text: g.agent || '' }),
        h('span', { class: 'sp-g-num' }, h('span', { class: g.kd >= 1 ? 'kd-up' : 'kd-down', text: two(g.kd) }), h('span', { class: 'muted', text: ' K/D' })),
        h('span', { class: 'sp-g-num muted', text: `${whole(g.adr)} ADR` }),
        h('span', { class: 'sp-g-num muted', text: g.at ? ago(g.at) : '' }),
      ];
      if (!g.id) return h('div', { class: 'sp-game' }, kids);
      return h('button', { class: 'sp-game sp-game-click', type: 'button', title: `Open the ${g.map || ''} scoreboard`, onclick: () => openMatch(g.id) }, kids);
    });
    return h(
      'section',
      { class: 'panel sp-panel' },
      head(`${plural(st.games, 'game')} read`),
      h(
        'div',
        { class: 'sp-tiles' },
        tile('K/D', two(st.kd), st.kd >= 1 ? 'kd-up' : 'kd-down'),
        tile('ACS', whole(st.acs)),
        tile('ADR', whole(st.adr)),
        tile('Headshot', pct(st.hs)),
        tile('Won', `${st.wins}/${st.games}`, null, pct(st.games ? st.wins / st.games : null))
      ),
      games.length ? h('div', { class: 'sp-form', role: 'img', 'aria-label': 'Results, oldest to newest' }, (st.recent || []).slice().reverse().map((g) => h('span', { class: 'sp-form-pip ' + (g.won ? 'sp-win' : 'sp-loss'), title: `${g.won ? 'Win' : 'Loss'} on ${g.map || 'unknown map'}` }))) : null,
      games.length ? h('div', { class: 'sp-games' }, games) : null
    );
  }

  function togetherPanel(p) {
    const { h, ago, fmtDate } = UI();
    const total = p.ally + p.enemy || 1;
    const maps = new Map();
    for (const m of p.shared || []) if (m.map) maps.set(m.map, (maps.get(m.map) || 0) + 1);
    const topMap = [...maps.entries()].sort((a, b) => b[1] - a[1])[0];
    const fact = (label, value) => h('div', { class: 'sp-fact' }, h('span', { class: 'muted', text: label }), h('strong', { text: value }));
    return h(
      'section',
      { class: 'panel sp-panel sp-o-together' },
      h('div', { class: 'sp-panel-head' }, h('h3', { text: 'Together' }), h('span', { class: 'muted', text: `${plural(p.met, 'match', 'matches')}` })),
      h(
        'div',
        { class: 'sp-split' },
        h('div', { class: 'sp-split-num sp-ally' }, h('strong', { text: String(p.ally) }), h('span', { text: 'with you' })),
        h('div', { class: 'sp-split-num sp-enemy' }, h('strong', { text: String(p.enemy) }), h('span', { text: 'against you' }))
      ),
      h(
        'div',
        { class: 'sp-bar', role: 'img', 'aria-label': `${p.ally} matches with you, ${p.enemy} against you` },
        h('span', { class: 'sp-bar-ally', vars: { '--w': `${(p.ally / total) * 100}%` } }),
        h('span', { class: 'sp-bar-enemy', vars: { '--w': `${(p.enemy / total) * 100}%` } })
      ),
      h(
        'div',
        { class: 'sp-facts' },
        fact('First met', p.firstAt ? fmtDate(p.firstAt) : '–'),
        fact('Last met', p.lastAt ? ago(p.lastAt) : '–'),
        topMap && topMap[1] > 1 ? fact('Most often on', `${topMap[0]} (${topMap[1]})`) : null
      )
    );
  }

  function sharedPanel(p) {
    const { h, ago, fmtDate } = UI();
    const list = p.shared || [];
    if (!list.length) return null;
    const shown = S.sharedAll ? list : list.slice(0, SHARED_PAGE);
    return h(
      'section',
      { class: 'panel sp-panel sp-o-shared' },
      h('div', { class: 'sp-panel-head' }, h('h3', { text: 'Shared matches' }), h('span', { class: 'muted', text: 'Click one for the full scoreboard' })),
      h(
        'div',
        { class: 'sp-shared' },
        shown.map((m) =>
          h(
            'button',
            { class: 'sp-match', type: 'button', title: m.at ? `${fmtDate(m.at)}: open the scoreboard` : 'Open the scoreboard', onclick: () => openMatch(m.id) },
            h('span', { class: 'sp-side sp-side-' + (m.side === 'ally' ? 'ally' : 'enemy'), text: m.side === 'ally' ? 'With you' : 'Against' }),
            h('strong', { class: 'sp-match-map', text: m.map || 'Unknown map' }),
            h('span', { class: 'muted sp-match-when', text: m.at ? ago(m.at) : '' }),
            h('span', { class: 'sp-chev', 'aria-hidden': 'true', text: '›' })
          )
        )
      ),
      list.length > SHARED_PAGE
        ? h('button', {
            class: 'linklike sp-more',
            type: 'button',
            text: S.sharedAll ? 'Show fewer' : `Show all ${list.length}`,
            onclick: () => {
              S.sharedAll = !S.sharedAll;
              draw();
            },
          })
        : null
    );
  }

  function namesPanel(p) {
    const { h, fmtDate } = UI();
    const names = p.names && p.names.length ? p.names : [{ name: p.name, tag: p.tag, first: p.firstAt, last: p.lastAt }].concat(p.past || []);
    const span = (n) => (n.first && n.last && fmtDate(n.first) !== fmtDate(n.last) ? `${fmtDate(n.first)} – ${fmtDate(n.last)}` : n.last ? fmtDate(n.last) : '');
    return h(
      'section',
      { class: 'panel sp-panel sp-o-names' },
      h('div', { class: 'sp-panel-head' }, h('h3', { text: 'Names seen' }), h('span', { class: 'muted', text: 'In your matches' })),
      h(
        'ol',
        { class: 'timeline sp-names' },
        names.map((n, i) =>
          h(
            'li',
            { class: i === 0 ? 'tl-current' : '' },
            h('span', { class: 'tl-dot' }),
            h('div', null, h('strong', { text: n.name }), n.tag ? h('span', { class: 'ptag', text: '#' + n.tag }) : null, h('div', { class: 'muted tl-when', text: (i === 0 ? 'Current · ' : '') + span(n) }))
          )
        )
      )
    );
  }

  // A Riot ID you haven't met (or haven't met under this name).
  function buildUnknownPage() {
    const { h } = UI();
    const rid = parseRiotId(S.riotId) || { name: S.riotId, tag: '' };
    if (S.resolving) {
      return h('div', { class: 'sp-page' }, backButton(), h('div', { class: 'sp-quiet', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', { text: 'Looking for ' + S.riotId + '…' })));
    }
    return h(
      'div',
      { class: 'sp-page sp-profile' },
      backButton(),
      h(
        'div',
        { class: 'panel sp-head' },
        h('div', { class: 'sp-head-id' }, avatar(rid.name, rid.tag, true)),
        h(
          'div',
          { class: 'sp-head-main' },
          h('div', { class: 'sp-head-name' }, h('h2', { text: rid.name }), rid.tag ? h('span', { class: 'ptag sp-head-tag', text: '#' + rid.tag }) : null),
          h('div', { class: 'sp-head-rank' }, h('span', { class: 'muted', text: 'Not in the matches Scoutboard remembers yet. Players are remembered once you play a match together with VALORANT and Scoutboard open.' }))
        ),
        h('div', { class: 'sp-head-actions' }, h('button', { class: 'btn btn-quiet', type: 'button', title: 'Opens tracker.gg in your browser.', text: 'Open on tracker.gg', onclick: () => call('openTracker', S.riotId) }))
      )
    );
  }

  let resolveSeq = 0;
  /**
   * Open a player by Riot ID: their profile if you've met someone who has that
   * name now, otherwise a short page saying they aren't remembered yet.
   */
  async function openRiotId(riotId) {
    const text = String(riotId || '').trim();
    const rid = parseRiotId(text);
    if (!rid) return setQuery(text);
    const id = `${rid.name}#${rid.tag}`;
    const seq = ++resolveSeq;
    stopPoll();
    S.mode = 'unknown';
    S.riotId = id;
    S.resolving = true;
    show();
    const ui = UI();
    const r = await call('playersSearch', id);
    if (seq !== resolveSeq) return;
    const hit = (r.results || []).find((p) => sameId(p, rid));
    S.resolving = false;
    if (hit) return openProfile(hit.ref); // the profile adds itself to the recent searches
    if (S.mode !== 'unknown' || S.riotId !== id) return;
    if (root && root.isConnected) draw();
    else if (ui) ui.render();
  }

  // ---------- the page ----------
  function view() {
    const ui = UI();
    if (!ui) return null;
    if (!root) root = ui.h('div', { class: 'sp-root' });
    // app.js redraws the page on every update. Leave the page alone while the
    // user is typing in it, and put the caret back after app.js re-attaches it.
    const act = document.activeElement;
    const typing = act && root.contains(act) && (act.tagName === 'INPUT' || act.tagName === 'TEXTAREA');
    if (typing) {
      let sel = null;
      try {
        sel = typeof act.selectionStart === 'number' ? [act.selectionStart, act.selectionEnd] : null;
      } catch {
        sel = null;
      }
      queueMicrotask(() => {
        if (act.isConnected && document.activeElement !== act) {
          act.focus({ preventScroll: true });
          if (sel && act.setSelectionRange) {
            try {
              act.setSelectionRange(sel[0], sel[1]);
            } catch {
              /* not a text field */
            }
          }
        }
      });
      return root;
    }
    if (S.mode === 'profile' && S.ref && !S.profile && !S.profileLoading && !S.profileError) loadProfile(S.ref);
    draw();
    return root;
  }

  window.ScoutSearch = { view, openProfile, openRiotId };
})();
