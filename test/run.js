'use strict';
// Runs the data layer against the pretend Riot client in mock-riot.js.
//   npm test
const assert = require('node:assert/strict');
const { RiotClient, RiotError, isAllowed } = require('../src/riot/client');
const { Assets } = require('../src/riot/assets');
const { Service, DELAYS } = require('../src/riot/service');
const { History } = require('../src/riot/history');
const { MatchBrowser } = require('../src/riot/matches');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mockRiot = require('./mock-riot');

let passed = 0;
function ok(name) {
  passed++;
  console.log('  ok  ' + name);
}

(async () => {
  const mock = await mockRiot.start();
  const assets = new Assets({ baseUrl: mock.assetsUrl });
  // The region Scoutboard remembers between runs (the main process keeps it in settings).
  let savedRegion = null;
  const regionCalls = [];
  const client = new RiotClient({
    lockfilePath: mock.lockfilePath,
    urls: mock.urls,
    getClientVersion: async () => {
      await assets.load();
      return assets.version;
    },
    getSavedRegion: () => savedRegion,
    onRegion: (r) => {
      regionCalls.push(r);
      savedRegion = r;
    },
  });
  const histFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-hist-')), 'players-met.json');
  const history = new History({ file: histFile });
  const service = new Service({ client, assets, history, statsDelayMs: 0 });
  const [you, , , hiddenAlly, , , , hiddenEnemy] = mock.ids.P;
  let updates = 0; // snapshots sent to the window
  service.on('update', () => updates++);
  const ended = []; // 'agentSelectEnded' events (the dodge log listens to these)
  const rankReads = [];
  service.on('agentSelectEnded', (e) => ended.push(e));
  service.on('rankRead', (e) => rankReads.push(e));
  const count = (where, test) => mock.state.log.filter((r) => r.where === where && (!test || test(r))).length;
  const presenceReads = () => count('local', (r) => r.path === '/chat/v4/presences');
  const tokenReads = () => count('local', (r) => r.path === '/entitlements/v1/token');
  const delays = []; // [state, wait before the next pass]

  try {
    // 1. nothing running
    await service.tick();
    assert.equal(service.snapshot.status, 'no-client');
    assert.equal(service.snapshot.clientOnly, false);
    delays.push(['no client', service.nextDelay()]);
    ok('reports "not running" when there is no lockfile');

    // 2. Riot Client open, game closed
    mock.writeLockfile();
    mock.state.gameRunning = false;
    await service.tick();
    assert.equal(service.snapshot.status, 'no-game');
    assert.deepEqual([service.snapshot.clientOnly, client.clientOnly, regionCalls.length], [false, false, 0]);
    assert.equal(count('glz') + count('pd'), 0); // no remembered region yet: nothing is asked of Riot
    delays.push(['no game', service.nextDelay()]);
    ok('waits when the Riot Client is open but VALORANT is not (no region remembered yet)');

    // 3. game open, in menus
    mock.state.gameRunning = true;
    await service.tick();
    let s = service.snapshot;
    assert.equal(s.status, 'connected', s.message || '');
    assert.equal(s.message, null);
    assert.deepEqual([s.account.name, s.account.tag, s.account.level, s.account.region], ['PaperLantern', 'T0', 142, 'na']);
    assert.deepEqual(s.account.rank, { tier: 12, rr: 10, wins: 10, games: 20, peak: 16 });
    assert.equal(s.live.phase, 'menus');
    assert.ok(!('matchKey' in s.live));
    assert.deepEqual([s.clientOnly, client.clientOnly], [false, false]);
    delays.push(['menus', service.nextDelay()]);
    ok('connects and reads your name, level and rank');

    // 3b. the game's region is handed over to be remembered, once
    await service.tick();
    assert.deepEqual(regionCalls, ['na']);
    assert.equal(savedRegion, 'na');
    ok('reports the region while the game runs, once per change');

    // 3c. nothing changed: nothing is sent to the window, and a quiet pass is 3 small requests
    {
      const sent = updates;
      const snap = service.snapshot;
      const stamp = snap.updatedAt;
      const before = mock.state.log.length;
      await service.tick();
      await service.tick();
      assert.equal(updates, sent);
      assert.equal(service.snapshot, snap);
      assert.equal(service.snapshot.updatedAt, stamp);
      const quiet = mock.state.log.slice(before);
      assert.equal(quiet.length, 6, quiet.map((r) => r.where + ' ' + r.path).join(', ')); // per pass: sessions + 2 "are you in a match?"
      assert.ok(!quiet.some((r) => r.where === 'pd' || r.where === 'shared'));
    }
    ok('sends no snapshot when nothing changed');

    assert.equal(s.matches.items.length, 2);
    assert.deepEqual([s.matches.items[0].map, s.matches.items[0].rrEarned, s.matches.items[0].rrAfter], ['Ascent', 18, 47]);
    assert.equal(s.matches.items[1].map, 'Mystery'); // unknown map falls back to its path name
    ok('lists recent ranked games with rating changes');

    assert.deepEqual(s.store.daily.map((d) => [d.name, d.price]), [['Skin 0', 875], ['Skin 1', 1275], ['Skin 2', 1675], ['Skin 3', 2075]]);
    assert.deepEqual(s.store.nightMarket[0], { name: 'Skin 4', icon: null, price: 1136, was: 1775, off: 36 });
    assert.ok(s.store.dailyEndsAt > Date.now() + 3500e3);
    ok('reads the daily store and Night Market with prices');

    // 4. older store endpoint
    mock.state.storeV3 = false;
    await service.refresh('store');
    assert.equal(service.snapshot.store.daily.length, 4);
    assert.equal(service.snapshot.message, null);
    mock.state.storeV3 = true;
    ok('falls back to the older store endpoint');

    // 5. tokens expire
    mock.state.tokenGen = 2;
    await service.tick();
    assert.equal(service.snapshot.status, 'connected');
    assert.equal(service.snapshot.message, null);
    assert.equal(client.auth.accessToken, 'access-2');
    ok('refreshes expired session tokens by itself');

    // 6. agent select
    mock.state.phase = 'pregame';
    await service.tick();
    s = service.snapshot;
    assert.equal(s.live.phase, 'pregame');
    assert.deepEqual([s.live.map, s.live.mode, s.live.side], ['Ascent', 'Competitive', 'You defend first']);
    assert.equal(s.live.teams.length, 1);
    let team = s.live.teams[0].players;
    assert.deepEqual(team.map((p) => p.name), ['PaperLantern', 'quietmango', 'Brackish', 'Player 4', 'ovenmitt']);
    assert.deepEqual(team.map((p) => p.state), ['locked', 'locked', 'selected', 'locked', '']);
    assert.equal(team[0].isSelf, true);
    assert.equal(team[1].inParty, true);
    assert.equal(team[1].hidden, false); // party member who hides their name: the game shows it to you, so do we
    assert.deepEqual([team[3].hidden, team[3].tag, team[3].level], [true, '', null]);
    assert.equal(team[4].agent, null);
    assert.deepEqual(team[2].rank, { tier: 14, rr: 12, wins: 12, games: 22, peak: 25 }); // old Immortal 2, renumbered
    ok('agent select shows your team only, with picks and ranks');

    // 6b. a short key for the match, never the match ID
    const matchKey1 = s.live.matchKey;
    assert.match(matchKey1, /^m[0-9a-f]{8}$/);
    assert.ok(!JSON.stringify(s).includes(mock.ids.MATCH));
    delays.push(['agent select', service.nextDelay()]);
    await service.tick();
    assert.equal(service.snapshot.live.matchKey, matchKey1);

    // 7. in match (background stats are held back for a moment, to look at the loading state)
    let letStatsThrough;
    mock.state.holdStats = new Promise((r) => (letStatsThrough = r));
    mock.state.phase = 'ingame';
    await service.tick();
    s = service.snapshot;
    assert.equal(s.live.phase, 'ingame');
    assert.equal(s.live.matchKey, matchKey1);
    ok('live.matchKey is the same through agent select and the match');

    // 7-1. while ranks and stats are still loading: quick passes, parties re-read on every one
    {
      const enemies = s.live.teams[1].players;
      assert.ok(enemies.every((p) => p.stats.status !== 'ready'));
      assert.ok(enemies.every((p) => p.suspect.status === 'loading' && p.suspect.flagged === false));
      assert.equal(s.live.alert, null);
      delays.push(['match, loading', service.nextDelay()]);
      const reads = presenceReads();
      await service.tick();
      assert.equal(presenceReads(), reads + 1);
      assert.equal(service.nextDelay(), DELAYS.match);
    }
    ok('nobody is judged while their stats are still loading');
    assert.deepEqual(s.live.teams.map((t) => [t.key, t.players.length]), [['ally', 5], ['enemy', 5]]);
    assert.deepEqual(s.live.teams[1].players.map((p) => p.name), ['Tessellate', 'noodlearm', 'Raze', 'HalfPastSix', 'gravel']);
    assert.equal(s.live.teams[1].players[2].hidden, true);
    assert.equal(s.live.teams[0].players[3].name, 'Killjoy');
    ok('in a match both teams show, hidden players appear as their agent');

    // 7b. current rank, peak rank and recent form for everyone, hidden or not
    const everyone = s.live.teams.flatMap((t) => t.players);
    assert.deepEqual(everyone.map((p) => p.rank.tier), [12, 13, 14, 15, 12, 13, 14, 15, 12, 13]);
    assert.deepEqual(everyone.map((p) => p.rank.peak), [16, 16, 25, 16, 16, 16, 16, 16, 16, 13]);
    // the last 10 rating changes, oldest first (P[5] has 40 ranked games; the others two)
    everyone.forEach((p, i) => assert.deepEqual(p.form, i === 5 ? [19, 18, 17, 16, 15, 14, 13, 12, 11, 10] : [-14, 18]));
    ok('every player has current rank, peak rank and the last 10 rating changes');

    // 7c. who queued together
    const groups = everyone.map((p) => (p.group ? [p.group.n, p.group.size, p.group.mine] : null));
    assert.deepEqual(groups, [[0, 2, true], [0, 2, true], null, null, null, [1, 3, false], [1, 3, false], null, [1, 3, false], null]);
    assert.ok(mock.state.log.some((r) => r.where === 'local' && r.path === '/chat/v4/presences'));
    assert.ok(!JSON.stringify(s).includes('-0000000005')); // party ids never reach the window
    ok('players who queued together are grouped, on both teams');

    // 7d. recent competitive stats for every player, each shared match read once
    letStatsThrough();
    mock.state.holdStats = null;
    for (let i = 0; i < 100 && !service.stats.idle(); i++) await new Promise((r) => setTimeout(r, 20));
    await service.tick();
    s = service.snapshot;
    const ps = s.live.teams.flatMap((t) => t.players);
    const st0 = ps[0].stats;
    assert.equal(st0.status, 'ready');
    assert.deepEqual([st0.games, st0.wins, st0.kd, Math.round(st0.acs), Math.round(st0.adr), st0.hs], [6, 3, 1, 200, 100, 0.25]);
    assert.ok(!('kda' in st0) && !('agents' in st0), 'no KDA or top agents in stats');
    const agentName = (a) => (a && typeof a === 'object' ? a.name : a);
    assert.deepEqual(
      st0.recent.map((g) => [g.id, g.map, agentName(g.agent), g.kd, Math.round(g.acs), Math.round(g.adr), g.won]),
      [0, 1, 2, 3, 4, 5].map((k) => [mock.ids.compMatch(k), 'Ascent', 'Sova', 1, 200, 100, k % 2 === 0])
    );
    for (const g of st0.recent) assert.ok(!('k' in g) && !('d' in g) && !('a' in g), 'recent games carry K/D, not K / D / A');
    assert.deepEqual([ps[6].stats.kd, ps[6].stats.wins], [1.6, 3]);
    assert.equal(ps[3].stats.status, 'ready'); // hidden players get stats, not names
    assert.deepEqual([ps[9].stats.status, ps[9].stats.games], ['ready', 0]);
    assert.equal(ps[8].stats.games, 4); // the unreadable match is skipped
    assert.ok(mock.state.detailCalls <= 7, 'match reads: ' + mock.state.detailCalls); // 5 shared + 1 unreadable
    const stText = JSON.stringify(s);
    assert.ok(!/SecretAlly|SecretEnemy|someoneelse/.test(stText));
    for (const id of mock.ids.P) assert.ok(!stText.includes(id));
    ok('shows K/D, ACS, ADR, HS% and recent games for every player, reading shared matches once');

    // 7e. everyone has 20+ ranked games and fine numbers here: decided, and nobody flagged
    assert.ok(ps.slice(1).every((p) => p.suspect && p.suspect.status === 'ready' && p.suspect.flagged === false && p.suspect.reason === null));
    assert.equal(ps[0].suspect, null); // never you
    assert.deepEqual([ps[9].suspect.sample, ps[9].suspect.flagged], [0, false]); // no ranked matches to measure
    assert.equal(s.live.alert, null);
    assert.ok(!('watched' in s.live) && ps.every((p) => !('watch' in p)));
    ok('suspects are decided once stats arrive; no watchlist data in the snapshot');

    // 7f. match settled: slower passes, no party re-reads, nothing sent while nothing changes
    {
      delays.push(['match, loaded', service.nextDelay()]);
      await service.tick();
      await service.tick();
      const reads = presenceReads();
      const sent = updates;
      const snap = service.snapshot;
      const before = mock.state.log.length;
      await service.tick();
      await service.tick();
      await service.tick();
      assert.equal(presenceReads(), reads, 'no party re-read within 30 s');
      assert.equal(updates, sent);
      assert.equal(service.snapshot, snap);
      const quiet = mock.state.log.slice(before);
      assert.equal(quiet.length, 12, quiet.map((r) => r.where + ' ' + r.path).join(', ')); // per pass: sessions + 3 match reads
      assert.ok(!quiet.some((r) => r.where === 'pd'));
      service.partiesAt -= 31 * 1000; // half a minute later
      await service.tick();
      assert.equal(presenceReads(), reads + 1);
      assert.equal(updates, sent);
    }
    ok('a settled match: no snapshot when nothing changed, parties re-read at most every 30 s');

    // 8. hidden names really are never looked up
    const lookedUp = mock.state.log.filter((r) => r.path === 'name-service/v2/players').flatMap((r) => JSON.parse(r.body));
    assert.ok(lookedUp.includes(you) && lookedUp.length >= 8);
    assert.ok(!lookedUp.includes(hiddenAlly) && !lookedUp.includes(hiddenEnemy));
    const text = JSON.stringify(s);
    assert.ok(!/SecretAlly|SecretEnemy/.test(text));
    ok('hidden players are never sent to the name lookup');

    // 9. the window never receives tokens or account IDs
    assert.ok(!/access-|entitle-|local-secret/.test(text));
    for (const id of mock.ids.P) assert.ok(!text.includes(id));
    ok('the data sent to the window has no tokens or account IDs');

    // 10. everything sent to Riot was on the read-only allowlist
    const remote = mock.state.log.filter((r) => ['pd', 'glz', 'shared'].includes(r.where));
    assert.ok(remote.length > 20);
    for (const r of remote) assert.ok(isAllowed(r.where, r.method, r.path), `${r.method} ${r.where}/${r.path}`);
    const writes = remote.filter((r) => r.method !== 'GET').map((r) => r.method + ' ' + r.path.split('/').slice(0, 3).join('/'));
    assert.deepEqual([...new Set(writes)].sort(), ['POST store/v3/storefront', 'PUT name-service/v2/players']);
    ok('only read-only requests went out');

    // 11. and anything else is refused before it leaves the app
    const before = mock.state.log.length;
    const blocked = [
      ['glz', 'POST', `pregame/v1/matches/${mock.ids.MATCH}/lock/${mock.ids.P[0]}`],
      ['glz', 'POST', `pregame/v1/matches/${mock.ids.MATCH}/select/${mock.ids.P[0]}`],
      ['glz', 'POST', `pregame/v1/matches/${mock.ids.MATCH}/quit`],
      ['glz', 'POST', `parties/v1/parties/${mock.ids.MATCH}/matchmaking/join`],
      ['pd', 'PUT', `personalization/v2/players/${you}/playerloadout`],
      ['glz', 'GET', `pregame/v1/matches/${mock.ids.MATCH}/../../x`],
    ];
    for (const [kind, method, suffix] of blocked) {
      await assert.rejects(client.remote(kind, suffix, { method }), (e) => e instanceof RiotError && e.code === 'BLOCKED');
    }
    assert.equal(mock.state.log.length, before);
    ok('locking, picking, dodging, queueing and loadout changes are blocked');

    // 11b. players you meet are remembered, but never you or anyone hiding their name
    const remembered = Object.keys(history.players);
    assert.equal(remembered.length, 7, remembered.join(','));
    for (const id of [you, hiddenAlly, hiddenEnemy]) assert.ok(!remembered.includes(id));
    history.flush();
    const onDisk = fs.readFileSync(histFile, 'utf8');
    assert.ok(!/SecretAlly|SecretEnemy/.test(onDisk));
    ok('remembers visible players met, never you or hidden players');

    // 11c. next match: "met before" shows for visible players only
    mock.state.phase = 'menus';
    await service.tick();
    mock.state.matchId = '00000000-0000-4000-8000-000000000401';
    mock.state.phase = 'ingame';
    await service.tick();
    s = service.snapshot;
    const all2 = s.live.teams.flatMap((t) => t.players);
    assert.deepEqual(all2[2].seen, { met: 1, ally: 1, enemy: 0, lastAt: all2[2].seen.lastAt, was: [] });
    assert.deepEqual(all2[5].seen.enemy, 1);
    assert.equal(all2[0].seen, null);
    assert.equal(all2[3].seen, null); // hidden
    assert.equal(all2[7].seen, null); // hidden
    assert.equal(Object.values(history.players)[0].meetings.length, 2);
    ok('shows "met before" next to visible players in the next match');

    assert.match(s.live.matchKey, /^m[0-9a-f]{8}$/);
    assert.notEqual(s.live.matchKey, matchKey1);
    ok('live.matchKey differs between matches');

    // 11d. local search by part of a name
    assert.deepEqual(history.search('tess').map((r) => r.name), ['Tessellate']);
    assert.equal(history.search('secret').length, 0);
    ok('searches players you have met by part of a name');

    // 11d-1. your match list: all queues, newest first, a page at a time
    const browser = new MatchBrowser({ client, assets, history, delayMs: 0, pageSize: 5 });
    const { compMatch } = mock.ids;
    const near = (a, b) => typeof a === 'number' && Math.abs(a - b) < 0.01;
    const page0 = await browser.list(0);
    const page1 = await browser.list(1);
    assert.deepEqual(page0.items.map((m) => m.id), mock.ids.myMatches.slice(0, 5));
    assert.deepEqual(page1.items.map((m) => m.id), mock.ids.myMatches.slice(5));
    assert.deepEqual([page0.hasMore, page1.hasMore], [true, false]);
    const listed = page0.items.concat(page1.items);
    for (let i = 1; i < listed.length; i++) assert.ok(listed[i - 1].at > listed[i].at, 'newest first');
    const row = (id) => listed.find((m) => m.id === id);
    const c0 = row(compMatch(0));
    assert.deepEqual([c0.at, c0.map, c0.mode, c0.agent && c0.agent.name, c0.result, c0.score], [mock.T0, 'Ascent', 'Competitive', 'Sova', 'win', { us: 13, them: 7 }]);
    assert.deepEqual([c0.k, c0.d, Math.round(c0.acs), Math.round(c0.adr), c0.hs, c0.placement], [10, 10, 200, 100, 0.25, 5]);
    assert.ok(near(c0.kd, 1));
    const c1 = row(compMatch(1));
    assert.deepEqual([c1.mode, c1.result, c1.score], ['Competitive', 'loss', { us: 7, them: 13 }]);
    const un = row(mock.ids.unrated);
    assert.deepEqual([un.mode, un.result, un.score, Math.round(un.acs), Math.round(un.adr), un.hs], ['Unrated', 'loss', { us: 11, them: 13 }, 200, 100, 0.25]);
    const dm = row(mock.ids.dm);
    assert.deepEqual([dm.mode, dm.score, dm.k, dm.d, dm.placement], ['Deathmatch', null, 40, 20, 1]);
    assert.ok(dm.result === 'win' || dm.result === null, 'deathmatch result: ' + dm.result);
    for (const m of listed) assert.ok(!('a' in m) && !('kda' in m), 'no assists in the match list');
    const listText = JSON.stringify([page0, page1]);
    for (const id of mock.ids.P.concat(mock.ids.parties)) assert.ok(!listText.includes(id), 'account or party id in list: ' + id);
    assert.ok(!/SecretAlly|SecretEnemy|assist/i.test(listText));
    ok('lists your matches in every queue, newest first, with score, result and your K/D, ACS, ADR, HS% and placement');

    // 11d-2. a match scoreboard: rounds, first bloods, ally team first, sorted by ACS
    const callsBefore = mock.state.detailCalls;
    const d0 = await browser.detail(compMatch(0));
    assert.deepEqual([d0.id, d0.map, d0.mode, d0.at, d0.durationMs, d0.result, d0.score], [compMatch(0), 'Ascent', 'Competitive', mock.T0, 30 * 60e3, 'win', { us: 13, them: 7 }]);
    assert.equal(d0.rounds.length, 20);
    const base = d0.rounds[0].n;
    assert.ok(base === 0 || base === 1);
    d0.rounds.forEach((r, i) => assert.equal(r.n, base + i));
    const lostRounds = [1, 4, 6, 9, 12, 15, 17];
    assert.deepEqual(d0.rounds.map((r) => r.winner), d0.rounds.map((_, i) => (lostRounds.includes(i) ? 'enemy' : 'ally')));
    const howNames = ['Elimination', 'Spike detonated', 'Elimination', 'Spike defused', 'Time ran out'];
    assert.deepEqual(d0.rounds.map((r) => r.how), d0.rounds.map((_, i) => howNames[i % 5]));
    assert.deepEqual(d0.teams.map((t) => [t.key, t.title, t.won, t.roundsWon]), [['ally', 'Your team', true, 13], ['enemy', 'Enemy team', false, 7]]);
    const agentIndex = (r) => mock.agentNames.indexOf(r.agent && r.agent.name);
    assert.deepEqual(d0.teams.map((t) => t.players.map((r) => r.agent.name)), [['Jett', 'Killjoy', 'Sova', 'Omen', 'Sage'], ['Raze', 'Reyna', 'Cypher', 'Breach', 'Viper']]);
    for (const r of d0.teams.flatMap((t) => t.players)) {
      const i = agentIndex(r);
      const fb = mock.firstBloods.filter((x) => x === i).length;
      assert.deepEqual([Math.round(r.acs), r.k, r.d, Math.round(r.adr), r.hs, r.tier, r.fb], [mock.acs[i], 10 + i, 10, 100, 0.25, 10 + i, fb], r.agent.name);
      assert.ok(near(r.kd, (10 + i) / 10), r.agent.name + ' kd ' + r.kd);
      assert.ok(!('a' in r) && !('assists' in r), 'no assists on a scoreboard row');
    }
    ok('scoreboard has every round and how it ended, first bloods, and both teams sorted by ACS');

    // 11d-3. hidden names stay hidden in past matches
    const named = (d) => d.teams.flatMap((t) => t.players).filter((r) => r.shownName).map((r) => [r.name, r.tag, r.isSelf, r.inParty]).sort();
    const unnamedOk = (d) => {
      for (const r of d.teams.flatMap((t) => t.players)) {
        if (r.shownName) continue;
        assert.deepEqual([r.name, r.tag], [r.agent.name, ''], 'unnamed player shows as their agent');
      }
    };
    assert.deepEqual(named(d0), [['PaperLantern', 'T0', true, false], ['quietmango', 'T1', false, true]]); // you, and your party member
    unnamedOk(d0);
    // players Scoutboard saw with a visible name in that exact match are named too
    history.recordMatch(compMatch(2), 'Ascent', [{ id: mock.ids.P[2], name: 'Brackish', tag: 'T2', side: 'ally' }, { id: mock.ids.P[5], name: 'Tessellate', tag: 'T5', side: 'enemy' }], mock.T0 - 2 * mock.DAY);
    const d2 = await browser.detail(compMatch(2));
    assert.deepEqual(named(d2), [['Brackish', 'T2', false, false], ['PaperLantern', 'T0', true, false], ['Tessellate', 'T5', false, false], ['quietmango', 'T1', false, true]]);
    unnamedOk(d2);
    // the party is per match: P[1] queued alone in the Unrated game
    const du = await browser.detail(mock.ids.unrated);
    assert.deepEqual([du.result, du.score, du.rounds.length, du.rounds[0].winner, du.rounds[1].winner], ['loss', { us: 11, them: 13 }, 24, 'ally', 'enemy']);
    assert.deepEqual(named(du), [['PaperLantern', 'T0', true, false]]);
    unnamedOk(du);
    // free-for-all: one list of everyone
    const ddm = await browser.detail(mock.ids.dm);
    assert.deepEqual([ddm.mode, ddm.score, ddm.teams.length, ddm.teams[0].key, ddm.teams[0].title, ddm.teams[0].players.length], ['Deathmatch', null, 1, 'all', 'Players', 10]);
    assert.equal(ddm.teams[0].players[0].isSelf, true); // most kills, best ACS
    unnamedOk(ddm);
    assert.equal(mock.state.detailCalls, callsBefore, 'match details come from the cache');
    await assert.rejects(browser.detail('00000000-0000-4000-9000-999999999998'), (e) => e instanceof RiotError);
    const detailText = JSON.stringify([d0, d2, du, ddm]);
    assert.ok(!/SecretAlly|SecretEnemy/.test(detailText));
    assert.ok(!/ovenmitt|noodlearm|HalfPastSix|gravel/.test(detailText)); // never seen by name in these matches
    assert.ok(!/assist/i.test(detailText));
    for (const id of mock.ids.P.concat(mock.ids.parties)) assert.ok(!detailText.includes(id), 'account or party id in scoreboard: ' + id);
    ok('past scoreboards name only you, your party and players seen by name in that match');

    // 11d-4. names as they were in a given match, after a rename
    const renamed = '00000000-0000-4000-8000-000000000950';
    history.recordMatch(compMatch(3), 'Bind', [{ id: renamed, name: 'before', tag: '1', side: 'ally' }], mock.T0 - 3 * mock.DAY);
    history.recordMatch(compMatch(4), 'Lotus', [{ id: renamed, name: 'after', tag: '2', side: 'enemy' }], mock.T0 - 2.5 * mock.DAY);
    assert.deepEqual(history.namesInMatch(compMatch(3)).get(renamed), { name: 'before', tag: '1' });
    assert.deepEqual(history.namesInMatch(compMatch(4)).get(renamed), { name: 'after', tag: '2' });
    assert.deepEqual([...history.namesInMatch(compMatch(2)).keys()].sort(), [mock.ids.P[2], mock.ids.P[5]].sort());
    assert.equal(history.namesInMatch('00000000-0000-4000-9000-000000000777').size, 0);
    for (const id of [you, hiddenAlly, hiddenEnemy]) assert.ok(!history.namesInMatch(compMatch(2)).has(id));
    ok('remembers the name each player had in each match, even after a rename');

    // 11d-5. the match pages sent only read-only requests
    for (const r of mock.state.log.filter((x) => ['pd', 'glz', 'shared'].includes(x.where))) assert.ok(isAllowed(r.where, r.method, r.path), `${r.method} ${r.where}/${r.path}`);
    ok('the match pages use read-only requests only');

    // 11e. another of your accounts: its match history and scoreboards, read with the signed-in token
    {
      const other = mock.ids.P[2]; // stands in for a second account of yours
      const before = mock.state.log.length;
      const page = await browser.list(0, { accountId: other.toUpperCase(), shard: 'NA' });
      assert.deepEqual(page.items.map((m) => m.id), [0, 1, 2, 3, 4].map((k) => compMatch(k)));
      assert.equal(page.hasMore, true);
      assert.deepEqual([page.items[0].agent && page.items[0].agent.name, page.items[0].k, page.items[0].result], ['Jett', 12, 'win']);
      const sent = mock.state.log.slice(before).filter((r) => r.where === 'pd');
      assert.ok(sent.some((r) => r.path === `match-history/v1/history/${other}`), 'history read for the given account');
      assert.ok(!sent.some((r) => r.path === `match-history/v1/history/${you}`));
      const pageStr = await browser.list(0, other); // the account ID alone works too
      assert.deepEqual(pageStr.items.map((m) => m.id), page.items.map((m) => m.id));
      const d = await browser.detail(compMatch(0), other);
      const self = d.teams.flatMap((t) => t.players).filter((r) => r.isSelf);
      assert.deepEqual(self.map((r) => [r.name, r.tag, r.agent.name]), [['Brackish', 'T2', 'Jett']]);
      const text = JSON.stringify([page, d]);
      for (const id of mock.ids.P.concat(mock.ids.parties)) assert.ok(!text.includes(id), 'account or party id in results: ' + id);
      const n = mock.state.log.length;
      for (const bad of ['../x', 'not-an-id', 42, {}, `${other}/../${you}`]) {
        await assert.rejects(browser.list(0, { accountId: bad }), (e) => e instanceof RiotError && e.code === 'BAD_INPUT', String(bad));
        await assert.rejects(browser.detail(compMatch(0), { accountId: bad }), (e) => e instanceof RiotError && e.code === 'BAD_INPUT');
      }
      assert.ok(!mock.state.log.slice(n).some((r) => r.where === 'pd'), 'a bad account id never reaches Riot');
      assert.deepEqual([MatchBrowser.shardOf({ shard: 'EU' }), MatchBrowser.shardOf({ shard: 'moon' }), MatchBrowser.shardOf({})], ['eu', undefined, undefined]);
      for (const r of mock.state.log.filter((x) => ['pd', 'glz', 'shared'].includes(x.where))) assert.ok(isAllowed(r.where, r.method, r.path), `${r.method} ${r.where}/${r.path}`);
    }
    ok("lists another account's matches and scoreboards with the signed-in token; no IDs in the results");

    // 12. back to menus
    mock.state.phase = 'menus';
    await service.tick();
    assert.equal(service.snapshot.live.phase, 'menus');
    assert.ok(!('matchKey' in service.snapshot.live));

    // 12a. VALORANT closes, the Riot Client stays open and signed in: Riot-Client-only mode
    {
      const glz = count('glz');
      const tokens = tokenReads();
      mock.state.gameRunning = false;
      await service.tick();
      s = service.snapshot;
      assert.deepEqual([s.status, s.clientOnly, client.clientOnly, s.message], ['connected', true, true, null]);
      assert.deepEqual(s.live, { phase: 'menus' });
      assert.deepEqual([s.account.name, s.account.region], ['PaperLantern', 'na']);
      assert.equal(s.store.daily.length, 4);
      assert.equal(s.matches.items.length, 2);
      assert.equal(count('glz'), glz, 'no live-match requests without the game');
      assert.ok(tokenReads() > tokens); // the signed-in session is read again while the game is closed
      delays.push(['client only', service.nextDelay()]);
      assert.deepEqual(regionCalls, ['na']); // nothing new to remember
      const sent = updates;
      await service.tick();
      assert.equal(updates, sent);
      assert.equal(count('glz'), glz);
    }
    ok('keeps working from the Riot Client when VALORANT closes (client-only mode)');

    // 12b. cold start with only the Riot Client open and a remembered region
    {
      const before = mock.state.log.length;
      let saved = ' NA '; // tolerated: trimmed and lower-cased
      const told = [];
      const client2 = new RiotClient({ lockfilePath: mock.lockfilePath, urls: mock.urls, getClientVersion: async () => assets.version, getSavedRegion: () => saved, onRegion: (r) => told.push(r) });
      const service2 = new Service({ client: client2, assets, statsDelayMs: 0, delays: { clientOnly: 25 } });
      try {
        await service2.tick();
        let c = service2.snapshot;
        assert.deepEqual([c.status, c.clientOnly, c.message], ['connected', true, null]);
        assert.deepEqual([c.account.name, c.account.tag, c.account.level, c.account.region], ['PaperLantern', 'T0', 142, 'na']);
        assert.deepEqual(c.account.rank, { tier: 12, rr: 10, wins: 10, games: 20, peak: 16 });
        assert.deepEqual(c.store.daily.map((d) => d.price), [875, 1275, 1675, 2075]);
        assert.equal(c.store.nightMarket.length, 3);
        assert.deepEqual(c.matches.items.map((m) => m.rrEarned), [18, -14]);
        assert.deepEqual(c.live, { phase: 'menus' });
        assert.deepEqual([client2.region, client2.shard, client2.clientVersion], ['na', 'na', 'release-test-shipping']);
        // the Matches page reads from the same servers
        const page = await new MatchBrowser({ client: client2, assets, history, delayMs: 0, pageSize: 5 }).list(0);
        assert.deepEqual(page.items.map((m) => m.id), mock.ids.myMatches.slice(0, 5));
        const sent2 = mock.state.log.slice(before);
        assert.ok(sent2.some((r) => r.where === 'pd'));
        assert.ok(!sent2.some((r) => r.where === 'glz'), 'client-only mode never asks the match servers');
        for (const r of sent2.filter((x) => ['pd', 'shared'].includes(x.where))) assert.ok(isAllowed(r.where, r.method, r.path), `${r.method} ${r.where}/${r.path}`);
        const localPaths = [...new Set(sent2.filter((r) => r.where === 'local').map((r) => r.path))].sort();
        assert.deepEqual(localPaths, ['/entitlements/v1/token', '/product-session/v1/external-sessions']); // the same two local reads as always
        assert.deepEqual(told, []); // the region is only reported from a running game
        const text2 = JSON.stringify(c);
        assert.ok(!/access-|entitle-|local-secret/.test(text2) && !text2.includes(you));
        ok('client-only cold start: account, rank, store, ranked history and Matches load; no live-match requests');

        // the polling loop follows nextDelay(), and stays silent while nothing changes
        let sent = 0;
        service2.on('update', () => sent++);
        const sessions = () => count('local', (r) => r.path === '/product-session/v1/external-sessions');
        const n0 = sessions();
        service2.start();
        await new Promise((r) => setTimeout(r, 400));
        service2.stop();
        const passes = sessions() - n0;
        assert.ok(passes >= 3 && passes <= 17, 'passes in 400 ms at 25 ms: ' + passes);
        assert.equal(sent, 0);
        const after = sessions();
        await new Promise((r) => setTimeout(r, 80));
        assert.equal(sessions(), after, 'stop() ends the loop');
        ok('the polling loop waits nextDelay() between passes and stops cleanly');

        // a remembered region that is not a real one is ignored
        for (const bad of ['moon', '', null, undefined, 42, 'na.evil.example', '../na']) {
          saved = bad;
          await service2.tick();
          assert.deepEqual([service2.snapshot.status, service2.snapshot.clientOnly, client2.clientOnly, client2.auth], ['no-game', false, false, null], String(bad));
        }
        const thrower = new RiotClient({ lockfilePath: mock.lockfilePath, urls: mock.urls, getSavedRegion: () => { throw new Error('settings unreadable'); } });
        await assert.rejects(thrower.connect(), (e) => e instanceof RiotError && e.code === 'NO_GAME');
        ok('an unknown or unreadable remembered region means "game not running", as before');

        // signed out of the Riot Client: no tokens, so "not running" again
        saved = 'eu';
        mock.state.signedIn = false;
        await service2.tick();
        assert.deepEqual([service2.snapshot.status, service2.snapshot.clientOnly, client2.clientOnly, client2.auth, service2.snapshot.account], ['no-game', false, false, null, null]);
        mock.state.signedIn = true;
        ok('client-only mode needs a signed-in Riot Client');

        // the game starts: full mode, the real region wins and is reported
        mock.state.gameRunning = true;
        const tokens = tokenReads();
        await service2.tick();
        c = service2.snapshot;
        assert.deepEqual([c.status, c.clientOnly, client2.clientOnly, client2.region], ['connected', false, false, 'na']);
        assert.deepEqual(told, ['na']);
        assert.equal(tokenReads(), tokens + 1);
        await service2.tick();
        assert.equal(tokenReads(), tokens + 1); // with the game running, tokens are read once
        mock.state.gameRunning = false;
        saved = 'na';
        await service2.tick();
        assert.equal(service2.snapshot.clientOnly, true);
        mock.state.gameRunning = true;
        await service2.tick();
        assert.equal(service2.snapshot.clientOnly, false);
        assert.equal(tokenReads(), tokens + 3); // once more when the game closed, once more when it came back
        ok('switches between client-only and full mode as the game closes and opens');
      } finally {
        service2.stop();
      }
    }

    // 12c. the main service notices the game is back
    await service.tick();
    assert.deepEqual([service.snapshot.status, service.snapshot.clientOnly, client.clientOnly], ['connected', false, false]);

    // 12d. how long each state waits before the next pass
    assert.deepEqual(delays, [
      ['no client', 10000],
      ['no game', 10000],
      ['menus', 5000],
      ['agent select', 5000],
      ['match, loading', 5000],
      ['match, loaded', 10000],
      ['client only', 30000],
    ]);
    ok('polls every 10 s without the game, 30 s client-only, 5 s in menus and while a match loads, 10 s once it has');

    // 12b. dodge: one exact request, only while in agent select
    {
      const { RiotError: RE } = require('../src/riot/client');
      const quits = () => mock.state.log.filter((r) => r.method === 'POST' && /\/quit$/.test(r.path)).length;
      mock.state.phase = 'menus';
      await service.tick();
      await assert.rejects(service.dodge(), (e) => e.code === 'NOT_IN_AGENT_SELECT');
      assert.equal(quits(), 0);
      await assert.rejects(client.dodge('../../parties'), (e) => e instanceof RE && e.code === 'BAD_INPUT');
      await assert.rejects(client.remote('glz', `pregame/v1/matches/${mock.ids.MATCH}/quit`, { method: 'POST' }), (e) => e.code === 'BLOCKED');
      assert.equal(quits(), 0);
      mock.state.phase = 'pregame';
      await service.tick();
      assert.equal(service.snapshot.live.phase, 'pregame');
      assert.equal(await service.dodge(), true);
      assert.equal(quits(), 1);
      assert.equal(mock.state.dodged, 1);
      const q = mock.state.log.find((r) => /\/quit$/.test(r.path));
      assert.equal(q.path, `pregame/v1/matches/${mock.state.matchId}/quit`); // the match you are in right now
      await service.tick();
      assert.equal(service.snapshot.live.phase, 'menus');
      await assert.rejects(service.dodge(), (e) => e.code === 'NOT_IN_AGENT_SELECT');
      assert.equal(quits(), 1);
      ok('dodge sends one quit for the current match only, only in agent select; the read path still blocks it');

      // the button dodge is reported at once, marked as the button, with what agent select looked like
      assert.equal(ended.length, 1, JSON.stringify(ended));
      const e0 = ended[0];
      assert.deepEqual(Object.keys(e0).sort(), ['at', 'byButton', 'map', 'mode', 'queue', 'rrBefore', 'tierBefore']);
      assert.deepEqual([e0.map, e0.mode, e0.queue, e0.rrBefore, e0.tierBefore, e0.byButton], ['Ascent', 'Competitive', 'competitive', 10, 12, true]);
      assert.ok(Math.abs(e0.at - Date.now()) < 5000);
      ok('a button dodge emits agentSelectEnded straight away, marked byButton');
    }

    // 12f. agent select ending without a match: someone dodged (or the game closed)
    {
      const n0 = ended.length;
      // someone else dodged: back to the menus, and no match shows up for a while
      mock.state.phase = 'pregame';
      await service.tick();
      mock.state.phase = 'menus';
      await service.tick();
      await service.tick();
      assert.equal(ended.length, n0, 'not yet: the match may still be loading');
      service.endPending.at -= 13 * 1000; // a quarter of a minute later, still in the menus
      await service.tick();
      assert.equal(ended.length, n0 + 1);
      const e1 = ended[n0];
      assert.deepEqual([e1.map, e1.mode, e1.queue, e1.rrBefore, e1.tierBefore, 'byButton' in e1], ['Ascent', 'Competitive', 'competitive', 10, 12, false]);
      await service.tick();
      assert.equal(ended.length, n0 + 1, 'reported once');

      // a short gap between agent select and the match loading is not a dodge
      mock.state.phase = 'pregame';
      await service.tick();
      mock.state.phase = 'menus';
      await service.tick();
      mock.state.phase = 'ingame';
      await service.tick();
      service.endPending && (service.endPending.at -= 60e3);
      await service.tick();
      assert.equal(ended.length, n0 + 1, 'the match started: no dodge');

      // dodged and straight into a new agent select: the old one still counts
      mock.state.phase = 'pregame';
      await service.tick();
      mock.state.phase = 'menus';
      await service.tick();
      mock.state.matchId = '00000000-0000-4000-8000-000000000402';
      mock.state.phase = 'pregame';
      await service.tick();
      assert.equal(ended.length, n0 + 2);

      // VALORANT closed during agent select: counted at once
      mock.state.gameRunning = false;
      await service.tick();
      assert.equal(service.snapshot.clientOnly, true);
      assert.equal(ended.length, n0 + 3);
      mock.state.gameRunning = true;
      mock.state.phase = 'menus';
      await service.tick();
      // the Riot Client closed during agent select: counted too
      mock.state.phase = 'pregame';
      await service.tick();
      mock.removeLockfile();
      await service.tick();
      assert.equal(service.snapshot.status, 'no-client');
      assert.equal(ended.length, n0 + 4);
      mock.writeLockfile();
      mock.state.phase = 'menus';
      await service.tick();
      assert.equal(ended.length, n0 + 4);
      const evText = JSON.stringify(ended);
      for (const id of mock.ids.P.concat([mock.ids.MATCH, mock.state.matchId])) assert.ok(!evText.includes(id), 'id in event');
      ok('agent select that ends in the menus is reported once no match starts; game or client closing counts at once');

      // your rating, every time it is read
      const r0 = rankReads.length;
      await service.refresh('matches');
      assert.ok(rankReads.length > r0);
      assert.deepEqual(Object.keys(rankReads[rankReads.length - 1]).sort(), ['at', 'rr', 'tier']);
      assert.deepEqual([rankReads[rankReads.length - 1].rr, rankReads[rankReads.length - 1].tier], [10, 12]);
      ok('emits rankRead with your RR and tier whenever your rating is read');
      assert.match(service.accountFp(), /^[0-9a-f]{64}$/);
      assert.notEqual(service.accountFp(), you);
    }

    // 12g. matchmaking penalties: plain rows, cached for a minute
    {
      const { parsePenalties } = require('../src/riot/service');
      const t = Date.parse('2026-12-16T12:00:00Z');
      const iso = (ms) => new Date(ms).toISOString().replace('Z', '1234Z'); // Riot sends more than 3 decimals
      const raw = {
        Subject: you,
        Version: 3,
        Penalties: [
          { ID: 'p1', IssuingMatchID: mock.ids.MATCH, Expiry: iso(t + 4 * 60e3), GamesRemaining: 0, QueueRestrictionEffect: { QueueIDs: ['competitive'] }, RankedRatingPenaltyEffect: { RRPenalty: 3 }, WarningEffect: null },
          { ID: 'p2', Expiry: '0001-01-01T00:00:00Z', GamesRemaining: 2, QueueDelayEffect: { DelaySeconds: 300 } },
          { ID: 'p3', Expiry: iso(t - 60e3), GamesRemaining: 0, QueueRestrictionEffect: { QueueIDs: ['unrated', 'competitive'] } }, // over
          { ID: 'p4', Expiry: iso(t + 3600e3), QueueRestrictionEffect: { QueueIDs: ['unrated', 'competitive'] }, GameBanEffect: {} },
          { ID: 'p5', Expiry: iso(t + 7200e3), RMSNotifyEffect: {} }, // nothing we show: a generic row
          null,
          'junk',
          [1, 2],
          { Expiry: 'not a date', GamesRemaining: 'x', QueueRestrictionEffect: {} }, // no end, no games: skipped
        ],
      };
      assert.deepEqual(parsePenalties(raw, t), [
        { kind: 'ranked', endsAt: t + 4 * 60e3, gamesLeft: null, text: 'Ranked restriction' },
        { kind: 'rr', endsAt: t + 4 * 60e3, gamesLeft: null, text: 'RR penalty' },
        { kind: 'queue', endsAt: t + 3600e3, gamesLeft: null, text: 'Queue restriction' },
        { kind: 'other', endsAt: t + 3600e3, gamesLeft: null, text: 'Game ban' },
        { kind: 'other', endsAt: t + 7200e3, gamesLeft: null, text: 'Penalty' },
        { kind: 'queue', endsAt: null, gamesLeft: 2, text: 'Queue delay' },
      ]);
      for (const bad of [null, undefined, 'x', 42, [], {}, { Penalties: 'no' }, { Penalties: null }]) assert.deepEqual(parsePenalties(bad, t), []);
      assert.ok(!JSON.stringify(parsePenalties(raw, t)).includes(mock.ids.MATCH));
      ok('penalties are parsed defensively into kind, end time, games left and plain text');

      const reads = () => count('pd', (r) => r.path === 'restrictions/v3/penalties');
      mock.state.penalties = raw.Penalties.map((p) => (p && p.ID === 'p1' ? Object.assign({}, p, { Expiry: iso(Date.now() + 4 * 60e3) }) : p));
      const n = reads();
      const list = await service.penalties();
      assert.deepEqual(list.map((x) => x.text), ['Ranked restriction', 'RR penalty', 'Queue delay']);
      assert.ok(list[0].endsAt > Date.now() + 3 * 60e3);
      list[0].text = 'changed by a caller';
      const again = await service.penalties();
      assert.equal(again[0].text, 'Ranked restriction');
      assert.equal(reads(), n + 1, 'cached for 60 s');
      service.penaltyCache.at -= 61e3;
      mock.state.penalties = [];
      assert.deepEqual(await service.penalties(), []);
      assert.equal(reads(), n + 2);
      const both = await Promise.all([service.penalties(), service.penalties()]);
      assert.deepEqual(both, [[], []]);
      assert.ok(isAllowed('pd', 'GET', 'restrictions/v3/penalties'));
      assert.ok(!isAllowed('pd', 'POST', 'restrictions/v3/penalties'));
      ok('Service.penalties() reads restrictions/v3/penalties at most once a minute');
    }

    // 12b. v5: server, friends, queue delays, remakes, achievements, leaderboard, replay source
    {
      const { parseQueueDelays, rankFromMmr } = require('../src/riot/service');
      const { listItem, isRemake } = require('../src/riot/matches');
      const P = mock.ids.P;
      const out = (v) => JSON.stringify(v);

      // match server, from agent select onwards and on scoreboards
      mock.state.phase = 'pregame';
      await service.tick();
      assert.deepEqual([service.snapshot.live.phase, service.snapshot.live.server], ['pregame', 'Ashburn (US East)']);
      mock.state.phase = 'ingame';
      await service.tick();
      assert.equal(service.snapshot.live.server, 'Ashburn (US East)');
      mock.state.phase = 'menus';
      await service.tick();
      assert.ok(!('server' in service.snapshot.live));
      const mb = new MatchBrowser({ client, assets, history, delayMs: 0 });
      const board = await mb.detail(mock.ids.compMatch(0));
      assert.equal(board.server, 'Ashburn (US East)');
      ok('the match server shows from agent select, through the match and on scoreboards');

      // achievements and remakes on match list items
      const list = await mb.list(0);
      const first = list.items[0];
      assert.deepEqual(first.achievements, { multi: { k3: 0, k4: 0, k5: 0, k6: 0, k7: 0 }, matchMvp: false, teamMvp: false });
      assert.ok(list.items.every((m) => m.remake === false && m.achievements));
      const raw = mock.matchDetails(mock.ids.compMatch(0));
      const k = (killer) => ({ killer, victim: P[5], roundTime: 1000 });
      raw.roundResults[0].playerStats[0].kills = [k(you), k(you), k(you)];
      raw.roundResults[1].playerStats[0].kills = [k(you), k(you), k(you)];
      raw.roundResults[2].playerStats[0].kills = [k(you), k(you), k(you), k(you), k(you)];
      raw.roundResults[3].playerStats[0].kills = Array.from({ length: 8 }, () => k(you));
      raw.players[0].stats.score = 999 * 20; // best ACS of the match
      let item = listItem(raw, you, assets);
      assert.deepEqual(item.achievements, { multi: { k3: 2, k4: 0, k5: 1, k6: 0, k7: 1 }, matchMvp: true, teamMvp: false });
      raw.players[0].stats.score = 255 * 20; // best on your team (next is 230), below the enemy's 260... wait: P[2] has 260 and is on your team
      raw.players[2].stats.score = 100 * 20;
      raw.players[7].stats.score = 300 * 20;
      item = listItem(raw, you, assets);
      assert.deepEqual([item.achievements.matchMvp, item.achievements.teamMvp], [false, true]);
      assert.deepEqual([listItem(raw, P[1], assets).achievements.teamMvp, listItem(raw, P[7], assets).achievements.matchMvp], [false, true]);
      const short = mock.matchDetails(mock.ids.compMatch(0));
      short.roundResults = short.roundResults.slice(0, 2);
      short.roundResults[1].roundResult = 'Surrendered';
      short.roundResults[1].roundResultCode = 'Surrendered';
      short.teams = [{ teamId: 'Blue', won: false, roundsWon: 1 }, { teamId: 'Red', won: false, roundsWon: 0 }];
      short.matchInfo.completionState = 'Surrendered';
      assert.equal(listItem(short, you, assets).remake, true);
      short.matchInfo.provisioningFlowID = 'CustomGame';
      assert.equal(isRemake(short), false);
      const ff = mock.matchDetails(mock.ids.compMatch(0)); // a real surrender, later in the game
      ff.matchInfo.completionState = 'Surrendered';
      assert.equal(isRemake(ff), false);
      assert.equal(isRemake(Object.assign({}, ff, { matchInfo: { completionState: 'Remake' } })), true);
      assert.equal(isRemake(mock.matchDetails(mock.ids.dm)), false);
      assert.equal(isRemake(null), false);
      ok('match list items carry multi-kill, Match MVP and Team MVP badges and a remake flag');

      // leaderboard position for Immortal and above, straight from the MMR response
      const season = (extra) => ({ QueueSkills: { competitive: { SeasonalInfoBySeasonID: { s: Object.assign({ CompetitiveTier: 25, RankedRating: 187 }, extra) } } } });
      assert.equal(rankFromMmr(season({ LeaderboardRank: 312 }), 's').leaderboard, 312);
      for (const bad of [{ LeaderboardRank: 0 }, {}, { LeaderboardRank: '5' }, { LeaderboardRank: -1 }, { LeaderboardRank: 3, CompetitiveTier: 23 }]) assert.ok(!('leaderboard' in rankFromMmr(season(bad), 's')), out(bad));
      mock.state.leaderboard[P[6]] = 312;
      mock.state.matchId = '00000000-0000-4000-8000-000000000444';
      mock.state.phase = 'ingame';
      await service.tick();
      const everyone = service.snapshot.live.teams.flatMap((t) => t.players);
      const top = everyone.filter((p) => p.rank && p.rank.leaderboard);
      assert.deepEqual(top.map((p) => [p.rank.tier, p.rank.rr, p.rank.leaderboard]), [[25, 187, 312]]);
      mock.state.phase = 'menus';
      mock.state.leaderboard = {};
      await service.tick();
      ok('Immortal+ players carry their leaderboard position and RR; nobody else gets the field');

      // queue delays for the Dodge log
      const t = Date.now();
      const iso = (ms) => new Date(ms).toISOString();
      const pen = (o) => ({ Penalties: [o] });
      assert.deepEqual(parseQueueDelays({ RestrictedSeconds: 180 }, null, t), [{ queue: 'all', endsAt: t + 180e3, text: 'Queue delay · all queues' }]);
      assert.deepEqual(parseQueueDelays(null, pen({ Expiry: iso(t + 360e3), QueueRestrictionEffect: { QueueIDs: ['competitive'] } }), t).map((x) => [x.queue, x.endsAt]), [['competitive', t + 360e3]]);
      assert.deepEqual(parseQueueDelays({ RestrictedSeconds: 60 }, pen({ Expiry: iso(t + 360e3), QueueRestrictionEffect: { QueueIDs: ['competitive', 'premier'] } }), t).map((x) => x.queue), ['all', 'competitive']);
      assert.deepEqual(parseQueueDelays({ RestrictedSeconds: 600 }, pen({ Expiry: iso(t + 360e3), QueueRestrictionEffect: { QueueIDs: ['competitive'] } }), t).map((x) => x.queue), ['all']); // the longer wait covers it
      assert.deepEqual(parseQueueDelays(null, pen({ Expiry: iso(t + 200e3), QueueDelayEffect: {} }), t).map((x) => x.queue), ['all']);
      for (const none of [
        [null, null], [{}, {}], [{ RestrictedSeconds: 0 }, { Penalties: 'x' }], [{ RestrictedSeconds: 'soon' }, { Penalties: [null, 4, []] }],
        [null, pen({ Expiry: iso(t - 1), QueueDelayEffect: {} })], // over
        [null, pen({ Expiry: iso(t + 7 * 86400e3), QueueRestrictionEffect: { QueueIDs: ['competitive'] } })], // a ranked ban, not a queue delay
        [null, pen({ Expiry: iso(t + 60e3), QueueRestrictionEffect: { QueueIDs: ['premier'] } })], // Premier is left out
        [null, pen({ Expiry: iso(t + 60e3), GameBanEffect: {}, RankedRatingPenaltyEffect: {} })],
        [null, pen({ GamesRemaining: 3, QueueRestrictionEffect: { QueueIDs: ['competitive'] } })],
      ]) assert.deepEqual(parseQueueDelays(none[0], none[1], t), [], out(none));
      mock.state.restrictedSeconds = 180;
      mock.state.penalties = [{ ID: 'q', Expiry: iso(Date.now() + 6 * 60e3), QueueRestrictionEffect: { QueueIDs: ['competitive'] } }];
      const before = mock.state.log.length;
      const qd = await service.queueDelays();
      assert.deepEqual(qd.map((x) => x.queue), ['all', 'competitive']);
      assert.ok(qd[0].endsAt - Date.now() > 170e3 && qd[0].endsAt - Date.now() <= 180e3 && qd[1].endsAt - Date.now() > 350e3);
      assert.ok(!out(qd).includes('0000'));
      await service.queueDelays();
      const sent = mock.state.log.slice(before);
      assert.deepEqual(sent.map((r) => r.method + ' ' + r.where), ['GET glz', 'GET glz', 'GET pd'], 'two party reads and the penalties, once (cached 15 s)');
      mock.state.restrictedSeconds = 0;
      mock.state.penalties = [];
      service.queueDelayCache.at -= 16e3;
      assert.deepEqual(await service.queueDelays(), []);
      ok('queue delays come from the party’s RestrictedSeconds and timed queue penalties, for all queues and Competitive, read-only');

      // friends: three local reads, nothing else
      const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
      const F = ['00000000-0000-4000-8000-00000000f001', '00000000-0000-4000-8000-00000000f002', P[5]];
      mock.state.friends = [
        { puuid: F[0], game_name: 'quietmango', game_tag: '0421', note: 'duo', last_online_ts: Date.now() - 3600e3 },
        { puuid: F[1], game_name: 'Old Kettle', game_tag: 'steam', last_online_ts: Date.now() - 2 * 86400e3 },
        { puuid: F[2], game_name: 'Tessellate', game_tag: 'T5' },
        { puuid: you, game_name: 'me', game_tag: 'x' },
      ];
      mock.state.friendRequests = [{ puuid: P[9], subscription: 'pending_in' }, { puuid: P[8], subscription: 'pending_in' }, { puuid: P[7], subscription: 'pending_out' }];
      mock.state.presences = [
        { puuid: F[0], product: 'valorant', state: 'chat', private: enc({ isValid: true, matchPresenceData: { sessionLoopState: 'INGAME', matchMap: '/Game/Maps/Ascent/Ascent', queueId: 'competitive' }, partyPresenceData: { partyId: 'party-secret', partySize: 2, maxPartySize: 5, partyAccessibility: 'CLOSED', partyOwnerMatchScoreAllyTeam: 7, partyOwnerMatchScoreEnemyTeam: 5 }, playerPresenceData: { accountLevel: 212, competitiveTier: 13 } }) },
        { puuid: F[2], product: 'valorant', state: 'chat', private: enc({ isValid: true, sessionLoopState: 'MENUS', partyState: 'MATCHMAKING', queueId: 'competitive', partySize: 3, maxPartySize: 5, partyAccessibility: 'OPEN' }) },
      ];
      const localBefore = mock.state.log.length;
      const fr = await service.friends();
      assert.equal(fr.ok, true);
      assert.deepEqual(fr.requests, { incoming: 2, outgoing: 1 });
      assert.deepEqual(fr.friends.map((f) => [f.name, f.status]), [['Old Kettle', 'offline'], ['quietmango', 'match'], ['Tessellate', 'queue']]);
      const mango = fr.friends[1];
      assert.deepEqual([mango.tag, mango.map, mango.mode, mango.score, mango.party, mango.rank, mango.level, mango.note], ['0421', 'Ascent', 'Competitive', { us: 7, them: 5 }, { size: 2, max: 5, open: false }, { tier: 13, rr: null }, 212, 'duo']);
      assert.ok(fr.friends[0].lastOnlineAt > 0 && fr.friends[0].since === null);
      assert.ok(!out(fr).includes('party-secret'));
      await service.friends(); // a second ask right away shares the read
      const reads = mock.state.log.slice(localBefore);
      assert.deepEqual(reads.map((r) => r.where + ' ' + r.method + ' ' + r.path).sort(), ['local GET /chat/v4/friendrequests', 'local GET /chat/v4/friends', 'local GET /chat/v4/presences']);
      for (const bad of ['/chat/v4/friends/x', '/chat/v6/messages', '/chat/v4/friendrequests?x=1', '/chat/v1/session']) await assert.rejects(client.chat(bad), (e) => e.code === 'BLOCKED');
      await assert.rejects(client.local('/chat/v6/conversations'), (e) => e.code === 'BLOCKED');

      // a friend's detail: one rating read on demand, last-10 stats, games together from Scoutboard's history
      await assert.rejects(service.friendDetail(P[4]), (e) => e.code === 'NOT_FOUND'); // not a friend: nothing is read
      const det = await service.friendDetail(F[2]);
      assert.deepEqual([det.rank.tier, det.rank.rr, det.rank.peak], [13, 15, 16]);
      assert.equal(det.form.length, 10);
      assert.equal(det.stats.status, 'ready');
      assert.ok(det.stats.games > 0 && det.stats.recent.length === det.stats.games);
      assert.equal(det.hasMatches, true);
      assert.ok(det.together && det.together.games >= 1 && det.together.matches.every((m) => typeof m.sameTeam === 'boolean'));
      const none = await service.friendDetail(F[1]);
      assert.deepEqual([none.together, none.tags], [null, []]);
      for (const id of P.concat(F)) assert.ok(!out([det, none]).includes(id), 'no account IDs in a friend detail');
      const writes = mock.state.log.slice(localBefore).filter((r) => r.method !== 'GET' && !(r.method === 'PUT' && r.path === 'name-service/v2/players'));
      assert.deepEqual(writes, []);
      ok('friends: list, statuses and request counts from three local reads; detail adds rank, form, stats and games together; read-only');

      // friends work with only the Riot Client open, and say so plainly when it is closed
      mock.state.gameRunning = false;
      service.friendCache = null;
      assert.equal((await service.friends()).friends.length, 3);
      mock.state.gameRunning = true;
      mock.removeLockfile();
      service.friendCache = null;
      await assert.rejects(service.friends(), (e) => e instanceof RiotError && e.code === 'NO_CLIENT');
      mock.writeLockfile();
      ok('friends need only the Riot Client; NO_CLIENT when it is closed');

      // what a 2D replay is built from stays in the main process and shares the scoreboard's read
      const mb2 = new MatchBrowser({ client, assets, history, delayMs: 0 });
      await mb2.detail(mock.ids.compMatch(0)); // you open a scoreboard, then its replay
      const calls = mock.state.detailCalls;
      const src = await mb2.replaySource(mock.ids.compMatch(0));
      assert.equal(mock.state.detailCalls, calls, 'the scoreboard read is reused');
      assert.equal(src.selfId, you);
      assert.ok(src.names instanceof Map);
      assert.ok(src.raw.roundResults[0].playerStats[0].damage && src.raw.matchInfo.matchId === mock.ids.compMatch(0));
      const other = await mb.replaySource(mock.ids.compMatch(1), { accountId: P[5] });
      assert.equal(other.selfId, P[5]);
      await assert.rejects(mb.replaySource('../x'), (e) => e.code === 'BAD_INPUT');
      await assert.rejects(mb.replaySource('00000000-0000-4000-9000-00000000dead'), (e) => e.code === 'NOT_FOUND');
      ok('replaySource gives the whole match, whose view it is and the names seen, reusing the scoreboard read');
    }

    // 13. the Riot Client closes
    mock.removeLockfile();
    await service.tick();
    assert.equal(service.snapshot.status, 'no-client');
    await assert.rejects(service.penalties(), (e) => e instanceof RiotError && e.code === 'NO_GAME');
    assert.equal(service.snapshot.account, null);
    assert.equal(service.snapshot.clientOnly, false);
    ok('clears everything when the game closes');

    console.log(`\n${passed} checks passed`);
  } finally {
    service.stop();
    mock.close();
  }
})().catch((e) => {
  console.error('\nFAILED:', e && e.stack ? e.stack : e);
  process.exit(1);
});
