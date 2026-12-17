'use strict';
// Made-up sample data so the app can be looked at without the game running.
// Every player name and skin here is invented.

const started = Date.now();
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const rank = (tier, rr, wins, games, peak) => ({ tier, rr, wins, games, peak: peak || tier });
const player = (name, tag, agent, level, r, form, extra = {}) =>
  Object.assign(
    { isSelf: false, inParty: false, hidden: false, name, tag, agent: { name: agent, icon: null }, state: 'locked', level, rank: r, form, group: null, ref: null, suspect: null },
    extra
  );

// A small seeded random number generator, so the sample data is the same every time.
function seeded(seed) {
  let x = (seed * 2654435761) % 4294967296 || 1;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 4294967296;
  };
}
const pick = (rnd, list) => list[Math.floor(rnd() * list.length)];
const round2 = (v) => Math.round(v * 100) / 100;

// ----- Your past matches (the Matches page) -----
// [mode, map, hours ago, your agent, rounds you won, rounds they won]; deathmatch has no rounds.
const PAST = [
  ['Competitive', 'Ascent', 2, 'Sova', 13, 9],
  ['Unrated', 'Lotus', 5, 'Sova', 10, 13],
  ['Deathmatch', 'Bind', 6, 'Jett', null, null],
  ['Swiftplay', 'Sunset', 8, 'Fade', 5, 3],
  ['Competitive', 'Haven', 26, 'Sova', 11, 13],
  ['Unrated', 'Split', 29, 'Omen', 13, 6],
  ['Competitive', 'Lotus', 49, 'Sova', 13, 11],
  ['Deathmatch', 'Ascent', 51, 'Reyna', null, null],
  ['Competitive', 'Bind', 73, 'Fade', 14, 12],
  ['Swiftplay', 'Icebox', 76, 'Sova', 2, 5],
  ['Unrated', 'Haven', 82, 'Sova', 13, 8],
  ['Competitive', 'Split', 98, 'Omen', 9, 13],
  ['Deathmatch', 'Lotus', 100, 'Jett', null, null],
  ['Competitive', 'Sunset', 121, 'Sova', 10, 13],
  ['Unrated', 'Breeze', 124, 'Sova', 13, 10],
  ['Competitive', 'Ascent', 146, 'Sova', 13, 5],
  ['Swiftplay', 'Lotus', 149, 'Gekko', 5, 4],
  ['Competitive', 'Icebox', 170, 'Sova', 13, 11],
  ['Unrated', 'Pearl', 190, 'Fade', 7, 13],
  ['Deathmatch', 'Haven', 192, 'Reyna', null, null],
  ['Competitive', 'Abyss', 215, 'Sova', 15, 15],
  ['Competitive', 'Bind', 240, 'Sova', 12, 14],
  ['Unrated', 'Split', 243, 'Omen', 13, 4],
  ['Swiftplay', 'Ascent', 260, 'Sova', 4, 5],
  ['Competitive', 'Sunset', 285, 'Fade', 13, 7],
  ['Deathmatch', 'Icebox', 288, 'Jett', null, null],
  ['Competitive', 'Haven', 310, 'Sova', 8, 13],
  ['Unrated', 'Lotus', 330, 'Sova', 13, 11],
  ['Competitive', 'Breeze', 355, 'Omen', 13, 10],
  ['Competitive', 'Pearl', 380, 'Sova', 6, 13],
];
const PAGE = 15;
const AGENT_POOL = ['Sova', 'Omen', 'Jett', 'Killjoy', 'Sage', 'Reyna', 'Cypher', 'Raze', 'Viper', 'Breach', 'Fade', 'Skye', 'Chamber', 'Gekko', 'Clove', 'Neon', 'Astra', 'KAY/O', 'Harbor', 'Deadlock', 'Iso', 'Yoru', 'Phoenix', 'Brimstone', 'Vyse', 'Tejo'];
const NAME_POOL = [
  ['Brackish', 'tide'], ['ovenmitt', 'NA1'], ['Tessellate', 'hex'], ['noodlearm', '7777'], ['Half Past Six', 'late'], ['gravel', 'road'],
  ['lampwick', '0310'], ['Cinder Toad', 'frog'], ['mossbank', 'NA1'], ['Velvet Fog', '222'], ['orchard', 'pear'], ['tin whistle', 'toot'],
  ['Dune Hare', 'sand'], ['pocketknife', '4040'], ['Low Tide', 'moon'], ['marigold', 'NA2'], ['Coat Hanger', 'zzz'], ['paperweight', '1kg'],
];
const SELF = ['PaperLantern', 'moth'];
const PARTY_MATE = ['quietmango', '0421'];

