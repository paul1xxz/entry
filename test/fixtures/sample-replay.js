'use strict';
// Made-up test data for Replays: one competitive match on Ascent (13–7), in the
// shape of Riot's match details, built by a small deterministic simulation so the
// dots walk believable routes. Every name, account ID and number here is invented.
// The map transform and callouts are Ascent's real public values (valorant-api.com).
//
//   raw           match details (with fake account IDs, like Riot sends them)
//   selfId        "your" fake account ID
//   names         players Scoutboard "saw" with a visible name in this match
//   assets        { agent(id), map(url) } like src/riot/assets.js
//   map           the catalogue entry for Ascent (minimap picture, transform, callouts)
//   source(id?)   the id-free replay source (src/riot/replay.js fromMatchDetails)

const { fromMatchDetails } = require('../../src/riot/replay');

const MAP = {
  uuid: '7eaecc1b-4337-bbf6-6ab9-04b8f06b3319',
  name: 'Ascent',
  mapUrl: '/Game/Maps/Ascent/Ascent',
  minimap: 'https://media.valorant-api.com/maps/7eaecc1b-4337-bbf6-6ab9-04b8f06b3319/displayicon.png',
  image: 'https://media.valorant-api.com/maps/7eaecc1b-4337-bbf6-6ab9-04b8f06b3319/displayicon.png',
  xMultiplier: 7e-5,
  yMultiplier: -7e-5,
  xScalarToAdd: 0.813895,
  yScalarToAdd: 0.573242,
  callouts: [
    ['A', 'Tree', 3980.9062, -5938.758],
    ['A', 'Lobby', 4489.032, -3014.0515],
    ['A', 'Main', 5321.6206, -4710.1274],
    ['A', 'Window', 4023.0244, -8180.692],
    ['A', 'Site', 6153.585, -6626.2114],
    ['Attacker Side', 'Spawn', 60, 50],
    ['B', 'Lobby', -1490.5864, -1389.9706],
    ['B', 'Main', -1983.6713, -5840.8125],
    ['B', 'Boat House', -4484.774, -7763.3584],
    ['Mid', 'Bottom', 1122.2262, -5951.704],
    ['B', 'Site', -2344.065, -7548.511],
    ['Mid', 'Catwalk', 2315.7944, -4127.2554],
    ['Mid', 'Cubby', 3387.3167, -5129.764],
    ['Defender Side', 'Spawn', 1995.2354, -9744.923],
    ['A', 'Garden', 3773.6653, -7551.3535],
    ['Mid', 'Market', 1089.1044, -7363.1914],
    ['Mid', 'Courtyard', 1222.7029, -4586.6],
    ['Mid', 'Link', -632.0929, -4280.2573],
    ['Mid', 'Pizza', 1801.5667, -7262.1704],
    ['A', 'Rafters', 6129.893, -8210],
    ['Mid', 'Top', 2753.9297, -2129.6155],
    ['A', 'Wine', 7358.7407, -4689.2705],
  ].map(([superRegionName, regionName, x, y]) => ({ superRegionName, regionName, location: { x, y } })),
};
const TF = { xm: MAP.xMultiplier, ym: MAP.yMultiplier, xs: MAP.xScalarToAdd, ys: MAP.yScalarToAdd };
const uvOf = (c) => ({ u: c.location.y * TF.xm + TF.xs, v: c.location.x * TF.ym + TF.ys });
const P = {};
for (const c of MAP.callouts) P[(c.superRegionName + ' ' + c.regionName).replace(/\s+/g, '')] = uvOf(c);
const toGame = (p) => ({ x: Math.round((p.v - TF.ys) / TF.ym), y: Math.round((p.u - TF.xs) / TF.xm) });
// A minimap angle (0 = right, clockwise) as a game view angle (see replay.js viewToMinimap).
// On the minimap the direction is (sin a · xm, cos a · ym), so sin a ∝ cos φ · sign(xm), cos a ∝ sin φ · sign(ym).
const toGameView = (phi) => Math.round(Math.atan2(Math.cos(phi) * Math.sign(TF.xm), Math.sin(phi) * Math.sign(TF.ym)) * 1e4) / 1e4;

