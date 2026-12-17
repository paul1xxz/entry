'use strict';
// Made-up friends for test runs (SCOUTBOARD_FIXTURES=1). Every name here is invented.
// The shapes are the ones the Friends page reads:
//   list()                -> { ok, friends, requests: { incoming, outgoing }, checkedAt }
//   detail(ref)           -> { ok, friend } | { ok: false, code, message }
//   matches(ref, page)    -> { ok, items, hasMore } (the sample matches from sample.js)
//   match(ref, matchId)   -> { ok, match }
// Refs are opaque and stable; no account ids anywhere.

const sample = require('./sample');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const started = Date.now();

// [ref, playerRef, name, tag, status, extra]
const FRIENDS = [
  ['fr-01', 'demo-ref-4', 'quietmango', '0421', 'match', { map: 'Ascent', mode: 'Competitive', score: { us: 7, them: 5 }, party: { size: 2, max: 5, open: false }, rank: { tier: 13, rr: 82 }, level: 212, since: 18 * MIN, together: { games: 41, wins: 24 } }],
  ['fr-02', 'demo-ref-1', 'Brackish', 'tide', 'pregame', { map: 'Lotus', mode: 'Competitive', party: { size: 1, max: 5, open: false }, rank: { tier: 15, rr: 12 }, level: 148, together: { games: 6, wins: 4 } }],
  ['fr-03', null, 'Saffron Kite', 'kite', 'queue', { mode: 'Competitive', party: { size: 3, max: 5, open: false }, rank: { tier: 16, rr: 40 }, level: 301, since: 2 * MIN }],
  ['fr-04', 'demo-ref-3', 'ovenmitt', 'NA1', 'menus', { party: { size: 3, max: 5, open: true }, rank: { tier: 12, rr: 91 }, level: 87, together: { games: 3, wins: 1 } }],
  ['fr-05', null, 'lantern fish', 'glow', 'menus', { party: { size: 1, max: 5, open: false }, rank: { tier: 9, rr: 30 }, level: 55 }],
  ['fr-06', null, 'Porch Light', '808', 'menus', { party: { size: 5, max: 5, open: false }, rank: { tier: 18, rr: 7 }, level: 410 }],
  ['fr-07', 'demo-ref-11', 'Velvet Fog', '222', 'match', { map: 'Bind', mode: 'Deathmatch', party: { size: 1, max: 1, open: false }, rank: { tier: 14, rr: 61 }, level: 133, since: 4 * MIN, together: { games: 2, wins: 2 } }],
  ['fr-08', 'demo-ref-5', 'Tessellate', 'hex', 'match', { map: 'Haven', mode: 'Unrated', score: { us: 3, them: 9 }, party: { size: 1, max: 5, open: false }, rank: { tier: 15, rr: 54 }, level: 260, since: 21 * MIN }],
  ['fr-09', null, 'Marble Run', 'tilt', 'queue', { mode: 'Swiftplay', party: { size: 1, max: 5, open: false }, level: 19, since: 6 * MIN }],
  ['fr-10', null, 'Teacup Giant', 'brew', 'other-game', { game: 'League of Legends' }],
  ['fr-11', null, 'Rolling Pin', 'bake', 'other-game', { game: 'Teamfight Tactics' }],
  ['fr-12', 'demo-ref-10', 'mossbank', 'NA1', 'away', { party: { size: 1, max: 5, open: false }, rank: { tier: 12, rr: 18 }, level: 74 }],
  ['fr-13', null, 'Spindle', 'wool', 'mobile', {}],
  ['fr-14', null, 'Moth Orchid', 'bloom', 'offline', { lastOnlineAt: 20 * MIN, rank: { tier: 11, rr: 64 }, level: 98 }],
  ['fr-15', 'demo-ref-18', 'Coat Hanger', 'zzz', 'offline', { lastOnlineAt: 3 * HOUR, rank: { tier: 3, rr: 0 }, level: 12, together: { games: 1, wins: 0 } }],
  ['fr-16', 'demo-ref-19', 'paperweight', '1kg', 'offline', { lastOnlineAt: 2 * DAY, rank: { tier: 11, rr: 22 }, level: 61 }],
  ['fr-17', null, 'Old Kettle', 'steam', 'offline', {}],
  ['fr-18', null, 'Button Moon', 'ufo', 'offline', { lastOnlineAt: 9 * DAY, level: 40 }],
];

