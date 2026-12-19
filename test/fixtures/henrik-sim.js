'use strict';
// A pretend HenrikDev for testing Past names: rate limit, page sizes, failed reads, name timelines.
const PU = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

/** timeline: [{ name, tag, games, days }] oldest first → matches oldest first */
function buildMatches(timeline, { start = Date.UTC(2022, 9, 1), seed = 1 } = {}) {
  let t = start;
  let r = seed;
  const rnd = () => ((r = (r * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const out = [];
  for (const seg of timeline) {
    const span = seg.days * 86400000;
    const step = seg.games ? span / seg.games : span;
    for (let i = 0; i < seg.games; i++) {
      t += step * (0.5 + rnd());
      out.push({ id: `m${out.length}`, at: Math.round(t), name: seg.name, tag: seg.tag, season: `e${7 + Math.floor((t - start) / (120 * 86400000))}a${1 + (Math.floor((t - start) / (40 * 86400000)) % 3)}` });
    }
    if (!seg.games) t += span;
  }
  return out;
}

function makeHenrik(matches, { limit = 30, pageMode = 'accept', failEvery = 0, latency = 0.35, defaultSize = 20 } = {}) {
  const clock = { t: 0 };
  const hits = [];
  const stats = { pages: 0, matches: 0, limited: 0, account: 0 };
  const newestFirst = [...matches].sort((a, b) => b.at - a.at);
  const res = (status, body, headers = {}) => ({ status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => body });
  const current = newestFirst[0];
  async function fetch(url) {
    clock.t += latency;
    // rate limit: `limit` requests per rolling minute
    while (hits.length && hits[0] <= clock.t - 60) hits.shift();
    if (hits.length >= limit) {
      stats.limited++;
      return res(429, { errors: [{ message: 'rate limited' }] }, { 'retry-after': String(Math.ceil(hits[0] + 60 - clock.t)) });
    }
    hits.push(clock.t);
    const u = new URL(url);
    if (u.pathname.includes('/v1/account/')) {
      stats.account++;
      return res(200, { status: 200, data: { puuid: PU, name: current ? current.name : 'x', tag: current ? current.tag : 'y', region: 'na' } });
    }
    if (u.pathname.includes('/by-puuid/stored-matches/')) {
      stats.pages++;
      const page = Number(u.searchParams.get('page')) || 1;
      let size = Number(u.searchParams.get('size')) || defaultSize;
      if (pageMode === 'reject' && size > 100) return res(400, { errors: [{ message: 'size too big' }] });
      if (pageMode === 'cap100') size = Math.min(size, 100);
      if (pageMode === 'accept') size = Math.min(size, 1000);
      const data = newestFirst.slice((page - 1) * size, page * size).map((m) => ({
        meta: { id: m.id, map: {}, version: '', mode: 'Competitive', started_at: new Date(m.at).toISOString(), season: { id: '', short: m.season }, region: 'na', cluster: '' },
        stats: { puuid: PU, name: current.name, tag: current.tag, team: 'Red', level: 1 }, // HenrikDev labels every match with the current name
        teams: {},
      }));
      return res(200, { status: 200, results: { total: newestFirst.length, returned: data.length, before: (page - 1) * size, after: Math.max(0, newestFirst.length - page * size) }, data });
    }
    const mm = /\/v4\/match\/na\/(m\d+)/.exec(u.pathname);
    if (mm) {
      stats.matches++;
      const m = matches[Number(mm[1].slice(1))];
      if (!m || (failEvery && Number(mm[1].slice(1)) % failEvery === 3)) return res(404, { errors: [] });
      return res(200, { status: 200, data: { metadata: {}, players: [{ puuid: 'other', name: 'x', tag: 'y' }, { puuid: PU.toUpperCase(), name: m.name, tag: m.tag }] } });
    }
    if (/\/v2\/match\//.test(u.pathname)) {
      stats.matches++;
      return res(404, {});
    }
    return res(404, {});
  }
  return { fetch, clock, stats, sleep: async (ms) => (clock.t += ms / 1000), now: () => clock.t * 1000 };
}

/** what the account really used: [{ id: 'name#tag', games }] newest first */
function truth(matches) {
  const order = [];
  const count = new Map();
  for (const m of [...matches].sort((a, b) => b.at - a.at)) {
    const k = `${m.name}#${m.tag}`.toLowerCase();
    if (!count.has(k)) order.push(k);
    count.set(k, (count.get(k) || 0) + 1);
  }
  return order.map((k) => ({ id: k, games: count.get(k) }));
}

module.exports = { buildMatches, makeHenrik, truth, PU };