const AGENTS = {
  jett: ['add6443a-41bd-e414-f6ad-e58d267f4e95', 'Jett'],
  sova: ['320b2a48-4d9b-a075-30f1-1f93a9b638fa', 'Sova'],
  omen: ['8e253930-4c05-31dd-1b6c-968525494517', 'Omen'],
  killjoy: ['1e58de9c-4950-5125-93e9-a0aee9f98746', 'Killjoy'],
  skye: ['6f2a04ca-43e0-be17-7f36-b3908627744d', 'Skye'],
  reyna: ['a3bfb853-43b2-7238-a4f1-ad90e9e46bcc', 'Reyna'],
  brimstone: ['9f0d8ba9-4140-b941-57d3-a7ad57c6b417', 'Brimstone'],
  cypher: ['117ed9e3-49f3-6512-3ccf-0cada7e3823b', 'Cypher'],
  sage: ['569fdd95-4d10-43ab-ca70-79becc718b46', 'Sage'],
  raze: ['f94c3b30-42be-e959-889c-5aa313dba261', 'Raze'],
};
const agentById = {};
for (const [id, name] of Object.values(AGENTS)) agentById[id] = { name, icon: `https://media.valorant-api.com/agents/${id}/displayicon.png` };

const fakeId = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SELF = fakeId(1);
const PARTY = 'party-fixture-1';
// [fake id, name, tag, team, agent, party?, tier]
const ROSTER = [
  [fakeId(1), 'Moonrise', 'EUW', 'Red', 'jett', PARTY, 15],
  [fakeId(2), 'Paperplane', '777', 'Red', 'sova', PARTY, 14],
  [fakeId(3), 'Quietfox', '1902', 'Red', 'omen', 'party-fixture-2', 15],
  [fakeId(4), 'Lanternfish', 'abc', 'Red', 'killjoy', 'party-fixture-3', 13],
  [fakeId(5), 'Tinroof', '42', 'Red', 'skye', 'party-fixture-4', 16],
  [fakeId(6), 'Saltwind', 'kiwi', 'Blue', 'reyna', 'party-fixture-5', 15],
  [fakeId(7), 'Bramblejack', 'EU1', 'Blue', 'brimstone', 'party-fixture-5', 14],
  [fakeId(8), 'Glasshouse', '555', 'Blue', 'cypher', 'party-fixture-6', 16],
  [fakeId(9), 'Orchardline', 'zz', 'Blue', 'sage', 'party-fixture-7', 13],
  [fakeId(10), 'Copperkettle', 'hey', 'Blue', 'raze', 'party-fixture-8', 15],
];

// Deterministic randomness, so the fixture is the same on every run.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const dist = (a, b) => Math.hypot(a.u - b.u, a.v - b.v);
const PISTOLS = ['29a0cfab-485b-f5d5-779a-b59f85e204a8', '1baa85b4-4c70-1284-64bb-6481dfc3bb4e', 'e336c6b8-418d-9340-d77f-7a9e4cfe0702'];
const RIFLES = ['9c82e19d-4575-0200-1a81-3eacf00cf872', 'ee8e8d15-496b-07ac-e5f6-8fae5d4c7b1a', 'a03b24d3-4319-996d-0f8c-94bbfba1dfc7', '9c82e19d-4575-0200-1a81-3eacf00cf872', '462080d1-4035-2937-7c09-27aa2a5c27a7'];
const SPEED = 0.024; // minimap units per second, about walking speed

