'use strict';
// Standalone checks for the 2D replay core (src/riot/replay.js): match details →
// id-free source → per-round timelines → frames, plus the storyboard-note rules.
//   node test/replay.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const R = require('../src/riot/replay');
const fx = require('./fixtures/sample-replay');

let failed = false;
const test = (name, fn) => {
  try {
    fn();
    console.log('ok', name);
  } catch (err) {
    failed = true;
    console.error('FAILED', name);
    console.error(err);
  }
};
const near = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`);

const ASCENT = { xMultiplier: 7e-5, yMultiplier: -7e-5, xScalarToAdd: 0.813895, yScalarToAdd: 0.573242 };
const CATALOG_MAP = { id: fx.map.uuid, name: 'Ascent', url: fx.map.mapUrl, transform: ASCENT };
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// A tiny hand-made match: 2 against 2, two rounds, so every number can be checked by hand.
function tinyMatch() {
  const at = (x, y) => ({ x, y });
  const who = (n, x, y, view = 0) => ({ subject: ID(n), location: at(x, y), viewRadians: view });
  const kill1 = {
    roundTime: 20000,
    round: 0,
    killer: ID(1),
    victim: ID(3),
    victimLocation: at(1000, -2000),
    assistants: [ID(2), 'someone-else'],
    playerLocations: [who(1, 0, 0, 0), who(2, 100, 100, 1), who(4, 3000, -4000, 2)],
    finishingDamage: { damageType: 'Weapon', damageItem: 'EE8E8D15-496B-07AC-E5F6-8FAE5D4C7B1A' },
  };
  const kill2 = {
    roundTime: 40000,
    round: 0,
    killer: ID(1),
    victim: ID(4),
    victimLocation: at(2000, -3000),
    assistants: [],
    playerLocations: [who(1, 1000, -1000, Math.PI / 2), who(2, 100, 100, 1)],
    finishingDamage: { damageType: 'Ability', damageItem: 'Ultimate' },
  };
  const kill3 = {
    roundTime: 30000,
    round: 1,
    killer: ID(4),
    victim: ID(1),
    victimLocation: at(500, -500),
    assistants: [],
    playerLocations: [who(4, 600, -600), who(2, 0, 0), who(3, 10, 10)],
    finishingDamage: { damageType: 'Weapon', damageItem: '' },
  };
  return {
    matchInfo: {
      matchId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      mapId: '/Game/Maps/Ascent/Ascent',
      gameMode: '/Game/GameModes/Bomb/BombGameMode.BombGameMode_C',
      queueID: 'competitive',
      gameStartMillis: 1_800_000_000_000,
      gameLengthMillis: 600000,
    },
    players: [
      { subject: ID(1), gameName: 'Me', tagLine: 'ME1', teamId: 'Red', partyId: 'party-a', characterId: 'ADD6443A-41BD-E414-F6AD-E58D267F4E95', competitiveTier: 15, stats: { kills: 2, deaths: 1 } },
      { subject: ID(2), gameName: 'Duo', tagLine: 'DUO', teamId: 'Red', partyId: 'party-a', characterId: '320b2a48-4d9b-a075-30f1-1f93a9b638fa', competitiveTier: 14, stats: { kills: 0, deaths: 0 } },
      { subject: ID(3), gameName: 'HiddenOne', tagLine: 'HID', teamId: 'Blue', partyId: 'party-b', characterId: '8e253930-4c05-31dd-1b6c-968525494517', competitiveTier: 13, stats: { kills: 0, deaths: 1 } },
      { subject: ID(4), gameName: 'SeenOne', tagLine: 'SEEN', teamId: 'Blue', partyId: 'party-c', characterId: '1e58de9c-4950-5125-93e9-a0aee9f98746', competitiveTier: 16, stats: { kills: 1, deaths: 1 } },
      { subject: ID(9), gameName: 'Watcher', tagLine: 'OBS', teamId: 'Neutral', isObserver: true, characterId: '' },
    ],
    teams: [
      { teamId: 'Red', won: false, roundsWon: 1 },
      { teamId: 'Blue', won: false, roundsWon: 1 },
    ],
    roundResults: [
      {
        roundNum: 1,
        roundResult: 'Bomb defused',
        roundResultCode: 'Defuse',
        winningTeam: 'Blue',
        plantRoundTime: 10000,
        plantSite: 'A',
        plantLocation: at(4000, -5000),
        bombPlanter: ID(2),
        plantPlayerLocations: [who(1, 3900, -5000), who(2, 4000, -5000), who(3, 0, 0), who(4, 50, 50)],
        defuseRoundTime: 50000,
        defuseLocation: at(4000, -5000),
        bombDefuser: ID(3),
        defusePlayerLocations: [who(3, 4000, -5000), who(4, 3000, -5000)],
        playerStats: [{ subject: ID(4), kills: [kill3] }],
        playerEconomies: [{ subject: ID(1), loadoutValue: 3900, spent: 2900, remaining: 500, weapon: '9C82E19D-4575-0200-1A81-3EACF00CF872' }, { subject: 'not-in-match', loadoutValue: 1 }],
      },
      {
        roundNum: 0,
        roundResult: 'Eliminated',
        roundResultCode: 'Elimination',
        winningTeam: 'Red',
        plantRoundTime: 0,
        defuseRoundTime: 0,
        // the same kill listed twice must count once
        playerStats: [{ subject: ID(1), kills: [kill2, kill1, kill1] }, { subject: ID(2), kills: [] }],
        playerEconomies: [],
      },
    ],
    kills: [kill1, kill2, kill3],
  };
}
const TINY_NAMES = new Map([[ID(4), { name: 'SeenOne', tag: 'SEEN' }]]);
const tinySource = () => R.fromMatchDetails(tinyMatch(), { selfId: ID(1), namesInMatch: TINY_NAMES, assets: fx.assets });

try {
  test('one file for both sides: require() here, window.ScoutReplayCore as a plain script', () => {
    const code = fs.readFileSync(path.join(__dirname, '../src/riot/replay.js'), 'utf8');
    const win = {};
    win.self = win;
    vm.runInNewContext(code, win, { filename: 'replay.js' }); // no module, no require: like a <script>
    for (const k of Object.keys(R)) assert.equal(typeof win.ScoutReplayCore[k], typeof R[k], k);
    const built = win.ScoutReplayCore.buildReplay(JSON.parse(JSON.stringify(fx.source())), CATALOG_MAP);
    assert.equal(built.rounds.length, 20);
  });

  test('toMinimap swaps the axes; normTransform reads flat and nested entries', () => {
    const tf = R.normTransform(ASCENT);
    assert.deepEqual(tf, { xm: 7e-5, ym: -7e-5, xs: 0.813895, ys: 0.573242 });
    const p = R.toMinimap({ x: 6153.585, y: -6626.2114 }, tf); // A Site on Ascent
    near(p.u, -6626.2114 * 7e-5 + 0.813895, 1e-9);
    near(p.v, 6153.585 * -7e-5 + 0.573242, 1e-9);
    assert.equal(R.toMinimap(null, tf), null);
    assert.equal(R.toMinimap({ x: 1, y: NaN }, tf), null);
    assert.equal(R.toMinimap({ x: 1, y: 2 }, null), null);
    assert.ok(R.normTransform({ transform: ASCENT }));
    assert.ok(R.normTransform(fx.map));
    assert.equal(R.normTransform({ xMultiplier: 0, yMultiplier: 0, xScalarToAdd: 0, yScalarToAdd: 0 }), null); // The Range
    assert.equal(R.normTransform(null), null);
  });

  test('viewToMinimap: a game angle becomes a clockwise minimap angle', () => {
    const tf = R.normTransform(ASCENT);
    near(R.viewToMinimap(Math.PI / 2, tf), 0, 1e-9); // along game +y = right on the minimap
    near(R.viewToMinimap(0, tf), -Math.PI / 2, 1e-9); // along game +x = up (ym < 0)
    assert.equal(R.viewToMinimap(NaN, tf), null);
    assert.equal(R.viewToMinimap(1, null), null);
  });

  test('fitTransform puts every position inside the picture when the map is unknown', () => {
    const locs = [{ x: -5000, y: 2000 }, { x: 7000, y: -9000 }, { x: 0, y: 0 }, null, { x: 'a', y: 1 }];
    const tf = R.fitTransform(locs);
    for (const l of locs.slice(0, 3)) {
      const p = R.toMinimap(l, tf);
      assert.ok(p.u >= 0.049 && p.u <= 0.951 && p.v >= 0.049 && p.v <= 0.951, JSON.stringify(p));
    }
    assert.ok(Number.isFinite(R.fitTransform([]).xm));
  });

  test('fromMatchDetails: opaque refs, no account or party IDs anywhere', () => {
    const s = tinySource();
    assert.deepEqual(s.players.map((p) => p.ref), ['p0', 'p1', 'p2', 'p3']); // the observer is not a player
    const text = JSON.stringify(s);
    assert.ok(!text.includes('00000000-0000-4000-8000'), 'no account IDs');
    assert.ok(!/party-[abc]/.test(text), 'no party IDs');
    assert.ok(!/subject|puuid|partyId/i.test(text), 'no ID field names');
    assert.ok(!text.includes('someone-else') && !text.includes('not-in-match'));
    assert.equal(s.matchId, 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
    assert.deepEqual([s.map, s.mapId, s.queue, s.myTeam, s.result], ['Ascent', '/Game/Maps/Ascent/Ascent', 'competitive', 'Red', 'draw']);
    assert.deepEqual(s.score, { us: 1, them: 1 });
    const big = JSON.stringify(fx.source());
    assert.ok(!big.includes('00000000-0000-4000-8000') && !/party-fixture/.test(big));
  });

  test('fromMatchDetails: every player named from the match data, self matched in any letter case', () => {
    const s = tinySource();
    const [me, duo, hidden, seen] = s.players;
    assert.deepEqual([me.name, me.tag, me.isSelf, me.inParty], ['Me', 'ME1', true, false]);
    assert.deepEqual([duo.name, duo.inParty], ['Duo', true]); // your party
    assert.deepEqual([hidden.name, hidden.tag, hidden.isSelf, hidden.inParty], ['HiddenOne', 'HID', false, false]); // a finished match: names are not hidden
    assert.deepEqual([seen.name, seen.tag], ['SeenOne', 'SEEN']);
    assert.ok(!JSON.stringify(s).includes('Watcher'), 'observers are left out');
    // your account ID in another letter case still finds you (and so your party)
    const upper = R.fromMatchDetails(tinyMatch(), { selfId: ID(1).toUpperCase(), assets: fx.assets });
    assert.deepEqual(upper.players.map((p) => [p.name, p.isSelf, p.inParty]), [['Me', true, false], ['Duo', false, true], ['HiddenOne', false, false], ['SeenOne', false, false]]);
    // no gameName in the data: no name (the board shows the agent)
    const nameless = tinyMatch();
    nameless.players.forEach((p) => delete p.gameName);
    assert.ok(R.fromMatchDetails(nameless, { selfId: ID(1) }).players.every((p) => p.name === null));
    assert.equal(me.agent.name, 'Jett');
    assert.equal(me.agentId, 'add6443a-41bd-e414-f6ad-e58d267f4e95');
    const anon = R.fromMatchDetails(tinyMatch(), { selfId: 'nobody' });
    assert.ok(anon.players.every((p) => !p.isSelf && !p.inParty));
    assert.deepEqual(anon.players.map((p) => p.name), ['Me', 'Duo', 'HiddenOne', 'SeenOne']);
    assert.deepEqual([anon.score, anon.result, anon.myTeam], [null, null, null]);
    assert.deepEqual(fx.source().players.filter((p) => p.name).map((p) => p.name), ['Moonrise', 'Paperplane', 'Quietfox', 'Lanternfish', 'Tinroof', 'Saltwind', 'Bramblejack', 'Glasshouse', 'Orchardline', 'Copperkettle']);
  });

  test('Career scoreboard: every player named, you (any letter case) and your party marked', () => {
    const { summarizeScoreboard } = require('../src/riot/matches');
    const raw = tinyMatch();
    raw.teams = raw.teams || [{ teamId: 'Red', won: true, roundsWon: 1 }, { teamId: 'Blue', won: false, roundsWon: 1 }];
    for (const self of [ID(1), ID(1).toUpperCase()]) {
      const d = summarizeScoreboard(raw, self, fx.assets, new Map());
      const rows = d.teams.flatMap((t) => t.players);
      const by = (n) => rows.find((r) => r.name === n);
      assert.deepEqual(['Me', 'Duo', 'HiddenOne', 'SeenOne'].map((n) => !!(by(n) && by(n).shownName)), [true, true, true, true]);
      assert.deepEqual([by('Me').isSelf, by('Me').tag, by('Duo').inParty, by('HiddenOne').isSelf, by('HiddenOne').inParty], [true, 'ME1', true, false, false]);
      assert.ok(!JSON.stringify(d).includes(ID(1)) && !JSON.stringify(d).includes('party-'), 'no account or party ids');
    }
    const nameless = tinyMatch();
    nameless.players.forEach((p) => delete p.gameName);
    const d = summarizeScoreboard(nameless, ID(1), fx.assets, new Map());
    for (const r of d.teams.flatMap((t) => t.players)) assert.deepEqual([r.shownName, r.name, r.tag], [false, r.agent.name, '']);
  });

  test('fromMatchDetails: rounds in order, kills sorted and listed once, plant, defuse, economy', () => {
    const s = tinySource();
    assert.deepEqual(s.rounds.map((r) => r.n), [0, 1]);
    const [r0, r1] = s.rounds;
    assert.deepEqual([r0.winningTeam, r0.how, r0.plant, r0.defuse], ['Red', 'Elimination', null, null]);
    assert.deepEqual(r0.kills.map((k) => k.time), [20000, 40000]);
    assert.deepEqual(r0.kills[0], {
      time: 20000,
      killer: 'p0',
      victim: 'p2',
      assists: ['p1'],
      at: { x: 1000, y: -2000 },
      players: [
        { ref: 'p0', x: 0, y: 0, view: 0 },
        { ref: 'p1', x: 100, y: 100, view: 1 },
        { ref: 'p3', x: 3000, y: -4000, view: 2 },
      ],
      kind: 'Weapon',
      weapon: 'ee8e8d15-496b-07ac-e5f6-8fae5d4c7b1a',
    });
    assert.equal(r1.how, 'Spike defused');
    assert.deepEqual([r1.plant.time, r1.plant.site, r1.plant.by, r1.plant.players.length], [10000, 'A', 'p1', 4]);
    assert.deepEqual([r1.defuse.time, r1.defuse.by], [50000, 'p2']);
    assert.deepEqual(r1.economy, [{ ref: 'p0', loadout: 3900, spent: 2900, remaining: 500, weapon: '9c82e19d-4575-0200-1a81-3eacf00cf872' }]);
    // top-level kills are the fallback
    const raw = tinyMatch();
    for (const r of raw.roundResults) r.playerStats = [];
    assert.deepEqual(R.fromMatchDetails(raw, {}).rounds.map((r) => r.kills.length), [2, 1]);
    assert.equal(R.fromMatchDetails(null), null);
    assert.equal(R.fromMatchDetails({ matchInfo: {}, players: 'x' }), null);
  });

  test('sanitizeSource keeps only known, well-typed fields', () => {
    const s = tinySource();
    const dirty = JSON.parse(JSON.stringify(s));
    dirty.puuid = 'SECRET';
    dirty.players[0].subject = 'SECRET';
    dirty.players[0].agent.icon = 'https://evil.example/x.png';
    dirty.players.push({ ref: 'not-a-ref' }, null);
    dirty.rounds[0].kills.push({ time: 'soon', victim: 'p1' }, { time: 5, victim: 'ID' }, null);
    dirty.rounds[0].kills[0].extra = 'SECRET';
    dirty.rounds[1].plant.site = 'Z';
    dirty.result = 'banana';
    const clean = R.sanitizeSource(dirty);
    const text = JSON.stringify(clean);
    assert.ok(!text.includes('SECRET') && !text.includes('evil.example'));
    assert.equal(clean.players.length, 4);
    assert.equal(clean.rounds[0].kills.length, 2);
    assert.equal(clean.rounds[1].plant.site, null);
    assert.equal(clean.result, null);
    assert.deepEqual(R.sanitizeSource(s), s);
    assert.equal(R.sanitizeSource(null), null);
    assert.equal(R.sanitizeSource({ players: [], rounds: [] }), null);
  });

  test('buildReplay: exact at kills, nothing after a death, sides and winners from your view', () => {
    const rp = R.buildReplay(tinySource(), CATALOG_MAP);
    assert.equal(rp.exact, true);
    const tf = R.normTransform(ASCENT);
    const uv = (x, y) => R.toMinimap({ x, y }, tf);
    const [r0, r1] = rp.rounds;
    assert.deepEqual([r0.n, r0.index, r0.winner, r1.winner], [1, 0, 'ally', 'enemy']);
    assert.deepEqual(r0.tracks.p0.map((s) => s.t), [20000, 40000]);
    near(r0.tracks.p0[0].u, uv(0, 0).u);
    near(r0.tracks.p0[1].v, uv(1000, -1000).v);
    assert.deepEqual(r0.tracks.p2.map((s) => s.t), [20000]);
    near(r0.tracks.p2[0].u, uv(1000, -2000).u);
    assert.deepEqual([r0.deaths.p2.t, r0.deaths.p3.t, 'p0' in r0.deaths], [20000, 40000, false]);
    near(r0.kills[0].from.u, uv(0, 0).u);
    near(r0.kills[0].to.v, uv(1000, -2000).v);
    assert.deepEqual(rp.players.map((p) => p.side), ['ally', 'ally', 'enemy', 'enemy']);
    assert.deepEqual(rp.players.map((p) => p.label), ['Me', 'Duo', 'HiddenOne', 'SeenOne']);
    assert.deepEqual(rp.players.map((p) => p.shownName), [true, true, true, true]);
    // plant, defuse, attackers, lengths
    assert.deepEqual([r0.duration, r0.attackers, r0.youAttack], [42000, 'Red', true]);
    assert.deepEqual([r1.plant.t, r1.plant.site, r1.plant.by, r1.defuse.t, r1.defuse.by, r1.detonated, r1.duration], [10000, 'A', 'p1', 50000, 'p2', false, 52000]);
    near(r1.tracks.p1.find((s) => s.t === 10000).u, r1.plant.u);
    // no catalogue map: fitted, and flagged
    const fit = R.buildReplay(tinySource(), null);
    assert.equal(fit.exact, false);
    for (const r of fit.rounds) for (const tr of Object.values(r.tracks)) for (const s of tr) assert.ok(s.u >= 0.04 && s.u <= 0.96 && s.v >= 0.04 && s.v <= 0.96);
    assert.equal(R.buildReplay(null, CATALOG_MAP), null);
  });

  test('buildReplay on the fixture match: 20 sensible rounds', () => {
    const big = R.buildReplay(fx.source(), CATALOG_MAP);
    assert.equal(big.rounds.length, 20);
    for (const r of big.rounds) {
      assert.ok(r.duration >= 5000 && r.duration <= 155000 && r.kills.length >= 1);
      for (const k of r.kills) assert.ok(k.t <= r.duration);
      for (const [ref, d] of Object.entries(r.deaths)) assert.ok(r.tracks[ref].every((s) => s.t <= d.t));
      for (const tr of Object.values(r.tracks)) for (const s of tr) assert.ok(s.u > 0 && s.u < 1 && s.v > 0 && s.v < 1);
    }
    assert.deepEqual(big.rounds.map((r) => r.youAttack), [...Array(12).fill(true), ...Array(8).fill(false)]);
    assert.equal(big.rounds.filter((r) => r.winner === 'ally').length, 13);
    assert.equal(big.rounds.filter((r) => r.detonated).length, 4);
  });

  test('halfLength, attackersFor, roundLength', () => {
    assert.deepEqual([R.halfLength('competitive', ''), R.halfLength('swiftplay', ''), R.halfLength('', 'Spike Rush')], [12, 4, 3]);
    assert.deepEqual([0, 11, 12, 23, 24, 25].map((n) => R.attackersFor(n, 12)), ['Red', 'Red', 'Blue', 'Blue', 'Red', 'Blue']);
    const base = { kills: [{ time: 30000 }], plant: null, defuse: null, how: 'Elimination', code: 'Elimination' };
    assert.equal(R.roundLength(base), 32000);
    assert.equal(R.roundLength({ ...base, kills: [] }), 5000);
    assert.equal(R.roundLength({ ...base, how: 'Time ran out', code: '' }), 102000);
    assert.equal(R.roundLength({ ...base, plant: { time: 60000 }, how: 'Spike detonated', code: 'Detonate' }), 107000);
    assert.equal(R.roundLength({ ...base, plant: { time: 60000 }, defuse: { time: 80000 }, how: 'Spike defused', code: 'Defuse' }), 82000);
  });

  test('placeAt: exact at a kill, a straight line in between, the body stays after a death', () => {
    const r0 = R.buildReplay(tinySource(), CATALOG_MAP).rounds[0];
    const [a, b] = r0.tracks.p0;
    const atKill = R.placeAt(r0, 'p0', 20000);
    assert.deepEqual([atKill.u, atKill.v, atKill.alive, atKill.estimated], [a.u, a.v, true, false]);
    const mid = R.placeAt(r0, 'p0', 30000);
    near(mid.u, (a.u + b.u) / 2, 1e-9);
    near(mid.v, (a.v + b.v) / 2, 1e-9);
    assert.equal(mid.estimated, true);
    const before = R.placeAt(r0, 'p0', 0);
    assert.deepEqual([before.u, before.v, before.estimated], [a.u, a.v, true]);
    assert.equal(R.placeAt(r0, 'p2', 19999).alive, true);
    const dead = R.placeAt(r0, 'p2', 20000);
    assert.deepEqual([dead.alive, dead.estimated, dead.dir], [false, false, null]);
    assert.deepEqual(R.placeAt(r0, 'p2', 41000), dead);
    assert.equal(R.placeAt(r0, 'p9', 1000), null);
    near(R.lerpAngle(3, -3, 0.5), Math.PI, 1e-9); // the short way round
  });

  test('frameAt: dots, kill flashes, spike and the clock', () => {
    const rp = R.buildReplay(tinySource(), CATALOG_MAP);
    const refs = rp.players.map((p) => p.ref);
    const [r0, r1] = rp.rounds;
    const f = R.frameAt(r0, refs, 20500);
    assert.deepEqual([f.players.p2.alive, f.players.p3.alive, f.flashes.length, f.killsSoFar], [false, true, 1, 1]);
    near(f.flashes[0].age, 500 / 1200, 1e-9);
    assert.deepEqual(f.clock, { kind: 'round', left: 79500 });
    assert.equal(f.spike, null);
    assert.equal(R.frameAt(r0, refs, 22000).flashes.length, 0);
    assert.equal(R.frameAt(r1, refs, 9999).spike, null);
    const planted = R.frameAt(r1, refs, 25000);
    assert.deepEqual([planted.spike.site, planted.spike.defused, planted.spike.blown], ['A', false, false]);
    assert.deepEqual(planted.clock, { kind: 'spike', left: 30000 });
    assert.equal(R.frameAt(r1, refs, 50000).spike.defused, true);
    const big = R.buildReplay(fx.source(), CATALOG_MAP);
    const boom = big.rounds.find((r) => r.detonated);
    assert.equal(R.frameAt(boom, big.players.map((p) => p.ref), boom.plant.t + 45000).spike.blown, true);
  });

  const notes = [
    { id: 'a', round: 0, t: 20000, ref: 'p0', text: 'Peeked alone' },
    { id: 'b', round: 0, t: 20000, ref: null, text: 'Trade was possible' },
    { id: 'c', round: 0, t: 31000, ref: 'p1', text: 'Rotate earlier' },
    { id: 'd', round: 1, t: 0, ref: null, text: 'Default plan' },
  ];

  test('noteShowMs: about 4 s, longer notes up to 7 s', () => {
    assert.deepEqual(['Short', '', undefined, 'x'.repeat(60), 'x'.repeat(100), 'x'.repeat(180), 'x'.repeat(5000)].map(R.noteShowMs), [4000, 4000, 4000, 4000, 5000, 7000, 7000]);
  });

  test('notesAt: the notes of the moment you are stopped at', () => {
    assert.deepEqual(R.notesAt(notes, 0, 20200).map((n) => n.id), ['a', 'b']); // within a quarter second
    assert.deepEqual(R.notesAt(notes, 0, 20300), []);
    assert.deepEqual(R.notesAt(notes, 1, 20000), []);
    assert.deepEqual(R.notesAt(null, 0, 0), []);
    assert.equal(R.momentKey(3, 41999.6), '3:42000');
  });

  test('notesCrossed: only what playback has just reached', () => {
    assert.deepEqual(R.notesCrossed(notes, 0, 19000, 20000).map((n) => n.id), ['a', 'b']);
    assert.deepEqual(R.notesCrossed(notes, 0, 20000, 21000), []); // already reached: not again
    assert.deepEqual(R.notesCrossed(notes, 0, 0, 100000).map((n) => n.id), ['a', 'b', 'c']);
    assert.deepEqual(R.notesCrossed(notes, 1, -1, 16).map((n) => n.id), ['d']); // a note at 0:00
    assert.deepEqual(R.notesCrossed(notes, 0, 50000, 40000), []); // backwards shows nothing
  });

  test('snapToNote: letting go next to a marker lands on it', () => {
    assert.equal(R.snapToNote(notes, 0, 20400, 500), 20000);
    assert.equal(R.snapToNote(notes, 0, 20600, 500), 20600);
    assert.equal(R.snapToNote(notes, 0, 26000, 6000), 31000);
    assert.equal(R.snapToNote(notes, 2, 20000, 500), 20000);
  });

  test('storyboard: one card per moment, in order; marks join their moment', () => {
    const marks = [
      { round: 0, t: 20000, drawing: [{ id: 'x', type: 'arrow' }], moved: {} },
      { round: 0, t: 8000, drawing: [], moved: { p1: { u: 0.5, v: 0.5 } } },
      { round: 1, t: 12000, drawing: [], moved: {} }, // nothing in it: no card
      null,
    ];
    const cards = R.storyboard(notes, marks);
    assert.deepEqual(cards.map((c) => c.key), ['0:8000', '0:20000', '0:31000', '1:0']);
    assert.deepEqual(cards[1].notes.map((n) => n.id), ['a', 'b']);
    assert.equal(cards[1].mark, marks[0]);
    assert.equal(cards[0].mark, marks[1]);
    assert.equal(cards[2].mark, null);
    assert.deepEqual(R.storyboard(null, null), []);
  });

  test('spreadDots: dots that would cover each other are told apart, the others stay', () => {
    const gap = 0.036;
    const pile = Array.from({ length: 5 }, (_, i) => ({ ref: 'p' + i, u: 0.5 + i * 0.0004, v: 0.5 }));
    const out = R.spreadDots(pile.concat([{ ref: 'p9', u: 0.9, v: 0.9 }]), gap);
    assert.deepEqual(out.p9, { u: 0.9, v: 0.9 });
    for (const a of pile) {
      assert.ok(Math.hypot(out[a.ref].u - a.u, out[a.ref].v - a.v) <= gap * 1.5 + 1e-9, 'not far from where they are');
      for (const b of pile) if (a !== b) assert.ok(Math.hypot(out[a.ref].u - out[b.ref].u, out[a.ref].v - out[b.ref].v) > gap * 0.9);
    }
    assert.deepEqual(R.spreadDots(pile, gap), R.spreadDots(pile, gap), 'the same every time');
    // one you moved by hand stays under your cursor
    const held = R.spreadDots([{ ref: 'a', u: 0.5, v: 0.5, fixed: true }, { ref: 'b', u: 0.5, v: 0.5 }], gap);
    assert.deepEqual(held.a, { u: 0.5, v: 0.5 });
    assert.ok(Math.hypot(held.b.u - 0.5, held.b.v - 0.5) > gap * 0.9);
  });

  test('standings: kills, deaths, assists and the score as they were at that moment', () => {
    const big = R.buildReplay(fx.source(), CATALOG_MAP);
    const zero = R.standings(big, 0, 0);
    assert.ok(Object.values(zero.stats).every((s) => s.k + s.d + s.a === 0) && zero.us === 0 && zero.them === 0);
    const last = big.rounds.length - 1;
    const end = R.standings(big, last, big.rounds[last].duration);
    const deaths = big.rounds.reduce((n, r) => n + r.kills.length, 0);
    assert.equal(Object.values(end.stats).reduce((n, s) => n + s.d, 0), deaths);
    assert.equal(Object.values(end.stats).reduce((n, s) => n + s.k, 0), deaths);
    assert.equal(end.us + end.them, last, 'rounds before this one');
    const r = big.rounds[3];
    const k = r.kills[0];
    assert.equal(R.standings(big, 3, k.t).stats[k.killer].k, R.standings(big, 3, k.t - 1).stats[k.killer].k + 1);
  });

  test('killTool and gear: guns by name, abilities by their key', () => {
    assert.equal(R.killTool({ kind: 'Weapon', weapon: '9C82E19D-4575-0200-1A81-3EACF00CF872' }).gun.name, 'Vandal');
    assert.equal(R.killTool({ kind: 'Melee', weapon: '' }).gun.name, 'Melee');
    assert.equal(R.killTool({ kind: 'Ability', weapon: 'GrenadeAbility' }).slot, 'C');
    assert.equal(R.killTool({ kind: 'Ability', weapon: 'Ultimate' }).slot, 'X');
    assert.deepEqual(R.killTool({ kind: 'Fall', weapon: null }), {});
    assert.deepEqual(R.killTool(null), {});
    const rp = R.buildReplay(tinySource(), CATALOG_MAP);
    assert.equal(rp.rounds[1].gear.p0.gun.name, 'Vandal');
    assert.match(rp.rounds[1].gear.p0.gun.icon, /^https:\/\/media\.valorant-api\.com\//);
  });

  test('boardPayload: the paused frame as a new Strategy board, no names and no refs', () => {
    const rp = R.buildReplay(tinySource(), CATALOG_MAP);
    const refs = rp.players.map((p) => p.ref);
    const r0 = rp.rounds[0];
    const frame = R.frameAt(r0, refs, 30000); // p2 is dead by now
    const out = R.boardPayload(rp, r0, frame, { mapId: CATALOG_MAP.id, moved: { p1: { u: 0.25, v: 0.75 } }, drawing: [{ id: 'x' }] });
    assert.deepEqual([out.mapId, out.side, out.agents.length], [CATALOG_MAP.id, 'attack', 4]);
    assert.deepEqual(out.agents.map((a) => a.team), ['ally', 'ally', 'enemy', 'enemy']);
    assert.deepEqual(out.agents.map((a) => a.dead === true), [false, false, true, false], 'the dead player comes as an X');
    assert.equal(out.timeline, null, 'no timeline unless asked');
    const withTl = R.boardPayload(rp, r0, frame, { refs, t: 30000, sample: (t) => R.frameAt(r0, refs, t) });
    assert.equal(withTl.timeline.tracks.length, rp.players.filter((p) => p.agentId).length);
    assert.equal(withTl.timeline.tracks[0].pts.length, 3 * (Math.floor(r0.duration / withTl.timeline.stepMs) + 1));
    assert.equal(withTl.timeline.t, 30000);
    assert.ok(!/"p\d"/.test(JSON.stringify(withTl)));
    assert.deepEqual([out.agents[1].u, out.agents[1].v], [0.25, 0.75]);
    assert.deepEqual(Object.keys(out.agents[0]).sort(), ['agentId', 'team', 'u', 'v']);
    const text = JSON.stringify(out);
    assert.ok(!/"p\d"/.test(text) && !text.includes('SeenOne'));
    const big = R.buildReplay(fx.source(), CATALOG_MAP);
    const r13 = big.rounds[12];
    assert.equal(R.boardPayload(big, r13, R.frameAt(r13, big.players.map((p) => p.ref), 1000)).side, 'defence');
  });

  // Whole rounds: every round runs from 0 to its real end (plus the short tail).
  test('roundLength: time-out, detonation, defuse and elimination each run to their real end', () => {
    const k = (time, victim) => ({ time, victim, killer: null });
    const teamOf = new Map([['p0', 'Red'], ['p1', 'Red'], ['p2', 'Blue'], ['p3', 'Blue']]);
    const ctx = { teamOf };
    assert.equal(R.roundLength({ how: 'Time ran out', code: '', kills: [k(20000, 'p0')] }, ctx), R.ROUND_MS + 2000);
    assert.equal(R.roundLength({ how: '', code: '', kills: [k(20000, 'p0')] }, ctx), R.ROUND_MS + 2000);
    assert.equal(R.roundLength({ how: 'Spike detonated', code: 'Detonate', plant: { time: 60000 }, kills: [k(50000, 'p2')] }, ctx), 60000 + R.SPIKE_MS + 2000);
    assert.equal(R.roundLength({ how: '', code: '', plant: { time: 99000 }, kills: [] }, ctx), 99000 + R.SPIKE_MS + 2000);
    assert.equal(R.roundLength({ how: 'Spike defused', code: 'Defuse', plant: { time: 50000 }, defuse: { time: 80000 }, kills: [k(70000, 'p0')] }, ctx), 82000);
    assert.equal(R.defuseTime({ plant: { time: 50000 }, defuse: { time: 7000 } }), 57000);
    assert.equal(R.roundLength({ how: 'Spike defused', code: 'Defuse', plant: { time: 50000 }, defuse: { time: 7000 }, kills: [] }, ctx), 59000);
    assert.equal(R.roundLength({ how: 'Elimination', code: 'Elimination', kills: [k(10000, 'p0'), k(30000, 'p1')] }, ctx), 32000);
    assert.equal(R.roundEnd({ how: '', code: '', kills: [k(10000, 'p0'), k(30000, 'p1')] }, ctx), 'elimination');
    assert.equal(R.roundLength({ how: 'Elimination', code: 'Elimination', plant: { time: 70000 }, kills: [k(65000, 'p2'), k(80000, 'p3')] }, ctx), 82000);
  });

  test('fixture replay: every round covers its last kill, plant, defuse, spike timer and round timer', () => {
    const rp = R.buildReplay(fx.source(), fx.map);
    for (const r of rp.rounds) {
      const lastKill = r.kills.length ? r.kills[r.kills.length - 1].t : 0;
      assert.ok(r.duration > lastKill, `round ${r.n} ends after its last kill`);
      if (r.plant) assert.ok(r.duration > r.plant.t, `round ${r.n} after the plant`);
      if (r.defuse) assert.ok(r.duration > r.defuse.t, `round ${r.n} after the defuse`);
      if (r.detonated) assert.ok(r.duration >= r.plant.t + R.SPIKE_MS, `round ${r.n} runs the spike timer`);
      if (/time ran out/i.test(r.how)) assert.ok(r.duration >= R.ROUND_MS, `round ${r.n} runs the round timer`);
    }
  });
} finally {
  if (failed) {
    console.error('\nreplay tests FAILED');
    process.exitCode = 1;
  } else {
    console.log('\nreplay tests passed');
  }
}
