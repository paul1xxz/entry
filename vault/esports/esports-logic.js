(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.ScoutEsportsLogic = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Esports tab (vault): pure helpers. No DOM, no clock: callers pass `now` (ms).
  //
  // Model (what the adapter produces, see esports-adapter.js):
  //   team    { id, name, code, region, color }
  //   player  { id, handle, team, role, country, agents: [name], settings?: { dpi, sens, crosshair } }
  //   event   { id, name, kind: 'league'|'masters'|'champions', region?, groups?: { name: [teamId] }, bracket?: [{ round, matchIds }] }
  //   match   { id, event, stage, group?, bestOf, start, teams: [idA, idB], state?: 'live'|'upcoming'|'done',
  //             maps: [{ name, pick: 0|1|'decider', score: [a, b], done, players?: [[row×5], [row×5]] }],
  //             veto?: [{ team: 0|1|null, action: 'ban'|'pick'|'decider', map }], stream? }
  //   row     { player, agent, k, d, a, acs, adr, kast, hs, fk, fd }

  const MIN = 60000, HOUR = 3600000, DAY = 86400000;

  /** Maps won by each side, counting finished maps only. */
  function mapWins(m) {
    const w = [0, 0];
    for (const mp of m.maps || []) {
      if (!mp.done) continue;
      if (mp.score[0] > mp.score[1]) w[0]++;
      else if (mp.score[1] > mp.score[0]) w[1]++;
    }
    return w;
  }

  /** 'done' once a side has won the series, 'live' after the start time, else 'upcoming'. An explicit state wins. */
  function matchState(m, now) {
    if (m.state) return m.state;
    const need = Math.ceil((m.bestOf || 3) / 2);
    const w = mapWins(m);
    if (w[0] >= need || w[1] >= need) return 'done';
    return now >= m.start ? 'live' : 'upcoming';
  }

  /** Index (0/1) of the series winner, or null. */
  function winner(m) {
    const need = Math.ceil((m.bestOf || 3) / 2);
    const w = mapWins(m);
    return w[0] >= need ? 0 : w[1] >= need ? 1 : null;
  }

  /** "in 2d 4h", "in 3h 12m", "in 45m", "starting now", or "LIVE"/"" for other states. */
  function countdown(start, now) {
    const ms = start - now;
    if (ms <= 0) return 'starting now';
    if (ms < MIN) return 'in under a minute';
    const d = Math.floor(ms / DAY), h = Math.floor((ms % DAY) / HOUR), mi = Math.floor((ms % HOUR) / MIN);
    if (d) return `in ${d}d ${h}h`;
    if (h) return `in ${h}h ${String(mi).padStart(2, '0')}m`;
    return `in ${mi}m`;
  }

  /** How often a countdown on screen needs redrawing (ms), or 0 when nothing is within 2 days. */
  function tickEvery(matches, now) {
    let soonest = Infinity;
    for (const m of matches) if (matchState(m, now) === 'upcoming') soonest = Math.min(soonest, m.start - now);
    if (!Number.isFinite(soonest) || soonest > 2 * DAY) return 0;
    return soonest < HOUR ? 15000 : 60000;
  }

  /**
   * Group standings from finished matches. Sorted by series wins, then map difference, then
   * round difference, then head-to-head. Rows: { team, w, l, mw, ml, rw, rl, md, rd, form: ['W','L',…] (latest last) }.
   */
  function standings(matches, teamIds, now) {
    const row = new Map(teamIds.map((t) => [t, { team: t, w: 0, l: 0, mw: 0, ml: 0, rw: 0, rl: 0, form: [] }]));
    const h2h = new Map();
    const done = matches.filter((m) => matchState(m, now) === 'done' && m.teams.every((t) => row.has(t))).sort((a, b) => a.start - b.start);
    for (const m of done) {
      const wi = winner(m);
      const [a, b] = m.teams.map((t) => row.get(t));
      const mw = mapWins(m);
      a.mw += mw[0]; a.ml += mw[1]; b.mw += mw[1]; b.ml += mw[0];
      for (const mp of m.maps) if (mp.done) { a.rw += mp.score[0]; a.rl += mp.score[1]; b.rw += mp.score[1]; b.rl += mp.score[0]; }
      const win = wi === 0 ? a : b, lose = wi === 0 ? b : a;
      win.w++; lose.l++;
      win.form.push('W'); lose.form.push('L');
      h2h.set(`${win.team}>${lose.team}`, true);
    }
    const rows = [...row.values()].map((r) => ({ ...r, md: r.mw - r.ml, rd: r.rw - r.rl, form: r.form.slice(-5) }));
    rows.sort((x, y) => y.w - x.w || x.l - y.l || y.md - x.md || y.rd - x.rd || (h2h.get(`${x.team}>${y.team}`) ? -1 : h2h.get(`${y.team}>${x.team}`) ? 1 : 0) || String(x.team).localeCompare(String(y.team)));
    return rows.map((r, i) => ({ ...r, pos: i + 1 }));
  }

  /** Spoiler-free: what to show for a match's score. revealed: Set of match ids the user chose to see. */
  function scoreView(m, now, spoilerFree, revealed) {
    const st = matchState(m, now);
    if (st === 'upcoming') return { state: st, hidden: false, text: 'vs' };
    if (spoilerFree && !(revealed && revealed.has(m.id))) return { state: st, hidden: true, text: '– : –' };
    const w = mapWins(m);
    return { state: st, hidden: false, text: `${w[0]} : ${w[1]}`, wins: w, winner: st === 'done' ? winner(m) : null };
  }

  /** Favourites first (keeping the order otherwise). */
  function favouritesFirst(matches, favs) {
    const f = new Set(favs || []);
    const hit = (m) => m.teams.some((t) => f.has(t));
    return matches.filter(hit).concat(matches.filter((m) => !hit(m)));
  }

  /**
   * Pick'em: picks { matchId: teamId }. 10 points per correct winner, +2 for each correct pick
   * after three in a row.
   * Returns { points, correct, wrong, pending, accuracy, streak, best, history: [{ id, pick, right }] }.
   */
  function pickemScore(matches, picks, now) {
    const byId = new Map(matches.map((m) => [m.id, m]));
    const decided = Object.entries(picks || {})
      .map(([id, pick]) => ({ m: byId.get(id), pick }))
      .filter((x) => x.m)
      .sort((a, b) => a.m.start - b.m.start);
    let points = 0, correct = 0, wrong = 0, pending = 0, streak = 0, best = 0;
    const history = [];
    for (const { m, pick } of decided) {
      if (matchState(m, now) !== 'done') { pending++; continue; }
      const right = m.teams[winner(m)] === pick;
      if (right) {
        correct++;
        streak++;
        points += 10 + (streak > 3 ? 2 : 0);
      } else {
        wrong++;
        streak = 0;
      }
      best = Math.max(best, streak);
      history.push({ id: m.id, pick, right });
    }
    const n = correct + wrong;
    return { points, correct, wrong, pending, accuracy: n ? correct / n : 0, streak, best, history };
  }

  /** A pick can be made or changed until the match starts. */
  const canPick = (m, now) => matchState(m, now) === 'upcoming';

  /** Per-player totals across maps: { player, maps, k, d, a, acs, adr, kast, hs, fk, fd, kd, rating } (averages per map, rating ≈ VLR-style blend). */
  function playerTotals(rows) {
    const by = new Map();
    for (const r of rows) {
      if (!by.has(r.player)) by.set(r.player, { player: r.player, maps: 0, k: 0, d: 0, a: 0, acs: 0, adr: 0, kast: 0, hs: 0, fk: 0, fd: 0, agents: {} });
      const t = by.get(r.player);
      t.maps++;
      for (const k of ['k', 'd', 'a', 'acs', 'adr', 'kast', 'hs', 'fk', 'fd']) t[k] += r[k] || 0;
      t.agents[r.agent] = (t.agents[r.agent] || 0) + 1;
    }
    return [...by.values()].map((t) => {
      const n = t.maps;
      const out = { ...t, acs: t.acs / n, adr: t.adr / n, kast: t.kast / n, hs: t.hs / n, kd: t.k / Math.max(1, t.d) };
      out.rating = rating(out);
      return out;
    });
  }

  /** A simple 0.5–1.6 rating from ACS, K/D, KAST and ADR (1.00 ≈ average pro). Not VLR's formula. */
  function rating(t) {
    const r = 0.3 * (t.acs / 200) + 0.25 * Math.min(2.5, t.kd) + 0.25 * (t.kast / 0.72) + 0.2 * (t.adr / 135);
    return Math.round(r * 100) / 100;
  }

  /** Team's last n results: [{ id, opp, won, score }] latest first. */
  function teamForm(matches, teamId, now, n) {
    return matches
      .filter((m) => m.teams.includes(teamId) && matchState(m, now) === 'done')
      .sort((a, b) => b.start - a.start)
      .slice(0, n || 5)
      .map((m) => {
        const i = m.teams.indexOf(teamId);
        const w = mapWins(m);
        return { id: m.id, opp: m.teams[1 - i], won: winner(m) === i, score: `${w[i]}–${w[1 - i]}` };
      });
  }

  /** Matches on the same local day, grouped: [{ day: 'YYYY-MM-DD', matches }]. tz offset in minutes (Date#getTimezoneOffset). */
  function byDay(matches, tzOffsetMin) {
    const off = (tzOffsetMin || 0) * MIN;
    const map = new Map();
    for (const m of matches.slice().sort((a, b) => a.start - b.start)) {
      const day = new Date(m.start - off).toISOString().slice(0, 10);
      if (!map.has(day)) map.set(day, []);
      map.get(day).push(m);
    }
    return [...map.entries()].map(([day, ms]) => ({ day, matches: ms }));
  }

  return { mapWins, matchState, winner, countdown, tickEvery, standings, scoreView, favouritesFirst, pickemScore, canPick, playerTotals, rating, teamForm, byDay };
});
