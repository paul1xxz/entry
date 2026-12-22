(() => {
  'use strict';
  const tr = (k, v, fb) => { const L = typeof window !== 'undefined' && window.ScoutI18n; return L ? L.t(k, v, fb) : fb == null ? k : v ? String(fb).replace(/\{(\w+)\}/g, (m, x) => (v[x] != null ? String(v[x]) : m)) : fb; };
  const loc = () => (typeof window !== 'undefined' && window.ScoutI18n && window.ScoutI18n.locale ? window.ScoutI18n.locale() : undefined);
  const kn = (s) => (s && typeof window !== 'undefined' && window.ScoutI18n && window.ScoutI18n.known ? window.ScoutI18n.known(s) : s);
  // The "Matches" page: your recent matches in every queue, and a full
  // scoreboard for any one of them. app.js routes the 'games' view here.
  // The same list and scoreboards are used by the Accounts page for one saved
  // account: ScoutMatches.browser(options) makes another, independent copy.
  // Helpers come from window.ScoutUI (set up by app.js, which loads after this
  // file), so they are looked up when needed, never at load time.
  const api = window.scoutboard;
  const UI = () => window.ScoutUI;

  // ---------- formatting ----------
  const two = (n) => (n == null || !Number.isFinite(n) ? '–' : (Math.round(n * 100) / 100).toFixed(2));
  const whole = (n) => (n == null || !Number.isFinite(n) ? '–' : String(Math.round(n)));
  const pct = (n) => (n == null || !Number.isFinite(n) ? '–' : `${Math.round(n * 100)}%`);
  const scoreText = (s) => (s ? `\u2066${s.us} – ${s.them}\u2069` : '–'); // isolated left to right, so 13–9 stays 13–9 in Arabic
  const RESULT_WORD = { get win() { return tr('mt.victory', null, 'Victory'); }, get loss() { return tr('mt.defeat', null, 'Defeat'); }, get draw() { return tr('mt.draw', null, 'Draw'); } };
  const RESULT_SHORT = { get win() { return tr('app.win', null, 'Win'); }, get loss() { return tr('app.loss', null, 'Loss'); }, get draw() { return tr('mt.draw', null, 'Draw'); } };
  // Stat colours (grades.js, loaded with the window); no colour if it is missing.
  const gc = (kind, v) => (window.ScoutGrades ? window.ScoutGrades.gradeClass(kind, v) : '');
  // Game-mode tabs, in this order; any other mode the list has goes after them.
  const MODE_ORDER = ['Competitive', 'Unrated', 'Swiftplay', 'Spike Rush', 'Deathmatch', 'Team Deathmatch', 'Premier', 'Escalation', 'Replication', 'Custom'];
  /** The modes present in a list, in tab order, with how many matches each has. */
  function modesIn(items) {
    const n = new Map();
    for (const m of items) {
      const k = (m && m.mode) || 'Other';
      n.set(k, (n.get(k) || 0) + 1);
    }
    const rank = (k) => (MODE_ORDER.includes(k) ? MODE_ORDER.indexOf(k) : MODE_ORDER.length);
    return [...n.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0])).map(([mode, count]) => ({ mode, count }));
  }

  function fullDate(ts) {
    return ts ? new Date(ts).toLocaleString(loc(), { dateStyle: 'medium', timeStyle: 'short' }) : '';
  }

  function duration(ms) {
    if (!ms || ms < 0) return null;
    const mins = Math.round(ms / 60000);
    if (mins < 60) return tr('mt.min', { mins: mins }, '{mins} min');
    return tr('fr.hMin', { v: Math.floor(mins / 60), v2: mins % 60 }, '{v} h {v2} min');
  }

  function ordinal(n) {
    const v = n % 100;
    const suffix = v >= 11 && v <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th';
    return n + suffix;
  }

  const IPC_FAIL = () => (tr('fr.entryCouldNotReach', null, 'Entry could not reach its own background process. Try again.'));

  // ---------- achievements ----------
  // achievements: { multi: { k3, k4, k5, k6, k7 }, matchMvp, teamMvp } on your match rows
  // (and on a scoreboard player, when the match data gives it). Shown: the best
  // multi-kill round (with a count if it happened more than once), Match MVP, Team MVP.
  const MULTI = () => ([
    ['k7', '7K', tr('mt.sevenKillsInOne', null, 'Seven kills in one round')],
    ['k6', '6K', tr('mt.sixKillsInOne', null, 'Six kills in one round')],
    ['k5', tr('mt.ace', null, 'Ace'), tr('mt.fiveKillsInOne', null, 'Five kills in one round')],
    ['k4', '4K', tr('mt.fourKillsInOne', null, 'Four kills in one round')],
    ['k3', '3K', tr('mt.threeKillsInOne', null, 'Three kills in one round')],
  ]);
  /** [{ key, text, title }] for the badges, best first; empty when there is nothing to show. */
  function achievementList(a) {
    if (!a || typeof a !== 'object') return [];
    const out = [];
    const multi = a.multi && typeof a.multi === 'object' ? a.multi : {};
    for (const [key, label, what] of MULTI()) {
      const n = Number.isInteger(multi[key]) ? multi[key] : multi[key] === true ? 1 : 0;
      if (n > 0) {
        out.push({ key, text: n > 1 ? `${label} ×${n}` : label, title: n > 1 ? tr('mt.times', { what: what, n: n }, '{what}, {n} times') : what });
        break; // only the best one
      }
    }
    if (a.matchMvp === true) out.push({ key: 'match-mvp', text: tr('mt.matchMvp', null, 'Match MVP'), title: tr('mt.highestCombatScoreIn', null, 'Highest combat score in the match') });
    else if (a.teamMvp === true) out.push({ key: 'team-mvp', text: tr('mt.teamMvp', null, 'Team MVP'), title: tr('mt.highestCombatScoreOn', null, 'Highest combat score on the team') });
    return out;
  }
  function achievementBadges(a) {
    const { h } = UI();
    const list = achievementList(a);
    if (!list.length) return null;
    return h('span', { class: 'gm-achs' }, list.map((x) => h('span', { class: `gm-ach gm-ach-${x.key}`, title: x.title, text: x.text })));
  }

  // Plain looks for the new pieces, at zero specificity so matches.css decides when it styles them.
  try {
    const sheet = [...document.styleSheets].find((x) => /matches\.css$/.test(x.href || '')) || document.styleSheets[0];
    [
      ':where(.gm-achs){display:inline-flex;align-items:center;flex-wrap:wrap;gap:4px;margin-inline-start:8px;vertical-align:middle}',
      ':where(.gm-ach){display:inline-block;padding:1px 7px;border-radius:var(--pill);background:var(--accent-soft);color:var(--accent-strong);font-size:10.5px;font-weight:700;line-height:1.5;white-space:nowrap}',
      ':where(.gm-ach-k3,.gm-ach-k4,.gm-ach-team-mvp,.gm-ach-remake){background:var(--surface-2);color:var(--muted)}',
      ':where(.gm-ach-remake){margin-inline-start:8px}',
      ':where(.gm-header .gm-achs){margin-inline-start:auto;margin-inline-end:16px}',
      ':where(.gm-lb){display:block;margin-top:2px;font-size:11.5px;white-space:nowrap}',
      ':where(.gm-pline .id-icons){margin-inline-end:4px}',
    ].forEach((rule) => sheet.insertRule(rule, 0));
  } catch {
    /* unstyled badges still read fine */
  }

  // ---------- copy + tracker icons beside a visible name ----------
  // app.js's shared helper when it has one; otherwise the same two tiny buttons made here.
  // Only for a shown name (a player with no name in the match data shows as their agent).
  const SVGNS = 'http://www.w3.org/2000/svg';
  function lineIcon(paths) {
    const box = document.createElementNS(SVGNS, 'svg');
    for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: '12', height: '12', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'ico' })) box.setAttribute(k, v);
    for (const [tag, attrs] of paths) {
      const el = document.createElementNS(SVGNS, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      box.append(el);
    }
    return box;
  }
  const ICON_COPY = [['rect', { x: 9, y: 9, width: 12, height: 12, rx: 2 }], ['path', { d: 'M5 15V5a2 2 0 0 1 2-2h10' }]];
  const ICON_LINK = [['path', { d: 'M14 4h6v6' }], ['path', { d: 'M20 4l-9 9' }], ['path', { d: 'M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4' }]];

  async function askMain(name, ...args) {
    if (!api || typeof api[name] !== 'function') return null;
    try {
      const r = await api[name](...args);
      return r && typeof r === 'object' ? r : null;
    } catch {
      return null;
    }
  }

  function idIcons(p) {
    const ui = UI();
    if (!p || !p.shownName || !p.name) return null;
    if (typeof ui.idIcons === 'function') {
      try {
        const el = ui.idIcons(p);
        if (el) return el;
      } catch {
        /* fall back to the page's own */
      }
    }
    const { h } = ui;
    const riotId = p.tag ? `${p.name}#${p.tag}` : p.name;
    const ref = typeof p.ref === 'string' && p.ref ? p.ref : null;
    const flash = (btn, ok) => {
      btn.classList.add(ok ? 'id-icon-done' : 'id-icon-failed');
      setTimeout(() => btn.classList.remove('id-icon-done', 'id-icon-failed'), 1500);
    };
    const copy = h('button', { class: 'id-icon id-icon-copy', type: 'button', title: tr('mt.copy', { riotId: riotId }, 'Copy {riotId}'), 'aria-label': tr('mt.copy', { riotId: riotId }, 'Copy {riotId}') }, lineIcon(ICON_COPY));
    copy.addEventListener('click', async (e) => {
      e.stopPropagation();
      let ok = false;
      const r = ref ? await askMain('copyRiotId', ref) : null;
      if (r && r.ok) ok = true;
      else {
        try {
          await navigator.clipboard.writeText(riotId); // the name is already on screen
          ok = true;
        } catch {
          ok = false;
        }
      }
      flash(copy, ok);
    });
    const link = h('button', { class: 'id-icon id-icon-tracker', type: 'button', title: tr('mt.openOnTrackerGg', { riotId: riotId }, 'Open {riotId} on tracker.gg in your browser'), 'aria-label': tr('mt.openOnTrackerGg2', { riotId: riotId }, 'Open {riotId} on tracker.gg') }, lineIcon(ICON_LINK));
    link.addEventListener('click', async (e) => {
      e.stopPropagation();
      let r = ref ? await askMain('openTracker', ref) : null;
      if (!(r && r.ok) && p.tag) r = await askMain('openTracker', riotId);
      flash(link, !!(r && r.ok));
    });
    return h('span', { class: 'id-icons' }, copy, link);
  }

  // ---------- leaderboard position (Immortal and above) ----------
  const IMMORTAL = 24;
  /** "#312, 187 RR" for an Immortal+ row whose position is known, else null. */
  function leaderboardText(p) {
    if (!p || !(p.tier >= IMMORTAL)) return null;
    const lb = p.leaderboard && typeof p.leaderboard === 'object' ? p.leaderboard : {};
    const pos = [p.leaderboardRank, p.leaderboardPosition, typeof p.leaderboard === 'number' ? p.leaderboard : null, lb.rank, lb.position].find((v) => Number.isInteger(v) && v > 0);
    if (!pos) return null;
    const rr = [p.rr, lb.rr].find((v) => Number.isInteger(v) && v >= 0);
    return `#${pos.toLocaleString(loc())}` + (rr != null ? tr('app.rr', { rr: rr }, ', {rr} RR') : '');
  }

  /**
   * One match list with its scoreboards.
   *   fetchPage(page) → { ok, items, hasMore } | { ok: false, code, message }
   *   fetchMatch(id)  → { ok, match } | { ok: false, code, message }
   *   show()          puts this browser on screen (after a match is opened)
   *   head(info)      the heading above the list; info = { loaded, count, loading, refresh }
   *   firstError(err) optional: an element shown instead of the usual error for a failed first page
   *   saveReplay(id)  optional: keeps the match in Replays → { ok, id? } | { ok: false, code, message };
   *                   when given, the scoreboard shows a "Save replay" button
   *   backLabel, loadingText, errorTitle, emptyTitle, emptyBody: wording
   */
  function createBrowser(o) {
  // ---------- state ----------
  const list = {
    items: [], // every row loaded so far, newest first
    nextPage: 0,
    hasMore: true,
    loaded: false, // the first page has arrived
    loading: false,
    error: null, // { code, message } from the last failed page
  };
  let gen = 0; // bumped when cached data is thrown away, so late answers are ignored
  let openId = null; // match whose scoreboard is shown, or null for the list
  // Opened from somewhere else (a Live match player's recent games): { fetch(id), back(), backLabel }.
  // Its scoreboards are kept apart from this list's (they may be seen from another player's side).
  let via = null;
  const dkey = (id) => (via && via.fetch ? 'via|' + id : id);
  let listScroll = 0; // where the list was scrolled to when a match was opened
  const details = new Map(); // matchId -> MatchDetail, most recent last
  const DETAIL_CACHE = 30;
  const detailLoad = { id: null, loading: false, error: null };
  const replayState = new Map(); // matchId -> { busy, saved, savedId, already, error } (Save replay)
  const filter = { mode: null, agent: '', map: '' }; // Matches page only (o.modeTabs)

  // ---------- loading ----------
  async function loadPage() {
    if (list.loading || !list.hasMore) return;
    const myGen = gen;
    const page = list.nextPage;
    const before = list.items.length;
    list.loading = true;
    list.error = null;
    let r;
    try {
      r = await o.fetchPage(page);
    } catch (err) {
      r = { ok: false, code: 'IPC', message: IPC_FAIL() };
    }
    if (myGen !== gen) return; // data was reset while this was on its way
    list.loading = false;
    if (r && r.ok) {
      const seen = new Set(list.items.map((m) => m.id));
      // New games shift the pages, so the same match can come back twice.
      for (const m of r.items || []) if (m && !seen.has(m.id)) list.items.push(m);
      list.nextPage = page + 1;
      list.hasMore = !!r.hasMore;
      list.savedAt = r.savedAt || null; // the game is closed: read from what Entry kept
      list.loaded = true;
    } else {
      list.error = { code: (r && r.code) || 'ERROR', status: (r && r.status) || null, retryAt: (r && r.retryAt) || null, riotCode: (r && r.riotCode) || null, message: kn(r && r.message) || tr('mt.somethingWentWrongWhile', null, 'Something went wrong while loading the matches.') };
    }
    UI().render();
    // Keyboard users pressed "Load more", which is gone now: move them to the first new row.
    if (page > 0 && r && r.ok) focusAfterRender(`.gm-list > button.gm-row:nth-of-type(${before + 1})`);
  }

  // Start loading the next page and show the spinner right away.
  function more() {
    loadPage();
    UI().render();
  }

  async function loadDetail(id) {
    const k = dkey(id);
    const fetch = via && via.fetch ? via.fetch : o.fetchMatch;
    if (details.has(k) || (detailLoad.loading && detailLoad.id === k)) return;
    const myGen = gen;
    detailLoad.id = k;
    detailLoad.loading = true;
    detailLoad.error = null;
    let r;
    try {
      r = await fetch(id);
    } catch (err) {
      r = { ok: false, code: 'IPC', message: IPC_FAIL() };
    }
    if (myGen !== gen || detailLoad.id !== k) return;
    detailLoad.loading = false;
    if (r && r.ok && r.match) {
      details.set(k, r.match);
      while (details.size > DETAIL_CACHE) details.delete(details.keys().next().value);
    } else {
      detailLoad.error = { code: (r && r.code) || 'ERROR', status: (r && r.status) || null, retryAt: (r && r.retryAt) || null, riotCode: (r && r.riotCode) || null, message: kn(r && r.message) || tr('mt.somethingWentWrongWhile2', null, 'Something went wrong while loading this match.') };
    }
    UI().render();
  }

  // A match just ended: put the new games on top, without clearing the list.
  async function freshen() {
    if (!list.loaded || list.loading) return;
    const myGen = gen;
    const r = await o.fetchPage(0).catch(() => null);
    if (myGen !== gen || !r || !r.ok) return;
    const seen = new Set(list.items.map((m) => m.id));
    const added = (r.items || []).filter((m) => m && !seen.has(m.id));
    const fresh = new Map((r.items || []).filter(Boolean).map((m) => [m.id, m]));
    list.items = added.concat(list.items.map((m) => fresh.get(m.id) || m)); // RR can arrive later than the game
    if (added.length || fresh.size) UI().render();
  }

  // Throw away everything loaded so far (another account is signed in).
  function clearData() {
    gen++;
    list.items = [];
    list.nextPage = 0;
    list.hasMore = true;
    list.loaded = false;
    list.loading = false;
    list.error = null;
    list.savedAt = null;
    details.clear();
    replayState.clear();
    detailLoad.id = null;
    detailLoad.loading = false;
    detailLoad.error = null;
    listScroll = 0;
  }

  function refresh() {
    clearData();
    loadPage();
    UI().render();
  }

  // ---------- focus + scroll helpers ----------
  const $view = () => document.getElementById('view');

  function focusAfterRender(selector) {
    setTimeout(() => {
      const el = $view() && $view().querySelector(selector);
      if (el) el.focus({ preventScroll: true });
    }, 0);
  }

  // ---------- small pieces ----------
  function spinnerBox(text) {
    const { h } = UI();
    return h('div', { class: 'gm-state', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', { text }));
  }

  function errorBox(title, err, retry) {
    const { h } = UI();
    // 1.3.4: the reason in plain words, the technical code, and Reconnect (reads the sign-in, region and version again).
    const conn = window.EntryConn;
    const technical = ['RATE_LIMITED', 'AUTH', 'HTTP', 'NETWORK', 'NO_GAME', 'NO_CLIENT'].includes(err.code);
    const reason = conn && technical ? conn.errorReason(err) : err.message;
    return h(
      'div',
      { class: 'gm-error', role: 'alert' },
      h('strong', { text: title }),
      h('p', { 'data-retry-at': err.code === 'RATE_LIMITED' && err.retryAt ? String(err.retryAt) : null, text: reason }),
      conn && technical ? h('p', { class: 'muted conn-code', text: conn.errorCodeLine(err) }) : null,
      h(
        'div',
        { class: 'conn-actions' },
        h('button', { class: 'btn btn-quiet', type: 'button', text: tr('ac.tryAgain', null, 'Try again'), onclick: retry }),
        conn && technical && api && typeof api.reconnect === 'function' ? conn.reconnectButton(() => retry()) : null
      )
    );
  }

  function emptyBox(title, body) {
    const { h } = UI();
    return h('div', { class: 'empty' }, h('div', { class: 'empty-mark', 'aria-hidden': 'true' }), h('h2', { text: title }), h('p', { text: body }));
  }

  function placeBadge(n) {
    const { h } = UI();
    if (!n) return h('span', { class: 'muted', text: '–' });
    if (n === 1) return h('span', { class: 'gm-place gm-mvp', title: tr('mt.highestCombatScoreIn', null, 'Highest combat score in the match'), text: 'MVP' });
    return h('span', { class: 'gm-place', title: tr('mt.placeByCombat', { n: n }, 'Number {n} by combat score in the match'), text: `#${n}` });
  }

  // ---------- list ----------
  function listRow(m) {
    const { h, agentChip, ago } = UI();
    const res = m.result || 'none';
    const rrText = Number.isFinite(m.rr) ? (m.rr > 0 ? '+' : m.rr < 0 ? '−' : '') + Math.abs(m.rr) + ' RR' : null;
    const label = [
      rrText,
      RESULT_SHORT[m.result] || tr('mt.match', null, 'Match'),
      tr('mt.on', { v: m.map || tr('mt.unknownMap', null, 'unknown map') }, 'on {v}'),
      kn(m.mode),
      m.agent ? tr('mt.as', { name: m.agent.name }, 'as {name}') : null,
      m.score ? tr('mt.scoreTo', { us: m.score.us, them: m.score.them }, 'score {us} to {them}') : null,
      `K/D ${two(m.kd)}`,
      tr('mt.acs', { acs: whole(m.acs) }, 'ACS {acs}'),
      m.placement === 1 ? 'MVP' : m.placement ? tr('mt.placed', { placement: '#' + m.placement }, 'placed {placement}') : null,
      ...achievementList(m.achievements).map((x) => x.text),
      m.remake === true ? tr('dl.remake', null, 'Remake') : null,
      m.at ? ago(m.at) : null,
    ]
      .filter(Boolean)
      .join(', ');
    return h(
      'button',
      {
        class: `gm-row gm-${res}`,
        type: 'button',
        'data-id': m.id,
        'aria-label': label,
        title: tr('mt.openScoreboard', null, 'Open scoreboard'),
        onclick: () => open(m.id),
      },
      h('span', { class: 'gm-cell gm-agent' }, agentChip(m.agent, m.agent ? m.agent.name : '?')),
      h(
        'span',
        { class: 'gm-cell gm-map gm-map-th' },
        UI().mapThumb ? UI().mapThumb(m.map) : null,
        h(
          'span',
          { class: 'gm-map-text' },
          h('strong', { text: m.map || tr('page.unknownMap', null, 'Unknown map') }),
          h('span', { class: 'muted gm-mode', text: kn(m.mode) || '' }),
          m.remake === true ? h('span', { class: 'gm-ach gm-ach-remake', title: tr('mt.thisMatchEndedEarly', null, 'This match ended early by a remake vote'), text: tr('dl.remake', null, 'Remake') }) : null,
          achievementBadges(m.achievements)
        )
      ),
      h('span', { class: 'gm-cell gm-score' }, h('span', { class: 'gm-res', text: RESULT_SHORT[m.result] || '' }), h('span', { class: 'gm-score-num' }, scoreText(m.score), rrText ? h('span', { class: 'gm-rr ' + (m.rr > 0 ? 'up' : m.rr < 0 ? 'down' : ''), text: rrText }) : null)),
      h('span', { class: 'gm-cell gm-num', title: tr('mt.killsDeaths', { k: whole(m.k), d: whole(m.d) }, '{k} kills, {d} deaths') }, h('span', { class: gc('kd', m.kd), text: two(m.kd) })),
      h('span', { class: 'gm-cell gm-num' }, h('span', { class: gc('acs', m.acs), text: whole(m.acs) })),
      h('span', { class: 'gm-cell gm-num' }, h('span', { class: gc('adr', m.adr), text: whole(m.adr) })),
      h('span', { class: 'gm-cell gm-num' }, h('span', { class: gc('hs', m.hs), text: pct(m.hs) })),
      h('span', { class: 'gm-cell gm-center' }, placeBadge(m.placement)),
      h('span', { class: 'gm-cell gm-when muted', title: fullDate(m.at), text: m.at ? ago(m.at) : '–' })
    );
  }

  function listHead() {
    const { h } = UI();
    const c = (text, cls, title) => h('span', { class: 'gm-cell ' + (cls || ''), title, text });
    return h(
      'div',
      { class: 'gm-row gm-head', 'aria-hidden': 'true' },
      c(''),
      c(tr('bd.map', null, 'Map')),
      c(tr('mt.result', null, 'Result')),
      c('K/D', 'gm-num', tr('mt.killsPerDeath', null, 'Kills per death')),
      c('ACS', 'gm-num', tr('mt.averageCombatScore', null, 'Average combat score')),
      c('ADR', 'gm-num', tr('mt.averageDamagePerRound', null, 'Average damage per round')),
      c('HS%', 'gm-num', tr('app.headshot2', null, 'Headshot %')),
      c(tr('mt.place', null, 'Place'), 'gm-center', tr('mt.yourPlaceInThe', null, 'Your place in the match by combat score')),
      c(tr('mt.played', null, 'Played'), 'gm-when')
    );
  }

  function viewList() {
    const { h } = UI();
    if (!list.loaded && !list.loading && !list.error) loadPage();

    const head = o.head({ loaded: list.loaded, count: list.items.length, loading: list.loading, refresh });

    if (!list.loaded) {
      if (list.error) {
        const closed = ['NO_CLIENT', 'NO_GAME'].includes(list.error.code) && UI().closed ? UI().closed() : null;
        const custom = o.firstError ? o.firstError(list.error) : closed;
        return [head, custom || errorBox(o.errorTitle, list.error, more)];
      }
      return [head, spinnerBox(o.loadingText)];
    }
    if (!list.items.length) return [head, emptyBox(o.emptyTitle, o.emptyBody)];

    let rows = list.items;
    const tools = [];
    if (list.savedAt && UI().savedNote) tools.push(UI().savedNote(list.savedAt));
    if (o.modeTabs) {
      const modes = modesIn(list.items);
      if (!filter.mode || !modes.some((x) => x.mode === filter.mode)) filter.mode = (modes.find((x) => x.mode === 'Competitive') || modes[0]).mode;
      rows = rows.filter((m) => ((m && m.mode) || 'Other') === filter.mode);
      const agents = [...new Set(rows.map((m) => m.agent && m.agent.name).filter(Boolean))].sort();
      const maps = [...new Set(rows.map((m) => m.map).filter(Boolean))].sort();
      if (filter.agent && !agents.includes(filter.agent)) filter.agent = '';
      if (filter.map && !maps.includes(filter.map)) filter.map = '';
      if (filter.agent) rows = rows.filter((m) => m.agent && m.agent.name === filter.agent);
      if (filter.map) rows = rows.filter((m) => m.map === filter.map);
      tools.push(
        h(
          'div',
          { class: 'gm-modes', role: 'tablist', 'aria-label': tr('top.gameMode', null, 'Game mode') },
          modes.map((x) =>
            h('button', { class: 'gm-mode-tab', type: 'button', role: 'tab', 'aria-selected': String(x.mode === filter.mode), 'data-mode': x.mode, onclick: () => ((filter.mode = x.mode), UI().render()) }, kn(x.mode), h('span', { class: 'gm-mode-n', text: String(x.count) }))
          )
        )
      );
      const pick = (label, every, value, options, set) => {
        const sel = h('select', { 'aria-label': label }, h('option', { value: '', text: every }), options.map((v) => h('option', { value: v, text: v, selected: v === value })));
        sel.addEventListener('change', () => {
          set(sel.value);
          UI().render();
        });
        return sel;
      };
      tools.push(h('div', { class: 'gm-filters' }, pick(tr('bd.agent', null, 'Agent'), tr('mt.allAgents', null, 'All agents'), filter.agent, agents, (v) => (filter.agent = v)), pick(tr('bd.map', null, 'Map'), tr('mt.allMaps', null, 'All maps'), filter.map, maps, (v) => (filter.map = v)), filter.agent || filter.map ? h('button', { class: 'btn btn-quiet', type: 'button', text: tr('mt.clearFilters', null, 'Clear filters'), onclick: () => ((filter.agent = ''), (filter.map = ''), UI().render()) }) : null));
    }
    const out = [head, tools, rows.length ? h('div', { class: 'gm-list' }, listHead(), rows.map(listRow)) : emptyBox(tr('mt.noMatchesHere', null, 'No matches here'), tr('mt.nothingLoadedMatchesThese', null, 'Nothing loaded matches these filters. Load more or clear the filters.'))];
    if (list.error) out.push(errorBox(tr('mt.couldntLoadMoreMatches', null, 'Couldn’t load more matches'), list.error, more));
    else if (list.loading) out.push(spinnerBox(tr('mt.loadingMore', null, 'Loading more…')));
    else if (list.hasMore) out.push(h('button', { class: 'btn btn-quiet gm-more', type: 'button', text: tr('mt.loadMore', null, 'Load more'), onclick: more }));
    return out;
  }

  // ---------- scoreboard ----------
  function roundStrip(rounds) {
    const { h } = UI();
    const kids = [];
    for (const r of rounds) {
      // A standard match swaps sides after round 12, and each overtime pair after 24.
      if (rounds.length > 12 && (r.n === 13 || (r.n > 24 && r.n % 2 === 1))) kids.push(h('span', { class: 'gm-half', 'aria-hidden': 'true' }));
      const state = r.winner === 'ally' ? 'won' : r.winner === 'enemy' ? 'lost' : 'none';
      const word = state === 'won' ? tr('mt.wonLower', null, 'won') : state === 'lost' ? tr('mt.lostLower', null, 'lost') : tr('mt.noResult', null, 'no result');
      const text = tr('mt.round', { n: r.n, word: word, v: r.how ? ', ' + kn(r.how) : '' }, 'Round {n}: {word}{v}');
      kids.push(h('span', { class: 'gm-round gm-round-' + state, role: 'listitem', title: text, 'aria-label': text, text: String(r.n) }));
    }
    return h('div', { class: 'gm-rounds', role: 'list', 'aria-label': tr('mt.roundsOldestFirst', null, 'Rounds, oldest first') }, kids);
  }

  function scoreRow(p) {
    const { h, agentChip, rankPill } = UI();
    const badges = [];
    if (p.isSelf) badges.push(h('span', { class: 'badge badge-you', text: tr('app.you', null, 'You') }));
    else if (p.inParty) badges.push(h('span', { class: 'badge', title: tr('mt.inYourPartyIn', null, 'In your party in this match'), text: tr('mt.party', null, 'Party') }));
    let name;
    if (!p.shownName) {
      // No name in the match data: the agent, with no link or profile.
      name = [h('span', { class: 'pname pname-hidden', title: tr('mt.nameNotShown', null, 'Name not shown'), text: p.agent ? p.agent.name : p.name || tr('app.player', null, 'Player') })];
    } else {
      name = [h('span', { class: 'pname', text: p.name }), p.tag ? h('span', { class: 'ptag', text: '#' + p.tag }) : null];
    }
    const cell = (kids, cls, title) => h('span', { class: 'gm-cell ' + (cls || ''), role: 'cell', title }, kids);
    const lb = leaderboardText(p);
    return h(
      'div',
      { class: 'gm-srow' + (p.isSelf || p.focus ? ' gm-self' : ''), role: 'row' },
      cell(agentChip(p.agent, p.name), 'gm-agent', p.agent ? p.agent.name : null),
      cell(h('span', { class: 'gm-pline' }, name, idIcons(p), badges, achievementBadges(p.achievements)), 'gm-player'),
      cell([rankPill(p.tier ? { tier: p.tier } : null), lb ? h('span', { class: 'lb-pos gm-lb', title: tr('mt.leaderboardPositionAndRating', null, 'Leaderboard position and rating this act'), text: lb }) : null], 'gm-rank'),
      cell(h('span', { class: gc('acs', p.acs), text: whole(p.acs) }), 'gm-num gm-strong'),
      cell(whole(p.k), 'gm-num'),
      cell(whole(p.d), 'gm-num'),
      cell(h('span', { class: gc('kd', p.kd), text: two(p.kd) }), 'gm-num'),
      cell(h('span', { class: gc('adr', p.adr), text: whole(p.adr) }), 'gm-num'),
      cell(h('span', { class: gc('hs', p.hs), text: pct(p.hs) }), 'gm-num'),
      cell(whole(p.fb), 'gm-num')
    );
  }

  function scoreTable(team) {
    const { h } = UI();
    const col = (text, cls, title) => h('span', { class: 'gm-cell ' + (cls || ''), role: 'columnheader', title, text });
    const outcome = team.won === true ? tr('app.won', null, 'Won') : team.won === false ? tr('mt.lost', null, 'Lost') : null;
    return h(
      'div',
      { class: 'team gm-team team-' + team.key },
      h(
        'div',
        { class: 'team-head' },
        h('h3', { text: kn(team.title) }),
        team.roundsWon != null
          ? h('span', { class: 'gm-team-score' + (team.won === true ? ' up' : team.won === false ? ' down' : '') }, outcome ? h('span', { class: 'gm-team-word', text: outcome }) : null, h('strong', { text: String(team.roundsWon) }))
          : h('span', { class: 'muted', text: tr('mt.players', { length: team.players.length }, '{length} players') })
      ),
      h(
        'div',
        { class: 'gm-table', role: 'table', 'aria-label': kn(team.title) },
        h(
          'div',
          { class: 'gm-srow gm-shead', role: 'row' },
          col('', 'gm-agent'),
          col(tr('app.player', null, 'Player')),
          col(tr('ac.rank', null, 'Rank'), null, tr('mt.rankAtTheTime', null, 'Rank at the time of the match')),
          col('ACS', 'gm-num', tr('mt.averageCombatScore', null, 'Average combat score')),
          col('K', 'gm-num', tr('app.kills', null, 'Kills')),
          col('D', 'gm-num', tr('mt.deaths', null, 'Deaths')),
          col('K/D', 'gm-num', tr('mt.killsPerDeath', null, 'Kills per death')),
          col('ADR', 'gm-num', tr('mt.averageDamagePerRound', null, 'Average damage per round')),
          col('HS%', 'gm-num', tr('app.headshot2', null, 'Headshot %')),
          col('FB', 'gm-num', tr('mt.firstBloodsFirstKill', null, 'First bloods: first kill of a round'))
        ),
        (team.players || []).map(scoreRow)
      )
    );
  }

  function matchHeader(d, mine) {
    const { h } = UI();
    const meta = [kn(d.mode), duration(d.durationMs), fullDate(d.at)].filter(Boolean).join(', ');
    // The game server the match was played on, when the match data names it.
    const server = typeof d.server === 'string' && d.server.trim() ? d.server.trim() : null;
    return h(
      'div',
      { class: `gm-header gm-${d.result || 'none'}` },
      h(
        'div',
        { class: 'gm-header-main' },
        h('h2', { text: d.map || tr('page.unknownMap', null, 'Unknown map') }),
        h('span', { class: 'muted', text: meta }),
        server ? h('span', { class: 'muted gm-server', title: tr('mt.theGameServerThis', null, 'The game server this match was played on'), text: tr('app.server', { server: server }, 'Server, {server}') }) : null
      ),
      achievementBadges(d.achievements || mine),
      h('div', { class: 'gm-header-result' }, d.result ? h('span', { class: 'gm-res', text: RESULT_WORD[d.result] }) : null, d.score ? h('strong', { class: 'gm-big-score', text: scoreText(d.score) }) : null)
    );
  }

  function backButton() {
    const { h } = UI();
    if (via && typeof via.back === 'function') return h('button', { class: 'btn btn-quiet gm-back', type: 'button', text: via.backLabel || o.backLabel, onclick: back });
    return h('button', { class: 'btn btn-quiet gm-back', type: 'button', text: o.backLabel, onclick: back });
  }

  // ---------- Save replay ----------
  // A slim copy of the match goes to Entry's Replays (main process), so it stays
  // after Riot's match history drops it. One state per match, for this browser only.

  async function saveReplay(id) {
    const st = replayState.get(id) || {};
    if (st.busy || st.saved) return;
    replayState.set(id, { busy: true });
    UI().render();
    let r;
    try {
      r = await o.saveReplay(id);
    } catch {
      r = { ok: false, message: IPC_FAIL() };
    }
    if (r && (r.ok || r.code === 'EXISTS')) replayState.set(id, { saved: true, savedId: (r && (r.id || r.replayId)) || null, already: !r.ok });
    else replayState.set(id, { error: kn(r && typeof r.message === 'string' && r.message.trim()) || tr('mt.couldntSaveThisReplay', null, 'Couldn’t save this replay. Try again.') });
    UI().render();
    if (r && (r.ok || r.code === 'EXISTS')) focusAfterRender('.gm-replay-open');
  }

  function openReplays(savedId) {
    const R = window.ScoutReplay;
    if (savedId && R && typeof R.openSaved === 'function') R.openSaved(savedId);
    else if (savedId && R && typeof R.open === 'function') R.open(savedId);
    else UI().go('replays');
  }

  function replayButton(id) {
    const { h } = UI();
    const st = replayState.get(id) || {};
    if (st.saved) {
      return h(
        'span',
        { class: 'gm-replay gm-replay-saved', role: 'status' },
        h('span', { text: st.already ? tr('mt.alreadyInReplays', null, 'Already in Replays') : tr('mt.savedToReplays', null, 'Saved to Replays') }),
        h('button', { class: 'linklike gm-replay-open', type: 'button', text: tr('mt.open', null, 'Open'), onclick: () => openReplays(st.savedId) })
      );
    }
    return h(
      'span',
      { class: 'gm-replay' },
      st.error ? h('span', { class: 'gm-replay-error', role: 'alert', text: st.error }) : null,
      h('button', {
        class: 'btn btn-quiet gm-save-replay',
        type: 'button',
        disabled: !!st.busy,
        title: tr('mt.keepThisMatchIn', null, 'Keep this match in Replays, with a 2D replay of every round, even after Riot’s match history drops it'),
        text: st.busy ? tr('mt.saving', null, 'Saving…') : tr('mt.saveReplay', null, 'Save replay'),
        onclick: () => saveReplay(id),
      })
    );
  }

  function viewDetail() {
    const { h } = UI();
    const id = openId;
    const k = dkey(id);
    const d = details.get(k);
    if (!d) {
      if (!(detailLoad.id === k && (detailLoad.loading || detailLoad.error))) loadDetail(id);
      if (detailLoad.id === k && detailLoad.error) {
        return [
          backButton(),
          errorBox(tr('mt.couldntLoadThisMatch', null, 'Couldn’t load this match'), detailLoad.error, () => {
            detailLoad.error = null;
            loadDetail(id);
            UI().render();
          }),
        ];
      }
      return [backButton(), spinnerBox(tr('mt.loadingTheScoreboard', null, 'Loading the scoreboard…'))];
    }
    const dm = /deathmatch/i.test(String(d.mode || '')); // no deathmatch in Replays
    // Save replay is for games you played (seen from another player's side there's nothing of yours to keep)
    const canSave = o.saveReplay && !dm && d.asOther !== true;
    const out = [h('div', { class: 'gm-bar' }, backButton(), canSave ? replayButton(id) : null), matchHeader(d, (list.items.find((m) => m.id === id) || {}).achievements)];
    if (d.rounds && d.rounds.length > 1) out.push(roundStrip(d.rounds));
    out.push((d.teams || []).map(scoreTable));
    return out;
  }

  // ---------- navigation ----------
  /**
   * Opens a scoreboard. from (optional): { fetch(id), back(), backLabel } when it is opened from
   * another page (Live match): loaded with fetch, and Back goes back there.
   */
  function open(matchId, from) {
    if (!matchId) return;
    const v = $view();
    if (!openId && v && v.querySelector('.gm-list')) listScroll = v.scrollTop;
    else if (!v || !v.querySelector('.gm-list')) listScroll = 0;
    via = from && typeof from === 'object' && typeof from.fetch === 'function' ? from : null;
    openId = String(matchId);
    if (detailLoad.id === dkey(openId) && detailLoad.error) detailLoad.error = null; // try again on a fresh open
    o.show();
    const after = $view();
    if (after) after.scrollTop = 0;
  }

  function back() {
    const id = openId;
    openId = null;
    if (via) {
      const from = via;
      via = null;
      if (typeof from.back === 'function') {
        from.back();
        return;
      }
    }
    UI().render();
    const v = $view();
    if (v) v.scrollTop = listScroll;
    if (id && window.CSS && CSS.escape) focusAfterRender(`.gm-row[data-id="${CSS.escape(id)}"]`);
  }

  function reset(clear) {
    openId = null;
    via = null;
    listScroll = 0;
    if (clear) clearData();
    else if (list.error && !list.loading) list.error = null; // coming back to the page retries a failed load
  }

  function view() {
    return openId ? viewDetail() : viewList();
  }

  /** Your career: back to the list, on the Competitive tab (or the first tab there is). */
  function career() {
    openId = null;
    via = null;
    filter.mode = 'Competitive';
    filter.agent = '';
    filter.map = '';
  }
  return { view, open, reset, career, freshen, clear: () => (clearData(), (openId = null)), isOpen: () => !!openId };
  }

  /** Save replay for the signed-in account's own matches, when the app has Replays. */
  const replaySaver = (extra) => (api && typeof api.replaySave === 'function' ? (matchId) => api.replaySave(Object.assign({ matchId }, extra || {})) : null);

  // ---------- the Matches page (the signed-in account) ----------
  const main = createBrowser({
    fetchPage: (page) => api.matches(page),
    fetchMatch: (id) => api.match(id),
    saveReplay: replaySaver(),
    show: () => UI().go('games'),
    modeTabs: true,
    head: (info) => {
      const { h } = UI();
      return h(
        'div',
        { class: 'section-head' },
        h('h2', { text: tr('page.matches', null, 'Career') }),
        info.loaded ? h('span', { class: 'muted', text: tr('mt.loaded', { count: info.count }, '{count} loaded') }) : null,
        info.loaded ? h('button', { class: 'btn btn-quiet', type: 'button', text: tr('ac.refresh', null, 'Refresh'), disabled: info.loading, onclick: info.refresh }) : null
      );
    },
    get backLabel() { return tr('mt.allMatches', null, '← All matches'); },
    get loadingText() { return tr('mt.loadingYourMatches', null, 'Loading your matches…'); },
    get errorTitle() { return tr('mt.couldntLoadYourMatches', null, 'Couldn’t load your matches'); },
    get emptyTitle() { return tr('ac.noMatchesYet', null, 'No matches yet'); },
    get emptyBody() { return tr('mt.playAMatchIn', null, 'Play a match in any queue and it will be listed here with its full scoreboard.'); },
  });

  // When another account is signed in, the loaded matches belong to someone else, so start over.
  let sourceKey = null;
  let wasIn = false; // a match was running
  let newestRanked = null;
  let freshTimer = null;
  function watchEnd(snap) {
    if (snap.status !== 'connected') return;
    const phase = snap.live && snap.live.phase;
    const top = ((snap.matches && snap.matches.items) || [])[0];
    const id = top ? top.id : null;
    const ended = wasIn && phase !== 'ingame';
    const posted = newestRanked !== null && id !== null && id !== newestRanked;
    wasIn = phase === 'ingame';
    if (id !== null) newestRanked = id;
    if ((!ended && !posted) || wasIn) return;
    // Riot needs a moment to post the game
    clearTimeout(freshTimer);
    freshTimer = setTimeout(main.freshen, posted ? 1000 : 20000);
  }
  function watchSource(snap) {
    if (!snap) return;
    watchEnd(snap);
    const a = snap.account;
    const key = [snap.status === 'connected' ? 'on' : 'off', a ? `${a.name}#${a.tag}` : ''].join('|');
    if (sourceKey !== null && key !== sourceKey) {
      sourceKey = key;
      main.clear();
      if (window.ScoutUI) UI().render();
      return;
    }
    sourceKey = key;
  }
  if (api) {
    api.onSnapshot(watchSource);
    api.getSnapshot().then(watchSource, () => {});
  }

  window.ScoutMatches = { view: main.view, open: main.open, reset: main.reset, career: main.career, browser: createBrowser, replaySaver };
})();
