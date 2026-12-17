'use strict';
// Entry on your phone: a read-only view of Entry on your PC, over your home network.
// Everything comes from the PC (this page never talks to Riot); the PC has already removed
// account IDs, and hidden players arrive under their agent name, as the PC shows them.
(function () {
  const I = window.ScoutI18n;
  const T = (key, vars, en) => (I ? I.t(key, vars, en) : en.replace(/\{(\w+)\}/g, (m, k) => (vars && vars[k] != null ? vars[k] : m)));
  const $main = document.getElementById('main');
  const $tabs = document.getElementById('tabs');
  const $title = document.getElementById('title');
  const $status = document.getElementById('status');
  const $back = document.getElementById('back');
  const NS = 'http://www.w3.org/2000/svg';

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'text') el.textContent = v;
      else if (k === 'class') el.className = v;
      else if (k === 'style') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    add(el, kids);
    return el;
  }
  function add(el, kids) {
    for (const k of kids) {
      if (k == null || k === false) continue;
      if (Array.isArray(k)) add(el, k);
      else el.append(k instanceof Node ? k : document.createTextNode(String(k)));
    }
  }
  function icon(paths, cls) {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    if (cls) s.setAttribute('class', cls);
    for (const d of paths) {
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', d);
      s.append(p);
    }
    return s;
  }
  const ICON = {
    chev: ['m9 5 7 7-7 7'],
    radar: ['M12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0', 'M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8'],
    pause: ['M9 5v14M15 5v14'],
    plug: ['M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4'],
    tag: ['M3 12V4h8l10 10-8 8z', 'M7.5 7.5h.01'],
    people: ['M9 8m-3.5 0a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0', 'M2.5 20a6.5 6.5 0 0 1 13 0'],
    flask: ['M8 4h8M9 4v5l-4 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-4-9V4'],
    list: ['M4 6h16M4 12h16M4 18h10'],
  };

  // ---------- Formatting ----------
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
    if (!t || t < 3) return { name: T('ph.unranked', null, 'Unranked'), short: '–', color: '#9a93a3' };
    if (t >= 27) return { name: 'Radiant', short: 'R', color: '#e0b032' };
    const d = DIVISIONS[Math.min(DIVISIONS.length - 1, Math.floor((t - 3) / 3))];
    const n = ((t - 3) % 3) + 1;
    return { name: `${d[0]} ${n}`, short: d[0][0] + n, color: d[1] };
  }
  const loc = () => (I ? I.lang() : 'en');
  const num = (n, d = 0) => (n == null || !Number.isFinite(Number(n)) ? '–' : Number(n).toLocaleString(loc(), { maximumFractionDigits: d, minimumFractionDigits: d }));
  const pct = (n) => (n == null ? '–' : Math.round(n * 100) + '%');
  const signed = (n) => (n == null ? '–' : (n > 0 ? '+' : n < 0 ? '−' : '±') + Math.abs(n));
  function ago(at) {
    if (!at) return '';
    const s = Math.max(0, (Date.now() - at) / 1000);
    if (s < 60) return T('ph.justNow', null, 'just now');
    if (s < 3600) return T('ph.minAgo', { n: Math.round(s / 60) }, '{n} min ago');
    if (s < 86400) return T('ph.hAgo', { n: Math.round(s / 3600) }, '{n} h ago');
    return T('ph.dAgo', { n: Math.round(s / 86400) }, '{n} d ago');
  }
  function left(at) {
    const s = Math.max(0, Math.round((at - Date.now()) / 1000));
    const d = Math.floor(s / 86400);
    const hh = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    return d ? `${d}d ${hh}h` : hh ? `${hh}h ${m}m` : `${m}m`;
  }
  const initials = (s) => String(s || '?').replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || '?';
  function avatar(agent) {
    const name = agent && typeof agent === 'object' ? agent.name : agent;
    const src = agent && typeof agent === 'object' && typeof agent.icon === 'string' && agent.icon.startsWith('/img/') ? agent.icon : null;
    return h('span', { class: 'avatar', 'aria-hidden': 'true' }, src ? h('img', { src, alt: '', loading: 'lazy' }) : initials(name));
  }
  function emblem(t, sm) {
    const ti = tierInfo(t);
    return h('span', { class: 'emblem' + (sm ? ' sm' : ''), style: { background: ti.color }, 'aria-hidden': 'true', text: ti.short });
  }
  const rankDot = (t) => h('span', { class: 'rank-dot', style: { '--c': tierInfo(t).color }, text: tierInfo(t).name });
  function playerName(p) {
    if (p.hidden) return h('span', { class: 'pname hidden', title: T('ph.hiddenWhy', null, 'This player hides their name, so it stays hidden here too') }, p.name || T('ph.hidden', null, 'Hidden player'));
    return h('span', { class: 'pname' }, p.name || '?', p.tag ? h('span', { class: 'tag', text: ' #' + p.tag }) : null);
  }
  function empty(iconName, title, body) {
    return h('div', { class: 'empty' }, h('div', { class: 'empty-mark' }, icon(ICON[iconName] || ICON.radar)), h('h2', { text: title }), body ? h('p', { text: body }) : null);
  }
  function errorView(r) {
    if (r && r.code === 'GAME_MODE') return empty('pause', T('ph.pausedTitle', null, 'Paused while you play'), T('ph.paused', null, 'Entry on your PC is in Game mode. This loads after the match.'));
    if (r && r.code === 'TAB_OFF') return empty('list', T('ph.tabOffTitle', null, 'Turned off'), T('ph.tabOff', null, 'This tab is turned off in Entry on your PC.'));
    if (r && r.code === 'OFFLINE') return empty('plug', T('ph.offlineTitle', null, 'Can’t reach your PC'), T('ph.offline', null, 'Check that your phone is on the same Wi-Fi and Entry is open on your PC.'));
    return empty('plug', T('ph.errorTitle', null, 'Couldn’t load this'), T('ph.error', null, 'Entry on your PC didn’t answer. Try again in a moment.'));
  }
  const pausedNote = (r) => (r && r.paused ? h('p', { class: 'note', text: T('ph.pausedCopy', null, 'Game mode: showing the last copy from before the match.') }) : null);

  // ---------- Talking to the PC ----------
  async function get(path) {
    let r;
    try {
      r = await fetch(path, { credentials: 'same-origin', cache: 'no-store' });
    } catch {
      return { ok: false, code: 'OFFLINE' };
    }
    if (r.status === 401) {
      showPair();
      return { ok: false, code: 'NOT_PAIRED' };
    }
    try {
      return await r.json();
    } catch {
      return { ok: false, code: 'ERROR' };
    }
  }

  // ---------- Pages ----------
  let tab = 'live';
  let detail = null; // { key } while a scoreboard is open
  let timer = null;
  let gen = 0;
  const TITLES = {
    live: () => T('ph.titleLive', null, 'Live match'),
    rank: () => T('ph.titleRank', null, 'Rank'),
    matches: () => T('ph.titleMatches', null, 'Matches'),
    store: () => T('ph.titleStore', null, 'Store'),
    dodges: () => T('ph.titleDodges', null, 'Dodge log'),
    friends: () => T('ph.titleFriends', null, 'Friends online'),
  };

  function setStatus(s) {
    const map = {
      connected: ['ok', T('ph.connected', null, 'Connected')],
      'client-only': ['warn', T('ph.clientOnly', null, 'Riot Client only')],
      waiting: ['warn', T('ph.waiting', null, 'Waiting for VALORANT')],
    };
    const m = map[s] || (s ? ['', T('ph.gameOff', null, 'VALORANT not running')] : null);
    $status.className = 'bar-status' + (m && m[0] ? ' ' + m[0] : '');
    $status.textContent = m ? m[1] : '';
  }

  function heroCard(acc, session) {
    if (!acc) return null;
    const r = acc.rank || {};
    const ti = tierInfo(r.tier);
    return h(
      'section',
      { class: 'card hero' },
      emblem(r.tier),
      h(
        'div',
        { class: 'hero-text' },
        h('span', { class: 'hero-name' }, acc.name || '', acc.tag ? h('span', { class: 'tag', text: ' #' + acc.tag }) : null),
        h('span', { class: 'hero-rank', style: { color: ti.color } }, ti.name, r.tier >= 3 ? h('span', { class: 'muted', text: ` · ${num(r.rr)} RR` }) : null),
        r.tier >= 3 && r.tier < 24 ? h('div', { class: 'rrbar' }, h('i', { style: { width: Math.max(2, Math.min(100, r.rr || 0)) + '%' } })) : null
      ),
      session ? h('span', { class: 'chip ' + (session.wins > session.losses ? 'good' : session.losses > session.wins ? 'bad' : '') }, `${session.wins}–${session.losses}`) : null
    );
  }

  const PHASE = {
    pregame: () => T('ph.agentSelect', null, 'Agent select'),
    ingame: () => T('ph.inMatch', null, 'In match'),
    menus: () => T('ph.inMenus', null, 'In menus'),
  };

  function liveRow(p) {
    const st = p.stats || {};
    const ready = st.status === 'ready';
    const r = p.rank || {};
    return h(
      'div',
      { class: 'prow' + (p.isSelf ? ' self' : '') },
      avatar(p.agent),
      h(
        'div',
        { class: 'pmain' },
        playerName(p),
        h(
          'div',
          { class: 'pmeta' },
          rankDot(r.tier),
          r.tier >= 3 && r.rr != null ? h('span', { text: `${num(r.rr)} RR` }) : null,
          r.peak && r.peak > (r.tier || 0) ? h('span', { text: T('ph.peak', { r: tierInfo(r.peak).name }, 'Peak {r}') }) : null,
          p.isSelf ? h('span', { class: 'badge you', text: T('ph.you', null, 'You') }) : null,
          p.group && p.group.size > 1 ? h('span', { class: 'badge party', text: T('ph.party', { n: p.group.size }, 'Party of {n}') }) : null,
          p.hidden ? h('span', { class: 'badge', text: T('ph.nameHidden', null, 'Name hidden') }) : null
        )
      ),
      h(
        'div',
        { class: 'pstats' },
        ready ? h('span', null, h('b', { text: num(st.kd, 2) }), ' K/D') : h('span', { text: '–' }),
        ready ? h('span', { text: `${num(st.acs)} ACS · ${num(st.adr)} ADR` }) : null,
        Array.isArray(p.form) && p.form.length ? h('span', { class: 'form', 'aria-label': T('ph.last10', null, 'Last 10 ranked games') }, p.form.slice(0, 10).map((x) => h('i', { class: x > 0 ? 'w' : x < 0 ? 'l' : '' }))) : null
      )
    );
  }

  function renderLive(r) {
    if (!r.ok) return [errorView(r)];
    setStatus(r.status);
    const out = [heroCard(r.account, r.session)];
    const lv = r.live;
    if (!lv || !Array.isArray(lv.teams) || !lv.teams.length) {
      out.push(empty('radar', T('ph.noMatch', null, 'Not in a match'), r.status === 'connected' ? T('ph.noMatchBody', null, 'When you queue up on your PC, both teams show here with ranks and recent stats.') : T('ph.notRunning', null, 'Open VALORANT on your PC.')));
      return out;
    }
    out.push(
      h(
        'section',
        { class: 'card match-head' },
        h('span', { class: 'phase', text: (PHASE[lv.phase] || PHASE.ingame)() }),
        h('div', { class: 'row-main' }, h('span', { class: 'match-title', text: lv.map || '' }), h('span', { class: 'row-sub', text: lv.mode || '' }))
      )
    );
    for (const team of lv.teams) {
      const ally = team.key === 'ally';
      const rs = (team.players || []).map((p) => (p.rank && p.rank.tier) || 0).filter((t) => t >= 3);
      const avg = rs.length ? Math.round(rs.reduce((a, b) => a + b, 0) / rs.length) : 0;
      out.push(
        h(
          'section',
          { class: 'card team team-' + (ally ? 'ally' : 'enemy') },
          h('div', { class: 'card-head' }, h('h2', { text: ally ? T('ph.yourTeam', null, 'Your team') : T('ph.enemyTeam', null, 'Enemy team') }), avg ? h('span', { class: 'muted', text: T('ph.avg', { r: tierInfo(avg).name }, 'Avg {r}') }) : null),
          (team.players || []).map(liveRow)
        )
      );
    }
    return out;
  }

  function renderRank(r) {
    if (!r.ok) return [errorView(r)];
    setStatus(r.status);
    const acc = r.account;
    if (!acc) return [empty('radar', T('ph.noAccount', null, 'No account yet'), T('ph.notRunning', null, 'Open VALORANT on your PC.'))];
    const rk = acc.rank || {};
    const s = r.session || { wins: 0, losses: 0 };
    const out = [heroCard(acc, null)];
    out.push(
      h(
        'section',
        { class: 'card' },
        h('div', { class: 'card-head' }, h('h2', { text: T('ph.session', null, 'This session') }), h('span', { class: 'muted', text: T('ph.last6h', null, 'last 6 hours') })),
        h(
          'div',
          { class: 'stats3' },
          h('div', { class: 'stat' }, h('b', { class: 'good', text: String(s.wins) }), h('span', { text: T('ph.wins', null, 'Wins') })),
          h('div', { class: 'stat' }, h('b', { class: 'bad', text: String(s.losses) }), h('span', { text: T('ph.losses', null, 'Losses') })),
          h('div', { class: 'stat' }, h('b', { text: rk.games ? pct(rk.wins / rk.games) : '–' }), h('span', { text: T('ph.actWin', null, 'Act win rate') }))
        ),
        rk.peak ? h('p', { class: 'small muted', style: { margin: '10px 0 0' }, text: T('ph.peakAct', { r: tierInfo(rk.peak).name }, 'Peak this act: {r}') }) : null
      )
    );
    const hist = Array.isArray(r.history) ? r.history : [];
    out.push(
      h(
        'section',
        { class: 'card' },
        h('div', { class: 'card-head' }, h('h2', { text: T('ph.rrHistory', null, 'RR history') })),
        hist.length
          ? h(
              'div',
              { class: 'list' },
              hist.map((m) =>
                h(
                  'div',
                  { class: 'row' },
                  emblem(m.tierAfter, true),
                  h('div', { class: 'row-main' }, h('span', { class: 'row-title', text: m.map || '' }), h('span', { class: 'row-sub', text: `${tierInfo(m.tierAfter).name} · ${num(m.rrAfter)} RR · ${ago(m.at)}` })),
                  h('div', { class: 'row-end' }, h('b', { class: m.rrEarned > 0 ? 'good' : m.rrEarned < 0 ? 'bad' : '', text: signed(m.rrEarned) }))
                )
              )
            )
          : h('p', { class: 'muted small', style: { margin: 0 }, text: T('ph.noRanked', null, 'No ranked games yet this act.') })
      )
    );
    return out;
  }

  let matchPage = 0;
  let matchItems = [];
  let matchMore = false;
  function resultWord(res) {
    return res === 'win' ? T('ph.win', null, 'Win') : res === 'loss' ? T('ph.loss', null, 'Loss') : res === 'draw' ? T('ph.draw', null, 'Draw') : '';
  }
  function renderMatches(r) {
    if (!r.ok) return [errorView(r)];
    if (!matchItems.length) return [empty('list', T('ph.noMatches', null, 'No matches yet'), null)];
    return [
      pausedNote(r),
      h(
        'section',
        { class: 'card' },
        h(
          'div',
          { class: 'list' },
          matchItems.map((m) =>
            h(
              'button',
              { class: 'row', type: 'button', onclick: () => openMatch(m.key) },
              h('span', { class: 'res ' + (m.result || '') }),
              avatar(m.agent),
              h('div', { class: 'row-main' }, h('span', { class: 'row-title', text: `${m.map || ''}` }), h('span', { class: 'row-sub', text: [m.mode, ago(m.at)].filter(Boolean).join(' · ') })),
              h(
                'div',
                { class: 'row-end' },
                h('b', { class: m.result === 'win' ? 'good' : m.result === 'loss' ? 'bad' : '', text: m.score ? `${m.score.us}–${m.score.them}` : resultWord(m.result) }),
                h('span', { class: 'muted', text: `${m.k ?? '–'}/${m.d ?? '–'} · ${num(m.acs)} ACS` })
              ),
              icon(ICON.chev, 'chev')
            )
          )
        ),
        matchMore ? h('button', { class: 'more', type: 'button', onclick: loadMoreMatches, text: T('ph.more', null, 'Show more') }) : null
      ),
    ];
  }
  async function loadMoreMatches() {
    const r = await get('/api/matches?page=' + (matchPage + 1));
    if (r.ok) {
      matchPage++;
      matchItems = matchItems.concat(r.items || []);
      matchMore = !!r.hasMore;
      draw(renderMatches(r));
    }
  }

  function renderMatch(r) {
    if (!r.ok || !r.match) return [errorView(r)];
    const m = r.match;
    const mins = m.durationMs ? Math.round(m.durationMs / 60000) : null;
    $title.textContent = m.map || TITLES.matches();
    const out = [
      h(
        'section',
        { class: 'card' },
        h('div', { class: 'card-head' }, h('h2', { class: m.result === 'win' ? 'good' : m.result === 'loss' ? 'bad' : '', text: resultWord(m.result) }), h('span', { class: 'muted', text: [m.mode, mins ? T('ph.mins', { n: mins }, '{n} min') : null, ago(m.at)].filter(Boolean).join(' · ') })),
        m.score ? h('div', { class: 'score-big' }, h('span', { class: 'good', text: String(m.score.us) }), h('span', { class: 'dash', text: '–' }), h('span', { class: 'bad', text: String(m.score.them) })) : null,
        Array.isArray(m.rounds) && m.rounds.length ? h('div', { class: 'rounds', 'aria-hidden': 'true' }, m.rounds.map((x) => h('i', { class: x.winner === 'ally' ? 'w' : '' }))) : null
      ),
    ];
    for (const team of m.teams || []) {
      const ally = team.key === 'ally';
      const players = (team.players || []).slice().sort((a, b) => (b.acs || 0) - (a.acs || 0));
      out.push(
        h(
          'section',
          { class: 'card team team-' + (ally ? 'ally' : 'enemy') },
          h('div', { class: 'card-head' }, h('h2', { text: ally ? T('ph.yourTeam', null, 'Your team') : T('ph.enemyTeam', null, 'Enemy team') }), team.roundsWon != null ? h('span', { class: 'muted', text: T('ph.rounds', { n: team.roundsWon }, '{n} rounds') }) : null),
          h(
            'table',
            { class: 'sb' },
            h('thead', null, h('tr', null, h('th', { text: T('ph.player', null, 'Player') }), h('th', { text: 'ACS' }), h('th', { text: 'K/D' }), h('th', { text: 'ADR' }), h('th', { text: 'HS' }))),
            h(
              'tbody',
              null,
              players.map((p) =>
                h(
                  'tr',
                  { class: p.isSelf ? 'self' : '' },
                  h('td', null, h('div', { class: 'sbname' }, avatar(p.agent), h('span', null, playerName(p), h('span', { class: 'rank-dot small', style: { '--c': tierInfo(p.tier).color }, text: tierInfo(p.tier).name })))),
                  h('td', null, h('b', { text: num(p.acs) })),
                  h('td', { text: `${p.k ?? '–'}/${p.d ?? '–'}` }),
                  h('td', { text: num(p.adr) }),
                  h('td', { text: pct(p.hs) })
                )
              )
            )
          )
        )
      );
    }
    return out;
  }

  function offer(o, night, cur = 'VP') {
    return h(
      'div',
      { class: 'offer' },
      night && o.off ? h('span', { class: 'off', text: `−${o.off}%` }) : null,
      h('div', { class: 'offer-art' }, typeof o.icon === 'string' && o.icon.startsWith('/img/') ? h('img', { src: o.icon, alt: '', loading: 'lazy' }) : icon(ICON.tag)),
      h('span', { class: 'offer-name', text: o.name || '' }),
      h('span', { class: 'price' }, `${num(o.price)} ${cur}`, night && o.was ? h('s', { text: num(o.was) }) : null)
    );
  }
  function renderStore(r) {
    if (!r.ok) return [errorView(r)];
    setStatus(r.status);
    const s = r.store;
    if (!s) return [empty('tag', T('ph.noStore', null, 'Store not loaded yet'), T('ph.noStoreBody', null, 'It loads when VALORANT is open on your PC.'))];
    const out = [];
    if (s.wallet) {
      out.push(
        h(
          'section',
          { class: 'wallet' },
          h('div', { class: 'stat' }, h('b', { text: num(s.wallet.vp) }), h('span', { text: 'VALORANT Points' })),
          h('div', { class: 'stat' }, h('b', { text: num(s.wallet.rad) }), h('span', { text: 'Radianite' })),
          h('div', { class: 'stat' }, h('b', { text: num(s.wallet.kc) }), h('span', { text: 'Kingdom Credits' }))
        )
      );
    }
    if (Array.isArray(s.daily) && s.daily.length) {
      out.push(h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: T('ph.daily', null, 'Daily offers') }), s.dailyEndsAt ? h('span', { class: 'muted', text: T('ph.resetsIn', { t: left(s.dailyEndsAt) }, 'Resets in {t}') }) : null), h('div', { class: 'offers' }, s.daily.map((o) => offer(o)))));
    }
    if (Array.isArray(s.nightMarket) && s.nightMarket.length) {
      out.push(h('section', { class: 'card night' }, h('div', { class: 'card-head' }, h('h2', { text: T('nav.nightMarket', null, 'Night Market') }), s.nightEndsAt ? h('span', { class: 'muted', text: T('ph.endsIn', { t: left(s.nightEndsAt) }, 'Ends in {t}') }) : null), h('div', { class: 'offers' }, s.nightMarket.map((o) => offer(o, true)))));
    }
    const acc = s.accessories;
    if (acc && Array.isArray(acc.items) && acc.items.length) {
      out.push(
        h(
          'section',
          { class: 'card' },
          h('div', { class: 'card-head' }, h('h2', { text: T('ph.accessories', null, 'Accessories') }), acc.endsAt ? h('span', { class: 'muted', text: T('ph.resetsIn', { t: left(acc.endsAt) }, 'Resets in {t}') }) : null),
          h('div', { class: 'offers' }, acc.items.map((o) => offer(o, false, 'KC')))
        )
      );
    }
    return out;
  }

  function renderDodges(r) {
    if (!r.ok) return [errorView(r)];
    const out = [pausedNote(r)];
    for (const p of r.penalties || []) {
      out.push(h('div', { class: 'pen' }, p.text || T('ph.penalty', null, 'Penalty'), p.endsAt && p.endsAt > Date.now() ? h('span', { class: 'muted', text: T('ph.endsIn', { t: left(p.endsAt) }, 'Ends in {t}') }) : p.gamesLeft ? h('span', { class: 'muted', text: T('ph.gamesLeft', { n: p.gamesLeft }, '{n} games left') }) : null));
    }
    const lg = r.lastGames;
    if (lg) {
      const lvl = (x) => (x === 'bad' ? 'lvl-bad' : x === 'warn' ? 'lvl-warn' : '');
      out.push(
        h(
          'section',
          { class: 'card' },
          h('div', { class: 'card-head' }, h('h2', { text: T('ph.lastN', { n: lg.games || 10 }, 'Your last {n} games') })),
          h(
            'div',
            { class: 'stats3' },
            h('div', { class: 'stat' }, h('b', { class: lvl(lg.dodgeLevel), text: lg.dodges == null ? '–' : String(lg.dodges) }), h('span', { text: T('ph.dodges', null, 'Dodges') })),
            h('div', { class: 'stat' }, h('b', { class: lvl(lg.remakeLevel), text: lg.remakes == null ? '–' : String(lg.remakes) }), h('span', { text: T('ph.remakes', null, 'Remakes') })),
            h('div', { class: 'stat' }, h('b', { class: r.lastLoss && r.lastLoss.rr < 0 ? 'bad' : '', text: r.lastLoss ? signed(r.lastLoss.rr) : '–' }), h('span', { text: T('ph.lastDodgeRR', null, 'Last dodge RR') }))
          )
        )
      );
    }
    const items = r.items || [];
    const how = (x) => (x.how === 'remake' ? T('ph.howRemake', null, 'Remake vote') : x.how === 'button' ? T('ph.howButton', null, 'Dodged in Entry') : x.likelyYou === true ? T('ph.howYou', null, 'Likely you') : x.likelyYou === false ? T('ph.howOther', null, 'Someone else') : T('ph.howEnded', null, 'Agent select ended'));
    out.push(
      h(
        'section',
        { class: 'card' },
        h('div', { class: 'card-head' }, h('h2', { text: T('ph.titleDodges', null, 'Dodge log') })),
        items.length
          ? h(
              'div',
              { class: 'list' },
              items.map((x) =>
                h(
                  'div',
                  { class: 'row' },
                  h('div', { class: 'row-main' }, h('span', { class: 'row-title', text: `${x.map || '?'} · ${x.mode || ''}` }), h('span', { class: 'row-sub', text: `${how(x)} · ${ago(x.at)}` })),
                  h('div', { class: 'row-end' }, h('b', { class: x.rrChange < 0 ? 'bad' : '', text: x.rrChange == null ? '–' : signed(x.rrChange) + ' RR' }))
                )
              )
            )
          : h('p', { class: 'muted small', style: { margin: 0 }, text: T('ph.noDodges', null, 'No dodges logged.') })
      )
    );
    return out;
  }

  const FSTATUS = {
    match: () => T('ph.fMatch', null, 'In a match'),
    pregame: () => T('ph.agentSelect', null, 'Agent select'),
    queue: () => T('ph.fQueue', null, 'In queue'),
    menus: () => T('ph.inMenus', null, 'In menus'),
    'other-game': () => T('ph.fOther', null, 'Playing another game'),
    online: () => T('ph.fOnline', null, 'Online'),
    away: () => T('ph.fAway', null, 'Away'),
  };
  function renderFriends(r) {
    if (!r.ok) return [errorView(r)];
    const fs = r.friends || [];
    if (!fs.length) return [pausedNote(r), empty('people', T('ph.noFriends', null, 'No friends online'), null)];
    return [
      pausedNote(r),
      h(
        'section',
        { class: 'card' },
        h('div', { class: 'card-head' }, h('h2', { text: T('ph.onlineN', { n: fs.length }, '{n} online') })),
        h(
          'div',
          { class: 'list' },
          fs.map((f) => {
            const st = (FSTATUS[f.status] || FSTATUS.online)();
            const where = f.status === 'other-game' ? f.game : [f.mode, f.map].filter(Boolean).join(' · ');
            const sc = f.score ? ` · ${f.score.us}–${f.score.them}` : '';
            const party = f.party && f.party.size > 1 ? ' · ' + T('ph.party', { n: f.party.size }, 'Party of {n}') : '';
            return h(
              'div',
              { class: 'row' },
              h('span', { class: 'dot ' + (f.status || '') }),
              h('div', { class: 'row-main' }, playerName(f), h('span', { class: 'row-sub', text: st + (where ? ' · ' + where : '') + sc + party })),
              f.rank && f.rank.tier >= 3 ? h('div', { class: 'row-end' }, rankDot(f.rank.tier)) : null
            );
          })
        )
      ),
    ];
  }

  // ---------- Navigation ----------
  function draw(nodes) {
    $main.replaceChildren(...nodes.filter(Boolean), h('p', { class: 'foot', text: T('ph.readOnly', null, 'Read-only view of Entry on your PC') }));
  }
  async function show(nextTab, opts = {}) {
    tab = nextTab;
    if (!opts.keepDetail) detail = null;
    const my = ++gen;
    for (const b of $tabs.querySelectorAll('.tab')) {
      const on = b.dataset.tab === tab;
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
    $back.hidden = !detail;
    $title.textContent = TITLES[tab]();
    let nodes;
    if (detail) nodes = renderMatch(await get('/api/match?key=' + encodeURIComponent(detail.key)));
    else if (tab === 'live' || tab === 'rank') {
      const r = await get('/api/live');
      nodes = tab === 'live' ? renderLive(r) : renderRank(r);
    } else if (tab === 'matches') {
      const r = await get('/api/matches?page=0');
      if (r.ok) {
        matchPage = 0;
        matchItems = r.items || [];
        matchMore = !!r.hasMore;
      }
      nodes = renderMatches(r);
    } else if (tab === 'store') nodes = renderStore(await get('/api/store'));
    else if (tab === 'dodges') nodes = renderDodges(await get('/api/dodgelog'));
    else nodes = renderFriends(await get('/api/friends'));
    if (my !== gen || paired === false) return;
    if (!opts.quiet || !$main.firstChild) {
      const y = opts.quiet ? window.scrollY : 0;
      draw(nodes);
      window.scrollTo(0, y);
    } else {
      draw(nodes);
    }
    schedule();
  }
  function openMatch(key) {
    if (!key) return;
    detail = { key };
    show('matches', { keepDetail: true });
  }
  // Only the Live page refreshes by itself (every 5 s), and only while the page is on screen.
  function schedule() {
    clearTimeout(timer);
    timer = null;
    if (document.visibilityState !== 'visible' || detail) return;
    const every = tab === 'live' ? 5000 : tab === 'friends' ? 20000 : 0;
    if (every) timer = setTimeout(() => show(tab, { quiet: true }), every);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && paired) show(tab, { quiet: true, keepDetail: true });
    else clearTimeout(timer);
  });
  $tabs.addEventListener('click', (e) => {
    const b = e.target.closest('.tab');
    if (b) show(b.dataset.tab);
  });
  $back.addEventListener('click', () => show('matches'));

  // ---------- Pairing ----------
  let paired = null;
  function showPair(message) {
    paired = false;
    clearTimeout(timer);
    $tabs.hidden = true;
    $back.hidden = true;
    setStatus(null);
    $title.textContent = 'Entry';
    const input = h('input', { class: 'code-in', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '7', pattern: '[0-9 ]*', 'aria-label': T('ph.codeLabel', null, '6-digit code'), placeholder: '000000' });
    const err = h('p', { class: 'err', role: 'alert', text: message || '' });
    const btn = h('button', { class: 'btn', type: 'button', text: T('ph.pairBtn', null, 'Pair this phone') });
    const go = async () => {
      btn.disabled = true;
      const r = await pair({ code: input.value });
      btn.disabled = false;
      if (!r.ok) err.textContent = r.message;
    };
    btn.addEventListener('click', go);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') go();
    });
    $main.replaceChildren(
      h(
        'section',
        { class: 'pair' },
        h('img', { class: 'pair-logo', src: '/icon.svg', alt: '' }),
        h('h2', { text: T('ph.pairTitle', null, 'Pair this phone') }),
        h('p', { text: T('ph.pairBody', null, 'See your live match, rank, matches, store, dodge log and friends from Entry on your PC.') }),
        h('ol', null, h('li', { text: T('ph.pairStep1', null, 'On your PC, open Entry → Settings → Phone companion.') }), h('li', { text: T('ph.pairStep2', null, 'Press Pair a phone, then scan the QR code, or type the 6-digit code here.') })),
        input,
        btn,
        err,
        h('p', { class: 'small', text: T('ph.lanNote', null, 'Works on your home Wi-Fi only. The connection isn’t encrypted, so this view is read-only.') })
      )
    );
  }
  async function pair(body) {
    let r;
    try {
      r = await fetch('/api/pair', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch {
      return { ok: false, message: T('ph.offline', null, 'Check that your phone is on the same Wi-Fi and Entry is open on your PC.') };
    }
    let j = {};
    try {
      j = await r.json();
    } catch {
      /* no body */
    }
    if (r.ok && j.ok) {
      start();
      return { ok: true };
    }
    const msg = {
      WRONG: T('ph.pairWrong', null, 'That code didn’t match. Check the code in Entry on your PC.'),
      NO_PAIRING: T('ph.pairNone', null, 'Press Pair a phone in Entry on your PC first.'),
      TOO_MANY: T('ph.pairTooMany', null, 'Too many tries. Wait a few minutes, then press Pair a phone again.'),
      TOO_MANY_DEVICES: T('ph.pairFull', null, 'Remove a phone in Entry on your PC first.'),
    }[j.code];
    return { ok: false, message: msg || T('ph.error', null, 'Entry on your PC didn’t answer. Try again in a moment.') };
  }

  function start() {
    paired = true;
    $tabs.hidden = false;
    show(tab);
  }

  async function boot() {
    // A QR link carries a one-time secret after #: it never reaches a server log, and is wiped at once.
    const m = /^#pair=([A-Za-z0-9_-]{16,64})$/.exec(location.hash);
    if (m && paired) return history.replaceState(null, '', '/');
    let failed = null;
    if (m) {
      history.replaceState(null, '', '/');
      const r = await pair({ secret: m[1] });
      if (r.ok) return;
      failed = r.message;
    }
    const me = await get('/api/me');
    if (me && me.paired) start();
    else if (me && me.code === 'OFFLINE') draw([errorView(me)]);
    else showPair(failed);
  }
  window.addEventListener('hashchange', () => {
    if (location.hash.startsWith('#pair=')) boot();
  });
  boot();
})();