// Round outcomes, so the round chips look like a real game: the winner takes the last round,
// and nobody reaches the target early.
function roundWinners(rnd, us, them) {
  const total = us + them;
  const regulation = us + them <= 24 && Math.max(us, them) <= 13;
  let head = [];
  let tail = [];
  if (us === them) {
    // a draw: 12-12 after regulation, then overtime pairs
    head = shuffled(rnd, 12, 12);
    for (let i = 12; i < us; i++) tail.push(i % 2 ? 'enemy' : 'ally', i % 2 ? 'ally' : 'enemy');
  } else if (regulation) {
    const winner = us > them ? 'ally' : 'enemy';
    head = us > them ? shuffled(rnd, us - 1, them) : shuffled(rnd, us, them - 1);
    tail = [winner];
  } else {
    // overtime: 12-12, then trade rounds, then the winner takes two in a row
    const winner = us > them ? 'ally' : 'enemy';
    const loserScore = Math.min(us, them);
    head = shuffled(rnd, 12, 12);
    for (let i = 12; i < loserScore; i++) tail.push('ally', 'enemy');
    tail.push(winner, winner);
  }
  const out = head.concat(tail);
  return out.length === total ? out : out.slice(0, total);
}
function shuffled(rnd, a, b) {
  const list = Array(a).fill('ally').concat(Array(b).fill('enemy'));
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}
function howRoundEnded(rnd) {
  const x = rnd();
  if (x < 0.58) return 'Elimination';
  if (x < 0.78) return 'Spike detonated';
  if (x < 0.92) return 'Spike defused';
  return 'Time ran out';
}

const pastCache = new Map();