function row(f) {
  const [ref, playerRef, name, tag, status, x] = f;
  return {
    ref,
    playerRef,
    name,
    tag,
    status,
    game: x.game || null,
    map: x.map || null,
    mode: x.mode || null,
    score: x.score || null,
    party: x.party || null,
    rank: x.rank || null,
    level: x.level == null ? null : x.level,
    since: x.since ? started - x.since : null,
    lastOnlineAt: x.lastOnlineAt ? started - x.lastOnlineAt : null,
    together: x.together || null,
    note: ref === 'fr-01' ? 'duo, plays sova' : null,
  };
}

const copy = (v) => JSON.parse(JSON.stringify(v));

function list() {
  return { ok: true, friends: copy(FRIENDS.map(row)), requests: { incoming: 2, outgoing: 1 }, checkedAt: Date.now() };
}

// Small seeded numbers, so the detail is the same every time.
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

const PEAKS = { 'fr-01': 15, 'fr-02': 17, 'fr-03': 18, 'fr-06': 20, 'fr-14': 12 };
const TAGS = { 'fr-01': ['Duo partner'], 'fr-02': ['Good teammate', 'Entry'], 'fr-15': ['Smurf?'] };
const NO_GAMES = new Set(['fr-09', 'fr-13', 'fr-17', 'fr-18', 'fr-10', 'fr-11']);
const FAILED = new Set(['fr-05']);

function stats(ref, f) {
  if (FAILED.has(ref)) return { status: 'failed' };
  if (NO_GAMES.has(ref)) return { status: 'ready', games: 0 };
  const rnd = seeded(Number(ref.slice(3)) * 31 + 7);
  const pages = sample.matchList(0).items.concat(sample.matchList(1).items).filter((m) => m.mode === 'Competitive');
  const agents = ['Sova', 'Omen', 'Jett', 'Killjoy', 'Skye'];
  const recent = pages.slice(0, 10).map((m, i) => {
    const k = 8 + Math.floor(rnd() * 16);
    const d = 9 + Math.floor(rnd() * 9);
    return { id: m.id, at: m.at, map: m.map, agent: agents[(i + ref.length) % agents.length], kd: Math.round((k / d) * 100) / 100, acs: 140 + rnd() * 150, adr: 100 + rnd() * 70, won: rnd() < 0.55 };
  });
  const n = recent.length;
  return {
    status: 'ready',
    games: n,
    wins: recent.filter((g) => g.won).length,
    kd: recent.reduce((t, g) => t + g.kd, 0) / n,
    acs: recent.reduce((t, g) => t + g.acs, 0) / n,
    adr: recent.reduce((t, g) => t + g.adr, 0) / n,
    hs: 0.15 + rnd() * 0.15,
    recent,
  };
}

function detail(ref) {
  const f = FRIENDS.find((x) => x[0] === ref);
  if (!f) return { ok: false, code: 'NOT_FOUND', message: 'That friend is not in the sample data.' };
  const base = row(f);
  const st = stats(ref, f);
  const rnd = seeded(Number(ref.slice(3)) + 3);
  const form = st.status === 'ready' && st.games ? st.recent.map((g) => (g.won ? 1 : -1) * (12 + Math.floor(rnd() * 14))).reverse() : [];
  let together = null;
  if (base.together && base.together.games) {
    const mine = sample.matchList(0).items.filter((m) => m.score);
    const matches = mine.slice(0, Math.min(base.together.games, 6)).map((m, i) => ({
      id: m.id,
      at: m.at,
      map: m.map,
      mode: m.mode,
      result: m.result,
      score: m.score,
      sameTeam: i % 4 !== 3,
    }));
    together = { games: base.together.games, wins: base.together.wins, lastAt: matches.length ? matches[0].at : null, matches };
  }
  const friend = Object.assign(base, {
    rank: base.rank ? { tier: base.rank.tier, rr: base.rank.rr, peak: PEAKS[ref] || base.rank.tier } : null,
    stats: st,
    form,
    tags: (TAGS[ref] || []).slice(),
    together,
    hasMatches: !NO_GAMES.has(ref),
  });
  return { ok: true, friend: copy(friend) };
}

function matches(ref, page) {
  if (NO_GAMES.has(ref)) return { ok: false, code: 'UNAVAILABLE', message: 'No recent matches to show for this friend.' };
  return sample.matchList(page);
}

function match(ref, matchId) {
  return sample.matchDetail(matchId);
}

module.exports = { list, detail, matches, match };
