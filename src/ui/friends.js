(() => {
  'use strict';
  // The "Friends" page: your Riot friends and what they're doing, read from the
  // Riot Client on this PC. Read-only: no invites, no messages, no joining.
  // app.js routes the 'friends' view here (window.ScoutFriends.view).
  //
  // Friends are read only while this page can be seen: the page tells the main
  // process with friendsWatch(true/false); the main process reads once when it
  // opens and every 15 s after that, and pushes each read through onFriends().
  // Friends are named by opaque refs only; account ids never reach the window.
  //
  // Main-process calls (all optional, so a missing one shows a "didn't load" note):
  //   friendsWatch(on), onFriends(cb), friends()            the list
  //   friendDetail(ref)                                      one friend: rank, peak, stats
  //   friendMatches(ref, page), friendMatch(ref, matchId)    their recent matches + scoreboards
  //   replaySave({ matchId, friend: ref })                   "Save replay" on their scoreboards
  const api = window.scoutboard || {};
  const UI = () => window.ScoutUI;

  const POLL_MS = 15000; // only used when the main process can't poll for us
  const FIRST_WAIT_MS = 5000; // how long to wait for the first pushed read before asking directly
  const NOT_LOADED = 'The friends list didn’t load. Restart Scoutboard to try again.';
  const IPC_FAIL = 'Scoutboard could not reach its own background process. Try again.';
  const OLD_FAV_KEY = 'scoutboard.friends.favourites'; // removed in 0.7.0; cleared on load
  const PREFS_KEY = 'scoutboard.friends.view';

  // ---------- statuses ----------
  // Sections, in the order they are shown. 'mobile' is shown with Away.
  const SECTIONS = [
    { key: 'match', title: 'In a match' },
    { key: 'pregame', title: 'Agent select' },
    { key: 'queue', title: 'In queue' },
    { key: 'menus', title: 'In the menus' },
    { key: 'other-game', title: 'Playing another Riot game' },
    { key: 'away', title: 'Away' },
    { key: 'offline', title: 'Offline' },
  ];
  const STATUSES = new Set(['match', 'pregame', 'queue', 'menus', 'other-game', 'away', 'mobile', 'offline']);
  const sectionOf = (f) => (f.status === 'mobile' ? 'away' : f.status);
  const isOnline = (f) => f.status !== 'offline';

  // ---------- cleaning what the main process sends ----------
  const str = (v) => (typeof v === 'string' ? v : '');
  const strOrNull = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const intOrNull = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
  const validRef = (r) => typeof r === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(r);

  function cleanParty(p) {
    if (!p || typeof p !== 'object') return null;
    const size = intOrNull(p.size);
    const max = intOrNull(p.max);
    if (!size || !max) return null;
    return { size: Math.min(size, max), max, open: p.open === true ? true : p.open === false ? false : null };
  }

  function cleanScore(s) {
    if (!s || typeof s !== 'object') return null;
    const us = intOrNull(s.us);
    const them = intOrNull(s.them);
    return us == null || them == null ? null : { us, them };
  }

  function cleanFriend(x) {
    if (!x || typeof x !== 'object' || !validRef(x.ref)) return null;
    const name = str(x.name).trim();
    if (!name) return null;
    const rank = x.rank && typeof x.rank === 'object' && intOrNull(x.rank.tier) != null ? { tier: x.rank.tier, rr: numOrNull(x.rank.rr), peak: intOrNull(x.rank.peak) } : null;
    return {
      ref: x.ref,
      name,
      tag: str(x.tag).trim(),
      status: STATUSES.has(x.status) ? x.status : 'offline',
      game: strOrNull(x.game),
      map: strOrNull(x.map),
      mode: strOrNull(x.mode),
      score: cleanScore(x.score),
      party: cleanParty(x.party),
      rank,
      level: intOrNull(x.level),
      since: numOrNull(x.since),
      lastOnlineAt: numOrNull(x.lastOnlineAt),
      note: strOrNull(x.note),
    };
  }

  function cleanList(r) {
    const seen = new Set();
    const friends = [];
    for (const x of Array.isArray(r.friends) ? r.friends : []) {
      const f = cleanFriend(x);
      if (f && !seen.has(f.ref)) {
        seen.add(f.ref);
        friends.push(f);
      }
    }
    const req = r.requests && typeof r.requests === 'object' ? r.requests : {};
    return { friends, requests: { incoming: intOrNull(req.incoming) || 0, outgoing: intOrNull(req.outgoing) || 0 }, checkedAt: numOrNull(r.checkedAt) || Date.now() };
  }

  function cleanStats(st) {
    if (!st || typeof st !== 'object') return { status: 'failed' };
    if (st.status !== 'ready') return { status: st.status === 'loading' || st.status === 'queued' ? 'loading' : 'failed' };
    const games = intOrNull(st.games) || 0;
    const recent = (Array.isArray(st.recent) ? st.recent : []).slice(0, 10).map((g) => ({
      id: typeof g.id === 'string' && g.id ? g.id : null,
      at: numOrNull(g.at),
      map: str(g.map),
      agent: typeof g.agent === 'string' ? g.agent : (g.agent && str(g.agent.name)) || '',
      won: g.won === true,
      kd: numOrNull(g.kd),
      adr: numOrNull(g.adr),
      acs: numOrNull(g.acs),
    }));
    return { status: 'ready', games, wins: intOrNull(st.wins) || 0, kd: numOrNull(st.kd), acs: numOrNull(st.acs), adr: numOrNull(st.adr), hs: numOrNull(st.hs), recent };
  }

  function cleanDetail(x) {
    const f = cleanFriend(x);
    if (!f) return null;
    f.stats = cleanStats(x.stats);
    f.form = Array.isArray(x.form) ? x.form.filter((v) => typeof v === 'number' && Number.isFinite(v)).slice(-10) : [];
    f.hasMatches = x.hasMatches !== false;
    return f;
  }

  // ---------- small formatting ----------
  const two = (n) => (n == null ? '–' : (Math.round(n * 100) / 100).toFixed(2));
  const whole = (n) => (n == null ? '–' : String(Math.round(n)));
  const pct = (n) => (n == null ? '–' : `${Math.round(n * 100)}%`);
  const riotId = (f) => (f.tag ? `${f.name}#${f.tag}` : f.name);
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;

  function minutes(ms) {
    const m = Math.floor(Math.max(0, ms) / 60000);
    if (m < 1) return 'under a minute';
    if (m < 60) return `${m} min`;
    return `${Math.floor(m / 60)} h ${m % 60} min`;
  }

  function partyText(p, withOpen) {
    if (!p || p.max <= 1) return null;
    if (p.size <= 1 && !(withOpen && p.open)) return 'solo';
    return `party ${withOpen && p.open ? 'open ' : ''}${p.size}/${p.max}`;
  }

  /** One line about what a friend is doing, like the Riot Client would say it. */
  function statusLine(f) {
    const { ago } = UI();
    const since = f.since ? minutes(Date.now() - f.since) : null;
    switch (f.status) {
      case 'match':
        return ['In a match', f.map, f.score ? `${f.score.us}–${f.score.them}` : null, f.mode, since].filter(Boolean).join(' · ');
      case 'pregame':
        return ['Agent select', f.map, f.mode, partyText(f.party)].filter(Boolean).join(' · ');
      case 'queue':
        return ['In queue', f.mode, partyText(f.party), since].filter(Boolean).join(' · ');
      case 'menus': {
        const party = partyText(f.party, true);
        return party && party !== 'solo' ? `Menus · ${party}` : 'In the menus';
      }
      case 'other-game':
        return f.game ? `Playing ${f.game}` : 'Playing another Riot game';
      case 'away':
        return 'Away';
      case 'mobile':
        return 'On the Riot mobile app';
      default:
        return f.lastOnlineAt ? `Last online ${ago(f.lastOnlineAt)}` : 'Offline';
    }
  }

  // ---------- saved locally: view choices ----------
  function readJson(key, fallback) {
    try {
      const v = JSON.parse(localStorage.getItem(key));
      return v == null ? fallback : v;
    } catch {
      return fallback;
    }
  }
  function writeJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* storage full or off: the choice just isn't kept */
    }
  }
  try {
    localStorage.removeItem(OLD_FAV_KEY);
  } catch {
    /* nothing to clear */
  }
  const prefs = Object.assign({ online: false, collapsed: [] }, readJson(PREFS_KEY, {}));

  function savePrefs() {
    writeJson(PREFS_KEY, { online: !!S.online, collapsed: [...S.collapsed] });
  }

  // ---------- state ----------
  const S = {
    data: null, // { friends, requests, checkedAt }
    error: null, // { code, message }
    loading: false,
    seq: 0,
    q: '',
    online: prefs.online === true,
    collapsed: new Set(Array.isArray(prefs.collapsed) ? prefs.collapsed.filter((k) => SECTIONS.some((s) => s.key === k)) : []),
    source: null, // which account the list belongs to
    // the open friend
    ref: null,
    detail: null, // cleaned FriendDetail
    detailLoading: false,
    detailError: null,
    detailSeq: 0,
    copied: null, // ref whose Riot ID was just copied
  };
  let listScroll = 0;

  const currentSnap = () => {
    const ui = UI();
    return ui && typeof ui.snap === 'function' ? ui.snap() : null;
  };
  const connected = () => {
    const s = currentSnap();
    return !!s && s.status === 'connected';
  };
  const sourceKey = (s) => (s && s.status === 'connected' && s.account ? `${s.account.name || ''}#${s.account.tag || ''}` : '');

  async function call(name, ...args) {
    if (typeof api[name] !== 'function') return { ok: false, code: 'MISSING', message: NOT_LOADED };
    try {
      const r = await api[name](...args);
      return r && typeof r === 'object' ? r : { ok: false, code: 'ERROR', message: 'Something went wrong.' };
    } catch {
      return { ok: false, code: 'IPC', message: IPC_FAIL };
    }
  }

  function failText(r, fallback) {
    if (r && r.code === 'MISSING') return NOT_LOADED;
    const m = r && typeof r.message === 'string' ? r.message.trim() : '';
    if (m) return /[.!?]$/.test(m) ? m : m + '.';
    return fallback;
  }

  // ---------- reading the list ----------
  let firstWait = null;

  /** A read arrived (pushed by the main process, or asked for). */
  function take(r) {
    if (firstWait !== null) {
      clearTimeout(firstWait);
      firstWait = null;
    }
    S.loading = false;
    if (r && r.ok) {
      S.data = cleanList(r);
      S.error = null;
      // keep the open friend's status line current
      if (S.detail) {
        const fresh = S.data.friends.find((f) => f.ref === S.detail.ref);
        if (fresh) {
          for (const k of ['status', 'game', 'map', 'mode', 'score', 'party', 'since', 'lastOnlineAt', 'level', 'name', 'tag', 'note']) S.detail[k] = fresh[k];
          if (fresh.rank && S.detail.rank) S.detail.rank = Object.assign({}, S.detail.rank, { tier: fresh.rank.tier, rr: fresh.rank.rr });
        }
      }
    } else {
      S.error = { code: (r && r.code) || 'ERROR', message: failText(r, 'Couldn’t read your friends list. Try again.') };
    }
    paint();
  }

  async function load() {
    if (S.loading) return;
    const my = ++S.seq;
    S.loading = true;
    if (!S.data) paint();
    const r = await call('friends');
    if (my !== S.seq) return;
    take(r);
  }

  // ---------- reading only while the page is showing ----------
  let watching = false;
  let pollTimer = null;
  const pushes = typeof api.onFriends === 'function' && typeof api.friendsWatch === 'function';
  if (pushes) {
    api.onFriends((r) => {
      if (!watching) return; // a read that was already on its way when the page closed
      S.seq++; // a pushed read is newer than any direct read still on its way
      take(r);
    });
  }

  async function startWatching() {
    if (pushes) {
      // The main process reads once now and pushes it; ask directly only if nothing comes.
      firstWait = setTimeout(() => {
        firstWait = null;
        if (watching) load();
      }, FIRST_WAIT_MS);
      const r = await call('friendsWatch', true);
      if (watching && r && r.ok && Array.isArray(r.friends)) take(r);
    } else {
      load();
      pollTimer = setInterval(() => {
        if (watching) load();
      }, POLL_MS);
    }
  }

  function stopWatching() {
    if (firstWait !== null) clearTimeout(firstWait);
    firstWait = null;
    if (pollTimer !== null) clearInterval(pollTimer);
    pollTimer = null;
    S.loading = false;
    S.seq++; // ignore a read still on its way
    if (pushes) call('friendsWatch', false);
  }

  /** Tell the main process whether the page can be seen right now. */
  function syncWatch() {
    const on = !!root && root.isConnected && !document.hidden;
    if (on === watching) return;
    watching = on;
    if (on) startWatching();
    else stopWatching();
  }
  document.addEventListener('visibilitychange', syncWatch);
  const $viewEl = document.getElementById('view');
  if ($viewEl && window.MutationObserver) new MutationObserver(syncWatch).observe($viewEl, { childList: true });

  // ---------- one friend ----------
  async function loadDetail(ref) {
    const my = ++S.detailSeq;
    S.detailLoading = true;
    S.detailError = null;
    paint();
    const r = await call('friendDetail', ref);
    if (my !== S.detailSeq || S.ref !== ref) return;
    S.detailLoading = false;
    const d = r && r.ok ? cleanDetail(r.friend) : null;
    if (d) S.detail = d;
    else S.detailError = failText(r && r.ok ? null : r, 'Couldn’t load this friend. Try again.');
    paint();
  }

  function openFriend(f) {
    const v = document.getElementById('view');
    listScroll = v ? v.scrollTop : 0;
    S.ref = f.ref;
    // show what the list knows right away; the rest fills in when it arrives
    S.detail = Object.assign({}, f, { stats: { status: 'loading' }, form: [], hasMatches: true, partial: true });
    S.copied = null;
    const b = browserFor(f.ref);
    if (b) b.reset();
    loadDetail(f.ref);
    if (v) v.scrollTop = 0;
    focusSoon('.fr-back');
  }

  function closeFriend() {
    const ref = S.ref;
    S.ref = null;
    S.detail = null;
    S.detailSeq++;
    S.detailLoading = false;
    S.detailError = null;
    paint();
    const v = document.getElementById('view');
    if (v) v.scrollTop = listScroll;
    if (ref && window.CSS && CSS.escape) focusSoon(`.fr-row[data-ref="${CSS.escape(ref)}"]`);
  }

  // Their recent matches, with scoreboards (the same list as Matches and Accounts).
  const browsers = new Map(); // ref -> browser, the most recent last
  function browserFor(ref) {
    if (!window.ScoutMatches || typeof window.ScoutMatches.browser !== 'function') return null;
    let b = browsers.get(ref);
    if (b) {
      browsers.delete(ref);
      browsers.set(ref, b);
      return b;
    }
    const { h } = UI();
    const who = () => (S.detail && S.detail.ref === ref ? S.detail.name : 'friend');
    b = window.ScoutMatches.browser({
      fetchPage: (page) => call('friendMatches', ref, page),
      fetchMatch: (matchId) => call('friendMatch', ref, matchId),
      saveReplay: typeof api.replaySave === 'function' ? (matchId) => call('replaySave', { matchId, friend: ref }) : null,
      show: () => UI().render(),
      head: (info) =>
        h(
          'div',
          { class: 'section-head fr-matches-head' },
          h('h3', { text: (window.ScoutI18n ? window.ScoutI18n.t('page.recentMatches', null, 'Recent matches') : 'Recent matches') }),
          info.loaded ? h('span', { class: 'muted', text: `${info.count} loaded · every queue` }) : null,
          info.loaded ? h('button', { class: 'btn btn-quiet', type: 'button', text: 'Refresh', disabled: info.loading, onclick: info.refresh }) : null
        ),
      firstError: (err) =>
        err.code === 'UNAVAILABLE' || err.code === 'MISSING' || err.code === 'PRIVATE'
          ? h('p', { class: 'muted fr-none', text: err.code === 'MISSING' ? 'Recent matches aren’t available in this version.' : failText(err, 'No recent matches to show for this friend.') })
          : null,
      get backLabel() {
        return `← ${who()}`;
      },
      loadingText: 'Loading their matches…',
      errorTitle: 'Couldn’t load their matches',
      emptyTitle: 'No recent matches',
      emptyBody: 'Matches they play in any queue show here with their full scoreboards.',
    });
    browsers.set(ref, b);
    while (browsers.size > 4) browsers.delete(browsers.keys().next().value);
    return b;
  }

  // ---------- copy ----------
  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      /* fall through to the old way */
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.className = 'fr-offscreen';
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
  let copiedTimer = null;
  async function copyRiotId(f) {
    const ok = await copyText(riotId(f));
    S.copied = ok ? f.ref : 'failed';
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => {
      copiedTimer = null;
      S.copied = null;
      paint();
    }, 2000);
    paint();
  }

  // ---------- focus ----------
  function focusSoon(selector) {
    setTimeout(() => {
      const el = root && root.isConnected ? root.querySelector(selector) : null;
      if (el) el.focus({ preventScroll: true });
    }, 0);
  }
  /** Which element inside the page has focus (by its data-fk key), to give it back after a redraw. */
  function mark() {
    const el = document.activeElement;
    if (!root || !el || !root.contains(el) || !el.dataset || !el.dataset.fk) return null;
    return { key: el.dataset.fk, start: el.selectionStart, end: el.selectionEnd };
  }
  function restore(keep) {
    if (!keep || !root || !root.isConnected) return;
    const el = root.querySelector(`[data-fk="${keep.key.replace(/["\\]/g, '')}"]`);
    if (!el || document.activeElement === el) return;
    el.focus({ preventScroll: true });
    if (keep.start != null && typeof el.setSelectionRange === 'function') {
      try {
        el.setSelectionRange(keep.start, keep.end);
      } catch {
        /* not a text field */
      }
    }
  }

  // ---------- building the page ----------
  let root = null;
  const $ = {};

  function build() {
    const { h } = UI();
    $.counts = h('span', { class: 'muted fr-counts' });
    $.requests = h('span', { class: 'fr-requests' });
    $.head = h('div', { class: 'section-head fr-head' }, h('h2', { text: (window.ScoutI18n ? window.ScoutI18n.t('page.friends', null, 'Friends') : 'Friends') }), $.counts, $.requests);
    $.search = h('input', {
      class: 'fr-search',
      type: 'search',
      placeholder: 'Search friends',
      'aria-label': 'Search friends by name',
      autocomplete: 'off',
      spellcheck: 'false',
      maxlength: '40',
      'data-fk': 'search',
      oninput: (e) => {
        S.q = e.target.value;
        paint();
      },
      onkeydown: (e) => {
        if (e.key === 'Escape' && S.q) {
          e.preventDefault();
          S.q = '';
          e.target.value = '';
          paint();
        }
      },
    });
    const filter = (key, text, title) =>
      h('button', {
        class: 'chip fr-filter',
        type: 'button',
        'data-filter': key,
        'data-fk': 'filter-' + key,
        title,
        text,
        onclick: () => {
          S[key] = !S[key];
          if (key === 'online') savePrefs();
          paint();
        },
      });
    $.online = filter('online', 'Online only', 'Hide friends who are offline');
    $.tools = h('div', { class: 'fr-tools', role: 'search' }, $.search, h('div', { class: 'fr-filters', role: 'group', 'aria-label': 'Filters' }, $.online));
    $.body = h('div', { class: 'fr-body' });
    $.foot = h('p', { class: 'muted fr-foot', text: 'Read-only: Scoutboard shows what the Riot Client already shows you about your friends. It can’t invite, message or join anyone.' });
    root = h('div', { class: 'fr-page' }, $.head, $.tools, $.body, $.foot);
  }

  // ---------- list ----------
  function searchHit(f, q) {
    if (!q) return true;
    return riotId(f).toLowerCase().includes(q) || (!!f.note && f.note.toLowerCase().includes(q));
  }

  function filtered() {
    const q = S.q.trim().toLowerCase().replace(/^@/, '');
    return S.data.friends.filter((f) => searchHit(f, q) && (!S.online || isOnline(f)));
  }

  function sortSection(key, list) {
    const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.tag.localeCompare(b.tag);
    return list.sort((a, b) => {
      if (key === 'offline') {
        const la = a.lastOnlineAt || 0;
        const lb = b.lastOnlineAt || 0;
        if (la !== lb) return lb - la;
      }
      return byName(a, b);
    });
  }

  function partyDots(p) {
    const { h } = UI();
    if (!p || p.max <= 1) return h('span', { class: 'fr-party fr-party-none', 'aria-hidden': 'true' });
    const words = `Party ${p.size} of ${p.max}${p.open === true ? ', open' : ''}`;
    const dots = [];
    for (let i = 0; i < p.max; i++) dots.push(h('span', { class: 'fr-pdot' + (i < p.size ? ' fr-pdot-on' : '') }));
    return h('span', { class: 'fr-party' + (p.open ? ' fr-party-open' : ''), role: 'img', title: words, 'aria-label': words }, dots);
  }

  function dot(status) {
    return UI().h('span', { class: `fr-dot fr-dot-${status}`, 'aria-hidden': 'true' });
  }

  function friendRow(f) {
    const { h, rankPill } = UI();
    const line = statusLine(f);
    const label = [riotId(f), line, f.rank && f.rank.tier >= 3 ? UI().tierInfo(f.rank.tier).name : null, f.level != null ? `level ${f.level}` : null].filter(Boolean).join(', ');
    return h(
      'li',
      { class: 'fr-item' + (f.status === 'offline' ? ' fr-off' : '') },
      h(
        'button',
        { class: 'fr-row', type: 'button', 'data-ref': f.ref, 'data-fk': 'row-' + f.ref, 'aria-label': label, title: 'Show rank, stats and recent matches', onclick: () => openFriend(f) },
        dot(f.status),
        h(
          'span',
          { class: 'fr-who' },
          h('span', { class: 'fr-nameline' }, h('span', { class: 'fr-name', text: f.name }), f.tag ? h('span', { class: 'fr-tag', text: '#' + f.tag }) : null, f.note ? h('span', { class: 'fr-note muted', title: 'Your note in the Riot Client', text: f.note }) : null),
          h('span', { class: 'fr-status', text: line })
        ),
        partyDots(f.party),
        h('span', { class: 'fr-level muted', title: 'Account level', text: f.level != null ? `Lvl ${f.level}` : '' }),
        h('span', { class: 'fr-rank' }, f.rank ? rankPill({ tier: f.rank.tier }) : null)
      )
    );
  }

  function toggleSection(key) {
    if (S.collapsed.has(key)) S.collapsed.delete(key);
    else S.collapsed.add(key);
    savePrefs();
    paint();
  }

  function emptyBox(title, body, action) {
    const { h } = UI();
    return h('div', { class: 'empty' }, h('div', { class: 'empty-mark', 'aria-hidden': 'true' }), h('h2', { text: title }), h('p', { text: body }), action || null);
  }

  function spinner(text) {
    const { h } = UI();
    return h('div', { class: 'gm-state', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', { text }));
  }

  function listKids() {
    const { h } = UI();
    if (!S.data) {
      if (S.error) {
        if (S.error.code === 'NOT_CONNECTED' || !connected()) return [emptyBox('Open the Riot Client', 'Your friends come from the Riot Client on this PC. Open it and sign in, and they show here.')];
        return [h('div', { class: 'gm-error', role: 'alert' }, h('strong', { text: 'Couldn’t load your friends' }), h('p', { text: S.error.message }), h('button', { class: 'btn btn-quiet', type: 'button', text: 'Try again', onclick: load }))];
      }
      if (!connected()) return [emptyBox('Open the Riot Client', 'Your friends come from the Riot Client on this PC. Open it and sign in, and they show here.')];
      return [spinner('Loading your friends…')];
    }
    const out = [];
    if (S.error) out.push(h('p', { class: 'fr-stale', role: 'status', text: `Showing the last list read. ${S.error.message}` }));
    if (!S.data.friends.length) {
      out.push(emptyBox('No friends yet', 'Friends you add in the Riot Client show here with what they’re playing.'));
      return out;
    }
    const shown = filtered();
    if (!shown.length) {
      const q = S.q.trim();
      out.push(
        emptyBox(
          q ? `No friends match “${q}”` : 'Nobody matches these filters',
          'Try another name, or switch a filter off.',
          h('button', {
            class: 'btn btn-quiet',
            type: 'button',
            text: 'Show everyone',
            onclick: () => {
              S.q = '';
              $.search.value = '';
              S.online = false;
              savePrefs();
              paint();
            },
          })
        )
      );
      return out;
    }
    const groups = new Map(SECTIONS.map((s) => [s.key, []]));
    for (const f of shown) groups.get(sectionOf(f)).push(f);
    for (const sec of SECTIONS) {
      const list = groups.get(sec.key);
      if (!list.length) continue;
      const open = !S.collapsed.has(sec.key);
      const listId = 'fr-sec-' + sec.key;
      out.push(
        h(
          'section',
          { class: `fr-section fr-sec-${sec.key}` },
          h(
            'button',
            { class: 'fr-sec-head', type: 'button', 'aria-expanded': open ? 'true' : 'false', 'aria-controls': listId, 'data-fk': 'sec-' + sec.key, title: open ? 'Fold this section' : 'Show this section', onclick: () => toggleSection(sec.key) },
            dot(sec.key),
            h('h3', { class: 'fr-sec-title', text: sec.title }),
            h('span', { class: 'fr-sec-count muted', text: String(list.length) }),
            h('span', { class: 'fr-sec-caret', 'aria-hidden': 'true', text: open ? '▾' : '▸' })
          ),
          open ? h('ul', { class: 'fr-list', id: listId }, sortSection(sec.key, list).map(friendRow)) : null
        )
      );
    }
    return out;
  }

  function paintHead() {
    const { h } = UI();
    if (S.data) {
      const total = S.data.friends.length;
      const online = S.data.friends.filter(isOnline).length;
      $.counts.textContent = `${online} online · ${plural(total, 'friend')}`;
      $.counts.title = `Read ${new Date(S.data.checkedAt).toLocaleTimeString(undefined, { timeStyle: 'short' })}. Updates every 15 seconds while this page is open.`;
      const req = S.data.requests;
      const kids = [];
      if (req.incoming) kids.push(h('span', { class: 'chip fr-req fr-req-in', text: plural(req.incoming, 'friend request') }));
      if (req.outgoing) kids.push(h('span', { class: 'chip fr-req fr-req-out', text: `${req.outgoing} sent` }));
      $.requests.replaceChildren(...kids);
      $.requests.title = kids.length ? 'Accept or decline requests in the Riot Client.' : '';
    } else {
      $.counts.textContent = '';
      $.requests.replaceChildren();
    }
    for (const [key, el] of [['online', $.online]]) {
      el.setAttribute('aria-pressed', S[key] ? 'true' : 'false');
      el.classList.toggle('chip-pink', !!S[key]);
      el.classList.toggle('fr-filter-on', !!S[key]);
    }
    if ($.search.value !== S.q) $.search.value = S.q;
  }

  // ---------- detail ----------
  /**
   * The same stats card as an expanded player in Live match (ScoutUI.statsCard), with
   * a click on one of their games opening its scoreboard here, in their match list,
   * instead of in yours. Falls back to the page's own copy of the card.
   */
  function statsCard(d) {
    const ui = UI();
    const st = d.stats;
    if (typeof ui.statsCard !== 'function') return ownStatsCard(d);
    // Only what the card reads; the rank has no act games, so the "this act" line stays off.
    const card = ui.statsCard({ stats: st, rank: d.rank ? { tier: d.rank.tier, rr: d.rank.rr, peak: d.rank.peak } : null, suspect: null });
    if (!card) return ownStatsCard(d);
    card.classList.add('fr-pcard');
    if (st && st.status === 'ready' && st.games && d.form.length) {
      const head = card.querySelector('.pcard-head');
      if (head) head.append(formPips(d.form));
    }
    const b = browserFor(d.ref);
    const games = st && st.status === 'ready' ? st.recent : [];
    // Capture phase: runs before the card's own handler, which would open the match in your list.
    card.addEventListener(
      'click',
      (e) => {
        const btn = e.target instanceof Element ? e.target.closest('.pgame-click') : null;
        if (!btn || !card.contains(btn)) return;
        e.stopPropagation();
        e.preventDefault();
        const i = [...card.querySelectorAll('.pgame')].indexOf(btn);
        const g = games[i];
        if (g && g.id && b && d.hasMatches) b.open(g.id);
      },
      true
    );
    if (!b || !d.hasMatches) {
      // nowhere to open their scoreboards: the rows are plain text
      for (const btn of card.querySelectorAll('.pgame-click')) {
        const row = document.createElement('div');
        row.className = 'pgame';
        row.append(...btn.childNodes);
        btn.replaceWith(row);
      }
    }
    return card;
  }

  function ownStatsCard(d) {
    const { h, ago } = UI();
    const st = d.stats;
    if (!st || st.status !== 'ready') {
      return h('div', { class: 'pcard fr-pcard' }, h('p', { class: 'muted', text: st && st.status === 'failed' ? 'Couldn’t load their recent games.' : 'Loading recent games…' }));
    }
    if (!st.games) return h('div', { class: 'pcard fr-pcard' }, h('p', { class: 'muted', text: 'No recent competitive games.' }));
    const tile = (label, value, sub) => h('div', { class: 'ptile' }, h('span', { class: 'stat-label', text: label }), h('strong', { text: value }), sub ? h('span', { class: 'muted ptile-sub', text: sub }) : null);
    const b = browserFor(d.ref);
    return h(
      'div',
      { class: 'pcard fr-pcard' },
      h('div', { class: 'pcard-head' }, h('span', { class: 'muted', text: `Last ${plural(st.games, 'competitive game')}` }), d.form.length ? formPips(d.form) : null),
      h('div', { class: 'ptiles' }, tile('K/D', two(st.kd)), tile('ACS', whole(st.acs)), tile('ADR', whole(st.adr)), tile('Headshot %', pct(st.hs)), tile('Won', `${st.wins} of ${st.games}`, `${Math.round((st.wins / st.games) * 100)}% win rate`)),
      h(
        'div',
        { class: 'pgames' },
        st.recent.map((g) => {
          const kids = [
            h('span', { class: 'pg-res ' + (g.won ? 'up' : 'down'), text: g.won ? 'Win' : 'Loss' }),
            h('span', { class: 'pg-text', text: g.map }),
            h('span', { class: 'pg-text muted', text: g.agent }),
            h('span', { class: 'cell-num' }, h('span', { class: g.kd >= 1 ? 'kd-up' : 'kd-down', text: two(g.kd) }), h('span', { class: 'muted', text: ' K/D' })),
            h('span', { class: 'cell-num muted', text: `${whole(g.adr)} ADR` }),
            h('span', { class: 'cell-num muted', text: `${whole(g.acs)} ACS` }),
            h('span', { class: 'cell-num muted', text: g.at ? ago(g.at) : '' }),
          ];
          if (!g.id || !b || !d.hasMatches) return h('div', { class: 'pgame' }, kids);
          return h('button', { class: 'pgame pgame-click', type: 'button', title: `Open the ${g.map} scoreboard`, onclick: () => b.open(g.id) }, kids);
        })
      )
    );
  }

  function formPips(form) {
    const { h } = UI();
    const words = form.map((v) => (v > 0 ? '+' + v : v < 0 ? '−' + Math.abs(v) : '0')).join(', ');
    return h(
      'span',
      { class: 'form fr-form', role: 'img', title: `Rating change in their last ${form.length} ranked games, oldest first: ${words}`, 'aria-label': `Last ${form.length} ranked games: ${words}` },
      form.map((v) => h('span', { class: 'pip ' + (v > 0 ? 'pip-up' : v < 0 ? 'pip-down' : 'pip-flat') }))
    );
  }

  function detailKids() {
    const { h, rankPill } = UI();
    const d = S.detail;
    const b = browserFor(d.ref);
    if (b && b.isOpen()) return [b.view()]; // a scoreboard, with its own back button
    const copied = S.copied === d.ref;
    const rank = d.rank;
    const tile = (label, ...value) => h('div', { class: 'fr-tile' }, h('span', { class: 'stat-label', text: label }), h('span', { class: 'fr-tile-value' }, value));
    const tiles = [
      tile('Rank', rank ? rankPill({ tier: rank.tier }) : h('span', { class: 'muted', text: d.partial ? '…' : 'Unknown' }), rank && rank.tier >= 3 && rank.rr != null ? h('span', { class: 'muted fr-rr', text: `${rank.rr} RR` }) : null),
      tile('Peak', rank && rank.peak >= 3 ? rankPill({ tier: rank.peak }) : h('span', { class: 'muted', text: d.partial ? '…' : '–' })),
      tile('Level', h('strong', { text: d.level != null ? String(d.level) : '–' })),
    ];
    const out = [
      h('button', { class: 'btn btn-quiet gm-back fr-back', type: 'button', text: '← All friends', 'data-fk': 'back', onclick: closeFriend }),
      h(
        'div',
        { class: 'fr-dhead' },
        h(
          'div',
          { class: 'fr-dmain' },
          h('h2', { class: 'fr-dname' }, h('span', { class: 'fr-name', text: d.name }), d.tag ? h('span', { class: 'fr-tag', text: '#' + d.tag }) : null),
          h('span', { class: 'fr-dstatus' }, dot(d.status), h('span', { text: statusLine(d) }), d.party && d.party.max > 1 && d.status !== 'offline' ? partyDots(d.party) : null),
          d.note ? h('span', { class: 'muted fr-dnote', title: 'Your note in the Riot Client', text: `Note: ${d.note}` }) : null
        ),
        h(
          'div',
          { class: 'fr-dactions' },
          h('button', { class: 'btn btn-quiet fr-copy', type: 'button', 'data-fk': 'copy', title: `Copy ${riotId(d)}`, text: copied ? 'Copied' : S.copied === 'failed' ? 'Couldn’t copy' : 'Copy Riot ID', onclick: () => copyRiotId(d) }),
        )
      ),
      h('div', { class: 'fr-tiles' }, tiles),
    ];
    if (S.detailError) {
      out.push(h('div', { class: 'gm-error', role: 'alert' }, h('strong', { text: 'Couldn’t load everything about this friend' }), h('p', { text: S.detailError }), h('button', { class: 'btn btn-quiet', type: 'button', text: 'Try again', onclick: () => loadDetail(d.ref) })));
    }
    out.push(h('section', { class: 'fr-block fr-stats' }, h('h3', { text: (window.ScoutI18n ? window.ScoutI18n.t('page.compForm', null, 'Competitive form') : 'Competitive form') }), statsCard(d)));
    if (b && !d.partial) {
      if (d.hasMatches) out.push(h('section', { class: 'fr-block fr-matches' }, b.view()));
      else out.push(h('section', { class: 'fr-block fr-matches' }, h('h3', { text: (window.ScoutI18n ? window.ScoutI18n.t('page.recentMatches', null, 'Recent matches') : 'Recent matches') }), h('p', { class: 'muted fr-none', text: 'No recent matches to show for this friend.' })));
    }
    return out;
  }

  // ---------- painting ----------
  function draw() {
    const inDetail = !!(S.ref && S.detail);
    $.head.hidden = inDetail;
    $.tools.hidden = inDetail;
    $.foot.hidden = inDetail;
    root.classList.toggle('fr-page-detail', inDetail);
    if (!inDetail) paintHead();
    $.body.replaceChildren(...[inDetail ? detailKids() : listKids()].flat(3).filter(Boolean));
  }

  /** Bring the page in line with the state, if it is on screen (app.js draws it when it comes back). */
  function paint() {
    if (!root || !root.isConnected) return;
    const keep = mark();
    draw();
    restore(keep);
  }

  /** The sidebar's Friends item always goes back to the list. */
  function reset() {
    if (!S.ref) return;
    S.ref = null;
    S.detail = null;
    S.detailSeq++;
    S.detailLoading = false;
    S.detailError = null;
    listScroll = 0;
  }
  const navItem = document.querySelector('.nav-item[data-view="friends"]');
  if (navItem) navItem.addEventListener('click', reset);

  function view() {
    const ui = UI();
    if (!ui) return null;
    if (!root) build();
    // Another account signed in: its friends are different, so start over.
    const key = sourceKey(currentSnap());
    if (S.source !== null && key !== S.source) {
      reset();
      browsers.clear();
      S.data = null;
      S.error = null;
      S.seq++;
      S.loading = false;
      if (watching) {
        // keep watching; ask for the new account's list now
        load();
      }
    }
    S.source = key;
    const keep = mark();
    draw(); // app.js puts the page in the window after this returns
    queueMicrotask(() => {
      syncWatch();
      if (keep) restore(keep);
    });
    return root;
  }

  window.ScoutFriends = { view, reset };
})();