/** The full made-up scoreboard for sample match n (0..29). */
function pastMatch(n) {
  if (pastCache.has(n)) return pastCache.get(n);
  const [mode, map, hoursAgo, myAgent, us, them] = PAST[n];
  const rnd = seeded(1000 + n * 7);
  const ffa = us === null;
  const roundsTotal = ffa ? 0 : us + them;
  const winners = ffa ? [] : roundWinners(rnd, us, them);
  const rounds = winners.map((w, i) => ({ n: i + 1, winner: w, how: howRoundEnded(rnd) }));

  // Ten players with different agents: you, your party member, two who hide their names, and others.
  const agents = [myAgent];
  while (agents.length < 10) {
    const a = pick(rnd, AGENT_POOL);
    if (!agents.includes(a)) agents.push(a);
  }
  const others = NAME_POOL.slice();
  const people = agents.map((agent, i) => {
    let who;
    if (i === 0) who = { isSelf: true, inParty: false, name: SELF[0], tag: SELF[1], shownName: true };
    else if (i === 1) who = { isSelf: false, inParty: true, name: PARTY_MATE[0], tag: PARTY_MATE[1], shownName: true };
    else if (i === 3 || i === 7) who = { isSelf: false, inParty: false, name: agent, tag: '', shownName: false };
    else {
      const [name, tag] = others.splice(Math.floor(rnd() * others.length), 1)[0];
      who = { isSelf: false, inParty: false, name, tag, shownName: true };
    }
    return Object.assign(who, { side: ffa ? 'all' : i < 5 ? 'ally' : 'enemy', agent: { name: agent, icon: null } });
  });

  // Numbers for each player; the winning side plays a little better.
  const allyWon = !ffa && us > them;
  const per = roundsTotal || 1;
  const rows = people.map((p) => {
    const boost = ffa ? 1 : (p.side === 'ally') === allyWon ? 1.12 : 0.92;
    const acs = Math.round((130 + rnd() * 180) * boost);
    const k = ffa ? Math.round(acs / 9 + rnd() * 6) : Math.max(1, Math.round((acs / 265) * per + rnd() * 3 - 1));
    const d = ffa ? Math.round(14 + rnd() * 16) : Math.max(1, Math.round(per * (0.55 + rnd() * 0.3)));
    const tier = Math.max(0, Math.min(27, Math.round(12 + rnd() * 6 - (mode === 'Competitive' ? 0 : 1))));
    return {
      isSelf: p.isSelf,
      inParty: p.inParty,
      name: p.name,
      tag: p.tag,
      shownName: p.shownName,
      agent: p.agent,
      tier,
      acs,
      k,
      d,
      kd: round2(k / Math.max(d, 1)),
      adr: Math.round(acs * 0.62 + rnd() * 18),
      hs: round2(0.12 + rnd() * 0.24),
      fb: 0,
      side: p.side,
    };
  });
  // First bloods: one per round, more likely for players with more kills.
  for (let r = 0; r < roundsTotal; r++) {
    const total = rows.reduce((t, x) => t + x.k, 0);
    let x = rnd() * total;
    const row = rows.find((y) => (x -= y.k) < 0) || rows[0];
    row.fb++;
  }
  const byAcs = (a, b) => b.acs - a.acs;
  const strip = (list) => list.sort(byAcs).map((r) => {
    const out = Object.assign({}, r);
    delete out.side;
    return out;
  });
  const placement = rows.slice().sort(byAcs).findIndex((r) => r.isSelf) + 1;
  const self = rows[0];
  let result = null;
  if (ffa) result = placement === 1 ? 'win' : 'loss';
  else result = us > them ? 'win' : us < them ? 'loss' : 'draw';
  const won = (side) => (result === 'draw' ? false : side === 'ally' ? result === 'win' : result === 'loss');
  const teams = ffa
    ? [{ key: 'all', title: 'Players', won: null, roundsWon: null, players: strip(rows.slice()) }]
    : [
        { key: 'ally', title: 'Your team', won: won('ally'), roundsWon: us, players: strip(rows.filter((r) => r.side === 'ally')) },
        { key: 'enemy', title: 'Enemy team', won: won('enemy'), roundsWon: them, players: strip(rows.filter((r) => r.side === 'enemy')) },
      ];
  const at = started - hoursAgo * HOUR;
  const durationMs = ffa ? 9 * 60e3 + Math.round(rnd() * 60e3) : roundsTotal * 100e3 + Math.round(rnd() * 120e3);
  const id = 'demo-' + n;
  const score = ffa ? null : { us, them };
  const detail = { id, at, map, mode, durationMs, score, result, rounds, teams };
  const item = {
    id,
    at,
    map,
    mode,
    agent: self.agent,
    result,
    score,
    k: self.k,
    d: self.d,
    kd: self.kd,
    acs: self.acs,
    adr: self.adr,
    hs: self.hs,
    placement,
  };
  const out = { detail, item };
  pastCache.set(n, out);
  return out;
}

/** One page of your sample matches, newest first. */
function matchList(page) {
  const p = Number.isInteger(page) && page >= 0 ? page : 0;
  const items = [];
  for (let n = p * PAGE; n < Math.min(PAST.length, (p + 1) * PAGE); n++) items.push(pastMatch(n).item);
  return { ok: true, items: JSON.parse(JSON.stringify(items)), hasMore: (p + 1) * PAGE < PAST.length };
}

/** The scoreboard of one sample match. */
function matchDetail(id) {
  const m = /^demo-(\d{1,3})$/.exec(String(id || ''));
  const n = m ? Number(m[1]) : -1;
  if (n < 0 || n >= PAST.length) return { ok: false, code: 'NOT_FOUND', message: 'That match is not in the sample data.' };
  return { ok: true, match: JSON.parse(JSON.stringify(pastMatch(n).detail)) };
}

