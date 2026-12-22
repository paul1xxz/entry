// Likely walking routes for 2D replays. Pure: no requests, no files, no DOM.
// Loaded two ways, like replay.js: require()d by the tests, and as a plain <script>
// in the window, where it sets window.ScoutPaths.
//
// Riot's match data says where everyone stood only at kills, the plant and the defuse.
// Between two of those moments a player walked somewhere, and a straight line usually
// goes through walls. The minimap picture shows where the floor is, so this file finds
// the shortest way over the floor instead:
//
//   makeGrid(rgba, w, h)            the picture as a grid of floor and wall
//   findPath(grid, a, b)            the way from a to b: { pts: [{u,v}], len } or null
//   routeRound(round, grid, opts)   new tracks for a round, with the ways filled in
//
// Every place Riot gave stays exactly where and when it was. Everything added is marked
// `est` and is a guess, which the page says ("Estimated positions").

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.ScoutPaths = api;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const N = 256; // grid cells along one side (about half a metre each)
const WALL = 0;
const LINE = 26; // a white line (a box edge, a thin wall): crossed only when the way round is long
const SNAP = 10; // cells: how far off the floor a place may be and still count as on it
const RUN = 5.4; // m/s with a rifle out
const STROLL = 3; // m/s: slower than this, a player stood still for part of the time
const TOO_FAST = 8.5; // m/s: nobody runs this fast, so it was a teleport or a dash
const HOP_MS = 350; // how long a teleport takes to draw
const NEAR_M = 1.5; // shorter moves than this stay as they are
const D8 = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.4142], [1, -1, 1.4142], [-1, 1, 1.4142], [-1, -1, 1.4142]];

/**
 * The minimap picture (RGBA bytes, square) as a grid.
 * @returns {{ n, cost: Uint8Array, part: Int32Array, box: { u0, v0, u1, v1 } } | null} null when there is no floor in it
 */
function makeGrid(rgba, w, h) {
  if (!rgba || !(w > 0) || !(h > 0) || rgba.length < w * h * 4) return null;
  const n = N;
  const cost = new Uint8Array(n * n);
  let open = 0;
  let x0 = n;
  let y0 = n;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < n; y++) {
    const ya = Math.floor((y * h) / n);
    const yb = Math.max(ya + 1, Math.floor(((y + 1) * h) / n));
    for (let x = 0; x < n; x++) {
      const xa = Math.floor((x * w) / n);
      const xb = Math.max(xa + 1, Math.floor(((x + 1) * w) / n));
      let solid = 0;
      let drawn = 0;
      let light = 0;
      let all = 0;
      for (let j = ya; j < yb; j++) {
        for (let i = xa; i < xb; i++) {
          const p = (j * w + i) * 4;
          all++;
          if (rgba[p + 3] < 128) continue;
          drawn++;
          if (rgba[p + 1] > rgba[p] + 40 && rgba[p + 2] > rgba[p] + 40) continue; // Bind's teleporter lines are not floor
          solid++;
          if (rgba[p] > 205 && rgba[p + 1] > 205 && rgba[p + 2] > 205) light++;
        }
      }
      if (drawn * 2 < all) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (solid * 2 < all) continue;
      cost[y * n + x] = light * 5 >= all * 2 ? LINE : 1;
      open++;
    }
  }
  if (open < n) return null;
  // A step next to a wall costs a little more, so the way keeps off the walls.
  const near = [];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (cost[y * n + x] !== 1) continue;
      let d = 3;
      for (let j = -2; j <= 2 && d > 1; j++) {
        for (let i = -2; i <= 2; i++) {
          const xx = x + i;
          const yy = y + j;
          if (xx < 0 || yy < 0 || xx >= n || yy >= n || cost[yy * n + xx] === WALL) d = Math.min(d, Math.max(Math.abs(i), Math.abs(j)));
        }
      }
      if (d < 3) near.push(y * n + x, d === 1 ? 3 : 2);
    }
  }
  for (let i = 0; i < near.length; i += 2) cost[near[i]] = near[i + 1];
  // Which cells hang together: places in different parts have no way between them.
  const part = new Int32Array(n * n);
  const stack = [];
  let parts = 0;
  for (let s = 0; s < n * n; s++) {
    if (cost[s] === WALL || part[s]) continue;
    part[s] = ++parts;
    stack.push(s);
    while (stack.length) {
      const c = stack.pop();
      const cx = c % n;
      const cy = (c - cx) / n;
      for (const [dx, dy] of D8) {
        const xx = cx + dx;
        const yy = cy + dy;
        if (xx < 0 || yy < 0 || xx >= n || yy >= n) continue;
        const k = yy * n + xx;
        if (cost[k] !== WALL && !part[k]) {
          part[k] = parts;
          stack.push(k);
        }
      }
    }
  }
  return { n, cost, part, box: { u0: x0 / n, v0: y0 / n, u1: (x1 + 1) / n, v1: (y1 + 1) / n } };
}

