(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.ScoutImproveLogic = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Improvement tab: pure scoring and smoothing. No DOM, no clock (callers pass dates).
  //
  // Everything is measured in DIVISIONS: one rank step (Gold 2 → Gold 3) = 1.0, i.e. 100 RR.
  // Iron 1 = 0 … Immortal 3 = 23, Radiant = 24. So "+0.6" always means "six tenths of a division".
  //
  // Skill score of one game (in divisions) =
  //     W.rank  × your rank (tier + RR/100)
  //   + W.lobby × the lobby's average rank
  //   + W.perf  × (lobby average rank + how many divisions above/below that lobby you played)
  // where "how you played" is the weighted average of each stat's z-score against your own
  // baseline (mean and spread of your history), times DIV_PER_SD (1 SD of composite performance
  // ≈ 1 division; a stated assumption, see the vault README). Weights are in STAT_WEIGHTS and
  // sum to 1 with the rank parts.

  const TIERS = ['Iron', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Ascendant', 'Immortal'];
  const RADIANT = 24;

  /** Tier name + division (e.g. 'Gold', 2) + RR → divisions. Radiant → 24 + RR/100 (capped at +0.99). */
  function rankToDiv(tier, division, rr) {
    const r = Math.max(0, Math.min(99, Number(rr) || 0)) / 100;
    if (String(tier).toLowerCase() === 'radiant') return RADIANT + r;
    const t = TIERS.findIndex((x) => x.toLowerCase() === String(tier).toLowerCase());
    if (t < 0) return null;
    const d = Math.max(1, Math.min(3, Math.round(Number(division) || 1)));
    return t * 3 + (d - 1) + r;
  }

  /** Divisions → { name: 'Gold 2', rr: 40 }. Values below 0 / above Radiant are clamped. */
  function divToRank(v) {
    const x = Math.max(0, Math.min(RADIANT + 0.99, Number(v) || 0));
    const whole = Math.floor(x + 1e-9);
    const rr = Math.round((x - whole) * 100);
    if (whole >= RADIANT) return { name: 'Radiant', rr };
    return { name: `${TIERS[Math.floor(whole / 3)]} ${(whole % 3) + 1}`, rr };
  }

  /** A change in divisions as words: "+0.6 of a division", "−1.2 divisions", "no change". */
  function divText(d) {
    if (!Number.isFinite(d)) return '–';
    const a = Math.abs(d);
    if (a < 0.05) return 'no change';
    const sign = d > 0 ? '+' : '−';
    const n = a.toFixed(1);
    return a < 0.95 ? `${sign}${n} of a division` : `${sign}${n} division${n === '1.0' ? '' : 's'}`;
  }

  // Performance stats: key, label, weight, direction (+1 higher is better, −1 lower is better).
  // Rank parts carry 0.65 of the score (rank 0.40, lobby 0.25); these split the other 0.35.
  const W = Object.freeze({ rank: 0.4, lobby: 0.25 });
  const STAT_WEIGHTS = Object.freeze([
    { key: 'adr', label: 'ADR', w: 0.06, dir: 1 },
    { key: 'kd', label: 'K/D', w: 0.05, dir: 1 },
    { key: 'acs', label: 'ACS', w: 0.05, dir: 1 },
    { key: 'hs', label: 'Headshot %', w: 0.04, dir: 1 },
    { key: 'kast', label: 'KAST', w: 0.04, dir: 1 },
    { key: 'win', label: 'Win', w: 0.02, dir: 1 },
    { key: 'fk', label: 'First kills / round', w: 0.02, dir: 1 },
    { key: 'fd', label: 'First deaths / round', w: 0.02, dir: -1 },
    { key: 'econ', label: 'Damage / 1000 credits', w: 0.015, dir: 1 },
    { key: 'clutch', label: 'Clutches / round', w: 0.015, dir: 1 },
    { key: 'multi', label: 'Multikills / round', w: 0.015, dir: 1 },
    { key: 'plant', label: 'Plants + defuses / round', w: 0.005, dir: 1 },
  ]);
  const W_PERF = STAT_WEIGHTS.reduce((s, x) => s + x.w, 0); // 0.35
  const DIV_PER_SD = 1.0;

  /** Per-game stat values from one match row (see fixtures for the fields). */
  function statsOf(g) {
    const rounds = Math.max(1, g.rounds || 1);
    const spent = Math.max(1, g.creditsSpent || 1);
    return {
      adr: g.damage / rounds,
      kd: g.kills / Math.max(1, g.deaths),
      acs: g.score / rounds,
      hs: g.shots ? g.headshots / g.shots : 0,
      kast: (g.kastRounds || 0) / rounds,
      win: g.won ? 1 : 0,
      fk: (g.firstKills || 0) / rounds,
      fd: (g.firstDeaths || 0) / rounds,
      econ: (g.damage / spent) * 1000,
      clutch: (g.clutches || 0) / rounds,
      multi: (g.multikills || 0) / rounds,
      plant: ((g.plants || 0) + (g.defuses || 0)) / rounds,
    };
  }

  const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
  function sd(a) {
    if (a.length < 2) return 0;
    const m = mean(a);
    return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1));
  }

  /** Your own baseline: mean and SD of each stat across the games given. */
  function baseline(games) {
    const per = {};
    for (const s of STAT_WEIGHTS) per[s.key] = [];
    for (const g of games) {
      const st = statsOf(g);
      for (const s of STAT_WEIGHTS) per[s.key].push(st[s.key]);
    }
    const out = {};
    for (const s of STAT_WEIGHTS) out[s.key] = { mean: mean(per[s.key]), sd: sd(per[s.key]) || 1 };
    return out;
  }

  /**
   * One game's score. Returns { score, rank, lobby, perf, z: { stat: z } } — all in divisions
   * except z. z is clamped to ±3 so one wild game can't dominate.
   */
  function scoreGame(g, base) {
    const st = statsOf(g);
    const z = {};
    let comp = 0;
    for (const s of STAT_WEIGHTS) {
      const b = base[s.key];
      const v = Math.max(-3, Math.min(3, ((st[s.key] - b.mean) / (b.sd || 1)) * s.dir));
      z[s.key] = v;
      comp += s.w * v;
    }
    comp /= W_PERF;
    const perf = comp * DIV_PER_SD;
    const score = W.rank * g.rankDiv + W.lobby * g.lobbyDiv + W_PERF * (g.lobbyDiv + perf);
    return { score, rank: g.rankDiv, lobby: g.lobbyDiv, perf, z, stats: st };
  }

  // ---------- grouping into periods ----------
  const DAY = 86400000;
  /** Monday 00:00 UTC of the week of t. */
  function weekStart(t) {
    const d = new Date(t);
    const day = (d.getUTCDay() + 6) % 7;
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day);
  }
  const monthStart = (t) => {
    const d = new Date(t);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  };
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /**
   * Groups scored games into periods. by: 'month' | 'act' | 'week' | 'game'.
   * acts: [{ id, name, start, end }] (ms) for 'act'. Each period: { key, label, start, n, mean, sd, se, games }.
   * Periods with fewer than minGames games are dropped (default 3; 1 for 'game').
   */
  function groupBy(scored, by, acts, minGames) {
    const min = minGames != null ? minGames : by === 'game' ? 1 : 3;
    const map = new Map();
    for (const s of scored) {
      let key, label, start;
      if (by === 'game') {
        key = s.t;
        start = s.t;
        const d = new Date(s.t);
        label = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
      } else if (by === 'week') {
        start = weekStart(s.t);
        key = start;
        const d = new Date(start);
        label = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
      } else if (by === 'act') {
        const a = (acts || []).find((x) => s.t >= x.start && s.t < x.end);
        if (!a) continue;
        key = a.id;
        start = a.start;
        label = a.name;
      } else {
        start = monthStart(s.t);
        key = start;
        const d = new Date(start);
        label = `${MONTHS[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`;
      }
      if (!map.has(key)) map.set(key, { key, label, start, games: [] });
      map.get(key).games.push(s);
    }
    return [...map.values()]
      .filter((p) => p.games.length >= min)
      .sort((a, b) => a.start - b.start)
      .map((p) => {
        const v = p.games.map((g) => g.score);
        const m = mean(v);
        const s = sd(v);
        return { ...p, n: v.length, mean: m, sd: s, se: v.length > 1 ? s / Math.sqrt(v.length) : 0 };
      });
  }

  // ---------- smoothing ----------
  /**
   * LOESS (local linear regression with tricube weights), optionally weighted by w (e.g. games
   * per period). xs, ys, w: same length. span: share of points in each window (0..1].
   * Returns the smoothed y at each x. With 1–2 points, returns the points.
   */
  function loess(xs, ys, span, w) {
    const n = xs.length;
    if (n <= 2) return ys.slice();
    const k = Math.max(3, Math.min(n, Math.ceil((span || 0.6) * n)));
    const out = new Array(n);
    for (let i = 0; i < n; i++) {
      const d = xs.map((x) => Math.abs(x - xs[i]));
      const h = d.slice().sort((a, b) => a - b)[k - 1] * 1.0001 || 1;
      let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (let j = 0; j < n; j++) {
        const u = d[j] / h;
        if (u >= 1) continue;
        const t = (1 - u * u * u) ** 3 * (w ? w[j] : 1);
        sw += t;
        sx += t * xs[j];
        sy += t * ys[j];
        sxx += t * xs[j] * xs[j];
        sxy += t * xs[j] * ys[j];
      }
      const mx = sx / sw;
      const my = sy / sw;
      const vx = sxx / sw - mx * mx;
      const b = vx > 1e-12 ? (sxy / sw - mx * my) / vx : 0;
      out[i] = my + b * (xs[i] - mx);
    }
    return out;
  }

  /** Trailing moving average of the last k values (used for the per-game detail line). */
  function movingAverage(ys, k) {
    const out = [];
    let s = 0;
    for (let i = 0; i < ys.length; i++) {
      s += ys[i];
      if (i >= k) s -= ys[i - k];
      out.push(s / Math.min(i + 1, k));
    }
    return out;
  }

  /**
   * The noise band: where a period's average lands from game-to-game luck alone, around the
   * smoothed curve. gameSd: SD of single-game scores around the curve. ±z·gameSd/√n per period.
   */
  function noiseBand(periods, smooth, gameSd, z) {
    const k = z || 1.96;
    return periods.map((p, i) => {
      const half = (k * gameSd) / Math.sqrt(Math.max(1, p.n));
      return { lo: smooth[i] - half, hi: smooth[i] + half };
    });
  }

  /** SD of single-game scores around their period's mean (pooled), so trend isn't counted as noise. */
  function pooledGameSd(periods) {
    let ss = 0, df = 0;
    for (const p of periods) {
      if (p.n < 2) continue;
      ss += p.sd * p.sd * (p.n - 1);
      df += p.n - 1;
    }
    return df ? Math.sqrt(ss / df) : 0;
  }

  /**
   * Trend over the last `months` months of the smoothed curve: { perMonth, change, label }.
   * label is 'improving' / 'dropping' when the change is bigger than what noise explains
   * (2 standard errors of the difference between the two ends), else 'flat'.
   */
  function trend(periods, smooth, gameSd, months) {
    const m = months || 3;
    if (periods.length < 2) return { perMonth: 0, change: 0, label: 'flat', months: 0 };
    const last = periods[periods.length - 1];
    const cutoff = last.start - m * 30.44 * DAY;
    let i0 = periods.findIndex((p) => p.start >= cutoff);
    if (i0 < 0 || i0 >= periods.length - 1) i0 = Math.max(0, periods.length - 2);
    const span = (last.start - periods[i0].start) / (30.44 * DAY) || 1;
    const change = smooth[smooth.length - 1] - smooth[i0];
    const nA = periods.slice(i0, i0 + 1).reduce((s, p) => s + p.n, 0);
    const nB = last.n;
    const se = gameSd * Math.sqrt(1 / Math.max(1, nA) + 1 / Math.max(1, nB));
    const label = Math.abs(change) < Math.max(0.1, 2 * se) ? 'flat' : change > 0 ? 'improving' : 'dropping';
    return { perMonth: change / span, change, label, months: span };
  }

  /** Nice y-axis range zoomed to the data (and band), padded, in divisions; ticks every step. */
  function yRange(values, minSpan) {
    const v = values.filter(Number.isFinite);
    if (!v.length) return { lo: 0, hi: 1, step: 0.5, ticks: [0, 0.5, 1] };
    let lo = Math.min(...v);
    let hi = Math.max(...v);
    const span0 = Math.max(minSpan || 0.6, hi - lo);
    const mid = (lo + hi) / 2;
    lo = mid - span0 * 0.6;
    hi = mid + span0 * 0.6;
    const raw = (hi - lo) / 5;
    const step = [0.1, 0.2, 0.25, 0.5, 1, 2, 3].find((s) => s >= raw) || 3;
    lo = Math.floor(lo / step) * step;
    hi = Math.ceil(hi / step) * step;
    const ticks = [];
    for (let x = lo; x <= hi + 1e-9; x += step) ticks.push(Math.round(x * 1000) / 1000);
    return { lo, hi, step, ticks };
  }

  /** Each stat's contribution (in divisions) per period: W_stat/W_PERF·z·DIV_PER_SD·W_PERF = w·z. */
  function statSeries(periods) {
    const out = {};
    for (const s of STAT_WEIGHTS) {
      out[s.key] = periods.map((p) => mean(p.games.map((g) => g.z[s.key])));
    }
    return out;
  }

  /** Which stats moved the score most between the first and the last of the given periods. */
  function drivers(periods) {
    if (periods.length < 2) return [];
    const series = statSeries(periods);
    return STAT_WEIGHTS.map((s) => {
      const a = series[s.key][0];
      const b = series[s.key][series[s.key].length - 1];
      return { key: s.key, label: s.label, w: s.w, dz: b - a, divs: s.w * (b - a) * DIV_PER_SD };
    }).sort((x, y) => Math.abs(y.divs) - Math.abs(x.divs));
  }

  return {
    TIERS, RADIANT, W, STAT_WEIGHTS, W_PERF, DIV_PER_SD,
    rankToDiv, divToRank, divText, statsOf, baseline, scoreGame, mean, sd,
    weekStart, monthStart, groupBy, loess, movingAverage, noiseBand, pooledGameSd, trend, yRange, statSeries, drivers,
  };
});