// Competitive sample matches, newest first (for ranked history and players' recent games).
const COMPETITIVE = PAST.map((row, n) => (row[0] === 'Competitive' ? n : -1)).filter((n) => n >= 0);

// Deterministic made-up stats for the sample players, over their last 10 competitive games.
// You get your own sample matches; everyone else gets made-up numbers on the same sample
// matches (so each one opens a scoreboard). `weak` makes a player who plays far below their rank:
// `true` for made-up numbers over 10 games, or { k, d, adr } with the exact numbers of each game
// (newest first) for a player with fewer games this act.
const STATS_GAMES = 10;
function sampleStats(seed, agent, form, isSelf, weak) {
  const rnd = seeded(seed);
  const exact = weak && typeof weak === 'object' ? weak : null;
  const count = exact ? exact.k.length : STATS_GAMES;
  const recent = [];
  for (let i = 0; i < count; i++) {
    // consecutive ranked sample matches, newest first, so the list reads in the same order as the form pips
    const n = isSelf ? COMPETITIVE[i] : COMPETITIVE[(seed % (COMPETITIVE.length - count + 1)) + i];
    const past = pastMatch(n);
    if (isSelf) {
      const me = past.item;
      recent.push({ id: me.id, at: me.at, map: me.map, agent: me.agent.name, k: me.k, d: me.d, kd: me.kd, acs: me.acs, adr: me.adr, won: me.result === 'win' });
      continue;
    }
    const k = exact ? exact.k[i] : weak ? 5 + Math.floor(rnd() * 8) : 9 + Math.floor(rnd() * 16);
    const d = exact ? exact.d[i] : weak ? 14 + Math.floor(rnd() * 6) : 10 + Math.floor(rnd() * 9);
    // the games follow the rating changes shown in the row; anything older is made up
    const won = i < form.length ? form[form.length - 1 - i] > 0 : weak ? i % 4 === 0 : rnd() < 0.55;
    recent.push({
      id: past.item.id,
      at: past.item.at,
      map: past.item.map,
      agent: i === 3 ? 'Omen' : agent,
      k,
      d,
      kd: round2(k / d),
      acs: weak ? 95 + rnd() * 60 : 150 + rnd() * 140,
      adr: exact ? exact.adr[i] : weak ? 70 + rnd() * 35 : 95 + rnd() * 80,
      won,
    });
  }
  const k = recent.reduce((t, g) => t + g.k, 0);
  const d = recent.reduce((t, g) => t + g.d, 0);
  const n = recent.length;
  return {
    status: 'ready',
    games: n,
    wins: recent.filter((g) => g.won).length,
    kd: k / d,
    acs: recent.reduce((t, g) => t + g.acs, 0) / n,
    adr: recent.reduce((t, g) => t + g.adr, 0) / n,
    hs: weak ? 0.08 + rnd() * 0.06 : 0.14 + rnd() * 0.18,
    recent: recent.map((g) => ({ id: g.id, at: g.at, map: g.map, agent: g.agent, kd: g.kd, acs: g.acs, adr: g.adr, won: g.won })).sort((x, y) => y.at - x.at),
  };
}
let seedN = 0;
function withStats(list) {
  for (const p of list) p.stats = sampleStats(++seedN, p.agent ? p.agent.name : 'Sova', p.form, p.isSelf, p.weak);
  for (const p of list) delete p.weak;
  return list;
}

// The suspect check, worked out the same way as the real one (src/riot/suspect.js): flagged only
// when all three are true over their ranked games this act (the last 10, or fewer if that's all
// they have): K/D < 0.8, win rate < 40% and ADR < 120. Having few games flags nobody.
function withSuspect(list) {
  for (const p of list) {
    if (p.isSelf) {
      p.suspect = null;
      continue;
    }
    if (p.suspectLoading) {
      delete p.suspectLoading;
      p.suspect = { status: 'loading', flagged: false, reason: null, games: p.rank.games, kd: null, wr: null, adr: null, sample: 0 };
      continue;
    }
    const st = p.stats;
    const games = p.rank.games;
    const wr = st.games ? st.wins / st.games : null;
    const reason = st.games && st.kd < 0.8 && wr < 0.4 && st.adr < 120 ? 'stats' : null;
    p.suspect = { status: 'ready', flagged: !!reason, reason, games, kd: round2(st.kd), wr, adr: Math.round(st.adr), sample: Math.min(games, st.games) };
  }
  return list;
}

