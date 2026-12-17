(() => {
  'use strict';
  // Improvement tab (vault, not shipped). Draws window.ScoutImprove.view().
  // Needs improve-logic.js (window.ScoutImproveLogic) and ScoutUI's h() from app.js.
  // Data: ScoutImprove.setData({ games, acts, now }); without it, the made-up sample in
  // improve-fixtures.js (window.ScoutImproveFixtures) is used when present.
  // Static drawing: no timers, nothing animates; it redraws only on clicks.
  const L = window.ScoutImproveLogic;
  const UI = () => window.ScoutUI;
  const NS = 'http://www.w3.org/2000/svg';
  const VIEWS = [
    ['month', 'Monthly'],
    ['act', 'Per act'],
    ['week', 'Weekly'],
    ['game', 'Per game'],
  ];
  const UNIT = { month: 'month', act: 'act', week: 'week', game: 'game' };

  let data = null;
  let root = null;
  let by = 'month';
  let model = null;

  function s(tag, attrs, ...kids) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, String(v));
    for (const k of kids) if (k != null) el.append(k);
    return el;
  }
  const shortRank = (name) => name.replace('Platinum', 'Plat').replace('Ascendant', 'Asc').replace('Immortal', 'Imm');
  function rankLabel(v, withRR) {
    const r = L.divToRank(v);
    return withRR ? `${r.name} · ${r.rr} RR` : r.name;
  }
  const fmtSigned = (x, d) => {
    const t = Math.abs(x).toFixed(d == null ? 2 : d);
    return Number(t) === 0 ? t : (x > 0 ? '+' : '−') + t;
  };

  function getData() {
    if (data) return data;
    const F = window.ScoutImproveFixtures;
    if (F) data = { games: F.games(), acts: F.ACTS, now: F.NOW };
    return data;
  }

  /** Everything the page draws, for the chosen view. */
  function build(byKey) {
    const d = getData();
    if (!d || !d.games.length) return null;
    const base = L.baseline(d.games);
    const scored = d.games.map((g) => ({ t: g.t, ...L.scoreGame(g, base) }));
    const periods = L.groupBy(scored, byKey, d.acts);
    const xs = periods.map((p) => p.start);
    let smooth;
    if (byKey === 'game') smooth = L.movingAverage(periods.map((p) => p.mean), 20);
    else smooth = L.loess(xs, periods.map((p) => p.mean), byKey === 'week' ? 0.22 : byKey === 'act' ? 0.75 : 0.45, periods.map((p) => p.n));
    // noise: game-to-game spread; per game, the band is the spread of a 20-game average
    const monthly = L.groupBy(scored, 'month', d.acts);
    const gameSd = L.pooledGameSd(monthly);
    const band = byKey === 'game' ? periods.map((p, i) => ({ lo: smooth[i] - (1.96 * gameSd) / Math.sqrt(Math.min(20, i + 1)), hi: smooth[i] + (1.96 * gameSd) / Math.sqrt(Math.min(20, i + 1)) })) : L.noiseBand(periods, smooth, gameSd);
    // trend is always read from the monthly curve (improvement isn't linear day to day)
    const mSmooth = L.loess(monthly.map((p) => p.start), monthly.map((p) => p.mean), 0.45, monthly.map((p) => p.n));
    const tr = L.trend(monthly, mSmooth, gameSd, 3);
    // headline: this act vs last act (act means), else this month vs last
    const acts = L.groupBy(scored, 'act', d.acts);
    const aSmooth = L.loess(acts.map((p) => p.start), acts.map((p) => p.mean), 0.75, acts.map((p) => p.n));
    const actChange = acts.length > 1 ? aSmooth[aSmooth.length - 1] - aSmooth[aSmooth.length - 2] : 0;
    const monthChange = mSmooth.length > 1 ? mSmooth[mSmooth.length - 1] - mSmooth[mSmooth.length - 2] : 0;
    // per-stat: raw period values and contribution, over the view's periods (games: per month)
    const statPeriods = byKey === 'game' ? monthly : periods;
    const raw = {};
    for (const st of L.STAT_WEIGHTS) raw[st.key] = statPeriods.map((p) => L.mean(p.games.map((g) => g.stats[st.key])));
    const zs = L.statSeries(statPeriods);
    const drivers = L.drivers(statPeriods.slice(-Math.min(statPeriods.length, byKey === 'week' ? 13 : byKey === 'act' ? 2 : 4)));
    return { periods, smooth, band, gameSd, tr, actChange, monthChange, acts, current: smooth[smooth.length - 1], raw, zs, drivers, statPeriods, scored, actList: d.acts, games: d.games };
  }

  // ---------- chart ----------
  function chart(m) {
    const { h } = UI();
    const W = 920, H = 340, padL = 92, padR = 20, padT = 18, padB = 40;
    const P = m.periods;
    const isGame = by === 'game';
    const yVals = [...m.smooth, ...m.band.map((b) => b.lo), ...m.band.map((b) => b.hi), ...(isGame ? [] : P.map((p) => p.mean))];
    const yr = L.yRange(yVals, 0.8);
    const x0 = P[0].start, x1 = P[P.length - 1].start || x0 + 1;
    const X = (t) => padL + ((t - x0) / Math.max(1, x1 - x0)) * (W - padL - padR);
    const Y = (v) => padT + (1 - (v - yr.lo) / (yr.hi - yr.lo)) * (H - padT - padB);
    const svg = s('svg', { class: 'im-svg', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Skill score by ${UNIT[by]}, in rank divisions` });

    // grid + y labels in rank terms
    for (const tv of yr.ticks) {
      const y = Y(tv);
      const whole = Math.abs(tv - Math.round(tv)) < 1e-6;
      svg.append(s('line', { class: whole ? 'im-grid im-grid-div' : 'im-grid', x1: padL, x2: W - padR, y1: y, y2: y }));
      const r = L.divToRank(tv);
      const label = whole ? shortRank(r.name) : r.rr ? `${shortRank(r.name)} · ${r.rr}` : shortRank(r.name);
      svg.append(s('text', { class: 'im-ylab' + (whole ? ' im-ylab-div' : ''), x: padL - 10, y: y + 4, 'text-anchor': 'end' }, label));
    }
    // act boundaries (not in the per-act view)
    if (by !== 'act') {
      for (const a of m.actList) {
        if (a.start <= x0 || a.start >= x1) continue;
        const x = X(a.start);
        svg.append(s('line', { class: 'im-act', x1: x, x2: x, y1: padT, y2: H - padB }));
        svg.append(s('text', { class: 'im-actlab', x: x + 4, y: padT + 10 }, a.name.replace(/^V(\d\d) /, "'$1 ")));
      }
    }
    // band
    const bandPath = m.band.map((b, i) => `${i ? 'L' : 'M'}${X(P[i].start).toFixed(1)},${Y(b.hi).toFixed(1)}`).join('') + m.band.slice().reverse().map((b, i) => `L${X(P[P.length - 1 - i].start).toFixed(1)},${Y(b.lo).toFixed(1)}`).join('') + 'Z';
    svg.append(s('path', { class: 'im-band', d: bandPath }));
    // per-game dots or period points
    if (isGame) {
      for (const p of P) svg.append(s('circle', { class: 'im-gdot' + (p.games[0].stats.win ? ' im-win' : ''), cx: X(p.start).toFixed(1), cy: Y(Math.max(yr.lo, Math.min(yr.hi, p.mean))).toFixed(1), r: 1.8 }));
    }
    // smoothed curve: Catmull-Rom through the smoothed points
    const pts = P.map((p, i) => [X(p.start), Y(m.smooth[i])]);
    svg.append(s('path', { class: 'im-curve', d: curvePath(pts) }));
    if (!isGame) {
      P.forEach((p, i) => {
        const g = s('g', { class: 'im-pt', tabindex: 0, 'data-i': i });
        g.append(s('circle', { class: 'im-mean', cx: X(p.start).toFixed(1), cy: Y(p.mean).toFixed(1), r: 4 }));
        svg.append(g);
      });
    }
    // x labels: at most one every 64 px; the last period always gets one
    const labs = [];
    let lastLabel = '';
    P.forEach((p, i) => {
      let lab = p.label;
      if (isGame) {
        lab = new Date(p.start).toLocaleString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });
        if (lab === lastLabel) return;
        lastLabel = lab;
      }
      labs.push({ x: X(p.start), lab, i });
    });
    const keep = [];
    const lastL = labs[labs.length - 1];
    for (const l of labs) {
      if (keep.length && l.x - keep[keep.length - 1].x < 64) continue;
      if (l !== lastL && lastL.x - l.x < 64) continue;
      keep.push(l);
    }
    if (!keep.includes(lastL) && !isGame) keep.push(lastL);
    for (const l of keep) svg.append(s('text', { class: 'im-xlab', x: l.x, y: H - padB + 18, 'text-anchor': l.x < padL + 20 ? 'start' : l.x > W - padR - 20 ? 'end' : 'middle' }, l.lab));
    // end label on the curve
    const last = pts[pts.length - 1];
    svg.append(s('circle', { class: 'im-end', cx: last[0], cy: last[1], r: 5 }));

    // hover: crosshair + tooltip, nearest period
    const tip = h('div', { class: 'im-tip', hidden: true });
    const cross = s('line', { class: 'im-cross', y1: padT, y2: H - padB, x1: -10, x2: -10 });
    svg.append(cross);
    const hit = s('rect', { class: 'im-hit', x: padL, y: padT, width: W - padL - padR, height: H - padT - padB });
    svg.append(hit);
    const wrap = h('div', { class: 'im-plot' }, svg, tip);
    function show(i) {
      const p = P[i];
      const x = X(p.start);
      cross.setAttribute('x1', x);
      cross.setAttribute('x2', x);
      const date = isGame ? new Date(p.start).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : p.label;
      const g = isGame ? m.games.find((x2) => x2.t === p.start) : null;
      tip.replaceChildren(...[
        h('strong', { text: date }),
        h('span', { text: `Trend: ${rankLabel(m.smooth[i], true)}` }),
        h('span', { class: 'muted', text: isGame ? `This game: ${rankLabel(p.mean, true)}` : `Average: ${rankLabel(p.mean, true)} · ${p.n} games` }),
        g ? h('span', { class: 'muted', text: `${g.won ? 'Win' : 'Loss'} on ${g.map} as ${g.agent} · ${g.kills}/${g.deaths}` }) : null,
      ].filter(Boolean));
      tip.hidden = false;
      const rect = svg.getBoundingClientRect();
      const px = (x / W) * rect.width;
      tip.style.left = `${Math.min(rect.width - 190, Math.max(0, px + 12))}px`;
      tip.style.top = `${(Y(m.smooth[i]) / H) * rect.height - 30}px`;
    }
    hit.addEventListener('mousemove', (e) => {
      const rect = svg.getBoundingClientRect();
      const vx = ((e.clientX - rect.left) / rect.width) * W;
      let best = 0;
      for (let i = 1; i < P.length; i++) if (Math.abs(X(P[i].start) - vx) < Math.abs(X(P[best].start) - vx)) best = i;
      show(best);
    });
    hit.addEventListener('mouseleave', () => {
      tip.hidden = true;
      cross.setAttribute('x1', -10);
      cross.setAttribute('x2', -10);
    });
    wrap.showAt = show;
    return wrap;
  }

  function curvePath(pts) {
    if (pts.length < 2) return pts.length ? `M${pts[0][0]},${pts[0][1]}` : '';
    let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
      const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
      const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
      d += `C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
    }
    return d;
  }

  function spark(values, cls) {
    const W = 140, H = 36;
    const v = values.filter(Number.isFinite);
    const lo = Math.min(...v), hi = Math.max(...v);
    const X = (i) => 2 + (i / Math.max(1, values.length - 1)) * (W - 4);
    const Y = (y) => 4 + (1 - (y - lo) / (hi - lo || 1)) * (H - 8);
    const sm = L.loess(values.map((_, i) => i), values, 0.5);
    const svg = s('svg', { class: 'im-spark ' + (cls || ''), viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' });
    svg.append(s('path', { class: 'im-spark-raw', d: values.map((y, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(y).toFixed(1)}`).join('') }));
    svg.append(s('path', { class: 'im-spark-line', d: curvePath(sm.map((y, i) => [X(i), Y(y)])) }));
    svg.append(s('circle', { class: 'im-spark-end', cx: X(values.length - 1), cy: Y(sm[sm.length - 1]), r: 2.6 }));
    return svg;
  }

  const STAT_FMT = {
    adr: (v) => v.toFixed(0), kd: (v) => v.toFixed(2), acs: (v) => v.toFixed(0), hs: (v) => `${(v * 100).toFixed(1)}%`, kast: (v) => `${(v * 100).toFixed(0)}%`,
    win: (v) => `${(v * 100).toFixed(0)}%`, fk: (v) => v.toFixed(2), fd: (v) => v.toFixed(2), econ: (v) => v.toFixed(0), clutch: (v) => v.toFixed(3), multi: (v) => v.toFixed(2), plant: (v) => v.toFixed(2),
  };

  function sparklines(m) {
    const { h } = UI();
    const n = m.statPeriods.length;
    const k = Math.min(n - 1, by === 'week' ? 12 : by === 'act' ? 1 : 3);
    const cards = L.STAT_WEIGHTS.map((st) => {
      const raw = m.raw[st.key];
      const z = m.zs[st.key];
      const contrib = st.w * (z[n - 1] - z[n - 1 - k]); // z already carries the stat's direction
      const dir = Math.abs(contrib) < 0.004 ? 'flat' : contrib > 0 ? 'up' : 'down';
      return h(
        'div',
        { class: 'im-stat im-stat-' + dir },
        h('div', { class: 'im-stat-top' }, h('span', { class: 'im-stat-name', text: st.label }), h('span', { class: 'im-stat-w muted', text: `${Math.round(st.w * 1000) / 10}%` })),
        h('div', { class: 'im-stat-mid' }, h('strong', { class: 'im-stat-val', text: STAT_FMT[st.key](raw[n - 1]) }), h('span', { class: 'muted im-stat-was', text: `was ${STAT_FMT[st.key](raw[n - 1 - k])}` })),
        spark(st.dir < 0 ? raw.map((x) => -x) : raw, 'im-spark-' + dir),
        h('span', { class: 'delta im-stat-d ' + dir, text: `${fmtSigned(contrib, 2)} div` })
      );
    });
    const span = by === 'week' ? `${k} weeks` : by === 'act' ? 'last act' : by === 'game' ? `${k} months` : `${k} months`;
    return h(
      'section',
      { class: 'im-section' },
      h('div', { class: 'im-sub' }, h('h3', { text: 'What drives it' }), h('span', { class: 'muted', text: `Each stat over the ${m.statPeriods.length} ${by === 'act' ? 'acts' : by === 'week' ? 'weeks' : 'months'}; the number is its effect on your score over the ${span === 'last act' ? 'last act' : `last ${span}`}. Line up = better (first deaths are drawn flipped). As your lobbies get harder, holding a stat steady is progress.` })),
      h('div', { class: 'im-stats' }, ...cards)
    );
  }

  function fill(share) {
    const el = UI().h('span', { class: 'im-wfill' });
    el.style.width = `${Math.round(share * 1000) / 10}%`; // CSSOM: allowed by the window's style-src 'self'
    return el;
  }

  function weights(m) {
    const { h } = UI();
    const rows = [
      { label: 'Your rank and RR', w: L.W.rank, note: 'Where you are now' },
      { label: 'Lobby average rank', w: L.W.lobby, note: 'Who you were good enough to play' },
      ...L.STAT_WEIGHTS.map((st) => ({ label: st.label, w: st.w, note: st.dir < 0 ? 'Lower is better' : '' })),
    ];
    const top = m.drivers.slice(0, 3).filter((d) => Math.abs(d.divs) >= 0.005);
    return h(
      'section',
      { class: 'im-section' },
      h('div', { class: 'im-sub' }, h('h3', { text: 'How the score is weighed' }), h('span', { class: 'muted', text: 'Every game gets one skill score, in divisions. Rank counts most; each stat is compared with your own usual numbers.' })),
      h(
        'div',
        { class: 'im-weights' },
        h(
          'ol',
          { class: 'im-wlist' },
          ...rows.map((r) =>
            h(
              'li',
              { class: 'im-wrow' },
              h('span', { class: 'im-wlabel', text: r.label }),
              h('span', { class: 'im-wbar' }, fill(r.w / L.W.rank)),
              h('span', { class: 'im-wpct', text: `${Math.round(r.w * 1000) / 10}%` }),
              h('span', { class: 'muted im-wnote', text: r.note })
            )
          )
        ),
        h(
          'div',
          { class: 'im-how' },
          h('h4', { text: 'In short' }),
          h('p', { text: 'Score = 40% your rank + 25% lobby rank + 35% (lobby rank ± how you played). "How you played" is each stat’s distance from your usual, in standard deviations, weighed as listed; one standard deviation counts as one division.' }),
          h('p', { text: 'The curve is smoothed (LOESS), so a bad week moves it a little and a real change moves it a lot. The shaded band is where an average lands from luck alone: points inside it are noise.' }),
          top.length ? h('h4', { text: 'Biggest movers lately' }) : null,
          top.length ? h('ul', { class: 'im-movers' }, ...top.map((d) => h('li', null, h('span', { text: d.label }), h('span', { class: 'delta ' + (d.divs > 0 ? 'up' : 'down'), text: `${fmtSigned(d.divs, 2)} div` })))) : null
        )
      )
    );
  }

  function table(m) {
    const { h } = UI();
    const rows = (by === 'game' ? m.periods.slice(-30) : m.periods).slice().reverse();
    return h(
      'details',
      { class: 'im-table' },
      h('summary', { text: by === 'game' ? 'Show the last 30 games as a table' : 'Show as a table' }),
      h(
        'table',
        null,
        h('thead', null, h('tr', null, h('th', { text: by === 'game' ? 'Game' : 'Period' }), h('th', { text: 'Games' }), h('th', { text: 'Average' }), h('th', { text: 'Trend' }), h('th', { text: 'Change' }))),
        h(
          'tbody',
          null,
          ...rows.map((p) => {
            const i = m.periods.indexOf(p);
            const ch = i > 0 ? m.smooth[i] - m.smooth[i - 1] : 0;
            return h('tr', null, h('td', { text: p.label }), h('td', { text: String(p.n) }), h('td', { text: rankLabel(p.mean, true) }), h('td', { text: rankLabel(m.smooth[i], true) }), h('td', { class: ch > 0.005 ? 'up' : ch < -0.005 ? 'down' : '', text: i ? fmtSigned(ch, 2) : '–' }));
          })
        )
      )
    );
  }

  function hero(m) {
    const { h } = UI();
    const headline = by === 'week' || by === 'month' || by === 'game' ? (by === 'month' ? m.monthChange : m.actChange) : m.actChange;
    const when = by === 'month' ? 'this month' : 'this act';
    const labelText = { improving: 'Improving', flat: 'Holding steady', dropping: 'Dropping' }[m.tr.label];
    return h(
      'div',
      { class: 'im-hero' },
      h('div', { class: 'im-hero-main' }, h('span', { class: 'im-hero-k muted', text: `Change ${when}` }), h('strong', { class: 'im-hero-v ' + (headline > 0.05 ? 'up' : headline < -0.05 ? 'down' : ''), text: L.divText(headline) })),
      h('div', { class: 'im-hero-cell' }, h('span', { class: 'im-hero-k muted', text: 'Last 3 months' }), h('span', { class: 'im-trend im-trend-' + m.tr.label }, h('span', { class: 'im-trend-dot', 'aria-hidden': 'true' }), labelText), h('span', { class: 'muted im-rate', text: `${fmtSigned(m.tr.perMonth, 2)} divisions a month` })),
      h('div', { class: 'im-hero-cell' }, h('span', { class: 'im-hero-k muted', text: 'Playing like' }), h('strong', { class: 'im-hero-rank', text: rankLabel(m.current) }), h('span', { class: 'muted', text: `${L.divToRank(m.current).rr} RR into it · trend` })),
      h('div', { class: 'im-hero-cell' }, h('span', { class: 'im-hero-k muted', text: 'Games counted' }), h('strong', { class: 'im-hero-rank', text: String(m.games.length) }), h('span', { class: 'muted', text: `${m.acts.length} acts` }))
    );
  }

  function draw() {
    const { h } = UI();
    model = build(by);
    const seg = h(
      'div',
      { class: 'im-seg', role: 'tablist', 'aria-label': 'Group games by' },
      ...VIEWS.map(([k, label]) =>
        h('button', {
          class: 'im-seg-btn' + (k === by ? ' on' : '') + (k === 'game' ? ' im-seg-detail' : ''),
          type: 'button',
          role: 'tab',
          'aria-selected': String(k === by),
          'data-by': k,
          text: label,
          onclick: () => {
            by = k;
            draw();
          },
        })
      )
    );
    const head = h('div', { class: 'section-head im-head' }, h('h2', { text: 'Improvement' }), seg);
    if (!model) {
      root.replaceChildren(head, h('div', { class: 'empty' }, h('h3', { text: 'Not enough games yet' }), h('p', { class: 'muted', text: 'Play a few competitive games and come back.' })));
      return;
    }
    const plot = chart(model);
    root.replaceChildren(
      head,
      hero(model),
      h(
        'section',
        { class: 'im-card' },
        h('div', { class: 'im-sub' }, h('h3', { text: by === 'game' ? 'Every game, with a 20-game average' : `Skill score by ${UNIT[by]}` }), h('span', { class: 'muted', text: by === 'game' ? 'In rank terms. Dots: single games. Line: your last-20-games average. Shaded: how far a 20-game average moves from luck alone.' : 'In rank terms. Dots: each period’s average. Line: the smoothed trend. Shaded: normal game-to-game noise.' })),
        plot,
        h('div', { class: 'im-legend' }, h('span', { class: 'im-key im-key-line' }), h('span', { text: 'Smoothed trend' }), by !== 'game' ? h('span', { class: 'im-key im-key-dot' }) : h('span', { class: 'im-key im-key-gdot' }), h('span', { text: by === 'game' ? 'One game' : 'Period average' }), h('span', { class: 'im-key im-key-band' }), h('span', { text: 'Noise (95%)' }), by !== 'act' ? h('span', { class: 'im-key im-key-act' }) : null, by !== 'act' ? h('span', { text: 'New act' }) : null),
        table(model)
      ),
      sparklines(model),
      weights(model)
    );
    root._plot = plot;
  }

  function view() {
    if (!UI() || !L) return null;
    if (!root) root = UI().h('section', { class: 'im-root' });
    draw();
    return root;
  }

  window.ScoutImprove = {
    view,
    setData(d) {
      data = d;
      if (root) draw();
    },
    setView(k) {
      by = k;
      if (root) draw();
    },
    hoverAt(i) {
      if (root && root._plot) root._plot.showAt(i < 0 ? model.periods.length + i : i);
    },
  };
})();
