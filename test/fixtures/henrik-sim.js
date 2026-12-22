'use strict';
// A pretend HenrikDev for testing Past names, with its own clock, so a search that takes
// minutes is tested in a moment: answers take time, several can be on their way at once, and
// a key has so many requests a minute (a window that starts with the first request).
const PU = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const DAY = 86400000;

/** timeline: [{ name, tag, games, days }] oldest first → matches oldest first. sessions: played in evenings. */
function buildMatches(timeline, { start = Date.UTC(2022, 9, 1), seed = 1, sessions = false } = {}) {
  let t = start;
  let r = seed;
  const rnd = () => ((r = (r * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const out = [];
  for (const seg of timeline) {
    const span = seg.days * DAY;
    const step = seg.games ? span / seg.games : span;
    const from = t;
    if (sessions) {
      // evenings of 1 to 8 games, 40 minutes apart
      let left = seg.games;
      const days = Math.max(1, Math.floor(seg.days));
      for (let d = 0; d < days && left > 0; d++) {
        const share = Math.min(left, Math.max(0, Math.round((left / (days - d)) * (0.2 + rnd() * 1.6))));
        const n = d === days - 1 ? left : share;
        const begin = from + d * DAY + (16 + rnd() * 3) * 3600000;
        for (let i = 0; i < n; i++) out.push({ id: `m${out.length}`, at: Math.round(begin + i * Math.min(2400000, (4.5 * 3600000) / n)), name: seg.name, tag: seg.tag });
        left -= n;
      }
    } else for (let i = 0; i < seg.games; i++) out.push({ id: `m${out.length}`, at: Math.round(from + step * (i + rnd() * 0.9)), name: seg.name, tag: seg.tag });
    t = from + span;
  }
  for (const m of out) m.season = `e${7 + Math.floor((m.at - start) / (180 * DAY))}a${1 + (Math.floor((m.at - start) / (60 * DAY)) % 3)}`;
  return out;
}

function makeClock() {
  let t = 0;
  let n = 0;
  const q = [];
  const sleep = (ms) => new Promise((res) => q.push({ at: t + Math.max(0, ms), n: n++, res }));
  /** Runs a promise to its end, jumping from one due moment to the next. */
  async function run(p) {
    let done = false;
    let out;
    let err;
    p.then((v) => ((done = true), (out = v)), (e) => ((done = true), (err = e)));
    for (;;) {
      for (let i = 0; i < 3; i++) await new Promise((res) => setImmediate(res));
      if (done) break;
      if (!q.length) throw new Error('stuck: nothing is due and the search has not ended');
      q.sort((a, b) => a.at - b.at || a.n - b.n);
      const next = q.shift();
      t = Math.max(t, next.at);
      next.res();
    }
    if (err) throw err;
    return out;
  }
  return { sleep, run, now: () => t };
}

/**
 * @param {Array} matches from buildMatches
 * @param {object} [o] limit: requests a minute; pageMode: 'accept' (up to 1,000 a page), 'cap100' or
 *   'reject' (400 above 100); failEvery: every so many-th game can't be read; headers: say what's left;
 *   renamed: the name the account has now if it changed after the last game; dear: the share of games that
 *   count twice, because HenrikDev has to fetch them from Riot first (about 0.4 in real use)
 */
function makeHenrik(matches, { limit = 30, pageMode = 'accept', failEvery = 0, listMs = 900, readMs = 550, headers = true, region = 'na', renamed = null, clock = makeClock(), broken = null, dear = 0 } = {}) {
  const stats = { pages: 0, matches: 0, limited: 0, account: 0, most: 0, reads: [] };
  const newestFirst = [...matches].sort((a, b) => b.at - a.at);
  const current = renamed || newestFirst[0];
  const byId = new Map(matches.map((m) => [m.id, m]));
  let win = { from: -Infinity, used: 0 };
  let open = 0;
  const answer = (status, body, h = {}) => ({ status, headers: { get: (k) => h[k.toLowerCase()] ?? null }, json: async () => body });
  function serve(url) {
    const now = clock.now();
    if (now >= win.from + 60000) win = { from: now, used: 0 };
    const left = () => ({ 'x-ratelimit-limit': String(limit), 'x-ratelimit-remaining': String(Math.max(0, limit - win.used)), 'x-ratelimit-reset': String(Math.ceil((win.from + 60000 - now) / 1000)) });
    if (win.used >= limit) {
      stats.limited++;
      return answer(429, { errors: [{ message: 'rate limited' }] }, Object.assign({ 'retry-after': String(Math.ceil((win.from + 60000 - now) / 1000)) }, headers ? left() : {}));
    }
    const u = new URL(url);
    const no = /\/match\/[a-z]+\/m(\d+)/.exec(u.pathname);
    win.used = Math.min(limit, win.used + (no && ((Number(no[1]) * 7919) % 1000) / 1000 < dear ? 2 : 1));
    const h = headers ? left() : {};
    if (broken && broken(u)) return answer(500, {}, h);
    if (u.pathname.includes('/v1/account/')) {
      stats.account++;
      return answer(200, { status: 200, data: { puuid: PU, name: current ? current.name : 'x', tag: current ? current.tag : 'y', region } }, h);
    }
    if (u.pathname.includes('/by-puuid/stored-matches/')) {
      stats.pages++;
      if (!u.pathname.includes(`/stored-matches/${region}/`)) return answer(200, { status: 200, results: { total: 0, returned: 0, before: 0, after: 0 }, data: [] }, h);
      const page = Number(u.searchParams.get('page')) || 1;
      let size = Number(u.searchParams.get('size')) || 20;
      if (pageMode === 'reject' && size > 100) return answer(400, { errors: [{ message: 'size too big' }] }, h);
      size = Math.min(size, pageMode === 'cap100' ? 100 : 1000);
      const data = newestFirst.slice((page - 1) * size, page * size).map((m) => ({
        meta: { id: m.id, map: {}, version: '', mode: 'Competitive', started_at: new Date(m.at).toISOString(), season: { id: '', short: m.season }, region, cluster: '' },
        stats: { puuid: PU, name: current.name, tag: current.tag, team: 'Red', level: 1 }, // HenrikDev labels every match with the current name
        teams: {},
      }));
      return answer(200, { status: 200, results: { total: newestFirst.length, returned: data.length, before: (page - 1) * size, after: Math.max(0, newestFirst.length - page * size) }, data }, h);
    }
    const mm = /\/v4\/match\/[a-z]+\/([^/?]+)/.exec(u.pathname);
    if (mm) {
      stats.matches++;
      const m = byId.get(mm[1]);
      stats.reads.push(mm[1]);
      if (!m || (failEvery && Number(mm[1].slice(1)) % failEvery === 3)) return answer(404, { errors: [] }, h);
      return answer(200, { status: 200, data: { metadata: {}, players: [{ puuid: 'other', name: 'x', tag: 'y' }, { puuid: PU.toUpperCase(), name: m.name, tag: m.tag }] } }, h);
    }
    if (/\/v2\/match\//.test(u.pathname)) stats.matches++;
    return answer(404, {}, h);
  }
  async function fetch(url, init = {}) {
    stats.most = Math.max(stats.most, ++open);
    try {
      const ms = url.includes('/stored-matches/') ? listMs : readMs;
      await clock.sleep(ms * 0.3);
      const a = serve(url);
      await clock.sleep(a.status === 200 ? ms * 0.7 : 60);
      if (init.signal && init.signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      return a;
    } finally {
      open--;
    }
  }
  return { fetch, clock, stats, sleep: clock.sleep, now: clock.now, run: clock.run, requests: () => stats.account + stats.pages + stats.matches };
}

/** what the account really used: [{ id: 'name#tag', games, last }] newest first */
function truth(matches) {
  const by = new Map();
  for (const m of [...matches].sort((a, b) => b.at - a.at)) {
    const k = `${m.name}#${m.tag}`.toLowerCase();
    if (!by.has(k)) by.set(k, { id: k, games: 0, last: m.at });
    by.get(k).games++;
  }
  return [...by.values()];
}

module.exports = { buildMatches, makeHenrik, makeClock, truth, PU };
