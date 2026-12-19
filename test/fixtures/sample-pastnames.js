'use strict';
// Past names in test runs (ENTRY fixtures): a fake HenrikDev answer, so screenshots need no network.
const at = (y, m, d) => new Date(Date.UTC(y, m - 1, d, 18)).toISOString();
const row = (name, tag, when, season) => ({ meta: { id: when, started_at: when, season: { short: season } }, stats: { puuid: 'fixture', name, tag } });
const data = [];
for (let i = 0; i < 46; i++) data.push(row('Ventra', 'NA1', at(2026, 12, 1 + (i % 17)), 'e11a6'));
for (let i = 0; i < 31; i++) data.push(row('ventra', 'jett', at(2026, 8, 2 + (i % 25)), 'e11a4'));
for (let i = 0; i < 12; i++) data.push(row('Skyline', 'luv', at(2026, 3, 3 + i), 'e11a2'));
data.push(row('skyline', '0001', at(2025, 11, 20), 'e10a6'));
module.exports = {
  fetch: async () => ({ status: 200, headers: { get: () => null }, json: async () => ({ status: 200, data }) }),
};
