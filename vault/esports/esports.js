(() => {
  'use strict';
  // Esports tab (vault, not shipped). Draws window.ScoutEsports.view().
  // Needs esports-logic.js (window.ScoutEsportsLogic) and ScoutUI's h() from app.js.
  // Data: ScoutEsports.setData(model) with { now?, teams, players, events, matches, news, picks?, favourites? }
  // (see esports-logic.js for the shapes; esports-adapter.js builds it from the real source).
  // Without it, the made-up sample in esports-fixtures.js is used when present.
  // Light: the only timer updates countdown text, runs only while the page is in the window
  // and a match starts within two days, and never with a frozen sample clock.
  const L = window.ScoutEsportsLogic;
  const UI = () => window.ScoutUI;
  const KEY = 'scoutboard.esports';
  const TABS = [
    ['home', 'Today'],
    ['schedule', 'Schedule'],
    ['standings', 'Standings'],
    ['brackets', 'Brackets'],
    ['teams', 'Teams'],
    ['pickem', 'Pick’em'],
    ['news', 'News'],
  ];
  const LEAGUE_IDS = ['americas-s2', 'emea-s2', 'pacific-s2', 'china-s2'];
  const WATCH = { twitch: 'https://www.twitch.tv/valorant', youtube: 'https://www.youtube.com/@VALORANTEsports' };

  let D = null;
  let root = null;
  let timer = null;
  const st = { tab: 'home', detail: null, back: [], league: 'emea-s2', bracket: 'masters', mapTab: 0, onlyMine: false, spoilerFree: false, revealed: new Set(), favs: new Set(), picks: {} };

  // ---------- data and saved choices ----------
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY) || '{}');
      if (Array.isArray(s.favs)) st.favs = new Set(s.favs);
      if (s.picks && typeof s.picks === 'object') st.picks = s.picks;
      st.spoilerFree = s.spoilerFree === true;
      return s;
    } catch {
      return {};
    }
  }
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify({ favs: [...st.favs], picks: st.picks, spoilerFree: st.spoilerFree }));
    } catch {
      /* private mode: choices last until the window closes */
    }
  }
  function data() {
    if (D) return D;
    const F = window.ScoutEsportsFixtures;
    if (F) setModel(F.build(), true);
    return D;
  }
  function setModel(m, seed) {
    D = { ...m, team: new Map(m.teams.map((t) => [t.id, t])), player: new Map(m.players.map((p) => [p.id, p])), event: new Map(m.events.map((e) => [e.id, e])), match: new Map(m.matches.map((x) => [x.id, x])) };
    const saved = load();
    if (seed && !saved.favs && m.favourites) st.favs = new Set(m.favourites);
    if (seed && !saved.picks && m.picks) st.picks = { ...m.picks };
  }
  const now = () => (D && D.now ? D.now : Date.now());
  const frozen = () => !!(D && D.now);
  const T = (id) => D.team.get(id) || { id, name: 'TBD', code: 'TBD', color: '#888' };

  // ---------- small pieces ----------
  const h = (...a) => UI().h(...a);
  const fmtTime = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const fmtDay = (t) => new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  const ago = (t) => {
    const m = Math.round((now() - t) / 60000);
    if (m < 60) return `${m} min ago`;
    if (m < 1440) return `${Math.round(m / 60)} h ago`;
    return `${Math.round(m / 1440)} days ago`;
  };
  const pct = (x) => `${Math.round(x * 100)}%`;
  const reveal = (key, label, cls) =>
    h('button', {
      class: cls || 'es-reveal',
      type: 'button',
      text: label || 'Show score',
      onclick: (e) => {
        e.stopPropagation();
        st.revealed.add(key);
        draw();
      },
    });

  function badge(t, big) {
    const el = h('span', { class: 'es-badge' + (big ? ' es-badge-big' : ''), text: t.code, 'aria-hidden': 'true' });
    el.style.setProperty('--team', t.color || '#888');
    return el;
  }
  function teamLink(id, opts) {
    const t = T(id);
    const o = opts || {};
    const fav = st.favs.has(id);
    return h(
      'button',
      {
        class: 'es-team' + (fav ? ' es-fav' : '') + (o.right ? ' es-team-r' : '') + (o.lost ? ' es-lost' : '') + (o.nobadge ? ' es-team-plain' : ''),
        type: 'button',
        onclick: (e) => {
          e.stopPropagation();
          if (D.team.has(id)) open('team', id);
        },
      },
      o.nobadge ? null : badge(t),
      h('span', { class: 'es-team-name', text: o.short ? t.code : t.name }),
      fav ? h('span', { class: 'es-star-mini', 'aria-label': 'Favourite', text: '★' }) : null
    );
  }
  function starButton(id) {
    const on = st.favs.has(id);
    return h('button', {
      class: 'es-star' + (on ? ' on' : ''),
      type: 'button',
      'aria-pressed': String(on),
      'aria-label': on ? `Remove ${T(id).name} from your teams` : `Add ${T(id).name} to your teams`,
      text: on ? '★' : '☆',
      onclick: (e) => {
        e.stopPropagation();
        if (st.favs.has(id)) st.favs.delete(id);
        else st.favs.add(id);
        save();
        draw();
      },
    });
  }
  function pips(form) {
    return h('span', { class: 'es-pips', 'aria-label': `Last ${form.length}: ${form.join(' ')}` }, ...form.map((f) => h('span', { class: 'es-pip es-pip-' + f, text: f })));
  }
  function watchLink(m, label) {
    const url = WATCH[(m && m.stream) || 'twitch'] || WATCH.twitch;
    return h('a', { class: 'btn es-watch', href: url, target: '_blank', rel: 'noopener noreferrer', text: label || 'Watch' });
  }
  function eventName(m) {
    const e = D.event.get(m.event);
    return `${e ? e.name : ''}${m.stage ? ' · ' + m.stage : ''}`;
  }

  /** The middle of a match row: score, time with countdown, or the hidden-score button. */
  function scoreCell(m, big) {
    const sv = L.scoreView(m, now(), st.spoilerFree, st.revealed);
    if (sv.state === 'upcoming') {
      return h('div', { class: 'es-score es-up' + (big ? ' es-score-big' : '') }, h('span', { class: 'es-time', text: fmtTime(m.start) }), h('span', { class: 'es-cd', 'data-cd': m.start, text: L.countdown(m.start, now()) }));
    }
    if (sv.hidden) {
      return h('div', { class: 'es-score es-hidden' + (big ? ' es-score-big' : '') }, sv.state === 'live' ? h('span', { class: 'es-live', text: 'LIVE' }) : null, reveal(m.id));
    }
    const cur = sv.state === 'live' ? m.maps[m.maps.length - 1] : null;
    return h(
      'div',
      { class: 'es-score' + (big ? ' es-score-big' : '') + (sv.state === 'live' ? ' es-is-live' : '') },
      sv.state === 'live' ? h('span', { class: 'es-live', text: 'LIVE' }) : null,
      h('span', { class: 'es-series' }, h('b', { class: sv.winner === 0 ? 'es-w' : '', text: String(sv.wins[0]) }), h('span', { class: 'es-colon', text: ':' }), h('b', { class: sv.winner === 1 ? 'es-w' : '', text: String(sv.wins[1]) })),
      cur ? h('span', { class: 'es-cur', text: `${cur.name} ${cur.score[0]}–${cur.score[1]}` }) : null
    );
  }

  function matchRow(m, opts) {
    const sv = L.scoreView(m, now(), st.spoilerFree, st.revealed);
    const fav = m.teams.some((t) => st.favs.has(t));
    return h(
      'div',
      {
        class: 'es-row' + (fav ? ' es-row-fav' : '') + (sv.state === 'live' ? ' es-row-live' : ''),
        role: 'button',
        tabindex: 0,
        onclick: () => open('match', m.id),
        onkeydown: (e) => {
          if (e.key === 'Enter') open('match', m.id);
        },
      },
      h('span', { class: 'es-row-when muted', text: opts && opts.day ? fmtDay(m.start) : sv.state === 'upcoming' ? fmtDay(m.start) : sv.state === 'live' ? 'Now' : fmtDay(m.start) }),
      teamLink(m.teams[0], { right: true, lost: sv.winner === 1 }),
      scoreCell(m),
      teamLink(m.teams[1], { lost: sv.winner === 0 }),
      h('span', { class: 'es-row-ev muted', text: eventName(m) })
    );
  }

  function section(title, body, extra) {
    return h('section', { class: 'es-sec' }, h('div', { class: 'es-sec-head' }, h('h3', { text: title }), extra || null), body);
  }
  function kpi(label, value, node) {
    return h('div', { class: 'es-kpi' }, h('span', { class: 'muted', text: label }), node || h('strong', { text: value }));
  }

  // ---------- Today ----------
  function home() {
    const all = D.matches;
    const live = all.filter((m) => L.matchState(m, now()) === 'live');
    const upcoming = L.favouritesFirst(all.filter((m) => L.matchState(m, now()) === 'upcoming').sort((a, b) => a.start - b.start).slice(0, 6), [...st.favs]);
    const results = all.filter((m) => L.matchState(m, now()) === 'done').sort((a, b) => b.start - a.start).slice(0, 7);
    const mine = [...st.favs].map((id) => {
      const next = all.filter((m) => m.teams.includes(id) && L.matchState(m, now()) !== 'done').sort((a, b) => a.start - b.start)[0];
      return { id, next, form: L.teamForm(all, id, now(), 5) };
    });
    return h(
      'div',
      { class: 'es-home' },
      h('div', { class: 'es-col' }, ...live.map(liveHero), section('Up next', h('div', { class: 'es-list' }, ...upcoming.map((m) => matchRow(m)))), section('Latest results', h('div', { class: 'es-list' }, ...results.map((m) => matchRow(m))))),
      h(
        'aside',
        { class: 'es-col es-side' },
        section(
          'Your teams',
          mine.length
            ? h(
                'div',
                { class: 'es-mine' },
                ...mine.map((x) => {
                  const nx = x.next;
                  const when = nx ? (L.matchState(nx, now()) === 'live' ? 'Playing now' : `Next: ${fmtDay(nx.start)} ${fmtTime(nx.start)}`) : 'No matches scheduled';
                  return h(
                    'div',
                    { class: 'es-mine-row', role: 'button', tabindex: 0, onclick: () => open('team', x.id) },
                    badge(T(x.id), true),
                    h('div', { class: 'es-mine-main' }, h('strong', { text: T(x.id).name }), h('span', { class: 'muted', text: nx ? `${when} vs ${T(nx.teams.find((t) => t !== x.id)).code}` : when })),
                    st.spoilerFree ? null : pips(x.form.map((f) => (f.won ? 'W' : 'L')).reverse())
                  );
                })
              )
            : h('p', { class: 'muted', text: 'Star a team on the Teams tab to follow it here.' })
        ),
        section('News', h('div', { class: 'es-news-mini' }, ...D.news.slice(0, 3).map(newsCard)))
      )
    );
  }

  function liveHero(m) {
    const sv = L.scoreView(m, now(), st.spoilerFree, st.revealed);
    const cur = m.maps[m.maps.length - 1];
    return h(
      'div',
      { class: 'es-hero', role: 'button', tabindex: 0, onclick: () => open('match', m.id) },
      h('div', { class: 'es-hero-top' }, h('span', { class: 'es-live', text: 'LIVE' }), h('span', { class: 'muted', text: `${eventName(m)} · Bo${m.bestOf}` }), watchLink(m, 'Watch live')),
      h(
        'div',
        { class: 'es-hero-mid' },
        h('div', { class: 'es-hero-team' }, badge(T(m.teams[0]), true), h('strong', { text: T(m.teams[0]).name })),
        sv.hidden
          ? h('div', { class: 'es-hero-score' }, reveal(m.id, 'Show score', 'es-reveal es-reveal-big'))
          : h('div', { class: 'es-hero-score' }, h('span', { class: 'es-hero-series', text: `${sv.wins[0]} : ${sv.wins[1]}` }), h('span', { class: 'es-hero-map', text: `Map ${m.maps.length} · ${cur.name} · ${cur.score[0]}–${cur.score[1]}` })),
        h('div', { class: 'es-hero-team' }, badge(T(m.teams[1]), true), h('strong', { text: T(m.teams[1]).name }))
      ),
      sv.hidden
        ? null
        : h(
            'div',
            { class: 'es-hero-maps' },
            ...m.plannedMaps.map((name, i) => {
              const mp = m.maps[i];
              return h('span', { class: 'es-mapchip' + (mp ? (mp.done ? ' done' : ' now') : '') }, h('span', { text: name }), mp ? h('b', { text: `${mp.score[0]}–${mp.score[1]}` }) : h('span', { class: 'muted', text: 'if needed' }));
            })
          )
    );
  }

  // ---------- Schedule / Standings / Brackets ----------
  function leaguePicker(withEvents) {
    const opts = [...LEAGUE_IDS.map((id) => [id, D.event.get(id).short]), ...(withEvents ? [['masters', 'Masters'], ['champions', 'Champions']] : [])];
    const cur = withEvents ? st.bracket : st.league;
    return h(
      'div',
      { class: 'es-chips', role: 'tablist' },
      ...opts.map(([id, label]) =>
        h('button', {
          class: 'chip es-chip' + (cur === id ? ' chip-pink' : ''),
          type: 'button',
          role: 'tab',
          'aria-selected': String(cur === id),
          'data-league': id,
          text: label,
          onclick: () => {
            if (withEvents) st.bracket = id;
            else st.league = id;
            draw();
          },
        })
      )
    );
  }

  function schedule() {
    let ms = D.matches.filter((m) => m.event === st.league);
    if (st.onlyMine) ms = ms.filter((m) => m.teams.some((t) => st.favs.has(t)));
    const days = L.byDay(ms, new Date().getTimezoneOffset()).reverse();
    const today = new Date(now()).toISOString().slice(0, 10);
    const mineBtn = h('label', { class: 'es-toggle' }, h('input', { type: 'checkbox', checked: st.onlyMine, onchange: (e) => { st.onlyMine = e.target.checked; draw(); } }), h('span', { text: 'Only my teams' }));
    return h(
      'div',
      { class: 'es-col' },
      h('div', { class: 'es-bar' }, leaguePicker(false), mineBtn),
      ...(days.length ? days.map((d) => section(d.day === today ? `Today · ${fmtDay(d.matches[0].start)}` : `${fmtDay(d.matches[0].start)} · ${d.matches[0].stage}`, h('div', { class: 'es-list' }, ...d.matches.map((m) => matchRow(m))))) : [h('p', { class: 'muted', text: 'No matches for your teams in this league.' })])
    );
  }

  function standingsPage() {
    const ev = D.event.get(st.league);
    const ms = D.matches.filter((m) => m.event === ev.id);
    const hidden = st.spoilerFree && !st.revealed.has('standings');
    const tables = Object.entries(ev.groups).map(([g, ids]) => {
      const rows = L.standings(ms, ids, now());
      return section(
        `Group ${g}`,
        h(
          'div',
          { class: 'es-table-wrap' + (hidden ? ' es-blur' : '') },
          h(
            'table',
            { class: 'es-table' },
            h('thead', null, h('tr', null, ...['#', 'Team', 'W–L', 'Maps', '±Maps', '±Rounds', 'Last 5'].map((x, i) => h('th', { class: i > 1 && i < 6 ? 'es-num' : '', text: x })))),
            h(
              'tbody',
              null,
              ...rows.map((r) =>
                h(
                  'tr',
                  { class: (r.pos <= 4 ? 'es-qual' : 'es-out') + (st.favs.has(r.team) ? ' es-tr-fav' : '') },
                  h('td', { class: 'es-pos', text: String(r.pos) }),
                  h('td', null, teamLink(r.team)),
                  h('td', { class: 'es-num', text: `${r.w}–${r.l}` }),
                  h('td', { class: 'es-num', text: `${r.mw}–${r.ml}` }),
                  h('td', { class: 'es-num ' + (r.md > 0 ? 'up' : r.md < 0 ? 'down' : ''), text: (r.md > 0 ? '+' : '') + r.md }),
                  h('td', { class: 'es-num ' + (r.rd > 0 ? 'up' : r.rd < 0 ? 'down' : ''), text: (r.rd > 0 ? '+' : '') + r.rd }),
                  h('td', null, pips(r.form))
                )
              )
            )
          ),
          hidden ? h('div', { class: 'es-blur-cover' }, h('strong', { text: 'Standings are hidden' }), reveal('standings', 'Show standings', 'btn')) : null
        )
      );
    });
    return h(
      'div',
      { class: 'es-col' },
      h('div', { class: 'es-bar' }, leaguePicker(false)),
      h('p', { class: 'muted es-note' }, h('span', { class: 'es-qual-key' }), 'Top four in each group go to the playoffs. Ties: map difference, then rounds, then head-to-head.'),
      h('div', { class: 'es-groups' }, ...tables)
    );
  }

  function bracketMatch(m) {
    if (!m) return h('div', { class: 'es-bm es-bm-tbd' }, h('span', { text: 'TBD' }), h('span', { text: 'TBD' }));
    const sv = L.scoreView(m, now(), st.spoilerFree, st.revealed);
    const line = (i) => {
      const t = T(m.teams[i]);
      return h(
        'div',
        { class: 'es-bm-line' + (sv.winner === i ? ' es-bm-won' : '') + (sv.winner === 1 - i ? ' es-bm-lost' : '') + (st.favs.has(t.id) ? ' es-fav' : '') },
        badge(t),
        h('span', { class: 'es-bm-name', text: t.name }),
        h('b', { class: 'es-bm-s', text: sv.wins ? String(sv.wins[i]) : sv.hidden ? '–' : '' })
      );
    };
    return h('div', { class: 'es-bm', role: 'button', tabindex: 0, onclick: () => open('match', m.id) }, line(0), line(1), h('span', { class: 'es-bm-meta muted', text: `${fmtDay(m.start)} · Bo${m.bestOf}` }));
  }

  function bracketsPage() {
    const ev = D.event.get(st.bracket);
    let body;
    if (ev.kind === 'masters') {
      const col = (r) => h('div', { class: 'es-bcol' }, h('span', { class: 'es-bround', text: r.round }), h('div', { class: 'es-bslots' }, ...r.matchIds.map((id) => bracketMatch(D.match.get(id)))));
      const gf = D.match.get(ev.bracket.find((r) => r.side === 'final').matchIds[0]);
      const champ = L.winner(gf);
      const showChamp = champ != null && !(st.spoilerFree && !st.revealed.has(gf.id));
      body = h(
        'div',
        { class: 'es-bracket' },
        showChamp ? h('div', { class: 'es-champ' }, badge(T(gf.teams[champ]), true), h('div', { class: 'es-champ-main' }, h('span', { class: 'muted', text: 'Masters champion' }), h('strong', { text: T(gf.teams[champ]).name }))) : null,
        h('div', { class: 'es-bside' }, h('h4', { text: 'Upper bracket and grand final' }), h('div', { class: 'es-brow' }, ...ev.bracket.filter((r) => r.side !== 'lower').map(col))),
        h('div', { class: 'es-bside' }, h('h4', { text: 'Lower bracket' }), h('div', { class: 'es-brow' }, ...ev.bracket.filter((r) => r.side === 'lower').map(col)))
      );
    } else if (ev.kind === 'champions') {
      body = h(
        'div',
        { class: 'es-col' },
        h('p', { class: 'muted es-note', text: `Group stage starts ${fmtDay(ev.start)} (${L.countdown(ev.start, now())}). Double-elimination groups of four; two from each go to the playoffs.` }),
        h(
          'div',
          { class: 'es-cgroups' },
          ...Object.entries(ev.groups).map(([g, ids]) => section(`Group ${g}`, h('div', { class: 'es-col' }, h('div', { class: 'es-cteams' }, ...ids.map((id) => teamLink(id))), ...D.matches.filter((m) => m.event === 'champions' && m.group === g).map(bracketMatch))))
        )
      );
    } else {
      const ms = D.matches.filter((m) => m.event === ev.id);
      const seeds = Object.values(ev.groups).map((ids) => L.standings(ms, ids, now()));
      const groupDone = ms.every((m) => L.matchState(m, now()) === 'done');
      const names = Object.keys(ev.groups);
      body = h(
        'div',
        { class: 'es-col' },
        h('p', { class: 'muted es-note', text: groupDone ? 'Seeds are final.' : 'The group stage is still being played: the seeds below are where teams stand right now.' }),
        h(
          'div',
          { class: 'es-brow' },
          ...ev.playoffs.map((r, ri) =>
            h(
              'div',
              { class: 'es-bcol' },
              h('span', { class: 'es-bround', text: r.round }),
              h('span', { class: 'muted es-bdate', text: fmtDay(r.start) }),
              h(
                'div',
                { class: 'es-bslots' },
                ...Array.from({ length: r.n }, (_, i) => {
                  if (ri) return h('div', { class: 'es-bm es-bm-tbd' }, h('span', { text: 'TBD' }), h('span', { text: 'TBD' }));
                  const g = i % 2, k = Math.floor(i / 2);
                  return h('div', { class: 'es-bm es-bm-seed' }, seedLine(seeds[g][k], `${names[g]} #${k + 1}`), seedLine(seeds[1 - g][3 - k], `${names[1 - g]} #${4 - k}`));
                })
              )
            )
          )
        )
      );
    }
    return h('div', { class: 'es-col' }, h('div', { class: 'es-bar' }, leaguePicker(true)), body);
  }
  function seedLine(row, label) {
    if (!row || (st.spoilerFree && !st.revealed.has('standings'))) return h('div', { class: 'es-bm-line' }, h('span', { class: 'es-bm-name muted', text: label }));
    return h('div', { class: 'es-bm-line' + (st.favs.has(row.team) ? ' es-fav' : '') }, badge(T(row.team)), h('span', { class: 'es-bm-name', text: T(row.team).name }), h('span', { class: 'muted es-bm-seedlab', text: label }));
  }

  // ---------- Teams, team page, player page ----------
  function teamsPage() {
    return h(
      'div',
      { class: 'es-col' },
      h('p', { class: 'muted es-note', text: 'Star your teams: their matches come first and are highlighted everywhere.' }),
      ...['Americas', 'EMEA', 'Pacific', 'China'].map((rg) =>
        section(
          rg,
          h(
            'div',
            { class: 'es-tgrid' },
            ...D.teams
              .filter((t) => t.region === rg)
              .map((t) => {
                const form = L.teamForm(D.matches, t.id, now(), 5).map((f) => (f.won ? 'W' : 'L')).reverse();
                return h('div', { class: 'es-tcard' + (st.favs.has(t.id) ? ' es-tcard-fav' : ''), role: 'button', tabindex: 0, onclick: () => open('team', t.id) }, badge(t, true), h('div', { class: 'es-tcard-main' }, h('strong', { text: t.name }), st.spoilerFree ? h('span', { class: 'muted', text: t.code }) : pips(form)), starButton(t.id));
              })
          )
        )
      )
    );
  }

  function teamPage(id) {
    const t = T(id);
    const roster = D.players.filter((p) => p.team === id);
    const played = D.matches.filter((m) => m.teams.includes(id));
    const done = played.filter((m) => L.matchState(m, now()) === 'done').sort((a, b) => b.start - a.start);
    const next = played.filter((m) => L.matchState(m, now()) !== 'done').sort((a, b) => a.start - b.start);
    const rows = done.flatMap((m) => m.maps.filter((x) => x.done).flatMap((x) => x.players[m.teams.indexOf(id)]));
    const tot = new Map(L.playerTotals(rows).map((x) => [x.player, x]));
    const maps = {};
    for (const m of done) {
      const i = m.teams.indexOf(id);
      for (const mp of m.maps) {
        if (!mp.done) continue;
        maps[mp.name] = maps[mp.name] || { w: 0, n: 0 };
        maps[mp.name].n++;
        if (mp.score[i] > mp.score[1 - i]) maps[mp.name].w++;
      }
    }
    const form = L.teamForm(D.matches, id, now(), 10);
    const wins = form.filter((f) => f.won).length;
    const hide = st.spoilerFree && !st.revealed.has('team-' + id);
    const league = D.event.get(t.region.toLowerCase() + '-s2');
    return h(
      'div',
      { class: 'es-col' },
      h('div', { class: 'es-phead' }, badge(t, true), h('div', { class: 'es-phead-main' }, h('h3', { text: t.name }), h('span', { class: 'muted', text: `${t.region}${league ? ' · ' + league.name : ''}` })), starButton(id), next[0] ? watchLink(next[0], 'Watch') : null),
      hide
        ? h('div', { class: 'es-spoilnote' }, h('span', { text: 'Results and stats are hidden (spoiler-free).' }), reveal('team-' + id, 'Show for this team', 'btn btn-quiet'))
        : h('div', { class: 'es-kpis' }, kpi('Last 10', `${wins}–${form.length - wins}`), kpi('Maps played', String(Object.values(maps).reduce((s, x) => s + x.n, 0))), kpi('Best map', bestMap(maps)), kpi('Form', null, pips(form.slice(0, 5).map((f) => (f.won ? 'W' : 'L')).reverse()))),
      section(
        'Roster',
        h(
          'div',
          { class: 'es-roster' },
          ...roster.map((p) => {
            const x = tot.get(p.id);
            return h(
              'div',
              { class: 'es-pcard', role: 'button', tabindex: 0, onclick: () => open('player', p.id) },
              h('div', { class: 'es-avatar', text: p.handle.slice(0, 2).toUpperCase() }),
              h('strong', { text: p.handle }),
              h('span', { class: 'muted', text: `${p.role} · ${p.country}` }),
              h('span', { class: 'es-agents', text: p.agents.join(' · ') }),
              x && !hide ? h('span', { class: 'es-rating', text: `Rating ${x.rating.toFixed(2)}` }) : null
            );
          })
        )
      ),
      h(
        'div',
        { class: 'es-two' },
        section('Upcoming', next.length ? h('div', { class: 'es-list' }, ...next.slice(0, 4).map((m) => matchRow(m, { day: true }))) : h('p', { class: 'muted', text: 'Nothing scheduled.' })),
        section(
          'Map record',
          hide
            ? h('p', { class: 'muted', text: 'Hidden.' })
            : h(
                'div',
                { class: 'es-maprec' },
                ...Object.entries(maps)
                  .sort((a, b) => b[1].n - a[1].n)
                  .map(([name, r]) => {
                    const bar = h('span', { class: 'es-mapbar-fill' });
                    bar.style.width = pct(r.w / r.n);
                    return h('div', { class: 'es-maprow' }, h('span', { text: name }), h('span', { class: 'es-mapbar' }, bar), h('span', { class: 'es-num', text: `${r.w}–${r.n - r.w}` }));
                  })
              )
        )
      ),
      hide ? null : section('Recent results', h('div', { class: 'es-list' }, ...done.slice(0, 6).map((m) => matchRow(m, { day: true }))))
    );
  }
  function bestMap(maps) {
    const e = Object.entries(maps)
      .filter(([, r]) => r.n >= 2)
      .sort((a, b) => b[1].w / b[1].n - a[1].w / a[1].n)[0];
    return e ? `${e[0]} ${pct(e[1].w / e[1].n)}` : '–';
  }

  function playerPage(id) {
    const p = D.player.get(id);
    const ms = D.matches.filter((m) => m.teams.includes(p.team) && m.maps.some((x) => x.done)).sort((a, b) => b.start - a.start);
    const rows = [];
    const recent = [];
    for (const m of ms) {
      const side = m.teams.indexOf(p.team);
      for (const mp of m.maps) {
        if (!mp.done) continue;
        const r = mp.players[side].find((x) => x.player === id);
        if (!r) continue;
        rows.push(r);
        recent.push({ m, mp, r, side });
      }
    }
    const x = L.playerTotals(rows)[0];
    const hide = st.spoilerFree && !st.revealed.has('player-' + id);
    const s = p.settings || {};
    const copyBtn = h('button', {
      class: 'btn btn-quiet',
      type: 'button',
      text: 'Copy',
      onclick: async (e) => {
        try {
          await navigator.clipboard.writeText(s.crosshair);
          e.target.textContent = 'Copied';
        } catch {
          e.target.textContent = 'Press Ctrl+C';
        }
      },
    });
    const agentList = hide || !x ? p.agents.map((a) => [a, null]) : Object.entries(x.agents).sort((a, b) => b[1] - a[1]);
    return h(
      'div',
      { class: 'es-col' },
      h('div', { class: 'es-phead' }, h('div', { class: 'es-avatar es-avatar-big', text: p.handle.slice(0, 2).toUpperCase() }), h('div', { class: 'es-phead-main' }, h('h3', { text: p.handle }), h('span', { class: 'muted', text: `${p.role} · ${p.country}` })), teamLink(p.team)),
      hide || !x
        ? h('div', { class: 'es-spoilnote' }, h('span', { text: x ? 'Stats are hidden (spoiler-free).' : 'No maps played yet.' }), x ? reveal('player-' + id, 'Show stats', 'btn btn-quiet') : null)
        : h('div', { class: 'es-kpis' }, kpi('Rating', x.rating.toFixed(2)), kpi('ACS', x.acs.toFixed(0)), kpi('K/D', x.kd.toFixed(2)), kpi('ADR', x.adr.toFixed(0)), kpi('KAST', pct(x.kast)), kpi('HS%', pct(x.hs)), kpi('FK–FD', `${x.fk}–${x.fd}`), kpi('Maps', String(x.maps))),
      h(
        'div',
        { class: 'es-two' },
        section('Agents', h('div', { class: 'es-agentlist' }, ...agentList.map(([a, n]) => h('div', { class: 'es-agentrow' }, h('span', { class: 'es-agent-ico', text: a.slice(0, 1) }), h('span', { text: a }), n ? h('span', { class: 'muted', text: `${n} map${n === 1 ? '' : 's'}` }) : null)))),
        section('Settings', h('div', { class: 'es-settings' }, kpi('DPI', String(s.dpi)), kpi('Sensitivity', String(s.sens)), kpi('eDPI', String(Math.round(s.dpi * s.sens))), h('div', { class: 'es-xhair' }, h('span', { class: 'muted', text: 'Crosshair' }), h('code', { text: s.crosshair }), copyBtn)))
      ),
      section(
        'Recent maps',
        hide
          ? h('p', { class: 'muted', text: 'Hidden.' })
          : h(
              'table',
              { class: 'es-table' },
              h('thead', null, h('tr', null, ...['Date', 'Opponent', 'Map', 'Result', 'Agent', 'K / D / A', 'ACS', 'ADR'].map((c, i) => h('th', { class: i > 4 ? 'es-num' : '', text: c })))),
              h(
                'tbody',
                null,
                ...recent.slice(0, 10).map(({ m, mp, r, side }) =>
                  h(
                    'tr',
                    { class: 'es-click', onclick: () => open('match', m.id) },
                    h('td', { text: fmtDay(m.start) }),
                    h('td', null, teamLink(m.teams[1 - side], { short: true })),
                    h('td', { text: mp.name }),
                    h('td', { class: mp.score[side] > mp.score[1 - side] ? 'up' : 'down', text: `${mp.score[side] > mp.score[1 - side] ? 'W' : 'L'} ${mp.score[side]}–${mp.score[1 - side]}` }),
                    h('td', { text: r.agent }),
                    h('td', { class: 'es-num', text: `${r.k} / ${r.d} / ${r.a}` }),
                    h('td', { class: 'es-num', text: String(r.acs) }),
                    h('td', { class: 'es-num', text: String(r.adr) })
                  )
                )
              )
            )
      )
    );
  }

  // ---------- match page ----------
  function matchPage(id) {
    const m = D.match.get(id);
    const state = L.matchState(m, now());
    const sv = L.scoreView(m, now(), st.spoilerFree, st.revealed);
    const head = h(
      'div',
      { class: 'es-mhead' },
      h('div', { class: 'es-mhead-ev muted', text: `${eventName(m)} · Bo${m.bestOf} · ${fmtDay(m.start)} ${fmtTime(m.start)}` }),
      h(
        'div',
        { class: 'es-mhead-mid' },
        h('div', { class: 'es-hero-team' }, badge(T(m.teams[0]), true), teamLink(m.teams[0], { nobadge: true })),
        h('div', { class: 'es-mhead-score' }, scoreCell(m, true), state === 'upcoming' ? null : h('span', { class: 'muted', text: state === 'live' ? 'In progress' : 'Final' })),
        h('div', { class: 'es-hero-team' }, badge(T(m.teams[1]), true), teamLink(m.teams[1], { nobadge: true }))
      ),
      h('div', { class: 'es-mhead-act' }, watchLink(m, state === 'live' ? 'Watch live' : state === 'upcoming' ? 'Watch when it starts' : 'Watch the VOD'))
    );
    const vetoShown = state !== 'upcoming' || m.start - now() < 30 * 60000;
    const veto = vetoShown
      ? h('div', { class: 'es-veto' }, ...m.veto.map((v) => h('span', { class: 'es-veto-step es-veto-' + v.action }, h('b', { text: v.team == null ? 'Decider' : T(m.teams[v.team]).code }), h('span', { text: `${v.action === 'decider' ? '' : v.action + ' '}${v.map}` }))))
      : h('p', { class: 'muted', text: 'The map veto appears about 30 minutes before the start.' });
    if (state === 'upcoming') {
      const h2h = D.matches.filter((x) => x.id !== m.id && L.matchState(x, now()) === 'done' && x.teams.includes(m.teams[0]) && x.teams.includes(m.teams[1]));
      return h(
        'div',
        { class: 'es-col' },
        head,
        section('Map veto', veto),
        section('Pick’em', pickBox(m)),
        h('div', { class: 'es-two' }, ...[0, 1].map((i) => section(`${T(m.teams[i]).name}: last 5`, st.spoilerFree ? h('p', { class: 'muted', text: 'Hidden (spoiler-free).' }) : h('div', { class: 'es-list' }, ...L.teamForm(D.matches, m.teams[i], now(), 5).map((f) => matchRow(D.match.get(f.id), { day: true })))))),
        section('Head to head', h2h.length ? h('div', { class: 'es-list' }, ...h2h.map((x) => matchRow(x, { day: true }))) : h('p', { class: 'muted', text: 'They haven’t met this season.' }))
      );
    }
    if (sv.hidden) return h('div', { class: 'es-col' }, head, section('Map veto', veto), h('div', { class: 'es-spoilnote' }, h('span', { text: 'Map scores and scoreboards are hidden (spoiler-free).' }), reveal(m.id, 'Show the result', 'btn')));
    const tabs = [...m.maps.map((mp, i) => [i, `${mp.name} ${mp.score[0]}–${mp.score[1]}${mp.done ? '' : ' · live'}`]), ['all', 'All maps']];
    if (!tabs.some(([k]) => k === st.mapTab)) st.mapTab = 0;
    const cur = st.mapTab;
    const rowsFor = (side) =>
      cur === 'all'
        ? L.playerTotals(m.maps.filter((x) => x.players).flatMap((x) => x.players[side]))
        : m.maps[cur].players[side].map((r) => {
            const kd = r.k / Math.max(1, r.d);
            return { ...r, kd, rating: L.rating({ ...r, kd }) };
          });
    const board = (side) =>
      h(
        'table',
        { class: 'es-table es-board' },
        h('thead', null, h('tr', null, h('th', { class: 'es-board-team' }, teamLink(m.teams[side])), ...['Rating', 'ACS', 'K', 'D', 'A', '±', 'KAST', 'ADR', 'HS%', 'FK', 'FD'].map((c) => h('th', { class: 'es-num', text: c })))),
        h(
          'tbody',
          null,
          ...rowsFor(side)
            .sort((a, b) => b.acs - a.acs)
            .map((r) => {
              const p = D.player.get(r.player);
              const agent = r.agent || Object.keys(r.agents || {})[0] || '';
              const pm = r.k - r.d;
              return h(
                'tr',
                { class: 'es-click', onclick: () => open('player', r.player) },
                h('td', null, h('span', { class: 'es-agent-ico', title: agent, text: agent.slice(0, 1) }), h('span', { class: 'es-pname', text: p.handle }), h('span', { class: 'muted es-pagent', text: agent })),
                h('td', { class: 'es-num', text: r.rating.toFixed(2) }),
                h('td', { class: 'es-num', text: String(Math.round(r.acs)) }),
                h('td', { class: 'es-num', text: String(r.k) }),
                h('td', { class: 'es-num', text: String(r.d) }),
                h('td', { class: 'es-num', text: String(r.a) }),
                h('td', { class: 'es-num ' + (pm > 0 ? 'up' : pm < 0 ? 'down' : ''), text: (pm > 0 ? '+' : '') + pm }),
                h('td', { class: 'es-num', text: pct(r.kast) }),
                h('td', { class: 'es-num', text: String(Math.round(r.adr)) }),
                h('td', { class: 'es-num', text: pct(r.hs) }),
                h('td', { class: 'es-num', text: String(r.fk) }),
                h('td', { class: 'es-num', text: String(r.fd) })
              );
            })
        )
      );
    const mp = cur === 'all' ? null : m.maps[cur];
    return h(
      'div',
      { class: 'es-col' },
      head,
      section('Map veto', veto),
      h('div', { class: 'es-maptabs', role: 'tablist' }, ...tabs.map(([k, label]) => h('button', { class: 'es-maptab' + (k === cur ? ' on' : ''), type: 'button', role: 'tab', 'aria-selected': String(k === cur), text: label, onclick: () => { st.mapTab = k; draw(); } }))),
      h('div', { class: 'es-mapinfo muted', text: mp ? `${mp.name} · ${mp.pick === 'decider' ? 'decider' : `${T(m.teams[mp.pick]).name}’s pick`} · ${mp.done ? 'final' : 'in progress'}` : 'Averages across every map played' }),
      board(0),
      board(1)
    );
  }

  // ---------- pick'em ----------
  function pickBox(m) {
    const mine = st.picks[m.id];
    const can = L.canPick(m, now());
    return h(
      'div',
      { class: 'es-pick' },
      ...[0, 1].map((i) =>
        h(
          'button',
          {
            class: 'es-pick-btn' + (mine === m.teams[i] ? ' on' : ''),
            type: 'button',
            disabled: !can,
            'aria-pressed': String(mine === m.teams[i]),
            onclick: (e) => {
              e.stopPropagation();
              if (st.picks[m.id] === m.teams[i]) delete st.picks[m.id];
              else st.picks[m.id] = m.teams[i];
              save();
              draw();
            },
          },
          badge(T(m.teams[i])),
          h('span', { text: T(m.teams[i]).name }),
          mine === m.teams[i] ? h('span', { class: 'es-pick-tick', text: '✓' }) : null
        )
      ),
      h('span', { class: 'muted es-pick-cd', 'data-cd': m.start, text: can ? `Locks ${L.countdown(m.start, now())}` : 'Locked' })
    );
  }

  function pickemPage() {
    const sc = L.pickemScore(D.matches, st.picks, now());
    const upcoming = D.matches.filter((m) => L.canPick(m, now())).sort((a, b) => a.start - b.start).slice(0, 10);
    const waiting = upcoming.filter((m) => st.picks[m.id]).length;
    return h(
      'div',
      { class: 'es-col' },
      h('div', { class: 'es-kpis' }, kpi('Points', String(sc.points)), kpi('Right', `${sc.correct} of ${sc.correct + sc.wrong}`), kpi('Accuracy', pct(sc.accuracy)), kpi('Streak', `${sc.streak} (best ${sc.best})`), kpi('Picked, to play', String(waiting))),
      h('p', { class: 'muted es-note', text: '10 points per right pick, +2 for every right pick after three in a row. Picks lock when the match starts and stay on this PC.' }),
      section(
        'Make your picks',
        h(
          'div',
          { class: 'es-picks' },
          ...upcoming.map((m) => h('div', { class: 'es-pickrow' }, h('div', { class: 'es-pickrow-head' }, h('span', { class: 'muted', text: `${fmtDay(m.start)} ${fmtTime(m.start)} · ${eventName(m)}` }), h('button', { class: 'linklike', type: 'button', text: 'Match page', onclick: () => open('match', m.id) })), pickBox(m)))
        )
      ),
      section(
        'Your record',
        sc.history.length
          ? h(
              'div',
              { class: 'es-list' },
              ...sc.history
                .slice()
                .reverse()
                .map((x) => {
                  const m = D.match.get(x.id);
                  const hidden = st.spoilerFree && !st.revealed.has(m.id);
                  return h(
                    'div',
                    { class: 'es-hist' + (hidden ? '' : x.right ? ' es-hist-right' : ' es-hist-wrong'), role: 'button', tabindex: 0, onclick: () => open('match', m.id) },
                    h('span', { class: 'es-hist-mark', text: hidden ? '?' : x.right ? '✓' : '✗' }),
                    h('span', { text: `You picked ${T(x.pick).name}` }),
                    h('span', { class: 'muted', text: `${T(m.teams[0]).code} vs ${T(m.teams[1]).code} · ${fmtDay(m.start)}` }),
                    h('span', { class: 'es-hist-pts', text: hidden ? 'hidden' : x.right ? '+10' : '0' })
                  );
                })
            )
          : h('p', { class: 'muted', text: 'No finished matches with a pick yet.' })
      )
    );
  }

  // ---------- news ----------
  function newsCard(n) {
    return h('article', { class: 'es-news' }, h('div', { class: 'es-news-top' }, h('span', { class: 'chip', text: n.tag }), h('span', { class: 'muted', text: ago(n.at) })), h('h4', { text: n.title }), h('p', { class: 'muted', text: n.blurb }));
  }
  function newsPage() {
    return h('div', { class: 'es-col' }, h('div', { class: 'es-newsgrid' }, ...D.news.map(newsCard)), h('p', { class: 'muted es-note' }, 'More coverage on ', h('a', { href: 'https://valorantesports.com', target: '_blank', rel: 'noopener noreferrer', text: 'valorantesports.com' }), '.'));
  }

  // ---------- navigation and drawing ----------
  function open(type, id) {
    st.back.push(st.detail);
    st.detail = { type, id };
    if (type === 'match') st.mapTab = 0;
    draw();
    if (root && root.parentElement) root.parentElement.scrollTop = 0;
  }
  function goBack() {
    st.detail = st.back.pop() || null;
    draw();
  }

  function draw() {
    if (!root) return;
    if (!data()) {
      root.replaceChildren(h('div', { class: 'empty' }, h('h3', { text: 'No esports data' }), h('p', { class: 'muted', text: 'The schedule could not be loaded.' })));
      return;
    }
    const spoiler = h(
      'label',
      { class: 'es-toggle es-spoiler', title: 'Hide scores, standings and stats until you choose to see them' },
      h('input', {
        type: 'checkbox',
        checked: st.spoilerFree,
        onchange: (e) => {
          st.spoilerFree = e.target.checked;
          st.revealed.clear();
          save();
          draw();
        },
      }),
      h('span', { text: 'Spoiler-free' })
    );
    const tabs = h(
      'div',
      { class: 'es-tabs', role: 'tablist', 'aria-label': 'Esports sections' },
      ...TABS.map(([k, label]) =>
        h('button', {
          class: 'es-tab' + (!st.detail && st.tab === k ? ' on' : ''),
          type: 'button',
          role: 'tab',
          'aria-selected': String(!st.detail && st.tab === k),
          'data-tab': k,
          text: label,
          onclick: () => {
            st.tab = k;
            st.detail = null;
            st.back = [];
            draw();
          },
        })
      )
    );
    const head = h('div', { class: 'section-head es-head' }, h('h2', { text: 'Esports' }), spoiler, h('a', { class: 'btn es-watch', href: WATCH.twitch, target: '_blank', rel: 'noopener noreferrer', text: 'Watch VCT' }));
    let body;
    if (st.detail) {
      const page = st.detail.type === 'match' ? matchPage(st.detail.id) : st.detail.type === 'team' ? teamPage(st.detail.id) : playerPage(st.detail.id);
      body = h('div', { class: 'es-col' }, h('button', { class: 'btn btn-quiet es-back', type: 'button', text: '← Back', onclick: goBack }), page);
    } else {
      body = { home, schedule, standings: standingsPage, brackets: bracketsPage, teams: teamsPage, pickem: pickemPage, news: newsPage }[st.tab]();
    }
    root.replaceChildren(...[head, tabs, st.spoilerFree ? h('div', { class: 'es-spoilbar', text: 'Spoiler-free is on: scores, standings and stats stay hidden until you press Show.' }) : null, body].filter(Boolean));
    tickLater();
  }

  // Countdown text only; nothing else redraws on a timer.
  function tickLater() {
    clearTimeout(timer);
    timer = null;
    if (frozen() || !root) return;
    const every = L.tickEvery(D.matches, now());
    if (!every) return;
    timer = setTimeout(function tick() {
      if (!root || !root.isConnected) return; // page closed: stop
      for (const el of root.querySelectorAll('[data-cd]')) {
        const t = Number(el.dataset.cd);
        el.textContent = el.classList.contains('es-pick-cd') ? `Locks ${L.countdown(t, now())}` : L.countdown(t, now());
      }
      timer = setTimeout(tick, every);
    }, every);
  }

  function view() {
    if (!UI() || !L) return null;
    if (!root) root = h('section', { class: 'es-root' });
    draw();
    return root;
  }

  window.ScoutEsports = {
    view,
    setData(m) {
      setModel(m, false);
      draw();
    },
    /** For the vault screenshots: set any of tab, detail ({ type, id }), league, bracket, mapTab, spoilerFree, onlyMine. */
    show(o) {
      Object.assign(st, o || {});
      if (o && 'spoilerFree' in o) st.revealed.clear();
      if (o && 'detail' in o) st.back = [];
      draw();
    },
    data: () => data(),
  };
})();
