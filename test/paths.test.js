'use strict';
// node test/paths.test.js — the likely ways between known places in a replay (src/riot/paths.js)
const assert = require('node:assert/strict');
const P = require('../src/riot/paths');
const R = require('../src/riot/replay');

// A small made-up minimap, 128 x 128: two rooms joined by a corridor at the bottom, a closed
// room in the corner, one box, and a teal line (Bind's teleporters are drawn like that).
const W = 128;
const FLOOR = [120, 120, 120, 255];
const px = new Uint8ClampedArray(W * W * 4);
const fill = (x0, y0, x1, y1, c) => {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px.set(c, (y * W + x) * 4);
};
fill(10, 10, 50, 110, FLOOR); // left room
fill(74, 10, 114, 110, FLOOR); // right room
fill(50, 96, 74, 106, FLOOR); // the corridor between them, at the bottom
fill(2, 118, 8, 124, FLOOR); // cut off from everything
fill(20, 40, 21, 60, [255, 255, 255, 255]); // a white line in the left room
fill(50, 20, 74, 22, [40, 170, 140, 255]); // a teleporter line, straight across the gap
const grid = P.makeGrid(px, W, W);
const at = (x, y) => ({ u: x / W, v: y / W });
const isFloor = (u, v) => {
  const x = Math.min(W - 1, Math.max(0, Math.floor(u * W)));
  const y = Math.min(W - 1, Math.max(0, Math.floor(v * W)));
  return px[(y * W + x) * 4 + 3] > 0 && px[(y * W + x) * 4 + 1] < 160 && !(px[(y * W + x) * 4 + 1] > px[(y * W + x) * 4] + 40);
};
const onFloor = (pts) => {
  for (let i = 1; i < pts.length; i++) {
    for (let k = 0; k <= 40; k++) {
      const u = pts[i - 1].u + ((pts[i].u - pts[i - 1].u) * k) / 40;
      const v = pts[i - 1].v + ((pts[i].v - pts[i - 1].v) * k) / 40;
      // half a pixel of slack at the edge of a wall
      if (![[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => isFloor(u + a / W, v + b / W))) return false;
    }
  }
  return true;
};

assert.equal(P.makeGrid(null, 1, 1), null);
assert.equal(P.makeGrid(new Uint8ClampedArray(64 * 64 * 4), 64, 64), null, 'an empty picture has no floor');
assert.ok(Math.abs(grid.box.u0 - 2 / W) < 0.01 && Math.abs(grid.box.u1 - 114 / W) < 0.01, 'the part the map fills');

// round the wall, not through it, and not along the teleporter line
const a = at(40, 21);
const b = at(84, 21);
const way = P.findPath(grid, a, b);
assert.ok(way && way.pts.length > 2 && onFloor(way.pts), 'over the floor all the way');
assert.ok(way.len > 1.2, 'down one room, through the corridor, up the other');
assert.deepEqual([way.pts[0], way.pts[way.pts.length - 1]], [a, b], 'starts and ends exactly where asked');
assert.equal(P.findPath(grid, a, at(5, 121)), null, 'no way into a closed room');
assert.equal(P.findPath(grid, a, at(62, 60)), null, 'nowhere near the floor');
assert.equal(P.findPath(grid, at(14, 80), at(46, 80)).pts.length, 2, 'nothing in the way: a straight line');

// many random pairs: always on the floor, never shorter than the straight line
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
for (let i = 0; i < 400; i++) {
  const pick = () => (rnd() < 0.5 ? at(12 + rnd() * 36, 12 + rnd() * 96) : at(76 + rnd() * 36, 12 + rnd() * 96));
  const p = pick();
  const q = pick();
  const w = P.findPath(grid, p, q);
  assert.ok(w && onFloor(w.pts), 'pair ' + i);
  assert.ok(w.len >= Math.hypot(p.u - q.u, p.v - q.v) - 1e-9);
}

// ----- a round -----
const mpu = 1 / 100; // this map is 100 m across
const spawns = { attack: at(94, 104), defend: at(30, 14) };
const teamOf = new Map([['p0', 'Red'], ['p1', 'Blue'], ['p2', 'Red']]);
const round = {
  attackers: 'Red',
  deaths: { p2: { t: 40000, ...at(30, 30) } },
  tracks: {
    p0: [{ t: 30000, ...at(90, 30), dir: 0 }, { t: 60000, ...at(30, 30), dir: 1 }, { t: 61000, ...at(84, 21), dir: 2 }],
    p1: [{ t: 30000, ...at(30, 80), dir: 0 }],
    p2: [{ t: 30000, ...at(90, 90), dir: 0 }, { t: 40000, ...at(30, 30), dir: null }],
  },
};
const before = JSON.stringify(round);
const tracks = P.routeRound(round, grid, { mpu, spawns, teamOf });
assert.equal(JSON.stringify(round), before, 'the round itself is not touched');
for (const ref of Object.keys(round.tracks)) {
  assert.deepEqual(tracks[ref].filter((s) => !s.est), round.tracks[ref], 'every place Riot gave stays exactly where and when it was');
  for (let i = 1; i < tracks[ref].length; i++) assert.ok(tracks[ref][i].t >= tracks[ref][i - 1].t, 'in order');
}
// attackers set off from their side at 0:00, defenders were already in place
assert.equal(tracks.p0[0].t, 0);
assert.ok(tracks.p0[0].v > 0.5, 'starts lower down, towards the spawn');
assert.equal(tracks.p1[0].t, 30000);
// nobody runs through walls or faster than a person can, except the teleport at 1:01
const moved = Object.assign({}, round, { tracks });
const fast = [];
for (let t = 0; t < 61000; t += 100) {
  const p = R.placeAt(moved, 'p0', t);
  const q = R.placeAt(moved, 'p0', t + 100);
  const speed = Math.hypot(p.u - q.u, p.v - q.v) / mpu / 0.1;
  if (speed > 8.6) fast.push(t);
  else assert.ok(onFloor([p, q]), 'on the floor at ' + t);
}
assert.ok(fast.length > 0 && fast.length <= 5 && fast.every((t) => t >= 60000), 'one short hop between 1:00 and 1:01');
// exact at the known moments, estimated in between
assert.deepEqual([R.placeAt(moved, 'p0', 30000).estimated, R.placeAt(moved, 'p0', 45000).estimated, R.placeAt(moved, 'p0', 0).estimated], [false, true, true]);
assert.deepEqual([R.placeAt(moved, 'p0', 60000).u, R.placeAt(moved, 'p0', 60000).v], [at(30, 30).u, at(30, 30).v]);
assert.equal(R.placeAt(moved, 'p2', 50000).alive, false);
assert.equal(P.routeRound(round, null, {}), null, 'no picture: the caller keeps the straight lines');

// spawns: from the callouts; one that the data puts far off the map is taken from the far end
const map = { callouts: [{ name: 'Attacker Spawn', area: 'Attacker Side', ...at(94, 104) }, { name: 'Defender Spawn', area: 'Defender Side', u: 0.99, v: 0.02 }] };
const sp = P.spawnsOf(map, grid);
assert.ok(Math.hypot(sp.attack.u - spawns.attack.u, sp.attack.v - spawns.attack.v) < 0.01);
assert.ok(sp.defend && isFloor(sp.defend.u, sp.defend.v));
assert.deepEqual(P.spawnsOf(null, grid), { attack: null, defend: null });

console.log('paths tests passed');
