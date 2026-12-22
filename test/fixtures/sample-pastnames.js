'use strict';
// Past names in test runs (ENTRY fixtures): a pretend HenrikDev, so screenshots need no network.
// It answers at HenrikDev's speed and lets 30 requests through a minute, like a free key.
const at = (y, m, d) => new Date(Date.UTC(y, m - 1, d, 18)).toISOString();
const DAY = 86400000;
const PU = '00000000-0000-4000-8000-00000000f1f1';
const who = new Map(); // match id → [name, tag]: the list labels every match with today's name, full matches keep the old ones
const data = [];
// oldest first: name, tag, first day, days, games
for (const [name, tag, from, days, games] of [
  ['skyline', '0001', at(2023, 1, 8), 210, 420],
  ['Skyline', 'luv', at(2023, 8, 10), 150, 260],
  ['late lunch', 'NA1', at(2024, 1, 12), 260, 610],
  ['Ventra', 'jett', at(2024, 10, 2), 330, 480],
  ['Ventra', 'NA1', at(2025, 9, 1), 470, 733],
])
  for (let i = 0; i < games; i++) {
    const t = Date.parse(from) + Math.floor((i * days * DAY) / games);
    const id = 'fx' + data.length;
    who.set(id, [name, tag]);
    data.push({ meta: { id, started_at: new Date(t).toISOString(), season: { short: `e${6 + Math.floor((t - Date.UTC(2023, 0, 1)) / (365 * DAY)) * 1}a${1 + (Math.floor((t - Date.UTC(2023, 0, 1)) / (61 * DAY)) % 6)}` } }, stats: { puuid: PU, name: 'Ventra', tag: 'NA1' } });
  }
data.reverse(); // newest first
let win = { from: 0, used: 0 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const LIMIT = Number(process.env.SCOUTBOARD_FIXTURE_LIMIT) || 30;
module.exports = {
  fetch: async (url) => {
    const now = Date.now();
    if (now > win.from + 60000) win = { from: now, used: 0 };
    const reset = String(Math.ceil((win.from + 60000 - now) / 1000));
    const over = win.used >= LIMIT;
    if (!over) win.used++;
    const h = { 'x-ratelimit-limit': String(LIMIT), 'x-ratelimit-remaining': String(LIMIT - win.used), 'x-ratelimit-reset': reset, 'retry-after': reset };
    const say = (status, body) => ({ status, headers: { get: (k) => h[k.toLowerCase()] || null }, json: async () => body });
    if (over) return say(429, {});
    if (url.includes('/v1/account/')) {
      await wait(400);
      return /nobody/i.test(url) ? say(404, {}) : say(200, { status: 200, data: { puuid: PU, name: 'Ventra', tag: 'NA1', region: 'na' } });
    }
    const mm = /\/v4\/match\/[a-z]+\/([^/?]+)/.exec(url);
    if (mm) {
      await wait(550);
      const w = who.get(decodeURIComponent(mm[1]));
      return w ? say(200, { status: 200, data: { players: [{ puuid: PU, name: w[0], tag: w[1] }] } }) : say(404, {});
    }
    const q = new URL(url).searchParams;
    const page = Number(q.get('page')) || 1;
    const size = Math.min(1000, Number(q.get('size')) || 20);
    await wait(900);
    const slice = data.slice((page - 1) * size, page * size);
    return say(200, { status: 200, results: { total: data.length, returned: slice.length, before: (page - 1) * size, after: Math.max(0, data.length - page * size) }, data: slice });
  },
};