/** The floor cell at or nearest to a place (within `snap` cells), or -1. */
function cellAt(g, p, snap = SNAP) {
  const { n, cost } = g;
  const x = Math.floor(p.u * n);
  const y = Math.floor(p.v * n);
  const ok = (i, j) => i >= 0 && j >= 0 && i < n && j < n && cost[j * n + i] !== WALL;
  if (ok(x, y)) return y * n + x;
  let best = -1;
  let bd = Infinity;
  for (let j = -snap; j <= snap; j++) {
    for (let i = -snap; i <= snap; i++) {
      const d = i * i + j * j;
      if (d < bd && d <= snap * snap && ok(x + i, y + j)) {
        bd = d;
        best = (y + j) * n + x + i;
      }
    }
  }
  return best;
}

/** Can you walk straight from cell to cell, over plain floor only? */
function clear(g, a, b) {
  const { n, cost } = g;
  const ax = a % n;
  const ay = (a - ax) / n;
  const bx = b % n;
  const by = (b - bx) / n;
  const steps = Math.max(Math.abs(bx - ax), Math.abs(by - ay)) * 2;
  for (let i = 1; i < steps; i++) {
    const c = cost[Math.round(ay + ((by - ay) * i) / steps) * n + Math.round(ax + ((bx - ax) * i) / steps)];
    if (c === WALL || c === LINE) return false;
  }
  return true;
}

// Scratch arrays, kept between searches (a round needs about a hundred of them).
let work = null;
function scratch(size) {
  if (!work || work.g.length !== size) work = { g: new Float32Array(size), from: new Int32Array(size), seen: new Uint32Array(size), done: new Uint32Array(size), run: 0 };
  work.run += 1;
  return work;
}

/** The shortest way over the floor from a to b ({ u, v } both), or null. len is in map units. */
function findPath(g, a, b) {
  if (!g || !a || !b) return null;
  const { n, cost, part } = g;
  const start = cellAt(g, a);
  const goal = cellAt(g, b);
  if (start < 0 || goal < 0 || part[start] !== part[goal]) return null;
  const gx = goal % n;
  const gy = (goal - gx) / n;
  const w = scratch(n * n);
  const run = w.run;
  // a small binary heap of [f, cell]
  const hf = [];
  const hc = [];
  const push = (f, c) => {
    let i = hf.length;
    hf.push(f);
    hc.push(c);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hf[p] <= f) break;
      hf[i] = hf[p];
      hc[i] = hc[p];
      i = p;
    }
    hf[i] = f;
    hc[i] = c;
  };
  const pop = () => {
    const top = hc[0];
    const f = hf.pop();
    const c = hc.pop();
    const len = hf.length;
    if (len) {
      let i = 0;
      for (;;) {
        let k = i * 2 + 1;
        if (k >= len) break;
        if (k + 1 < len && hf[k + 1] < hf[k]) k++;
        if (hf[k] >= f) break;
        hf[i] = hf[k];
        hc[i] = hc[k];
        i = k;
      }
      hf[i] = f;
      hc[i] = c;
    }
    return top;
  };
  const guess = (x, y) => {
    const dx = Math.abs(x - gx);
    const dy = Math.abs(y - gy);
    return Math.max(dx, dy) + 0.4142 * Math.min(dx, dy);
  };
  w.g[start] = 0;
  w.from[start] = -1;
  w.seen[start] = run;
  push(guess(start % n, Math.floor(start / n)), start);
  let found = false;
  while (hf.length) {
    const c = pop();
    if (w.done[c] === run) continue;
    w.done[c] = run;
    if (c === goal) {
      found = true;
      break;
    }
    const cx = c % n;
    const cy = (c - cx) / n;
    for (const [dx, dy, d] of D8) {
      const x = cx + dx;
      const y = cy + dy;
      if (x < 0 || y < 0 || x >= n || y >= n) continue;
      const k = y * n + x;
      if (cost[k] === WALL || w.done[k] === run) continue;
      // no squeezing diagonally between two walls
      if (dx && dy && (cost[cy * n + x] === WALL || cost[y * n + cx] === WALL)) continue;
      const v = w.g[c] + d * cost[k];
      if (w.seen[k] === run && w.g[k] <= v) continue;
      w.seen[k] = run;
      w.g[k] = v;
      w.from[k] = c;
      push(v + guess(x, y), k);
    }
  }
  if (!found) return null;
  const cells = [];
  for (let c = goal; c >= 0; c = w.from[c]) cells.push(c);
  cells.reverse();
  // Cut the corners a grid makes: keep only the turns that matter.
  const keep = [cells[0]];
  let i = 0;
  while (i < cells.length - 1) {
    let j = Math.min(cells.length - 1, i + 140);
    while (j > i + 1 && !clear(g, cells[i], cells[j])) j--;
    keep.push(cells[j]);
    i = j;
  }
  const pts = keep.map((c) => ({ u: ((c % n) + 0.5) / n, v: (Math.floor(c / n) + 0.5) / n }));
  pts[0] = { u: a.u, v: a.v };
  if (pts.length === 1) pts.push({ u: b.u, v: b.v });
  else pts[pts.length - 1] = { u: b.u, v: b.v };
  let len = 0;
  for (let k = 1; k < pts.length; k++) len += Math.hypot(pts[k].u - pts[k - 1].u, pts[k].v - pts[k - 1].v);
  return { pts, len };
}