const mine = { n: 0, size: 2, mine: true };
const groupA = { n: 1, size: 3, mine: false };

// `ref` is the opaque profile ref of visible players you have met (the same refs as src/demo-search.js).
const ally = withSuspect(
  withStats([
    player('PaperLantern', 'moth', 'Sova', 142, rank(14, 47, 31, 58, 16), [-15, 0, 16, 24, -12, -17, 19, 22, -14, 18], { isSelf: true, group: mine }), // the same games as your sample ranked history
    player('quietmango', '0421', 'Omen', 97, rank(13, 82, 24, 41, 14), [-16, 20, 18, -14, 23, 19, 21, -15, 22, 17], { inParty: true, group: mine, ref: 'demo-ref-4' }),
    player('Brackish', 'tide', 'Jett', 211, rank(15, 12, 40, 77, 19), [21, 18, -17, 22, 19, -18, -16, 20, -13, -19], {}),
    player('Killjoy', '', 'Killjoy', null, rank(14, 66, 19, 36, 15), [-17, 20, 22, -15, 19, 16, -12, 23, 18, 0], { hidden: true }),
    player('ovenmitt', 'NA1', 'Sage', 63, rank(12, 91, 12, 27, 12), [18, -19, 22, -17, -13, -20, 17, -14, -16, 21], { ref: 'demo-ref-3', suspectLoading: true }),
  ])
);

const enemy = withSuspect(
  withStats([
    player('Tessellate', 'hex', 'Reyna', 188, rank(15, 54, 44, 80, 22), [23, -14, 21, 25, 18, 22, 19, 24, -11, 20], { group: groupA, ref: 'demo-ref-5' }),
    player('noodlearm', '7777', 'Cypher', 120, rank(14, 20, 28, 55, 15), [-15, 20, 22, -16, 24, 18, 21, 17, -13, 19], { group: groupA, ref: 'demo-ref-2' }),
    // a hidden player far below their rank in all 6 ranked games they have this act:
    // K/D 0.62, 2 of 6 won (33%), ADR 98. (The four oldest rating changes are from the act before.)
    player('Raze', '', 'Raze', null, rank(16, 8, 2, 6, 18), [22, 19, -14, 20, -16, -18, 21, -15, -19, 17], {
      hidden: true,
      weak: { k: [9, 11, 8, 12, 10, 10], d: [17, 15, 18, 16, 14, 17], adr: [92, 105, 88, 110, 97, 96] },
    }),
    // a visible player whose last 10 games are far below their rank
    player('Half Past Six', 'late', 'Viper', 74, rank(13, 39, 17, 33, 13), [-13, 17, -15, -19, -16, -14, -18, 16, -12, -20], { group: groupA, ref: 'demo-ref-6', weak: true }),
    player('gravel', 'road', 'Breach', 156, rank(14, 73, 26, 49, 17), [19, -17, 21, -14, 17, 20, -16, 18, 22, -13], { ref: 'demo-ref-7' }),
  ])
);

function alertFor(teams) {
  const players = [];
  for (const [team, list] of teams) {
    for (const p of list) {
      if (!p.suspect || p.suspect.status !== 'ready' || !p.suspect.flagged) continue;
      const s = p.suspect;
      players.push({ name: p.hidden ? p.agent.name : p.tag ? `${p.name}#${p.tag}` : p.name, agent: p.agent.name, team, reason: s.reason, games: s.games, kd: s.kd, wr: s.wr, adr: s.adr, sample: s.sample });
    }
  }
  return players.length ? { key: 'demo-alert-1', players } : null;
}

function pregameTeam() {
  const states = ['locked', 'locked', 'selected', 'locked', ''];
  return ally.map((p, i) => {
    const next = Object.assign({}, p, { state: states[i] });
    if (p.hidden) next.name = `Player ${i + 1}`;
    if (states[i] === '') next.agent = null;
    return next;
  });
}

