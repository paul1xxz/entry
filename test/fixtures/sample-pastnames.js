'use strict';
// Past names in test runs (ENTRY fixtures): a fake HenrikDev answer, so screenshots need no network.
const at = (y, m, d) => new Date(Date.UTC(y, m - 1, d, 18)).toISOString();
const PU = '00000000-0000-4000-8000-00000000f1f1';
const who = new Map(); // match id → [name, tag] (HenrikDev's account list leaves names out; full matches have them)
const row = (name, tag, when, season) => ({ meta: { id: when, started_at: when, season: { short: season } }, stats: { puuid: PU }, _who: [name, tag] });
const data = [];
for (let i = 0; i < 46; i++) data.push(row('Ventra', 'NA1', at(2026, 12, 1 + (i % 17)), 'e11a6'));
for (let i = 0; i < 31; i++) data.push(row('ventra', 'jett', at(2026, 8, 2 + (i % 25)), 'e11a4'));
for (let i = 0; i < 12; i++) data.push(row('Skyline', 'luv', at(2026, 3, 3 + i), 'e11a2'));
data.push(row('skyline', '0001', at(2025, 11, 20), 'e10a6'));
data.forEach((m, i) => {
  m.meta.id = 'fx' + i;
  who.set(m.meta.id, m._who);
  delete m._who;
});
const ok = (body) => ({ status: 200, headers: { get: () => null }, json: async () => body });
module.exports = {
  // pages of 20, a little slow, so the page can be seen filling in
  fetch: async (url) => {
    if (url.includes('/v1/account/')) return ok({ status: 200, data: { puuid: PU } });
    const mm = /\/v4\/match\/[a-z]+\/([^/?]+)/.exec(url);
    if (mm) {
      await new Promise((r) => setTimeout(r, 500));
      const w = who.get(decodeURIComponent(mm[1]));
      return w ? ok({ status: 200, data: { players: [{ puuid: PU, name: w[0], tag: w[1] }] } }) : { status: 404, headers: { get: () => null }, json: async () => ({}) };
    }
    const q = new URL(url).searchParams;
    const page = Number(q.get('page')) || 1;
    const size = 20;
    await new Promise((r) => setTimeout(r, 700));
    const slice = data.slice((page - 1) * size, page * size);
    return ok({ status: 200, results: { total: data.length, returned: slice.length, before: (page - 1) * size, after: Math.max(0, data.length - page * size) }, data: slice });
  },
};