/** Keyframes { t (ms), u, v } along waypoints, starting at t0, waiting at the last point. */
function walk(points, t0, speed = SPEED) {
  const out = [{ t: t0, u: points[0].u, v: points[0].v }];
  let t = t0;
  for (let i = 1; i < points.length; i++) {
    t += (dist(points[i - 1], points[i]) / speed) * 1000;
    out.push({ t: Math.round(t), u: points[i].u, v: points[i].v });
  }
  return out;
}
function posAt(keys, t) {
  if (t <= keys[0].t) return { u: keys[0].u, v: keys[0].v };
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (t <= b.t) {
      const f = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
      return { u: a.u + (b.u - a.u) * f, v: a.v + (b.v - a.v) * f };
    }
  }
  const z = keys[keys.length - 1];
  return { u: z.u, v: z.v };
}
const jit = (p, r, k = 0.018) => ({ u: p.u + (r() - 0.5) * k * 2, v: p.v + (r() - 0.5) * k * 2 });

// Who won each round and how. Red (you) attacks rounds 1–12 and defends 13–20.
// [winner, how, site]
const SCRIPT = [
  ['Red', 'detonate', 'B'],
  ['Red', 'elim', 'A'],
  ['Blue', 'elim', 'A'],
  ['Red', 'detonate', 'A'],
  ['Blue', 'defuse', 'B'],
  ['Red', 'elim', 'B'],
  ['Red', 'elim', 'A'],
  ['Blue', 'elim', 'B'],
  ['Red', 'detonate', 'A'],
  ['Blue', 'time', 'B'],
  ['Red', 'elim', 'B'],
  ['Blue', 'defuse', 'A'],
  ['Red', 'elim', 'A'],
  ['Blue', 'detonate', 'B'],
  ['Red', 'defuse', 'A'],
  ['Red', 'elim', 'B'],
  ['Blue', 'elim', 'A'],
  ['Red', 'elim', 'A'],
  ['Red', 'elim', 'B'],
  ['Red', 'defuse', 'B'],
];

function routesFor(site) {
  const spawn = P.AttackerSideSpawn;
  if (site === 'A') {
    return [
      [spawn, P.ALobby, P.AMain, P.ASite],
      [spawn, P.ALobby, P.AMain, P.ASite],
      [spawn, P.ALobby, P.AWine, P.ASite],
      [spawn, P.MidTop, P.MidCatwalk, P.MidCubby, P.ATree, P.ASite],
      [spawn, P.BLobby, P.BMain],
    ];
  }
  return [
    [spawn, P.BLobby, P.BMain, P.BSite],
    [spawn, P.BLobby, P.BMain, P.BSite],
    [spawn, P.BLobby, P.BMain, P.BBoatHouse],
    [spawn, P.MidTop, P.MidCourtyard, P.MidLink, P.BMain, P.BSite],
    [spawn, P.ALobby, P.AMain],
  ];
}
const HOLDS = () => [
  [P.DefenderSideSpawn, P.ASite],
  [P.DefenderSideSpawn, P.AGarden, P.ARafters],
  [P.DefenderSideSpawn, P.MidMarket, P.MidBottom],
  [P.DefenderSideSpawn, P.BSite],
  [P.DefenderSideSpawn, P.BBoatHouse],
];
const facing = (from, to) => Math.atan2(to.v - from.v, to.u - from.u);