/** The first `dist` map units of a way: where you are then, and what is left of it. */
function cut(path, dist) {
  let left = dist;
  for (let i = 1; i < path.pts.length; i++) {
    const a = path.pts[i - 1];
    const b = path.pts[i];
    const d = Math.hypot(b.u - a.u, b.v - a.v);
    if (d >= left && d > 0) {
      const f = left / d;
      const at = { u: a.u + (b.u - a.u) * f, v: a.v + (b.v - a.v) * f };
      return { pts: [at].concat(path.pts.slice(i)), len: Math.max(0, path.len - dist) };
    }
    left -= d;
  }
  return { pts: [path.pts[path.pts.length - 1]], len: 0 };
}

const heading = (a, b) => Math.atan2(b.v - a.v, b.u - a.u);

/**
 * The samples between two known ones. `early` (0..1) is the share of the spare time
 * spent standing at the start before setting off.
 */
function between(g, a, b, mpu, early) {
  const dt = b.t - a.t;
  if (dt < 200) return [];
  const straight = Math.hypot(b.u - a.u, b.v - a.v);
  if (straight < NEAR_M * mpu) return [];
  const path = findPath(g, a, b);
  const speed = path ? path.len / mpu / (dt / 1000) : Infinity;
  if (!path || speed > TOO_FAST) {
    // No way there in that time: a teleport or a dash. Stay, go, arrive.
    if (straight / mpu / (dt / 1000) < TOO_FAST && !path) return []; // off the picture: the plain line will do
    const hop = Math.min(HOP_MS, dt / 2);
    const t0 = a.t + (dt - hop) / 2;
    return [
      { t: t0, u: a.u, v: a.v, dir: a.dir, est: true },
      { t: t0 + hop, u: b.u, v: b.v, dir: b.dir, est: true },
    ];
  }
  return along(path, a, b, mpu, early);
}

/** Samples for walking a way between two moments. */
function along(path, a, b, mpu, early) {
  const dt = b.t - a.t;
  const pace = Math.max(path.len / mpu / (dt / 1000), Math.min(STROLL, RUN)); // m/s
  const go = Math.min(dt, (path.len / mpu / pace) * 1000);
  const t0 = a.t + (dt - go) * early;
  const out = [];
  let done = 0;
  const pts = path.pts;
  for (let i = 0; i < pts.length - 1; i++) {
    if (i > 0 || t0 > a.t + 1) out.push({ t: t0 + (go * done) / (path.len || 1), u: pts[i].u, v: pts[i].v, dir: heading(pts[i], pts[i + 1]), est: true });
    done += Math.hypot(pts[i + 1].u - pts[i].u, pts[i + 1].v - pts[i].v);
  }
  if (t0 + go < b.t - 1) out.push({ t: t0 + go, u: b.u, v: b.v, dir: b.dir, est: true });
  return out;
}

