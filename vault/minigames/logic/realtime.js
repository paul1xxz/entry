'use strict';
// Real-time games. step(state, [in0, in1]) advances one fixed 1/60 s tick. The host runs it and
// sends state snapshots; the guest only sends its input. Field is W x H units (drawn scaled).
// Every round-based game ends at first-to-N or at its time limit (then the leader wins).
(function () {
  const MG = typeof module !== 'undefined' && module.exports ? require('./core') : self.MG;
  const { rand, randInt, clamp, other } = MG;
  const W = 640, H = 360;
  MG.W = W; MG.H = H;
  const hyp = Math.hypot;

  /** Shared bookkeeping: time, a pause between rounds, action key edges, time limit. */
  const base = (seed, target, limitSec) => ({ seed, score: [0, 0], over: null, time: 0, limit: limitSec * 60, target, pause: 60, pa: [false, false], press: [false, false], msg: null });
  const tickBase = (st, inputs) => {
    for (const p of [0, 1]) { const a = !!inputs[p].a; st.press[p] = a && !st.pa[p]; st.pa[p] = a; }
    st.time++;
    if (st.time >= st.limit && !st.over) st.over = { winner: st.score[0] === st.score[1] ? 'draw' : st.score[0] > st.score[1] ? 0 : 1, time: true };
    if (st.pause > 0) { st.pause--; return false; }
    return !st.over;
  };
  const scorePoint = (st, p, pause) => { MG.point(st, p, st.target); st.pause = pause == null ? 60 : pause; st.lastPoint = p; };
  const axis = (i) => ({ x: (i.r ? 1 : 0) - (i.l ? 1 : 0), y: (i.d ? 1 : 0) - (i.u ? 1 : 0) });
  /** Elastic push between two circles a and b (equal mass unless given). */
  const collide = (a, b, ra, rb, ma = 1, mb = 1, e = 1) => {
    const dx = b.x - a.x, dy = b.y - a.y, d = hyp(dx, dy) || 0.001;
    if (d >= ra + rb) return false;
    const nx = dx / d, ny = dy / d, over = ra + rb - d;
    const tm = ma + mb;
    a.x -= nx * over * (mb / tm); a.y -= ny * over * (mb / tm);
    b.x += nx * over * (ma / tm); b.y += ny * over * (ma / tm);
    const rv = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
    if (rv < 0) {
      const j = (-(1 + e) * rv) / (1 / ma + 1 / mb);
      a.vx -= (j * nx) / ma; a.vy -= (j * ny) / ma;
      b.vx += (j * nx) / mb; b.vy += (j * ny) / mb;
    }
    return true;
  };
  /** Circle vs axis-aligned rect walls: push out and reflect. Returns true on contact. */
  const bounceRects = (o, r, rects, e = 0.8) => {
    let hit = false;
    for (const w of rects) {
      const cx = clamp(o.x, w.x, w.x + w.w), cy = clamp(o.y, w.y, w.y + w.h);
      const dx = o.x - cx, dy = o.y - cy, d = hyp(dx, dy);
      if (d >= r) continue;
      hit = true;
      if (d === 0) { o.vx = -o.vx * e; o.vy = -o.vy * e; continue; }
      const nx = dx / d, ny = dy / d;
      o.x = cx + nx * r; o.y = cy + ny * r;
      const vn = o.vx * nx + o.vy * ny;
      if (vn < 0) { o.vx -= (1 + e) * vn * nx; o.vy -= (1 + e) * vn * ny; }
    }
    return hit;
  };
  const inRect = (x, y, w, pad = 0) => x > w.x - pad && x < w.x + w.w + pad && y > w.y - pad && y < w.y + w.h + pad;
  const sightClear = (ax, ay, bx, by, rects) => {
    const n = Math.ceil(hyp(bx - ax, by - ay) / 8);
    for (let k = 1; k < n; k++) { const x = ax + ((bx - ax) * k) / n, y = ay + ((by - ay) * k) / n; if (rects.some((w) => inRect(x, y, w, 3))) return false; }
    return true;
  };
  const toward = (from, to, dead = 4) => ({ l: to.x < from.x - dead, r: to.x > from.x + dead, u: to.y < from.y - dead, d: to.y > from.y + dead });
  const angDiff = (a, b) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };

  // ---------- Reaction duel ----------
  MG.register({
    id: 'reaction', name: 'Reaction duel', kind: 'realtime', blurb: 'Wait for green, then hit it first. Early = point to them.', controls: 'P1 Space · P2 Enter',
    init(seed) { const st = base(seed, 3, 60); st.pause = 0; newDraw(st); return st; },
    step(st, inputs) {
      if (!tickBase(st, inputs)) { if (st.pause === 0 && st.phase === 'done' && !st.over) newDraw(st); return; }
      if (st.phase === 'wait') {
        st.t++;
        const early = [0, 1].filter((p) => st.press[p]);
        if (early.length) { st.phase = 'done'; st.result = { foul: early[0], p: other(early[0]) }; scorePoint(st, other(early[0]), 80); return; }
        if (st.t >= st.goAt) { st.phase = 'go'; st.t = 0; }
      } else if (st.phase === 'go') {
        st.t++;
        const hit = [0, 1].filter((p) => st.press[p]);
        if (hit.length) { const p = hit.length === 2 ? (rand(st) < 0.5 ? 0 : 1) : hit[0]; st.phase = 'done'; st.result = { p, ms: Math.round((st.t * 1000) / 60) }; scorePoint(st, p, 80); }
        else if (st.t > 180) { st.phase = 'done'; st.result = { p: null }; st.pause = 60; }
      }
    },
    bot(st, p, rnd, mem) {
      if (st.phase === 'go') { if (mem.go !== st.time - st.t) { mem.go = st.time - st.t; mem.at = 14 + Math.floor(rnd() * 16); } return { a: st.t >= mem.at && !st.pa[p] }; }
      return { a: st.phase === 'wait' && rnd() < 0.0015 };
    },
  });
  function newDraw(st) { st.phase = 'wait'; st.t = 0; st.goAt = 90 + randInt(st, 150); st.result = null; }

  // ---------- Pong ----------
  const PH = 64, PX = 24;
  MG.register({
    id: 'pong', name: 'Paddle duel', kind: 'realtime', blurb: 'Classic paddles. First to 5.', controls: 'P1 W/S · P2 ↑/↓',
    init(seed) { const st = base(seed, 5, 90); st.pad = [H / 2, H / 2]; st.ball = { x: W / 2, y: H / 2, vx: 0, vy: 0 }; serve(st, seed & 1); return st; },
    step(st, inputs) {
      for (const p of [0, 1]) st.pad[p] = clamp(st.pad[p] + axis(inputs[p]).y * 6, PH / 2, H - PH / 2);
      if (!tickBase(st, inputs)) return;
      const b = st.ball;
      b.x += b.vx; b.y += b.vy;
      if (b.y < 6 || b.y > H - 6) { b.vy = -b.vy; b.y = clamp(b.y, 6, H - 6); }
      for (const p of [0, 1]) {
        const px = p ? W - PX : PX, dir = p ? -1 : 1;
        if (Math.sign(b.vx) === -dir && Math.abs(b.x - px) < 10 && Math.abs(b.y - st.pad[p]) < PH / 2 + 6) {
          const off = (b.y - st.pad[p]) / (PH / 2);
          const sp = Math.min(11, hyp(b.vx, b.vy) * 1.06);
          b.vx = dir * sp * Math.cos(off * 0.9); b.vy = sp * Math.sin(off * 0.9); b.x = px + dir * 10;
        }
      }
      if (b.x < -10) { scorePoint(st, 1); serve(st, 0); }
      else if (b.x > W + 10) { scorePoint(st, 0); serve(st, 1); }
    },
    bot(st, p, rnd) {
      const b = st.ball, coming = p ? b.vx > 0 : b.vx < 0;
      const aim = coming ? b.y + (rnd() - 0.5) * 30 : H / 2;
      return { u: aim < st.pad[p] - 10, d: aim > st.pad[p] + 10 };
    },
  });
  function serve(st, toward1) { st.ball = { x: W / 2, y: H / 2, vx: toward1 ? 4.5 : -4.5, vy: (rand(st) - 0.5) * 5 }; }

  // ---------- Air hockey ----------
  const GOAL = { y0: 125, y1: 235 }, MR = 22, PR = 13;
  MG.register({
    id: 'airhockey', name: 'Air hockey', kind: 'realtime', blurb: 'Keep to your half. First to 5.', controls: 'P1 WASD · P2 arrows',
    GOAL, MR, PR,
    init(seed) { const st = base(seed, 5, 90); ahReset(st, seed & 1); return st; },
    step(st, inputs) {
      for (const p of [0, 1]) {
        const m = st.mal[p], a = axis(inputs[p]);
        const nx = clamp(m.x + a.x * 5.5, p ? W / 2 + MR : MR, p ? W - MR : W / 2 - MR), ny = clamp(m.y + a.y * 5.5, MR, H - MR);
        m.vx = nx - m.x; m.vy = ny - m.y; m.x = nx; m.y = ny;
      }
      if (!tickBase(st, inputs)) return;
      const k = st.puck;
      for (let s = 0; s < 2; s++) { // two half steps so a fast puck can't skip a mallet
        k.x += k.vx / 2; k.y += k.vy / 2;
        for (const m of st.mal) {
          const fake = { x: m.x, y: m.y, vx: m.vx, vy: m.vy };
          if (collide(fake, k, MR, PR, 1e6, 1, 0.9)) { k.vx += m.vx * 0.6; k.vy += m.vy * 0.6; }
        }
        if (k.y < PR || k.y > H - PR) { k.vy = -k.vy * 0.9; k.y = clamp(k.y, PR, H - PR); }
        const mouth = k.y > GOAL.y0 && k.y < GOAL.y1;
        if (!mouth && (k.x < PR || k.x > W - PR)) { k.vx = -k.vx * 0.9; k.x = clamp(k.x, PR, W - PR); }
      }
      const sp = hyp(k.vx, k.vy);
      if (sp > 15) { k.vx *= 15 / sp; k.vy *= 15 / sp; }
      k.vx *= 0.996; k.vy *= 0.996;
      if (k.x < -PR) { scorePoint(st, 1); ahReset(st, 0); }
      else if (k.x > W + PR) { scorePoint(st, 0); ahReset(st, 1); }
    },
    bot(st, p, rnd, mem) {
      const m = st.mal[p], k = st.puck, home = p ? W - 50 : 50, dir = p ? -1 : 1;
      const mine = p ? k.x > W / 2 : k.x < W / 2;
      if (!mem.t || st.time >= mem.t) { mem.t = st.time + 15; mem.err = (rnd() - 0.5) * 60; }
      const target = mine ? { x: k.x - dir * 14, y: k.y + (rnd() - 0.5) * 6 } : { x: home + dir * 30, y: clamp(k.y + mem.err, GOAL.y0 - 20, GOAL.y1 + 20) };
      return toward(m, target, 3);
    },
  });
  function ahReset(st, side) {
    st.mal = [{ x: 60, y: H / 2, vx: 0, vy: 0 }, { x: W - 60, y: H / 2, vx: 0, vy: 0 }];
    st.puck = { x: side ? W / 2 + 70 : W / 2 - 70, y: H / 2 + (rand(st) - 0.5) * 80, vx: 0, vy: 0 };
  }

  // ---------- Table soccer (foosball): two rods each ----------
  const FG = { y0: 140, y1: 220 }, BR = 7;
  const RODS = [ // x, owner, men offsets (relative to rod centre), travel
    { x: 70, p: 0, men: [0], travel: 70 },
    { x: 250, p: 1, men: [-100, 0, 100], travel: 60 },
    { x: 390, p: 0, men: [-100, 0, 100], travel: 60 },
    { x: 570, p: 1, men: [0], travel: 70 },
  ];
  const menOf = (st) => RODS.flatMap((r) => r.men.map((o) => ({ x: r.x, y: H / 2 + o + st.rod[r.p] * r.travel, p: r.p })));
  MG.register({
    id: 'foosball', name: 'Table soccer', kind: 'realtime', blurb: 'Two rods each, kick to shoot. First to 3.', controls: 'P1 W/S + Space kick · P2 ↑/↓ + Enter',
    RODS, FG, menOf,
    init(seed) { const st = base(seed, 3, 90); st.rod = [0, 0]; st.kick = [0, 0]; fsReset(st); return st; },
    step(st, inputs) {
      for (const p of [0, 1]) st.rod[p] = clamp(st.rod[p] + axis(inputs[p]).y * 0.045, -1, 1);
      if (!tickBase(st, inputs)) return;
      for (const p of [0, 1]) { if (st.press[p] && st.kick[p] <= -12) st.kick[p] = 10; else st.kick[p]--; }
      const b = st.ball;
      b.x += b.vx; b.y += b.vy;
      b.vx *= 0.993; b.vy *= 0.993;
      if (b.y < BR || b.y > H - BR) { b.vy = -b.vy; b.y = clamp(b.y, BR, H - BR); }
      const mouth = b.y > FG.y0 && b.y < FG.y1;
      if (!mouth && (b.x < BR || b.x > W - BR)) { b.vx = -b.vx; b.x = clamp(b.x, BR, W - BR); }
      for (const m of menOf(st)) {
        const dx = b.x - m.x, dy = b.y - m.y;
        if (Math.abs(dx) < 7 + BR && Math.abs(dy) < 13 + BR) {
          const dir = m.p ? -1 : 1;
          if (st.kick[m.p] > 0) { b.vx = dir * 9; b.vy = dy * 0.25 + (rand(st) - 0.5); }
          else { b.vx = Math.sign(dx || dir) * Math.max(1.5, Math.abs(b.vx) * 0.7); b.vy += dy * 0.04; }
          b.x = m.x + Math.sign(dx || dir) * (8 + BR);
        }
      }
      if (hyp(b.vx, b.vy) < 0.35) { st.still = (st.still || 0) + 1; if (st.still > 90) { b.vx = (rand(st) - 0.5) * 4; b.vy = (rand(st) - 0.5) * 4; st.still = 0; } } else st.still = 0;
      if (b.x < -BR) { scorePoint(st, 1); fsReset(st); }
      else if (b.x > W + BR) { scorePoint(st, 0); fsReset(st); }
    },
    bot(st, p, rnd, mem) {
      const b = st.ball, dir = p ? -1 : 1;
      // pick the rod man that is just behind the ball (on our attacking side)
      let best = null;
      for (const r of RODS) if (r.p === p) for (const o of r.men) {
        const y = H / 2 + o + st.rod[p] * r.travel;
        const reach = Math.abs(b.y - (H / 2 + o)) <= r.travel + 4;
        const behind = (b.x - r.x) * dir > -20;
        const s = (reach ? 0 : 500) + (behind ? 0 : 200) + Math.abs(b.x - r.x) * 0.5;
        if (!best || s < best.s) best = { s, y, x: r.x };
      }
      if (!mem.t || st.time >= mem.t) { mem.t = st.time + 12; mem.err = (rnd() - 0.5) * 50; }
      const want = b.y + mem.err;
      return { u: want < best.y - 3, d: want > best.y + 3, a: Math.abs(b.x - best.x) < 26 && Math.abs(b.y - best.y) < 18 && rnd() < 0.5 };
    },
  });
  function fsReset(st) { st.ball = { x: W / 2, y: H / 2, vx: (rand(st) - 0.5) * 2, vy: rand(st) < 0.5 ? -3 : 3 }; }

  // ---------- Table tennis (top-down, the ball has a height) ----------
  const T = { x0: 40, x1: 600, y0: 40, y1: 320, net: 320 }, G = 0.22, PADR = 20;
  MG.register({
    id: 'tabletennis', name: 'Table tennis', kind: 'realtime', blurb: 'Top-down. One bounce on their side. First to 5.', controls: 'P1 WASD (Space smash) · P2 arrows (Enter)',
    T,
    init(seed) { const st = base(seed, 5, 90); st.pad = [{ x: 20, y: H / 2, vx: 0, vy: 0 }, { x: W - 20, y: H / 2, vx: 0, vy: 0 }]; st.server = seed & 1; ttServe(st); return st; },
    step(st, inputs) {
      for (const p of [0, 1]) {
        const d = st.pad[p], a = axis(inputs[p]);
        const nx = clamp(d.x + a.x * 4.5, p ? T.net + 30 : 0, p ? W : T.net - 30), ny = clamp(d.y + a.y * 4.5, 0, H);
        d.vx = nx - d.x; d.vy = ny - d.y; d.x = nx; d.y = ny;
      }
      if (!tickBase(st, inputs)) return;
      const b = st.ball;
      if (b.held != null) { // server holds the ball until Space (or 2 s)
        const d = st.pad[b.held];
        b.x = d.x + (b.held ? -14 : 14); b.y = d.y; b.z = 18;
        if (st.press[b.held] || ++b.wait > 120) ttHit(st, b.held, false);
        return;
      }
      b.x += b.vx; b.y += b.vy; b.vz -= G; b.z += b.vz;
      const recv = other(b.last), side = (x) => (x < T.net ? 0 : 1);
      if (b.z <= 0 && b.vz < 0) {
        const onTable = b.x > T.x0 && b.x < T.x1 && b.y > T.y0 && b.y < T.y1;
        b.z = 0;
        if (!onTable) return ttPoint(st, b.bounces ? b.last : recv);
        if (side(b.x) !== recv) return ttPoint(st, recv);
        if (b.bounces) return ttPoint(st, b.last);
        b.bounces = 1; b.vz = -b.vz * 0.82; b.mark = { x: b.x, y: b.y };
      }
      if (b.x < -20 || b.x > W + 20 || b.y < -20 || b.y > H + 20) return ttPoint(st, b.bounces ? b.last : recv);
      const d = st.pad[recv];
      if (b.bounces && side(b.x) === recv && b.z < 45 && hyp(b.x - d.x, b.y - d.y) < PADR + 4) ttHit(st, recv, !!inputs[recv].a);
    },
    bot(st, p, rnd) {
      const b = st.ball, d = st.pad[p];
      if (b.held === p) return { a: rnd() < 0.05 };
      const coming = b.held == null && b.last !== p;
      let tx = p ? W - 40 : 40, ty = H / 2;
      if (coming) { ty = b.y + b.vy * 8; tx = b.bounces ? b.x + b.vx * 6 : (b.mark ? b.mark.x : tx); if (!b.bounces) tx = p ? Math.max(T.net + 140, b.x + b.vx * 40) : Math.min(T.net - 140, b.x + b.vx * 40); }
      return toward(d, { x: tx, y: ty }, 4);
    },
  });
  function ttServe(st) { st.ball = { x: 0, y: 0, z: 18, vx: 0, vy: 0, vz: 0, held: st.server, wait: 0, last: st.server, bounces: 0, mark: null }; }
  function ttHit(st, p, smash) {
    const b = st.ball, d = st.pad[p];
    const dir = p ? -1 : 1;
    const depth = 0.35 + rand(st) * 0.5; // how deep into the other half
    const tx = p ? T.net - (T.net - T.x0) * depth : T.net + (T.x1 - T.net) * depth;
    const ty = clamp(b.y + (b.y - d.y) * 3 + d.vy * 14, T.y0 + 15, T.y1 - 15);
    const sp = smash ? 8 : 6;
    const dist = hyp(tx - b.x, ty - b.y), n = dist / sp;
    b.vx = ((tx - b.x) / dist) * sp; b.vy = ((ty - b.y) / dist) * sp;
    if (Math.sign(b.vx) !== dir) b.vx = dir * Math.abs(b.vx);
    b.vz = (G * n) / 2 - b.z / n;
    b.held = null; b.last = p; b.bounces = 0; b.mark = null;
  }
  function ttPoint(st, p) {
    scorePoint(st, p, 50);
    if ((st.score[0] + st.score[1]) % 2 === 0) st.server = other(st.server);
    ttServe(st);
  }

  // ---------- Light cycles ----------
  const LW = 48, LH = 27, DIRS = { u: [0, -1], d: [0, 1], l: [-1, 0], r: [1, 0] }, OPP = { u: 'd', d: 'u', l: 'r', r: 'l' };
  MG.register({
    id: 'cycles', name: 'Neon trails', kind: 'realtime', blurb: 'Don\'t hit a wall or a trail. First to 3.', controls: 'P1 WASD · P2 arrows',
    LW, LH,
    init(seed) { const st = base(seed, 3, 90); lcReset(st); return st; },
    step(st, inputs) {
      for (const p of [0, 1]) {
        const c = st.cyc[p], i = inputs[p];
        for (const k of ['u', 'd', 'l', 'r']) if (i[k] && k !== OPP[c.dir] && k !== c.dir) { c.next = k; }
      }
      if (!tickBase(st, inputs)) return;
      if (++st.sub < 3) return;
      st.sub = 0;
      const heads = st.cyc.map((c) => {
        if (c.next) { c.dir = c.next; c.next = null; }
        return { x: c.x + DIRS[c.dir][0], y: c.y + DIRS[c.dir][1] };
      });
      const dead = heads.map((h) => h.x < 0 || h.y < 0 || h.x >= LW || h.y >= LH || st.grid[h.y * LW + h.x] !== '.');
      if (heads[0].x === heads[1].x && heads[0].y === heads[1].y) dead[0] = dead[1] = true;
      st.cyc.forEach((c, p) => { if (!dead[p]) { c.x = heads[p].x; c.y = heads[p].y; st.grid = setCh(st.grid, c.y * LW + c.x, String(p)); } });
      if (dead[0] || dead[1]) {
        st.crash = dead.map((d, p) => (d ? heads[p] : null));
        if (dead[0] && dead[1]) { st.pause = 70; st.lastPoint = null; }
        else scorePoint(st, dead[0] ? 1 : 0, 70);
        st.resetAt = st.time + st.pause;
      }
      if (st.resetAt) { /* handled below */ }
    },
    after(st) { if (st.resetAt && st.time >= st.resetAt && !st.over) lcReset(st); },
    bot(st, p, rnd) {
      const c = st.cyc[p];
      const free = (x, y) => x >= 0 && y >= 0 && x < LW && y < LH && st.grid[y * LW + x] === '.';
      const room = (k) => { // free cells reachable (capped flood fill) after turning to k
        const sx = c.x + DIRS[k][0], sy = c.y + DIRS[k][1];
        if (!free(sx, sy)) return -1;
        const seen = new Set([sy * LW + sx]), q = [[sx, sy]];
        while (q.length && seen.size < 120) { const [x, y] = q.shift(); for (const d of Object.values(DIRS)) { const nx = x + d[0], ny = y + d[1], key = ny * LW + nx; if (free(nx, ny) && !seen.has(key)) { seen.add(key); q.push([nx, ny]); } } }
        return seen.size;
      };
      const opts = ['u', 'd', 'l', 'r'].filter((k) => k !== OPP[c.dir]).map((k) => ({ k, s: room(k) + (k === c.dir ? 6 : 0) + rnd() * 4 }));
      opts.sort((a, b) => b.s - a.s);
      const k = opts[0].k;
      return k === c.dir ? {} : { [k]: true };
    },
  });
  function setCh(s, i, ch) { return s.slice(0, i) + ch + s.slice(i + 1); }
  function lcReset(st) {
    st.grid = '.'.repeat(LW * LH);
    st.cyc = [{ x: 6, y: Math.floor(LH / 2), dir: 'r', next: null }, { x: LW - 7, y: Math.floor(LH / 2), dir: 'l', next: null }];
    st.cyc.forEach((c, p) => (st.grid = setCh(st.grid, c.y * LW + c.x, String(p))));
    st.sub = 0; st.crash = null; st.resetAt = 0;
  }

  // ---------- Tank duel ----------
  const WALLS = [
    { x: 150, y: 70, w: 24, h: 90 }, { x: 466, y: 200, w: 24, h: 90 },
    { x: 290, y: 150, w: 60, h: 60 }, { x: 230, y: 290, w: 90, h: 20 }, { x: 320, y: 50, w: 90, h: 20 },
  ];
  const TR = 14;
  MG.register({
    id: 'tanks', name: 'Tank duel', kind: 'realtime', blurb: 'Shots bounce once. Three hits wins.', controls: 'P1 WASD + Space · P2 arrows + Enter',
    WALLS, TR,
    init(seed) { const st = base(seed, 3, 90); st.tank = [{ x: 60, y: H / 2, a: 0, cd: 0, inv: 0 }, { x: W - 60, y: H / 2, a: Math.PI, cd: 0, inv: 0 }]; st.shots = []; return st; },
    step(st, inputs) {
      if (!tickBase(st, inputs)) return;
      const edges = [{ x: -50, y: -50, w: W + 100, h: 50 }, { x: -50, y: H, w: W + 100, h: 50 }, { x: -50, y: 0, w: 50, h: H }, { x: W, y: 0, w: 50, h: H }];
      st.tank.forEach((t, p) => {
        const i = inputs[p];
        t.a += ((i.r ? 1 : 0) - (i.l ? 1 : 0)) * 0.06;
        const sp = i.u ? 2.3 : i.d ? -1.5 : 0;
        const o = { x: t.x + Math.cos(t.a) * sp, y: t.y + Math.sin(t.a) * sp, vx: 0, vy: 0 };
        bounceRects(o, TR, WALLS.concat(edges), 0);
        t.x = o.x; t.y = o.y;
        if (t.cd > 0) t.cd--;
        if (t.inv > 0) t.inv--;
        if (st.press[p] && t.cd === 0 && st.shots.filter((s) => s.p === p).length < 2) {
          st.shots.push({ p, x: t.x + Math.cos(t.a) * (TR + 6), y: t.y + Math.sin(t.a) * (TR + 6), vx: Math.cos(t.a) * 5.5, vy: Math.sin(t.a) * 5.5, life: 170, bounce: 1 });
          t.cd = 28;
        }
      });
      const a = st.tank[0], b = st.tank[1], d = hyp(b.x - a.x, b.y - a.y);
      if (d < TR * 2 && d > 0) { const push = (TR * 2 - d) / 2; a.x -= ((b.x - a.x) / d) * push; a.y -= ((b.y - a.y) / d) * push; b.x += ((b.x - a.x) / d) * push; b.y += ((b.y - a.y) / d) * push; }
      st.shots = st.shots.filter((s) => {
        s.x += s.vx; s.y += s.vy;
        if (--s.life <= 0) return false;
        if (bounceRects(s, 3, WALLS.concat(edges), 1)) { if (s.bounce-- <= 0) return false; }
        for (const [q, t] of st.tank.entries()) {
          if (t.inv === 0 && hyp(s.x - t.x, s.y - t.y) < TR + 3 && (q !== s.p || s.bounce < 1)) {
            t.inv = 75; st.hitFlash = { q, at: st.time };
            MG.point(st, other(q), st.target); st.lastPoint = other(q);
            return false;
          }
        }
        return true;
      });
    },
    bot(st, p, rnd, mem) {
      const me = st.tank[p], them = st.tank[other(p)];
      const want = Math.atan2(them.y - me.y, them.x - me.x), diff = angDiff(me.a, want), dist = hyp(them.x - me.x, them.y - me.y);
      const clear = sightClear(me.x, me.y, them.x, them.y, WALLS);
      mem.wig = (mem.wig || 0) + 1;
      if (!clear) { // drive around: aim at a waypoint beside the blocking wall
        const side = Math.floor(mem.wig / 140) % 2 ? 1 : -1;
        const way = Math.atan2(them.y - me.y + side * 120, them.x - me.x);
        const d2 = angDiff(me.a, way);
        return { l: d2 < -0.1, r: d2 > 0.1, u: Math.abs(d2) < 0.8 };
      }
      return { l: diff < -0.06, r: diff > 0.06, u: dist > 170 && Math.abs(diff) < 0.6, d: dist < 90, a: Math.abs(diff) < 0.12 && rnd() < 0.2 };
    },
  });

  // ---------- Sumo push ----------
  const RING = { x: W / 2, y: H / 2, r: 150 }, SR = 22;
  MG.register({
    id: 'sumo', name: 'Sumo push', kind: 'realtime', blurb: 'Shove them out of the ring. Dash on Space. First to 3.', controls: 'P1 WASD + Space · P2 arrows + Enter',
    RING, SR,
    init(seed) { const st = base(seed, 3, 90); smReset(st); return st; },
    step(st, inputs) {
      if (!tickBase(st, inputs)) return;
      st.ws.forEach((w, p) => {
        const a = axis(inputs[p]), n = hyp(a.x, a.y) || 1;
        w.vx += (a.x / n) * 0.32; w.vy += (a.y / n) * 0.32;
        if (a.x || a.y) { w.fx = a.x / n; w.fy = a.y / n; }
        if (w.cd > 0) w.cd--;
        if (st.press[p] && w.cd === 0) { w.vx += w.fx * 7; w.vy += w.fy * 7; w.cd = 80; w.dash = 12; }
        if (w.dash > 0) w.dash--;
        w.vx *= 0.93; w.vy *= 0.93;
        w.x += w.vx; w.y += w.vy;
      });
      collide(st.ws[0], st.ws[1], SR, SR, st.ws[0].dash ? 1.6 : 1, st.ws[1].dash ? 1.6 : 1, 1.1);
      const out = st.ws.map((w) => hyp(w.x - RING.x, w.y - RING.y) > RING.r);
      if (out[0] || out[1]) {
        if (out[0] && out[1]) { st.pause = 60; } else scorePoint(st, out[0] ? 1 : 0, 60);
        st.resetAt = st.time + 60; st.outFlash = out;
      }
    },
    after(st) { if (st.resetAt && st.time >= st.resetAt && !st.over) smReset(st); },
    bot(st, p, rnd) {
      const me = st.ws[p], them = st.ws[other(p)];
      const fromC = hyp(me.x - RING.x, me.y - RING.y);
      // go for the side of them facing the centre, so the push goes outward
      const cx = them.x - RING.x, cy = them.y - RING.y, cn = hyp(cx, cy) || 1;
      const target = fromC > RING.r - 35 ? RING : { x: them.x - (cx / cn) * 18, y: them.y - (cy / cn) * 18 };
      const i = toward(me, target, 2);
      i.a = hyp(them.x - me.x, them.y - me.y) < 70 && rnd() < 0.08;
      return i;
    },
  });
  function smReset(st) {
    st.ws = [{ x: RING.x - 70, y: RING.y, vx: 0, vy: 0, fx: 1, fy: 0, cd: 0, dash: 0 }, { x: RING.x + 70, y: RING.y, vx: 0, vy: 0, fx: -1, fy: 0, cd: 0, dash: 0 }];
    st.resetAt = 0; st.outFlash = null;
  }

  // ---------- Shuffleboard / curling: three stones each ----------
  const HOUSE = { x: 520, y: H / 2, r: [64, 42, 20] }, STR = 12, SHEET = { x0: 20, x1: 625, y0: 60, y1: 300 };
  MG.register({
    id: 'curling', name: 'Curling', kind: 'realtime', blurb: 'Three stones each, closest to the button scores.', controls: 'Aim W/S or ↑/↓ · hold Space/Enter for power',
    HOUSE, STR, SHEET,
    init(seed) { const st = base(seed, 99, 90); st.pause = 20; st.stones = []; st.left = [3, 3]; st.turn = seed & 1; st.aim = 0; st.power = -1; st.wait = 0; st.result = null; return st; },
    step(st, inputs) {
      if (!tickBase(st, inputs)) return;
      const moving = st.stones.some((s) => hyp(s.vx, s.vy) > 0.03);
      if (moving) {
        for (const s of st.stones) { s.x += s.vx; s.y += s.vy; s.vx *= 0.985; s.vy *= 0.985; if (hyp(s.vx, s.vy) < 0.05) s.vx = s.vy = 0; }
        for (let i = 0; i < st.stones.length; i++) for (let j = i + 1; j < st.stones.length; j++) collide(st.stones[i], st.stones[j], STR, STR, 1, 1, 0.92);
        st.stones = st.stones.filter((s) => s.x < SHEET.x1 + STR && s.y > SHEET.y0 - 2 && s.y < SHEET.y1 + 2);
        return;
      }
      if (st.left[0] + st.left[1] === 0) return cuScore(st);
      const p = st.turn, i = inputs[p];
      st.aim = clamp(st.aim + ((i.d ? 1 : 0) - (i.u ? 1 : 0)) * 0.006, -0.22, 0.22);
      st.wait++;
      if (i.a) st.power = st.power < 0 ? 0 : st.power + 1;
      const charge = st.power < 0 ? 0 : 1 - Math.abs(((st.power / 70) % 2) - 1); // 0..1..0
      if ((!i.a && st.power >= 0) || st.wait > 600) {
        const v = 4.6 + (st.power < 0 ? 0.5 : charge) * 4.2;
        st.stones.push({ p, x: 60, y: H / 2, vx: Math.cos(st.aim) * v, vy: Math.sin(st.aim) * v });
        st.left[p]--; st.power = -1; st.wait = 0; st.aim = 0;
        st.turn = st.left[other(p)] ? other(p) : p;
      }
      st.charge = charge;
    },
    bot(st, p, rnd, mem) {
      if (st.turn !== p || st.stones.some((s) => hyp(s.vx, s.vy) > 0.03)) { mem.plan = null; return {}; }
      if (!mem.plan) mem.plan = { aim: (rnd() - 0.5) * 0.06, power: 0.62 + (rnd() - 0.5) * 0.14 };
      const charge = st.power < 0 ? 0 : 1 - Math.abs(((st.power / 70) % 2) - 1);
      const aimed = Math.abs(st.aim - mem.plan.aim) < 0.008;
      const i = { u: !aimed && st.aim > mem.plan.aim, d: !aimed && st.aim < mem.plan.aim };
      i.a = aimed && !(st.power >= 0 && charge >= mem.plan.power && st.power < 70);
      return i;
    },
  });
  function cuScore(st) {
    const d = (s) => hyp(s.x - HOUSE.x, s.y - HOUSE.y);
    const inHouse = st.stones.filter((s) => d(s) <= HOUSE.r[0] + STR).sort((a, b) => d(a) - d(b));
    if (!inHouse.length) { st.result = { p: null, n: 0 }; st.over = { winner: 'draw' }; return; }
    const p = inHouse[0].p, n = inHouse.findIndex((s) => s.p !== p);
    const pts = n < 0 ? inHouse.length : n;
    st.score[p] = pts; st.result = { p, n: pts }; st.over = { winner: p };
  }

  // ---------- Mini golf race: same hole, both play at once ----------
  const HOLE = { x: 575, y: 85, r: 9 };
  const GOLF_WALLS = [{ x: 180, y: 0, w: 22, h: 220 }, { x: 380, y: 140, w: 22, h: 220 }, { x: 470, y: 120, w: 80, h: 18 }];
  const GB = 6;
  MG.register({
    id: 'golf', name: 'Mini golf race', kind: 'realtime', blurb: 'Same hole, both at once. Fewest strokes wins.', controls: 'Aim A/D or ←/→ · hold Space/Enter for power',
    HOLE, GOLF_WALLS,
    init(seed) {
      const st = base(seed, 99, 75); st.pause = 20;
      st.ball = [0, 1].map((p) => ({ x: 70, y: p ? 300 : 270, vx: 0, vy: 0, aim: -0.3, power: -1, strokes: 0, holed: false }));
      return st;
    },
    step(st, inputs) {
      if (!tickBase(st, inputs)) { if (st.over && st.over.time) golfEnd(st, true); return; }
      const edges = [{ x: -50, y: -50, w: W + 100, h: 50 }, { x: -50, y: H, w: W + 100, h: 50 }, { x: -50, y: 0, w: 50, h: H }, { x: W, y: 0, w: 50, h: H }];
      st.ball.forEach((b, p) => {
        if (b.holed) return;
        const i = inputs[p];
        if (hyp(b.vx, b.vy) > 0) {
          for (let s = 0; s < 2; s++) { b.x += b.vx / 2; b.y += b.vy / 2; bounceRects(b, GB, GOLF_WALLS.concat(edges), 0.75); }
          b.vx *= 0.982; b.vy *= 0.982;
          const dh = hyp(b.x - HOLE.x, b.y - HOLE.y), sp = hyp(b.vx, b.vy);
          if (dh < HOLE.r && sp < 6) { b.holed = true; b.vx = b.vy = 0; b.x = HOLE.x; b.y = HOLE.y; b.at = st.time; }
          else if (dh < HOLE.r + 6 && sp < 2.5) { b.vx += (HOLE.x - b.x) * 0.03; b.vy += (HOLE.y - b.y) * 0.03; } // lip pull
          if (sp < 0.06) b.vx = b.vy = 0;
          return;
        }
        b.aim += ((i.r ? 1 : 0) - (i.l ? 1 : 0)) * 0.045;
        if (i.a) b.power = b.power < 0 ? 0 : b.power + 1;
        else if (b.power >= 0) {
          const v = 1.5 + golfCharge(b) * 10;
          b.vx = Math.cos(b.aim) * v; b.vy = Math.sin(b.aim) * v; b.power = -1; b.strokes++;
        }
      });
      if (st.ball.every((b) => b.holed)) golfEnd(st, false);
      st.score = st.ball.map((b) => b.strokes);
    },
    bot(st, p, rnd, mem) {
      const b = st.ball[p];
      if (b.holed || hyp(b.vx, b.vy) > 0) { mem.plan = null; return {}; }
      if (!mem.plan) {
        const way = sightClear(b.x, b.y, HOLE.x, HOLE.y, GOLF_WALLS) ? HOLE : [{ x: 290, y: 300 }, { x: 290, y: 60 }, { x: 440, y: 80 }, { x: 600, y: 200 }].filter((w) => sightClear(b.x, b.y, w.x, w.y, GOLF_WALLS)).sort((a, c) => hyp(a.x - HOLE.x, a.y - HOLE.y) - hyp(c.x - HOLE.x, c.y - HOLE.y))[0] || HOLE;
        const dist = hyp(way.x - b.x, way.y - b.y);
        mem.plan = { aim: Math.atan2(way.y - b.y, way.x - b.x) + (rnd() - 0.5) * 0.08, power: clamp((dist / 55 - 1.5) / 10 + 0.05 + (rnd() - 0.5) * 0.08, 0.08, 1) };
      }
      const d = angDiff(b.aim, mem.plan.aim);
      if (Math.abs(d) > 0.03) return { l: d < 0, r: d > 0 };
      return { a: !(b.power >= 0 && golfCharge(b) >= mem.plan.power && b.power < 80) };
    },
  });
  function golfCharge(b) { return b.power < 0 ? 0 : 1 - Math.abs(((b.power / 80) % 2) - 1); }
  function golfEnd(st, timeUp) {
    const total = st.ball.map((b) => b.strokes + (b.holed ? 0 : 3));
    st.score = total;
    st.over = { winner: total[0] === total[1] ? 'draw' : total[0] < total[1] ? 0 : 1, time: timeUp, strokes: total };
  }

  // ---------- Target race (own pick): two crosshairs, one target, first to 7 ----------
  MG.register({
    id: 'targets', name: 'Target race', kind: 'realtime', blurb: 'One target, two crosshairs. First to 7 hits.', controls: 'P1 WASD + Space · P2 arrows + Enter',
    init(seed) { const st = base(seed, 7, 75); st.pause = 20; st.cross = [{ x: 160, y: H / 2, vx: 0, vy: 0, cd: 0 }, { x: W - 160, y: H / 2, vx: 0, vy: 0, cd: 0 }]; tgNew(st); st.shots = []; return st; },
    step(st, inputs) {
      if (!tickBase(st, inputs)) return;
      st.cross.forEach((c, p) => {
        const a = axis(inputs[p]);
        c.vx = c.vx * 0.8 + a.x * 1.6; c.vy = c.vy * 0.8 + a.y * 1.6;
        c.x = clamp(c.x + c.vx, 0, W); c.y = clamp(c.y + c.vy, 0, H);
        if (c.cd > 0) c.cd--;
        if (st.press[p] && c.cd === 0) {
          c.cd = 18;
          const hit = hyp(c.x - st.tg.x, c.y - st.tg.y) < st.tg.r;
          st.shots.push({ p, x: c.x, y: c.y, hit, at: st.time });
          if (hit) { scorePoint(st, p, 12); tgNew(st); }
        }
      });
      st.shots = st.shots.filter((s) => st.time - s.at < 25);
    },
    bot(st, p, rnd, mem) {
      const c = st.cross[p];
      if (!mem.err || mem.tg !== st.tg.id) { mem.tg = st.tg.id; mem.err = { x: (rnd() - 0.5) * 14, y: (rnd() - 0.5) * 14 }; }
      const t = { x: st.tg.x + mem.err.x, y: st.tg.y + mem.err.y };
      const i = toward(c, { x: t.x - c.vx * 4, y: t.y - c.vy * 4 }, 3);
      i.a = hyp(c.x - st.tg.x, c.y - st.tg.y) < st.tg.r * 0.8 && rnd() < 0.35;
      return i;
    },
  });
  function tgNew(st) { st.tg = { x: 60 + rand(st) * (W - 120), y: 50 + rand(st) * (H - 100), r: 17, id: (st.tg ? st.tg.id : 0) + 1 }; }

  MG.phys = { base, tickBase, scorePoint, axis, collide, bounceRects, sightClear, toward, angDiff, inRect };

  // wrap step so games with an after() hook run it at the end of every tick
  for (const id of MG.order) {
    const g = MG.games[id];
    if (g.kind === 'realtime' && g.after) { const s = g.step; g.step = (st, inp) => { s(st, inp); g.after(st); }; }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = MG;
})();