function simRound(n, [winner, how, site], r) {
  const attackers = n < 12 ? 'Red' : 'Blue';
  const atk = ROSTER.filter((p) => p[3] === attackers).map((p) => p[0]);
  const def = ROSTER.filter((p) => p[3] !== attackers).map((p) => p[0]);
  const execAt = 28000 + Math.round(r() * 22000);
  const keys = {};
  const routes = routesFor(site);
  atk.forEach((id, i) => {
    const pts = routes[i].map((p, k) => (k === 0 ? jit(p, r, 0.02) : jit(p, r)));
    // walk to the staging point, wait for the execute, then go in
    const stage = walk(pts.slice(0, -1), 0);
    const last = stage[stage.length - 1];
    const go = Math.max(last.t, execAt - 2000 + Math.round(r() * 3000));
    keys[id] = stage.concat(walk([{ u: last.u, v: last.v }, pts[pts.length - 1]], go, SPEED * 1.1));
  });
  const holds = HOLDS();
  def.forEach((id, i) => {
    const pts = holds[i].map((p, k) => jit(p, r, k === 0 ? 0.02 : 0.016));
    keys[id] = walk(pts, 0, SPEED * 1.2);
  });

  const siteAt = site === 'A' ? P.ASite : P.BSite;
  const planted = how === 'detonate' || how === 'defuse' || (how === 'elim' && winner === attackers && r() < 0.5);
  const plantAt = planted ? execAt + 9000 + Math.round(r() * 4000) : null;
  if (planted) {
    // defenders still alive rotate to the site after the plant
    def.forEach((id) => {
      const k = keys[id];
      const here = posAt(k, plantAt + 2500);
      keys[id] = k.filter((x) => x.t < plantAt + 2500).concat(walk([here, jit(siteAt, r, 0.03)], plantAt + 2500, SPEED * 1.15));
    });
  }

  // Victims: the losers all die in eliminations and defuses; a few winners fall too.
  const shuffle = (arr) => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const loserIds = winner === attackers ? def : atk;
  const winnerIds = winner === attackers ? atk : def;
  let losersDie;
  let winnersDie;
  if (how === 'elim' || how === 'defuse') {
    losersDie = loserIds.length;
    winnersDie = Math.floor(r() * 4);
  } else if (how === 'detonate') {
    losersDie = 2 + Math.floor(r() * 3);
    winnersDie = 1 + Math.floor(r() * 3);
  } else {
    losersDie = 2;
    winnersDie = 2;
  }
  const dying = shuffle(shuffle(loserIds).slice(0, losersDie).concat(shuffle(winnerIds).slice(0, winnersDie)));
  // the last death is a loser's in eliminations, so the round ends the right way
  if (how === 'elim' || how === 'defuse') {
    const li = dying.map((id, i) => (loserIds.includes(id) ? i : -1)).filter((i) => i >= 0).pop();
    dying.push(dying.splice(li, 1)[0]);
  }
  // times: a fight around the execute, and after the plant
  const times = [];
  const pre = planted ? Math.max(1, Math.min(dying.length - 1, 1 + Math.floor(r() * 3))) : dying.length;
  let t = execAt - 9000 + Math.round(r() * 4000);
  for (let i = 0; i < pre; i++) {
    t += 900 + Math.round(r() * 3800);
    times.push(Math.min(t, planted ? plantAt - 600 : 99000));
  }
  if (planted) {
    let tp = plantAt + 6000 + Math.round(r() * 5000);
    for (let i = pre; i < dying.length; i++) {
      tp += 1200 + Math.round(r() * 3800);
      times.push(Math.min(tp, plantAt + 40000));
    }
  }
  if (how === 'time') for (let i = 0; i < times.length; i++) times[i] = Math.min(times[i], 95000);

  const alive = new Set(atk.concat(def));
  const teamOf = (id) => ROSTER.find((p) => p[0] === id)[3];
  const locs = (tm, except) =>
    [...alive]
      .filter((id) => id !== except)
      .map((id) => {
        const here = posAt(keys[id], tm);
        const foes = [...alive].filter((o) => teamOf(o) !== teamOf(id));
        let look = facing(posAt(keys[id], tm - 400), here);
        if (foes.length) {
          const near = foes.map((o) => posAt(keys[o], tm)).sort((a, b) => dist(here, a) - dist(here, b))[0];
          if (dist(here, near) < 0.25) look = facing(here, near);
        }
        if (!Number.isFinite(look)) look = 0;
        return { subject: id, viewRadians: toGameView(look), location: toGame(here) };
      });

  const kills = [];
  dying.forEach((victim, i) => {
    const tm = times[i];
    if (!alive.has(victim)) return;
    const vAt = posAt(keys[victim], tm);
    const foes = [...alive].filter((o) => teamOf(o) !== teamOf(victim));
    if (!foes.length) return;
    const killer = foes.sort((a, b) => dist(posAt(keys[a], tm), vAt) - dist(posAt(keys[b], tm), vAt))[0];
    const mates = [...alive].filter((o) => o !== killer && teamOf(o) === teamOf(killer));
    const assistants = r() < 0.45 && mates.length ? [mates[Math.floor(r() * mates.length)]] : [];
    kills.push({
      gameTime: 100000 * n + tm,
      roundTime: tm,
      round: n,
      killer,
      victim,
      victimLocation: toGame(vAt),
      assistants,
      playerLocations: locs(tm, victim),
      finishingDamage: { damageType: r() < 0.12 ? 'Ability' : 'Weapon', damageItem: r() < 0.12 ? 'Ability2' : 'ee8e8d15-496b-07ac-e5f6-8fae5d4c7b1a', isSecondaryFireMode: false },
    });
    alive.delete(victim);
  });

  const out = {
    roundNum: n,
    roundResult: { elim: 'Eliminated', detonate: 'Bomb detonated', defuse: 'Bomb defused', time: 'Round timer expired' }[how],
    roundCeremony: 'CeremonyDefault',
    winningTeam: winner,
    roundResultCode: { elim: 'Elimination', detonate: 'Detonate', defuse: 'Defuse', time: '' }[how],
    plantRoundTime: 0,
    defuseRoundTime: 0,
    playerStats: [],
    playerEconomies: atk.concat(def).map((id, i) => {
      const pistol = n === 0 || n === 12;
      const value = pistol ? 800 : 2900 + Math.round(r() * 1500);
      return { subject: id, loadoutValue: value, weapon: pistol ? PISTOLS[i % 3] : RIFLES[(i + n) % 5], armor: '', remaining: pistol ? 0 : 400 + i * 120, spent: value - (pistol ? 0 : 900) };
    }),
  };
  if (planted) {
    const planterIds = atk.filter((id) => !kills.some((k) => k.victim === id && k.roundTime <= plantAt));
    const planter = planterIds[0] || atk[0];
    const pAt = jit(siteAt, r, 0.012);
    const before = new Set(kills.filter((k) => k.roundTime <= plantAt).map((k) => k.victim));
    // the planter stands on the spike
    keys[planter] = keys[planter].filter((x) => x.t < plantAt - 3000).concat([{ t: plantAt - 3000, ...posAt(keys[planter], plantAt - 3000) }, { t: plantAt, ...pAt }]);
    out.bombPlanter = planter;
    out.plantRoundTime = plantAt;
    out.plantSite = site;
    out.plantLocation = toGame(pAt);
    out.plantPlayerLocations = atk
      .concat(def)
      .filter((id) => !before.has(id))
      .map((id) => ({ subject: id, viewRadians: 0, location: toGame(id === planter ? pAt : posAt(keys[id], plantAt)) }));
    if (how === 'defuse') {
      const lastKill = kills.length ? kills[kills.length - 1].roundTime : plantAt;
      const defAlive = def.filter((id) => !kills.some((k) => k.victim === id));
      const defuser = defAlive[0] || def[0];
      const defuseAt = Math.min(lastKill + 4000 + Math.round(r() * 3000), plantAt + 44000);
      out.bombDefuser = defuser;
      out.defuseRoundTime = defuseAt;
      out.defuseLocation = toGame(pAt);
      out.defusePlayerLocations = defAlive.map((id) => ({ subject: id, viewRadians: 0, location: toGame(id === defuser ? pAt : posAt(keys[id], defuseAt)) }));
    }
  }
  // kills are listed under their killer, like Riot does
  for (const id of atk.concat(def)) {
    out.playerStats.push({
      subject: id,
      kills: kills.filter((k) => k.killer === id),
      damage: kills.filter((k) => k.killer === id).map(() => ({ damage: 150, headshots: 1, bodyshots: 2, legshots: 0 })),
      score: kills.filter((k) => k.killer === id).length * 200,
    });
  }
  return { round: out, kills };
}