/** The two spawns of a catalogue map, from its callouts, put on the floor when a callout sits beside it. */
function spawnsOf(map, grid) {
  const list = (map && Array.isArray(map.callouts) && map.callouts) || [];
  const find = (re) => {
    const c = list.find((x) => x && /spawn/i.test(x.name || '') && (re.test(x.area || '') || re.test(x.name)));
    if (!c) return null;
    const k = grid ? cellAt(grid, c, 48) : -1;
    if (grid && k < 0) return null; // put far off the map in the public data (Summit): worked out below
    return k < 0 ? { u: c.u, v: c.v } : { u: ((k % grid.n) + 0.5) / grid.n, v: (Math.floor(k / grid.n) + 0.5) / grid.n };
  };
  const out = { attack: find(/^attacker/i), defend: find(/^defender/i) };
  // A spawn the data puts nowhere is at the far end of the map from the other one.
  if (grid && out.attack && !out.defend) out.defend = farthest(grid, out.attack);
  else if (grid && out.defend && !out.attack) out.attack = farthest(grid, out.defend);
  return out;
}
function farthest(g, p) {
  let best = null;
  let bd = -1;
  const own = cellAt(g, p);
  for (let k = 0; k < g.n * g.n; k++) {
    if (g.cost[k] === WALL || own < 0 || g.part[k] !== g.part[own]) continue;
    const u = ((k % g.n) + 0.5) / g.n;
    const v = (Math.floor(k / g.n) + 0.5) / g.n;
    const d = Math.hypot(u - p.u, v - p.v);
    if (d > bd) {
      bd = d;
      best = { u, v };
    }
  }
  return best;
}

/**
 * New tracks for one round: { ref: [samples] }, or null without a grid.
 * @param {object} round from buildReplay (tracks, deaths, attackers)
 * @param {object} grid  from makeGrid
 * @param {{ mpu: number, spawns: { attack, defend }, teamOf: Map<string,string> }} opts  mpu = map units per metre
 */
function routeRound(round, grid, opts) {
  if (!round || !round.tracks || !grid) return null;
  const mpu = opts && opts.mpu > 0 ? opts.mpu : 0.0072;
  const spawns = (opts && opts.spawns) || {};
  const teamOf = (opts && opts.teamOf) || new Map();
  const whole = spawns.attack && spawns.defend ? findPath(grid, spawns.attack, spawns.defend) : null;
  const out = {};
  for (const ref of Object.keys(round.tracks)) {
    const known = round.tracks[ref].filter((s) => !s.est);
    if (!known.length) {
      out[ref] = [];
      continue;
    }
    const list = [];
    const first = known[0];
    const from = startOf(grid, first, teamOf.get(ref) === round.attackers, spawns, whole, mpu);
    if (from) {
      const dir = from.pts.length > 1 ? heading(from.pts[0], from.pts[1]) : first.dir;
      const s0 = { t: 0, u: from.pts[0].u, v: from.pts[0].v, dir, est: true };
      list.push(s0, ...along(from, s0, first, mpu, 0));
    }
    for (let i = 0; i < known.length; i++) {
      list.push(known[i]);
      if (i < known.length - 1) list.push(...between(grid, known[i], known[i + 1], mpu, 0.45));
    }
    out[ref] = list;
  }
  return out;
}

/**
 * The way a player probably took to the first place Riot knows them at. Attackers set
 * off from where the round lets them out (about a quarter of the way across the map from
 * their spawn). Defenders were in place before the round began, unless their first known
 * place is on the attackers' half.
 */
function startOf(grid, first, attacking, spawns, whole, mpu) {
  if (!whole || first.t < 1500) return null;
  const home = attacking ? spawns.attack : spawns.defend;
  const path = findPath(grid, home, first);
  if (!path || path.len < NEAR_M * mpu) return null;
  let skip = whole.len * 0.25;
  if (!attacking) {
    const theirs = findPath(grid, spawns.attack, first);
    if (!theirs || theirs.len > path.len) return null;
    skip = whole.len * 0.45;
  }
  // never faster than running
  skip = Math.min(path.len, Math.max(skip, path.len - RUN * mpu * (first.t / 1000)));
  const rest = cut(path, skip);
  return rest.len > NEAR_M * mpu ? rest : null;
}

return { makeGrid, findPath, routeRound, spawnsOf, between, N };
});