const matches = [
  ['Ascent', 2, 18, 47],
  ['Haven', 26, -14, 29],
  ['Lotus', 49, 22, 43],
  ['Bind', 73, 19, 21],
  ['Split', 98, -17, 2],
  ['Sunset', 121, -12, 19],
  ['Ascent', 146, 24, 31],
  ['Icebox', 170, 16, 7],
].map(([map, hoursAgo, rrEarned, rrAfter]) => ({
  // the same game in your sample match list, so the row opens its scoreboard
  id: 'demo-' + PAST.findIndex((row) => row[0] === 'Competitive' && row[2] === hoursAgo),
  map,
  at: started - hoursAgo * HOUR,
  tierBefore: 14,
  tierAfter: 14,
  rrAfter,
  rrEarned,
  afkPenalty: 0,
}));

const store = {
  daily: [
    { name: 'Tidepool Vandal (sample)', icon: null, price: 1775 },
    { name: 'Paper Crane Sheriff (sample)', icon: null, price: 1275 },
    { name: 'Greenhouse Spectre (sample)', icon: null, price: 875 },
    { name: 'Night Bus Operator (sample)', icon: null, price: 2175 },
  ],
  // under two hours away, so the sidebar's store timer shows
  dailyEndsAt: started + (1 * 60 + 40) * 60 * 1000,
  nightMarket: [
    { name: 'Lighthouse Phantom (sample)', icon: null, price: 1136, was: 1775, off: 36 },
    { name: 'Marmalade Ghost (sample)', icon: null, price: 612, was: 875, off: 30 },
    { name: 'Slate Guardian (sample)', icon: null, price: 969, was: 1275, off: 24 },
  ],
  nightEndsAt: started + 86 * HOUR,
  wallet: { vp: 1240, kc: 8650, rad: 35 },
  accessories: {
    endsAt: started + 4 * 24 * HOUR + 3 * HOUR,
    items: [
      { name: 'Lucky Paw Buddy (sample)', icon: null, kind: 'buddy', price: 2000 },
      { name: 'Night Shift Card (sample)', icon: null, kind: 'card', price: 2500 },
      { name: 'Paper Crane Spray (sample)', icon: null, kind: 'spray', price: 2500 },
      { name: '“Tea Break” Title (sample)', icon: null, kind: 'title', price: 1500 },
    ],
  },
  updatedAt: started,
};

const lives = {
  menus: {
    phase: 'menus',
    alert: null,
    lobby: {
      queue: 'Competitive',
      queueing: false,
      members: [
        { name: 'PaperLantern', tag: 'moth', level: 142, rank: { tier: 14 }, isSelf: true, owner: true },
        { name: 'quietmango', tag: '0421', level: 97, rank: { tier: 13 }, isSelf: false, owner: false },
        { name: 'Party member', tag: '', level: null, rank: { tier: 15 }, isSelf: false, owner: false },
      ],
    },
  },
  pregame: {
    phase: 'pregame',
    lockEndsAt: Date.now() + 74 * 1000,
    matchKey: 'm-demo-1',
    map: 'Ascent',
    mode: 'Competitive',
    side: 'You defend first',
    teams: [{ key: 'ally', title: 'Your team', players: pregameTeam() }],
    alert: null,
  },
  ingame: {
    phase: 'ingame',
    matchKey: 'm-demo-1',
    map: 'Ascent',
    mode: 'Competitive',
    side: null,
    teams: [
      { key: 'ally', title: 'Your team', players: ally },
      { key: 'enemy', title: 'Enemy team', players: enemy },
    ],
    alert: alertFor([['ally', ally], ['enemy', enemy]]),
  },
};

function snapshot(phase) {
  return {
    demo: true,
    demoPhase: lives[phase] ? phase : 'ingame',
    status: 'connected',
    clientOnly: false,
    message: null,
    account: { name: 'PaperLantern', tag: 'moth', level: 142, rank: rank(14, 47, 31, 58, 16), region: 'na' },
    live: lives[phase] || lives.ingame,
    matches: { items: matches, updatedAt: started },
    store,
    updatedAt: Date.now(),
  };
}

