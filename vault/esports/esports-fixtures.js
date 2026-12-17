(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.ScoutEsportsFixtures = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // MADE-UP sample data for the Esports tab (vault only). Team names are the VCT partner teams
  // so the screens look familiar; every player handle, result, stat, setting and news line is
  // invented and generated from a fixed seed. The clock is frozen at NOW (a Saturday in the
  // middle of a league stage) so live, upcoming and finished matches all show.

  const HOUR = 3600000, DAY = 86400000;
  const NOW = Date.UTC(2026, 6, 18, 18, 40);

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

  const LEAGUES = {
    Americas: [['sen', 'Sentinels', 'SEN', '#d6002a'], ['100t', '100 Thieves', '100T', '#e2231a'], ['c9', 'Cloud9', 'C9', '#1d9bf0'], ['nrg', 'NRG', 'NRG', '#f2a900'], ['g2', 'G2 Esports', 'G2', '#e43f26'], ['lev', 'LEVIATÁN', 'LEV', '#3b82f6'], ['kru', 'KRÜ Esports', 'KRÜ', '#ff2f92'], ['loud', 'LOUD', 'LOUD', '#13d15a'], ['mibr', 'MIBR', 'MIBR', '#8a8f98'], ['fur', 'FURIA', 'FUR', '#9aa0a6'], ['eg', 'Evil Geniuses', 'EG', '#4062d9'], ['2g', '2GAME Esports', '2G', '#f97316']],
    EMEA: [['fnc', 'FNATIC', 'FNC', '#ff5900'], ['th', 'Team Heretics', 'TH', '#d4af37'], ['tl', 'Team Liquid', 'TL', '#2b6cb0'], ['vit', 'Team Vitality', 'VIT', '#f5d300'], ['kc', 'Karmine Corp', 'KC', '#00b4e6'], ['bbl', 'BBL Esports', 'BBL', '#c026d3'], ['fut', 'FUT Esports', 'FUT', '#ef4444'], ['gx', 'GIANTX', 'GX', '#7c3aed'], ['navi', 'Natus Vincere', 'NAVI', '#facc15'], ['m8', 'Gentle Mates', 'M8', '#a855f7'], ['apk', 'Apeks', 'APK', '#e11d48'], ['koi', 'Movistar KOI', 'KOI', '#6366f1']],
    Pacific: [['prx', 'Paper Rex', 'PRX', '#ff4f9a'], ['geng', 'Gen.G', 'GEN', '#b8860b'], ['drx', 'DRX', 'DRX', '#2563eb'], ['t1', 'T1', 'T1', '#e2012d'], ['zeta', 'ZETA DIVISION', 'ZETA', '#9ca3af'], ['dfm', 'DetonatioN FocusMe', 'DFM', '#1e40af'], ['rrq', 'Rex Regum Qeon', 'RRQ', '#f59e0b'], ['tln', 'TALON', 'TLN', '#dc2626'], ['ge', 'Global Esports', 'GE', '#0ea5e9'], ['ts', 'Team Secret', 'TS', '#6b7280'], ['boom', 'BOOM Esports', 'BME', '#ef4444'], ['ns', 'Nongshim RedForce', 'NS', '#dc2626']],
    China: [['edg', 'EDward Gaming', 'EDG', '#111827'], ['blg', 'Bilibili Gaming', 'BLG', '#00a1d6'], ['fpx', 'FunPlus Phoenix', 'FPX', '#ef4444'], ['te', 'Trace Esports', 'TE', '#f97316'], ['tyl', 'TYLOO', 'TYL', '#dc2626'], ['drg', 'Dragon Ranger Gaming', 'DRG', '#16a34a'], ['jdg', 'JD Gaming', 'JDG', '#e11d48'], ['wol', 'Wolves Esports', 'WOL', '#64748b'], ['tec', 'Titan Esports Club', 'TEC', '#0f766e'], ['ag', 'All Gamers', 'AG', '#b91c1c'], ['nova', 'Nova Esports', 'NOVA', '#7c3aed'], ['xlg', 'Xi Lai Gaming', 'XLG', '#2563eb']],
  };
  const COUNTRY = { Americas: ['US', 'US', 'CA', 'BR', 'AR', 'CL', 'MX'], EMEA: ['FR', 'ES', 'TR', 'GB', 'DE', 'PL', 'FI', 'SE'], Pacific: ['KR', 'KR', 'JP', 'SG', 'PH', 'ID', 'TH'], China: ['CN', 'CN', 'CN'] };
  const MAPS = ['Abyss', 'Ascent', 'Bind', 'Corrode', 'Haven', 'Lotus', 'Sunset'];
  const ROLES = [
    ['Duelist', ['Jett', 'Raze', 'Neon', 'Waylay']],
    ['Initiator', ['Sova', 'Fade', 'Tejo', 'Breach']],
    ['Controller', ['Omen', 'Viper', 'Astra', 'Clove']],
    ['Sentinel', ['Cypher', 'Killjoy', 'Vyse', 'Deadlock']],
    ['Flex', ['KAY/O', 'Harbor', 'Gekko', 'Skye']],
  ];
  const SYL = ['ka', 'zen', 'ro', 'vex', 'mi', 'lo', 'shi', 'dra', 'nu', 'kai', 'ty', 'rix', 'sol', 'ash', 'qu', 'mo', 'ven', 'jin', 'el', 'ox', 'pyr', 'ze', 'ba', 'li', 'fyn', 'tor', 'ae', 'gro', 'hex', 'wun'];

  function build() {
    const r = rng(7182026);
    const pick = (a) => a[Math.floor(r() * a.length)];
    const shuffle = (a) => {
      const x = a.slice();
      for (let i = x.length - 1; i > 0; i--) {
        const j = Math.floor(r() * (i + 1));
        [x[i], x[j]] = [x[j], x[i]];
      }
      return x;
    };
    const teams = [], players = [], events = [], matches = [];
    const strength = {};
    const skill = {};
    const usedHandles = new Set();
    const handle = () => {
      for (;;) {
        let h = pick(SYL) + pick(SYL) + (r() < 0.35 ? pick(SYL) : '');
        if (r() < 0.25) h = h.charAt(0).toUpperCase() + h.slice(1);
        if (r() < 0.15) h += pick(['x', '0', '1', 'z', 'v']);
        if (!usedHandles.has(h.toLowerCase())) {
          usedHandles.add(h.toLowerCase());
          return h;
        }
      }
    };
    for (const [region, list] of Object.entries(LEAGUES)) {
      for (const [id, name, code, color] of list) {
        teams.push({ id, name, code, region, color });
        strength[id] = 0.8 + r() * 0.6;
        ROLES.forEach(([role, agents], i) => {
          const pid = `${id}-${i}`;
          skill[pid] = 0.85 + r() * 0.35;
          players.push({
            id: pid,
            handle: handle(),
            team: id,
            role,
            country: pick(COUNTRY[region]),
            agents: shuffle(agents).slice(0, 3),
            settings: { dpi: pick([400, 800, 800, 1600]), sens: Math.round((0.18 + r() * 0.5) * 1000) / 1000, crosshair: `0;P;c;${1 + Math.floor(r() * 7)};h;0;0l;${2 + Math.floor(r() * 3)};0o;${Math.floor(r() * 3)};0a;1;0f;0;1b;0` },
          });
        });
      }
    }
    const roster = (t) => players.filter((p) => p.team === t);

    let seq = 0;
    function series(event, stage, a, b, start, bestOf, opts) {
      const o = opts || {};
      const id = `m${++seq}`;
      const pool = shuffle(MAPS);
      const veto = [];
      const order = bestOf === 5
        ? [[0, 'ban'], [1, 'ban'], [0, 'pick'], [1, 'pick'], [0, 'pick'], [1, 'pick'], [null, 'decider']]
        : [[0, 'ban'], [1, 'ban'], [0, 'pick'], [1, 'pick'], [0, 'ban'], [1, 'ban'], [null, 'decider']];
      const planned = [];
      for (const [team, action] of order) {
        const map = pool.shift();
        veto.push({ team, action, map });
        if (action !== 'ban') planned.push({ name: map, pick: team == null ? 'decider' : team });
      }
      const m = { id, event, stage, group: o.group, bestOf, start, teams: [a, b], veto, maps: [], stream: o.stream || 'twitch', plannedMaps: planned.map((x) => x.name) };
      if (start > NOW && !o.live) {
        matches.push(m);
        return m;
      }
      const need = Math.ceil(bestOf / 2);
      const wins = [0, 0];
      const pa = strength[a] / (strength[a] + strength[b]);
      for (let i = 0; i < planned.length && wins[0] < need && wins[1] < need; i++) {
        const mp = { ...planned[i] };
        const liveMap = o.live && i === o.liveMap;
        const aWins = r() < pa + (r() - 0.5) * 0.25;
        const lose = Math.floor(r() * 11) + (r() < 0.3 ? 2 : 0);
        const win = lose >= 12 ? lose + 2 : 13;
        if (liveMap) {
          mp.score = o.liveScore.slice();
          mp.done = false;
        } else {
          mp.score = aWins ? [win, lose] : [lose, win];
          mp.done = true;
          wins[aWins ? 0 : 1]++;
        }
        const rounds = mp.score[0] + mp.score[1];
        mp.players = [0, 1].map((side) =>
          roster(m.teams[side]).map((p) => {
            const won = mp.score[side] > mp.score[1 - side];
            const f = skill[p.id] * (won ? 1.12 : 0.9) * (0.8 + r() * 0.45);
            return {
              player: p.id,
              agent: pick(p.agents),
              k: Math.max(2, Math.round(rounds * 0.72 * f)),
              d: Math.max(3, Math.round(rounds * (0.78 - (f - 1) * 0.5) * (0.85 + r() * 0.3))),
              a: Math.round(rounds * (0.25 + r() * 0.25)),
              acs: Math.round(200 * f + r() * 30 - 15),
              adr: Math.round(132 * f + r() * 20 - 10),
              kast: Math.min(0.95, Math.max(0.45, 0.72 * (0.85 + (f - 1) * 0.6) + r() * 0.08)),
              hs: Math.min(0.45, Math.max(0.12, 0.25 + (r() - 0.5) * 0.14)),
              fk: Math.round(rounds * 0.1 * f * (0.5 + r())),
              fd: Math.round(rounds * 0.1 * (0.5 + r())),
            };
          })
        );
        m.maps.push(mp);
        if (liveMap) break;
      }
      if (o.live) m.state = 'live';
      matches.push(m);
      return m;
    }

    // ---- league stage: two groups of six, five weeks of round robin; week 5 is today ----
    const KICK = { China: 7, Pacific: 9, EMEA: 17, Americas: 21 };
    const week1 = Date.UTC(2026, 5, 20); // Saturday of week 1
    for (const [region, list] of Object.entries(LEAGUES)) {
      const ids = list.map((x) => x[0]);
      const groups = { Alpha: ids.filter((_, i) => i % 2 === 0), Omega: ids.filter((_, i) => i % 2 === 1) };
      const evId = `${region.toLowerCase()}-s2`;
      const ev = { id: evId, name: `VCT ${region} Stage 2`, short: region, kind: 'league', region, groups };
      events.push(ev);
      for (const [gname, g] of Object.entries(groups)) {
        const arr = g.slice();
        for (let wk = 0; wk < 5; wk++) {
          for (let k = 0; k < 3; k++) {
            const a = arr[k], b = arr[5 - k];
            const dayOff = wk * 7 + (gname === 'Alpha' ? 0 : 1) - (k === 2 ? 1 : 0);
            const start = week1 + dayOff * DAY + (KICK[region] + (k === 1 ? 3 : 0)) * HOUR;
            const live = region === 'EMEA' && wk === 4 && gname === 'Alpha' && k === 0;
            series(evId, `Week ${wk + 1}`, a, b, start, 3, { group: gname, live, liveMap: 1, liveScore: [7, 5], stream: region === 'China' ? 'youtube' : 'twitch' });
          }
          arr.splice(1, 0, arr.pop());
        }
      }
      ev.playoffs = [
        { round: 'Upper quarterfinals', start: week1 + 35 * DAY + KICK[region] * HOUR, n: 4 },
        { round: 'Upper semifinals', start: week1 + 37 * DAY + KICK[region] * HOUR, n: 2 },
        { round: 'Upper final', start: week1 + 41 * DAY + KICK[region] * HOUR, n: 1 },
        { round: 'Grand final', start: week1 + 43 * DAY + KICK[region] * HOUR, n: 1 },
      ];
    }

    // ---- Masters (finished): 8-team double elimination ----
    const mt = ['prx', 'fnc', 'sen', 'edg', 'th', 'geng', 'g2', 'blg'];
    const ev = { id: 'masters', name: 'Masters', short: 'Masters', kind: 'masters', bracket: [] };
    events.push(ev);
    let t0 = Date.UTC(2026, 5, 6, 12);
    const wonBy = (m) => {
      const w = [0, 0];
      for (const x of m.maps) if (x.done) w[x.score[0] > x.score[1] ? 0 : 1]++;
      return w[0] > w[1] ? 0 : 1;
    };
    const W = (m) => m.teams[wonBy(m)];
    const L = (m) => m.teams[1 - wonBy(m)];
    const round = (name, pairs, bo) => {
      const ms = pairs.map(([a, b], i) => series('masters', name, a, b, t0 + i * 4 * HOUR, bo || 3, { stream: 'youtube' }));
      ev.bracket.push({ round: name, side: /Lower/.test(name) ? 'lower' : /Grand/.test(name) ? 'final' : 'upper', matchIds: ms.map((m) => m.id) });
      t0 += DAY;
      return ms;
    };
    const uq = round('Upper quarterfinals', [[mt[0], mt[7]], [mt[3], mt[4]], [mt[1], mt[6]], [mt[2], mt[5]]]);
    const us = round('Upper semifinals', [[W(uq[0]), W(uq[1])], [W(uq[2]), W(uq[3])]]);
    const l1 = round('Lower round 1', [[L(uq[0]), L(uq[1])], [L(uq[2]), L(uq[3])]]);
    const l2 = round('Lower round 2', [[L(us[1]), W(l1[0])], [L(us[0]), W(l1[1])]]);
    const uf = round('Upper final', [[W(us[0]), W(us[1])]]);
    const l3 = round('Lower semifinal', [[W(l2[0]), W(l2[1])]]);
    const lf = round('Lower final', [[L(uf[0]), W(l3[0])]], 5);
    round('Grand final', [[W(uf[0]), W(lf[0])]], 5);

    // ---- Champions (upcoming): four groups of four ----
    const champs = { id: 'champions', name: 'Champions', short: 'Champions', kind: 'champions', start: Date.UTC(2026, 8, 12), groups: { A: ['prx', 'sen', 'fnc', 'edg'], B: ['geng', 'th', 'g2', 'blg'], C: ['drx', 'lev', 'vit', 'te'], D: ['t1', 'nrg', 'kc', 'fpx'] } };
    events.push(champs);
    Object.entries(champs.groups).forEach(([g, ids], gi) => {
      series('champions', `Group ${g} · Opening`, ids[0], ids[3], champs.start + gi * DAY + 10 * HOUR, 3, { group: g, stream: 'youtube' });
      series('champions', `Group ${g} · Opening`, ids[1], ids[2], champs.start + gi * DAY + 14 * HOUR, 3, { group: g, stream: 'youtube' });
    });

    const news = [
      { id: 'n1', at: NOW - 3 * HOUR, tag: 'EMEA', title: 'Week 5 decides the last EMEA playoff spots', blurb: 'Three teams in Group Alpha can still finish second. The tiebreakers come down to map difference.' },
      { id: 'n2', at: NOW - 20 * HOUR, tag: 'Americas', title: 'Americas playoff bracket to be drawn Sunday', blurb: 'The top four from each group go through; group winners pick their quarterfinal opponents.' },
      { id: 'n3', at: NOW - 2 * DAY, tag: 'Patch', title: 'Competitive patch locked for the rest of Stage 2', blurb: 'Leagues stay on the same patch until the end of playoffs; Corrode stays in the pool.' },
      { id: 'n4', at: NOW - 3 * DAY, tag: 'Champions', title: 'Champions group draw: four groups of four', blurb: 'Opening matches start 12 September. The Masters winner is seeded first in Group A.' },
      { id: 'n5', at: NOW - 5 * DAY, tag: 'Pacific', title: 'Pacific: rookies top the first-kill charts', blurb: 'Two first-year duelists lead the league in first kills per round after four weeks.' },
      { id: 'n6', at: NOW - 8 * DAY, tag: 'China', title: 'China Stage 2 moves to a Saturday double-header', blurb: 'Two series per group each match day, starting at 15:00 local time.' },
    ];

    // Picks already made, for the pick'em screens: six finished EMEA matches (four right, two wrong)
    const done = matches.filter((m) => m.event === 'emea-s2' && m.start < NOW - DAY && m.maps.length).slice(-6);
    const picks = {};
    done.forEach((m, i) => {
      picks[m.id] = i % 3 === 2 ? L(m) : W(m);
    });
    // and two upcoming ones
    matches.filter((m) => m.start > NOW && m.event.endsWith('-s2')).sort((a, b) => a.start - b.start).slice(0, 2).forEach((m) => {
      picks[m.id] = m.teams[0];
    });

    return { now: NOW, teams, players, events, matches, news, picks, favourites: ['fnc', 'sen'] };
  }

  return { NOW, build };
});