function build() {
  const r = rng(20261216);
  const rounds = [];
  const allKills = [];
  SCRIPT.forEach((s, n) => {
    const { round, kills } = simRound(n, s, r);
    rounds.push(round);
    allKills.push(...kills);
  });
  const killsOf = (id) => allKills.filter((k) => k.killer === id).length;
  const deathsOf = (id) => allKills.filter((k) => k.victim === id).length;
  const redWins = SCRIPT.filter((s) => s[0] === 'Red').length;
  return {
    matchInfo: {
      matchId: 'f1c7a2d0-5b2e-4c11-9e3a-7d0c5e2b9a41',
      mapId: MAP.mapUrl,
      gameMode: '/Game/GameModes/Bomb/BombGameMode.BombGameMode_C',
      queueID: 'competitive',
      isRanked: true,
      gameStartMillis: Date.UTC(2026, 11, 15, 19, 40),
      gameLengthMillis: 39 * 60 * 1000 + 12000,
    },
    players: ROSTER.map(([subject, gameName, tagLine, teamId, agent, partyId, tier]) => ({
      subject,
      gameName,
      tagLine,
      teamId,
      partyId,
      characterId: AGENTS[agent][0],
      competitiveTier: tier,
      isObserver: false,
      stats: { score: killsOf(subject) * 200 + 1500, roundsPlayed: SCRIPT.length, kills: killsOf(subject), deaths: deathsOf(subject), assists: 3, abilityCasts: { grenadeCasts: 3 + (killsOf(subject) % 4), ability1Casts: 6 + (deathsOf(subject) % 5), ability2Casts: 9, ultimateCasts: killsOf(subject) > 3 ? 2 : 1 } },
    })),
    teams: [
      { teamId: 'Red', won: redWins > SCRIPT.length - redWins, roundsPlayed: SCRIPT.length, roundsWon: redWins, numPoints: redWins },
      { teamId: 'Blue', won: redWins < SCRIPT.length - redWins, roundsPlayed: SCRIPT.length, roundsWon: SCRIPT.length - redWins, numPoints: SCRIPT.length - redWins },
    ],
    roundResults: rounds,
    kills: allKills,
  };
}