const met = [
  { name: 'Brackish', tag: 'tide', past: [{ name: 'saltmarsh', tag: 'tide', first: started - 900 * HOUR, last: started - 300 * HOUR }, { name: 'brine', tag: '000', first: started - 2000 * HOUR, last: started - 1100 * HOUR }], firstSeen: started - 2000 * HOUR, met: 4, ally: 3, enemy: 1, recent: [{ at: started - 30 * HOUR, map: 'Lotus', side: 'ally' }, { at: started - 320 * HOUR, map: 'Bind', side: 'enemy' }, { at: started - 1100 * HOUR, map: 'Haven', side: 'ally' }], lastAt: started - 30 * HOUR },
  { name: 'noodlearm', tag: '7777', past: [], firstSeen: started - 74 * HOUR, met: 1, ally: 0, enemy: 1, recent: [{ at: started - 74 * HOUR, map: 'Split', side: 'enemy' }], lastAt: started - 74 * HOUR },
  { name: 'ovenmitt', tag: 'NA1', past: [{ name: 'potholder', tag: 'NA1', first: started - 600 * HOUR, last: started - 200 * HOUR }], firstSeen: started - 600 * HOUR, met: 2, ally: 2, enemy: 0, recent: [{ at: started - 52 * HOUR, map: 'Ascent', side: 'ally' }, { at: started - 210 * HOUR, map: 'Icebox', side: 'ally' }], lastAt: started - 52 * HOUR },
];

function search(q) {
  const s = String(q || '').trim().toLowerCase().replace(/^#/, '');
  if (!s) return { results: [], total: met.length };
  const hit = (n) => `${n.name}#${n.tag}`.toLowerCase().includes(s);
  return { results: met.filter((m) => hit(m) || m.past.some(hit)), total: met.length };
}

const lookups = {
  'brackish#tide': {
    current: { name: 'Brackish', tag: 'tide' },
    names: [
      { name: 'Brackish', tag: 'tide', lastSeen: started - 30 * HOUR, earliestSeen: started - 38 * DAY, sightings: 41, renamedAway: null },
      { name: 'saltmarsh', tag: 'tide', lastSeen: started - 41 * DAY, earliestSeen: started - 131 * DAY, sightings: 38, renamedAway: { after: started - 41 * DAY, before: started - 38 * DAY } },
      { name: 'brine', tag: '000', lastSeen: started - 140 * DAY, earliestSeen: started - 362 * DAY, sightings: 27, renamedAway: { after: started - 140 * DAY, before: started - 131 * DAY } },
      { name: 'tidepool', tag: '000', lastSeen: started - 410 * DAY, earliestSeen: started - 520 * DAY, sightings: 9, renamedAway: { after: started - 410 * DAY, before: started - 362 * DAY } },
    ],
    matches: 120,
    checked: 16,
    incomplete: false,
    oldestAt: started - 520 * DAY,
  },
};

async function lookup(q, progress) {
  const key = String(q || '').trim().toLowerCase();
  if (!key.includes('#')) {
    const e = new Error('Type the full Riot ID, name and tag, like Name#TAG.');
    e.code = 'BAD_QUERY';
    throw e;
  }
  for (const step of ['Finding the player', 'Reading recent matches', 'Checking match 6', 'Checking match 14']) {
    progress(step);
    await new Promise((r) => setTimeout(r, 180));
  }
  const hit = lookups[key];
  if (hit) return Object.assign({ query: q }, hit);
  const [name, tag] = String(q).trim().split('#');
  return {
    query: q,
    current: { name, tag },
    names: [{ name, tag, lastSeen: started - 5 * HOUR, earliestSeen: started - 75 * DAY, sightings: 52, renamedAway: null }],
    matches: 52,
    checked: 2,
    incomplete: false,
    oldestAt: started - 75 * DAY,
  };
}

module.exports = { snapshot, search, lookup, matchList, matchDetail };
