(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.ScoutImproveFixtures = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // MADE-UP sample history for the Improvement tab (vault only): about 14 months of
  // competitive games across seven acts, generated from a fixed seed so every run (and every
  // screenshot) is the same. The player starts around Gold 3, stalls, climbs in the middle of
  // 2026, dips, then climbs again — improvement that isn't a straight line.

  const DAY = 86400000;
  const D = (y, m, d) => Date.UTC(y, m - 1, d);
  // Act dates are approximate stand-ins, not Riot's calendar.
  const ACTS = [
    { id: 'v25a6', name: 'V25 Act 6', start: D(2025, 10, 22), end: D(2026, 1, 7) },
    { id: 'v26a1', name: 'V26 Act 1', start: D(2026, 1, 7), end: D(2026, 3, 4) },
    { id: 'v26a2', name: 'V26 Act 2', start: D(2026, 3, 4), end: D(2026, 4, 29) },
    { id: 'v26a3', name: 'V26 Act 3', start: D(2026, 4, 29), end: D(2026, 6, 24) },
    { id: 'v26a4', name: 'V26 Act 4', start: D(2026, 6, 24), end: D(2026, 8, 19) },
    { id: 'v26a5', name: 'V26 Act 5', start: D(2026, 8, 19), end: D(2026, 10, 14) },
    { id: 'v26a6', name: 'V26 Act 6', start: D(2026, 10, 14), end: D(2027, 1, 6) },
  ];
  const NOW = D(2026, 12, 17) + 20 * 3600000;

  function rng(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const gauss = (r) => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());

  // "True" skill in divisions over time: plateau, climb, dip, climb.
  function skillAt(t) {
    const m = (t - D(2025, 10, 22)) / (30.44 * DAY); // months since start
    let s = 11.1 + 0.05 * m; // Gold 3, slow drift
    s += 1.5 / (1 + Math.exp(-(m - 7.2) * 1.4)); // mid-2026 climb
    s -= 0.55 * Math.exp(-((m - 10.3) ** 2) / 0.9); // a slump around Sep
    s += 0.5 / (1 + Math.exp(-(m - 13) * 2)); // late climb
    return s;
  }

  const MAPS = ['Ascent', 'Bind', 'Haven', 'Lotus', 'Sunset', 'Pearl', 'Abyss', 'Corrode'];
  const AGENTS = ['Jett', 'Raze', 'Omen', 'Sova', 'Killjoy', 'Fade', 'Clove'];

  function games() {
    const r = rng(20261217);
    const out = [];
    let rankDiv = 11.0;
    for (let t = D(2025, 10, 22); t < NOW; t += DAY) {
      // play on ~55% of days, 1–6 games, fewer in a summer break
      const d = new Date(t);
      const summer = d.getUTCMonth() === 6 && d.getUTCDate() < 15;
      if (r() > (summer ? 0.15 : 0.55)) continue;
      const nGames = 1 + Math.floor(r() * 5);
      for (let k = 0; k < nGames; k++) {
        const at = t + (17 + k) * 3600000 + Math.floor(r() * 2400000);
        if (at > NOW) break;
        const s = skillAt(at);
        const lobbyDiv = rankDiv + gauss(r) * 0.35;
        const edge = (s - lobbyDiv) * 0.55 + gauss(r) * 0.95; // how well you played vs this lobby (SD-ish units)
        const won = r() < 1 / (1 + Math.exp(-(edge * 0.9)));
        const rounds = won ? 13 + Math.floor(r() * 6) : 13 + Math.floor(r() * 8);
        const kills = Math.max(2, Math.round(rounds * (0.72 + 0.17 * edge + 0.05 * gauss(r))));
        const deaths = Math.max(4, Math.round(rounds * (0.72 - 0.11 * edge + 0.05 * gauss(r))));
        const damage = Math.max(900, Math.round(rounds * (138 + 27 * edge + 10 * gauss(r))));
        const score = Math.round(rounds * (205 + 45 * edge + 15 * gauss(r)));
        const shots = Math.round(kills * (5.5 + r() * 1.5));
        const hsRate = Math.max(0.08, Math.min(0.42, 0.17 + 0.006 * (s - 11) + 0.02 * edge + 0.03 * gauss(r)));
        const g = {
          t: at,
          map: MAPS[Math.floor(r() * MAPS.length)],
          agent: AGENTS[Math.floor(r() * AGENTS.length)],
          won,
          rounds,
          kills,
          deaths,
          damage,
          score,
          shots,
          headshots: Math.round(shots * hsRate),
          kastRounds: Math.min(rounds, Math.round(rounds * Math.max(0.4, Math.min(0.95, 0.7 + 0.06 * edge + 0.05 * gauss(r))))),
          firstKills: Math.max(0, Math.round(rounds * (0.11 + 0.035 * edge) + gauss(r))),
          firstDeaths: Math.max(0, Math.round(rounds * (0.11 - 0.03 * edge) + gauss(r))),
          clutches: Math.max(0, Math.round(0.6 + 0.4 * edge + gauss(r) * 0.7)),
          multikills: Math.max(0, Math.round(rounds * (0.12 + 0.04 * edge) + gauss(r))),
          plants: Math.max(0, Math.round(1.2 + gauss(r))),
          defuses: Math.max(0, Math.round(0.6 + gauss(r) * 0.6)),
          creditsSpent: Math.round(rounds * (3100 + 300 * gauss(r))),
          rankDiv: Math.round(rankDiv * 100) / 100,
          lobbyDiv: Math.round(lobbyDiv * 100) / 100,
        };
        out.push(g);
        // RR moves with results, drifting toward true skill (MMR pull)
        const rr = (won ? 19 : -17) + (s - rankDiv) * 6 + gauss(r) * 3;
        rankDiv = Math.max(0, rankDiv + rr / 100);
      }
    }
    return out;
  }

  return { ACTS, NOW, games, skillAt };
});