const raw = build();
const names = new Map([[fakeId(8), { name: 'Glasshouse', tag: '555' }]]); // one enemy whose name was visible
const assets = {
  agent: (id) => agentById[String(id || '').toLowerCase()] || null,
  map: (url) => (String(url || '').toLowerCase() === MAP.mapUrl.toLowerCase() ? { name: MAP.name } : null),
};

/** The id-free replay source for a match (any fixture match id gives this same match). */
function source(matchId) {
  const s = fromMatchDetails(raw, { selfId: SELF, namesInMatch: names, assets });
  if (s && typeof matchId === 'string' && /^[0-9a-zA-Z-]{1,64}$/.test(matchId)) s.matchId = matchId;
  return s;
}

/**
 * What MatchBrowser.replaySource gives the main process: the raw match details with
 * (made-up) account IDs, whose view it is, and the names seen in that match.
 * Any match ID gives this same match, carrying the ID that was asked for.
 */
function replaySource(matchId) {
  const copy = JSON.parse(JSON.stringify(raw));
  if (typeof matchId === 'string' && /^[0-9a-zA-Z-]{1,64}$/.test(matchId)) copy.matchInfo.matchId = matchId;
  return { raw: copy, selfId: SELF, names: new Map(names) };
}

module.exports = { raw, selfId: SELF, names, assets, map: MAP, maps: [MAP], source, replaySource, toGame, P };
