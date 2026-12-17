(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.ScoutMiniCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // The rules of the single-player games on Live match (src/ui/minigames.js draws them).
  // Pure functions only: no DOM, no timers. Checked by test/minigames.test.js.
  //
  //   snake      Snake: eat, grow, don't hit the walls or yourself. Faster as you grow.
  //   breaker    Block breaker: paddle and ball against an endless, creeping wall of bricks.
  //   blockfall  Blockfall: falling four-cell pieces; full lines clear; faster every 10 lines.
  //   dodge      Bullet dodge: survive aimed shots, rings, sweeping walls and spirals.
  //   drift      Drifter: rotate, thrust and shoot rocks that split; waves grow.
  //   runner     Runner: jump blocks, duck bars; the track keeps speeding up.
  //   lanes      Lanes: switch lanes through traffic that gets faster and denser.
  //   orbit      Orbit: circle a core on two rings, swap rings past debris and comets.

  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const rng = (rand) => (typeof rand === 'function' ? rand : Math.random);

  // ---------- best scores (kept in localStorage by the UI) ----------
  const GAME_IDS = ['snake', 'breaker', 'blockfall', 'dodge', 'drift', 'runner', 'lanes', 'orbit'];
  /** Survival games whose best is the time survived, in milliseconds (the others keep a score). */
  const TIMED = ['dodge', 'runner', 'lanes', 'orbit'];
  /** Stored bests as { id: score }, anything odd dropped. */
  function cleanBests(raw) {
    let d = raw;
    if (typeof raw === 'string') {
      try {
        d = JSON.parse(raw);
      } catch {
        d = null;
      }
    }
    const out = {};
    if (!d || typeof d !== 'object' || Array.isArray(d)) return out;
    for (const id of GAME_IDS) if (isNum(d[id]) && d[id] > 0) out[id] = Math.floor(d[id]);
    return out;
  }
  /** A finished game's score: { bests, newBest }. Only a higher score replaces the best. */
  function recordBest(bests, id, score) {
    const b = cleanBests(bests);
    const s = isNum(score) && score > 0 ? Math.floor(score) : 0;
    if (!GAME_IDS.includes(id) || s <= 0) return { bests: b, newBest: false };
    if (s <= (b[id] || 0)) return { bests: b, newBest: false };
    b[id] = s;
    return { bests: b, newBest: true };
  }

  // ---------- Snake ----------
  const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
  const OPPOSITE = { up: 'down', down: 'up', left: 'right', right: 'left' };
  function placeFood(s, rand) {
    const r = rng(rand);
    const free = [];
    const taken = new Set(s.body.map(([x, y]) => x + ',' + y));
    for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) if (!taken.has(x + ',' + y)) free.push([x, y]);
    return free.length ? free[Math.floor(r() * free.length) % free.length] : null;
  }
  /** A new game on a w×h grid: the snake (3 long) in the middle heading right. */
  function snakeNew(w, h, rand) {
    const W = Math.max(8, Math.floor(w) || 20);
    const H = Math.max(6, Math.floor(h) || 14);
    const cx = Math.floor(W / 2);
    const cy = Math.floor(H / 2);
    const s = { w: W, h: H, body: [[cx, cy], [cx - 1, cy], [cx - 2, cy]], dir: 'right', food: null, score: 0, dead: false };
    s.food = placeFood(s, rand);
    return s;
  }
  /** Can the snake turn from `cur` to `next`? (Never straight back into itself.) */
  const snakeCanTurn = (cur, next) => !!DIRS[next] && OPPOSITE[cur] !== next;
  /** One move. `turn` is the queued direction (ignored if it would reverse). */
  function snakeStep(state, turn, rand) {
    const s = { ...state, body: state.body.slice() };
    if (s.dead) return s;
    if (turn && snakeCanTurn(s.dir, turn)) s.dir = turn;
    const [dx, dy] = DIRS[s.dir];
    const head = [s.body[0][0] + dx, s.body[0][1] + dy];
    const eats = s.food && head[0] === s.food[0] && head[1] === s.food[1];
    const body = eats ? s.body : s.body.slice(0, -1); // the tail moves out of the way unless you grow
    if (head[0] < 0 || head[1] < 0 || head[0] >= s.w || head[1] >= s.h || body.some(([x, y]) => x === head[0] && y === head[1])) {
      s.dead = true;
      return s;
    }
    s.body = [head].concat(body);
    if (eats) {
      s.score += 1;
      s.food = placeFood(s, rand);
      if (!s.food) s.dead = true; // the board is full: you won, and the game ends
    }
    return s;
  }
  /** Milliseconds per move: quick from the start, quicker as you eat. */
  const snakeTickMs = (score) => Math.max(55, Math.round(115 - (isNum(score) ? score : 0) * 2.5));

  // The survival games below step their state in place (one call per frame) and return it.
  // Every random choice goes through `rand`, so a seeded source replays a run exactly.
  // Positions are in world units: the play area is 1 high (and `w` wide).
  const dist2 = (ax, ay, bx, by) => (ax - bx) * (ax - bx) + (ay - by) * (ay - by);
  const stepDt = (dt) => clamp(isNum(dt) ? dt : 0, 0, 0.05);
  const pickOf = (list, r) => list[Math.floor(r() * list.length) % list.length];

  // ---------- Block breaker ----------
  // An endless wall of bricks creeps down; every few seconds a new, tougher row arrives on top.
  // The ball speeds up and the paddle slowly shrinks. Three balls; bricks reaching the line end it.
  const BRK = { w: 1.4, cols: 10, top: 0.08, rowH: 0.05, gap: 0.008, padY: 0.92, padH: 0.024, ballR: 0.014, danger: 0.8, lives: 3, startRows: 4 };
  const breakerSpeed = (t) => Math.min(1.45, 0.72 + (isNum(t) ? t : 0) * 0.005);
  const breakerDropEvery = (t) => Math.max(4.5, 13 - (isNum(t) ? t : 0) * 0.06);
  const breakerPadW = (t) => Math.max(0.14, 0.24 - (isNum(t) ? t : 0) * 0.0006);
  /** One new row of bricks for time t: a few gaps; tougher (2–3 hits) bricks get likelier over time. */
  function breakerRow(t, rand) {
    const r = rng(rand);
    const tough = Math.min(0.7, (isNum(t) ? t : 0) / 200);
    const row = [];
    for (let c = 0; c < BRK.cols; c++) {
      if (r() < 0.1) continue;
      const hp = 1 + (r() < tough ? 1 : 0) + (r() < tough * 0.45 ? 1 : 0);
      row.push({ c, row: 0, hp, max: hp });
    }
    if (!row.length) row.push({ c: Math.floor(r() * BRK.cols) % BRK.cols, row: 0, hp: 1, max: 1 });
    return row;
  }
  /** A brick's rectangle: { x, y, w, h }. */
  function brickRect(b) {
    const cw = BRK.w / BRK.cols;
    return { x: b.c * cw + BRK.gap / 2, y: BRK.top + b.row * BRK.rowH + BRK.gap / 2, w: cw - BRK.gap, h: BRK.rowH - BRK.gap };
  }
  function breakerPush(s, rand) {
    for (const b of s.bricks) b.row += 1;
    s.bricks.push(...breakerRow(s.t, rand));
  }
  function breakerNew(rand) {
    const s = { w: BRK.w, t: 0, score: 0, lives: BRK.lives, padX: BRK.w / 2, padW: breakerPadW(0), ball: { x: BRK.w / 2, y: 0, vx: 0, vy: 0, stuck: true }, bricks: [], nextDrop: breakerDropEvery(0), rows: 0, dead: false, why: null, events: [] };
    for (let i = 0; i < BRK.startRows; i++) breakerPush(s, rand);
    return s;
  }
  /** Lowest brick's bottom edge (0 when there are none). */
  const breakerLow = (s) => s.bricks.reduce((m, b) => Math.max(m, BRK.top + (b.row + 1) * BRK.rowH), 0);
  /**
   * One frame. inp: { x: where the paddle's centre should go (mouse) or null, dir: -1 | 0 | 1 (keys),
   * launch: true to serve a ball that sits on the paddle }. s.events lists what happened this frame.
   */
  function breakerStep(s, dt, inp, rand) {
    s.events = [];
    if (s.dead) return s;
    const d = stepDt(dt);
    const i = inp || {};
    s.t += d;
    s.padW = breakerPadW(s.t);
    const half = s.padW / 2;
    if (isNum(i.x)) s.padX = i.x;
    else if (i.dir) s.padX += clamp(i.dir, -1, 1) * 1.35 * d;
    s.padX = clamp(s.padX, half, BRK.w - half);
    const b = s.ball;
    const R = BRK.ballR;
    const sp = breakerSpeed(s.t);
    if (b.stuck) {
      b.x = s.padX;
      b.y = BRK.padY - R - 0.002;
      if (i.launch) {
        const a = (rng(rand)() - 0.5) * 0.7;
        b.vx = sp * Math.sin(a);
        b.vy = -sp * Math.cos(a);
        b.stuck = false;
      }
    } else {
      const n = Math.max(1, Math.ceil((sp * d) / (R * 0.7)));
      const hstep = d / n;
      for (let k = 0; k < n && !b.stuck; k++) {
        b.x += b.vx * hstep;
        b.y += b.vy * hstep;
        if (b.x < R) (b.x = R), (b.vx = Math.abs(b.vx));
        if (b.x > BRK.w - R) (b.x = BRK.w - R), (b.vx = -Math.abs(b.vx));
        if (b.y < R) (b.y = R), (b.vy = Math.abs(b.vy));
        // the paddle: where it hits decides the angle (the edges send it out wide)
        if (b.vy > 0 && b.y + R >= BRK.padY && b.y - R <= BRK.padY + BRK.padH && Math.abs(b.x - s.padX) <= half + R) {
          const off = clamp((b.x - s.padX) / half, -1, 1);
          const a = off * 1.05;
          b.vx = sp * Math.sin(a);
          b.vy = -sp * Math.cos(a);
          b.y = BRK.padY - R;
          s.events.push({ type: 'paddle' });
        }
        // bricks: one per sub-step, bounce off the side it went in by least
        for (let j = 0; j < s.bricks.length; j++) {
          const br = s.bricks[j];
          const q = brickRect(br);
          const cx = clamp(b.x, q.x, q.x + q.w);
          const cy = clamp(b.y, q.y, q.y + q.h);
          if (dist2(b.x, b.y, cx, cy) > R * R) continue;
          const px = Math.min(b.x + R - q.x, q.x + q.w - (b.x - R));
          const py = Math.min(b.y + R - q.y, q.y + q.h - (b.y - R));
          if (px < py) {
            b.vx = b.x < q.x + q.w / 2 ? -Math.abs(b.vx) : Math.abs(b.vx);
          } else {
            b.vy = b.y < q.y + q.h / 2 ? -Math.abs(b.vy) : Math.abs(b.vy);
          }
          br.hp -= 1;
          if (br.hp <= 0) {
            s.bricks.splice(j, 1);
            const pts = 10 * br.max;
            s.score += pts;
            s.events.push({ type: 'brick', x: q.x + q.w / 2, y: q.y + q.h / 2, pts, max: br.max });
          } else s.events.push({ type: 'hit', x: q.x + q.w / 2, y: q.y + q.h / 2 });
          break;
        }
        if (b.y - R > 1) {
          s.lives -= 1;
          s.events.push({ type: 'lost' });
          b.stuck = true;
          if (s.lives <= 0) {
            s.dead = true;
            s.why = 'balls';
          }
        }
      }
      // keep the speed, and never let it go flat (it would bounce side to side for ever)
      if (!b.stuck) {
        let vy = b.vy;
        if (Math.abs(vy) < sp * 0.3) vy = (vy < 0 ? -1 : 1) * sp * 0.3;
        const vx = Math.sign(b.vx || 1) * Math.sqrt(Math.max(0, sp * sp - vy * vy));
        b.vx = vx;
        b.vy = vy;
      }
    }
    if (!s.bricks.length) {
      // cleared the wall: a bonus and a fresh one
      s.score += 100;
      s.events.push({ type: 'clear' });
      for (let k = 0; k < 3; k++) breakerPush(s, rand);
      s.nextDrop = s.t + breakerDropEvery(s.t);
    }
    if (s.t >= s.nextDrop) {
      breakerPush(s, rand);
      s.rows += 1;
      s.nextDrop = s.t + breakerDropEvery(s.t);
      s.events.push({ type: 'row' });
    }
    if (!s.dead && breakerLow(s) > BRK.danger) {
      s.dead = true;
      s.why = 'bricks';
    }
    return s;
  }

  // ---------- Blockfall (falling blocks) ----------
  // A 10×20 well, seven four-cell pieces dealt in shuffled sets of seven, rotate, hold, soft and
  // hard drop. Full lines clear; every 10 lines is a level and the pieces fall faster.
  const BF = { w: 10, h: 20, lockS: 0.5, maxResets: 12, preview: 3 };
  const PIECES = {
    I: { n: 4, cells: [[0, 1], [1, 1], [2, 1], [3, 1]] },
    O: { n: 2, cells: [[0, 0], [1, 0], [0, 1], [1, 1]] },
    T: { n: 3, cells: [[1, 0], [0, 1], [1, 1], [2, 1]] },
    S: { n: 3, cells: [[1, 0], [2, 0], [0, 1], [1, 1]] },
    Z: { n: 3, cells: [[0, 0], [1, 0], [1, 1], [2, 1]] },
    J: { n: 3, cells: [[0, 0], [0, 1], [1, 1], [2, 1]] },
    L: { n: 3, cells: [[2, 0], [0, 1], [1, 1], [2, 1]] },
  };
  const PIECE_KEYS = Object.keys(PIECES);
  const LINE_POINTS = [0, 100, 300, 500, 800];
  /** Seconds per row of fall at a level (1 = slow). */
  const bfGravity = (level) => Math.max(0.04, 0.8 * Math.pow(0.8, Math.max(1, isNum(level) ? level : 1) - 1));
  function bfBag(rand) {
    const r = rng(rand);
    const a = PIECE_KEYS.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1)) % (i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  function bfFits(s, cells, x, y) {
    for (const [cx, cy] of cells) {
      const gx = x + cx;
      const gy = y + cy;
      if (gx < 0 || gx >= BF.w || gy >= BF.h) return false;
      if (gy >= 0 && s.grid[gy][gx]) return false;
    }
    return true;
  }
  function bfSpawn(s, k, rand) {
    while (s.queue.length < BF.preview + 1) s.queue.push(...bfBag(rand));
    const key = k || s.queue.shift();
    const p = PIECES[key];
    s.cur = { k: key, cells: p.cells.map((c) => c.slice()), x: key === 'O' ? 4 : 3, y: key === 'I' ? -1 : 0 };
    s.fall = 0;
    s.lock = 0;
    s.resets = 0;
    if (!bfFits(s, s.cur.cells, s.cur.x, s.cur.y)) {
      s.dead = true;
      s.why = 'top';
    }
  }
  function bfNew(rand) {
    const s = { w: BF.w, h: BF.h, grid: Array.from({ length: BF.h }, () => Array(BF.w).fill('')), queue: [], cur: null, hold: '', held: false, score: 0, lines: 0, level: 1, fall: 0, lock: 0, resets: 0, t: 0, dead: false, why: null, cleared: 0 };
    bfSpawn(s, null, rand);
    return s;
  }
  const bfOnGround = (s) => !bfFits(s, s.cur.cells, s.cur.x, s.cur.y + 1);
  function bfTouched(s) {
    // moving or turning on the ground gives it a little more time (a few times only)
    if (bfOnGround(s) && s.resets < BF.maxResets) {
      s.lock = 0;
      s.resets += 1;
    }
  }
  /** Sideways by dx (−1 or 1). Returns whether it moved. */
  function bfMove(s, dx) {
    if (s.dead || !bfFits(s, s.cur.cells, s.cur.x + dx, s.cur.y)) return false;
    s.cur.x += dx;
    bfTouched(s);
    return true;
  }
  /** Turns the piece (dir 1 clockwise, −1 the other way), nudging it sideways or up if it must. */
  function bfRotate(s, dir) {
    if (s.dead || s.cur.k === 'O') return false;
    const n = PIECES[s.cur.k].n;
    const cells = s.cur.cells.map(([x, y]) => (dir < 0 ? [y, n - 1 - x] : [n - 1 - y, x]));
    for (const [kx, ky] of [[0, 0], [-1, 0], [1, 0], [0, -1], [-2, 0], [2, 0], [0, 1]]) {
      if (bfFits(s, cells, s.cur.x + kx, s.cur.y + ky)) {
        s.cur.cells = cells;
        s.cur.x += kx;
        s.cur.y += ky;
        bfTouched(s);
        return true;
      }
    }
    return false;
  }
  function bfLock(s, rand) {
    for (const [cx, cy] of s.cur.cells) {
      const gy = s.cur.y + cy;
      if (gy < 0) {
        s.dead = true;
        s.why = 'top';
        return s;
      }
      s.grid[gy][s.cur.x + cx] = s.cur.k;
    }
    const keep = s.grid.filter((row) => row.some((v) => !v));
    const n = BF.h - keep.length;
    while (keep.length < BF.h) keep.unshift(Array(BF.w).fill(''));
    s.grid = keep;
    s.cleared = n;
    if (n) {
      s.score += LINE_POINTS[n] * s.level;
      s.lines += n;
      s.level = 1 + Math.floor(s.lines / 10);
    }
    s.held = false;
    bfSpawn(s, null, rand);
    return s;
  }
  /** One row down by hand (+1 point). Returns whether it moved. */
  function bfSoft(s) {
    if (s.dead || bfOnGround(s)) return false;
    s.cur.y += 1;
    s.fall = 0;
    s.score += 1;
    return true;
  }
  /** Straight down and locked (+2 points a row). */
  function bfHard(s, rand) {
    if (s.dead) return s;
    let rows = 0;
    while (!bfOnGround(s)) {
      s.cur.y += 1;
      rows += 1;
    }
    s.score += rows * 2;
    return bfLock(s, rand);
  }
  /** Swaps the piece with the held one (once per piece). */
  function bfHold(s, rand) {
    if (s.dead || s.held) return false;
    const k = s.cur.k;
    if (s.hold) bfSpawn(s, s.hold, rand);
    else bfSpawn(s, null, rand);
    s.hold = k;
    s.held = true;
    return true;
  }
  /** Where the piece would land (its y). */
  function bfGhostY(s) {
    let y = s.cur.y;
    while (bfFits(s, s.cur.cells, s.cur.x, y + 1)) y += 1;
    return y;
  }
  /** Time passes: gravity pulls the piece down; resting on the ground for lockS locks it. */
  function bfTick(s, dt, rand) {
    s.cleared = 0;
    if (s.dead) return s;
    const d = stepDt(dt);
    s.t += d;
    s.fall += d;
    const g = bfGravity(s.level);
    while (s.fall >= g) {
      s.fall -= g;
      if (bfOnGround(s)) break;
      s.cur.y += 1;
    }
    if (bfOnGround(s)) {
      s.lock += d;
      if (s.lock >= BF.lockS) bfLock(s, rand);
    } else s.lock = 0;
    return s;
  }

  // ---------- Bullet dodge ----------
  // Survive the patterns: aimed shots, then rings, sweeping walls with a gap, and spirals.
  const DODGE = { pr: 0.015, br: 0.012, keySpeed: 0.85, mouseSpeed: 1.4 };
  const dodgeEvery = (t) => Math.max(0.45, 1.45 - (isNum(t) ? t : 0) * 0.012);
  const dodgeSpeed = (t) => 0.32 + Math.min(0.4, (isNum(t) ? t : 0) * 0.004);
  const dodgePatterns = (t) => ['aim'].concat(t >= 8 ? ['ring'] : [], t >= 20 ? ['sweep'] : [], t >= 40 ? ['spiral'] : []);
  function dodgeNew(aspect) {
    const w = clamp(isNum(aspect) ? aspect : 1.7, 1.2, 2.8);
    return { w, t: 0, p: { x: w / 2, y: 0.55 }, b: [], em: [], next: 1.0, dead: false, why: null, events: [] };
  }
  function edgePoint(s, r) {
    const side = Math.floor(r() * 4) % 4;
    const u = 0.1 + r() * 0.8;
    return side === 0 ? { x: u * s.w, y: -0.02 } : side === 1 ? { x: s.w + 0.02, y: u } : side === 2 ? { x: u * s.w, y: 1.02 } : { x: -0.02, y: u };
  }
  function dodgeSpawn(s, kind, r) {
    const sp = dodgeSpeed(s.t);
    if (kind === 'aim') {
      const e = edgePoint(s, r);
      const a = Math.atan2(s.p.y - e.y, s.p.x - e.x);
      const spread = s.t >= 20 ? [-0.2, 0, 0.2] : [0];
      for (const o of spread) s.b.push({ x: e.x, y: e.y, vx: Math.cos(a + o) * sp * 1.15, vy: Math.sin(a + o) * sp * 1.15 });
    } else if (kind === 'ring') {
      const e = edgePoint(s, r);
      const n = 12 + Math.min(10, Math.floor(s.t / 12));
      const off = r() * Math.PI * 2;
      for (let k = 0; k < n; k++) {
        const a = off + (k / n) * Math.PI * 2;
        s.b.push({ x: e.x, y: e.y, vx: Math.cos(a) * sp * 0.8, vy: Math.sin(a) * sp * 0.8 });
      }
    } else if (kind === 'sweep') {
      const vertical = r() < 0.5; // a wall moving left/right (vertical line) or up/down
      const len = vertical ? 1 : s.w;
      const gap = Math.max(0.16, 0.26 - s.t * 0.0008);
      const g0 = 0.08 + r() * (len - gap - 0.16);
      const fwd = r() < 0.5;
      for (let u = 0.02; u < len; u += 0.055) {
        if (u > g0 && u < g0 + gap) continue;
        if (vertical) s.b.push({ x: fwd ? -0.02 : s.w + 0.02, y: u, vx: (fwd ? 1 : -1) * sp * 0.75, vy: 0 });
        else s.b.push({ x: u, y: fwd ? -0.02 : 1.02, vx: 0, vy: (fwd ? 1 : -1) * sp * 0.75 });
      }
    } else if (kind === 'spiral') {
      const e = edgePoint(s, r);
      s.em.push({ x: clamp(e.x, 0.05, s.w - 0.05), y: clamp(e.y, 0.05, 0.95), a: r() * Math.PI * 2, spin: r() < 0.5 ? 4.2 : -4.2, left: 1.8, acc: 0 });
    }
    s.events.push({ type: kind });
  }
  /**
   * One frame. inp: { to: { x, y } to steer toward (mouse) or null, dx, dy: −1..1 (keys) }.
   */
  function dodgeStep(s, dt, inp, rand) {
    s.events = [];
    if (s.dead) return s;
    const r = rng(rand);
    const d = stepDt(dt);
    const i = inp || {};
    s.t += d;
    if (i.to && isNum(i.to.x) && isNum(i.to.y)) {
      const dx = i.to.x - s.p.x;
      const dy = i.to.y - s.p.y;
      const L = Math.hypot(dx, dy);
      const m = Math.min(L, DODGE.mouseSpeed * d);
      if (L > 1e-6) {
        s.p.x += (dx / L) * m;
        s.p.y += (dy / L) * m;
      }
    } else {
      let dx = clamp(i.dx || 0, -1, 1);
      let dy = clamp(i.dy || 0, -1, 1);
      const L = Math.hypot(dx, dy);
      if (L > 1) (dx /= L), (dy /= L);
      s.p.x += dx * DODGE.keySpeed * d;
      s.p.y += dy * DODGE.keySpeed * d;
    }
    s.p.x = clamp(s.p.x, DODGE.pr, s.w - DODGE.pr);
    s.p.y = clamp(s.p.y, DODGE.pr, 1 - DODGE.pr);
    if (s.t >= s.next) {
      dodgeSpawn(s, pickOf(dodgePatterns(s.t), r), r);
      s.next = s.t + dodgeEvery(s.t);
    }
    const sp = dodgeSpeed(s.t);
    for (const e of s.em) {
      e.left -= d;
      e.acc += d;
      e.a += e.spin * d * 0.35;
      while (e.acc >= 0.09) {
        e.acc -= 0.09;
        for (const o of [0, Math.PI]) s.b.push({ x: e.x, y: e.y, vx: Math.cos(e.a + o) * sp * 0.7, vy: Math.sin(e.a + o) * sp * 0.7 });
      }
    }
    s.em = s.em.filter((e) => e.left > 0);
    const hit = (DODGE.pr + DODGE.br * 0.85) ** 2;
    for (const b of s.b) {
      b.x += b.vx * d;
      b.y += b.vy * d;
      if (dist2(b.x, b.y, s.p.x, s.p.y) < hit) {
        s.dead = true;
        s.why = 'hit';
      }
    }
    s.b = s.b.filter((b) => b.x > -0.12 && b.x < s.w + 0.12 && b.y > -0.12 && b.y < 1.12);
    return s;
  }

  // ---------- Drifter (rocks in space) ----------
  // Rotate, thrust and shoot. Big rocks split in two, then two again. Every cleared wave
  // brings a bigger, faster one. The screen wraps around.
  const DRIFT = { shipR: 0.022, rocks: { 3: 0.085, 2: 0.05, 1: 0.028 }, pts: { 3: 20, 2: 50, 1: 100 }, turn: 3.8, thrust: 0.95, maxV: 0.7, shotV: 1.25, shotLife: 0.75, cool: 0.2, maxShots: 6 };
  const wrap = (v, max) => (v < 0 ? v + max : v >= max ? v - max : v);
  function driftWave(s, rand) {
    const r = rng(rand);
    s.wave += 1;
    const n = Math.min(9, 2 + s.wave);
    const sp = Math.min(0.3, 0.08 + s.wave * 0.015);
    for (let k = 0; k < n; k++) {
      let x;
      let y;
      let tries = 0;
      do {
        x = r() * s.w;
        y = r() * 1;
        tries++;
      } while (dist2(x, y, s.ship.x, s.ship.y) < 0.4 * 0.4 && tries < 30);
      const a = r() * Math.PI * 2;
      const v = sp + r() * 0.06;
      s.rocks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, size: 3, rot: r() * 6.28, spin: (r() - 0.5) * 2, seed: Math.floor(r() * 1e6) });
    }
    s.events.push({ type: 'wave', n: s.wave });
  }
  function driftNew(aspect, rand) {
    const w = clamp(isNum(aspect) ? aspect : 1.7, 1.2, 2.8);
    const s = { w, t: 0, ship: { x: w / 2, y: 0.5, a: 0, vx: 0, vy: 0 }, rocks: [], shots: [], cool: 0, wave: 0, score: 0, inv: 1.5, dead: false, why: null, events: [] };
    driftWave(s, rand);
    s.events = [];
    return s;
  }
  /** One frame. inp: { turn: −1 | 0 | 1, thrust: bool, fire: bool }. */
  function driftStep(s, dt, inp, rand) {
    s.events = [];
    if (s.dead) return s;
    const r = rng(rand);
    const d = stepDt(dt);
    const i = inp || {};
    const sh = s.ship;
    s.t += d;
    s.inv = Math.max(0, s.inv - d);
    sh.a += clamp(i.turn || 0, -1, 1) * DRIFT.turn * d;
    if (i.thrust) {
      sh.vx += Math.sin(sh.a) * DRIFT.thrust * d;
      sh.vy -= Math.cos(sh.a) * DRIFT.thrust * d;
    }
    const drag = Math.max(0, 1 - 0.55 * d);
    sh.vx *= drag;
    sh.vy *= drag;
    const v = Math.hypot(sh.vx, sh.vy);
    if (v > DRIFT.maxV) (sh.vx *= DRIFT.maxV / v), (sh.vy *= DRIFT.maxV / v);
    sh.x = wrap(sh.x + sh.vx * d, s.w);
    sh.y = wrap(sh.y + sh.vy * d, 1);
    s.cool = Math.max(0, s.cool - d);
    if (i.fire && s.cool <= 0 && s.shots.length < DRIFT.maxShots) {
      s.cool = DRIFT.cool;
      s.shots.push({ x: sh.x + Math.sin(sh.a) * DRIFT.shipR, y: sh.y - Math.cos(sh.a) * DRIFT.shipR, vx: Math.sin(sh.a) * DRIFT.shotV + sh.vx * 0.5, vy: -Math.cos(sh.a) * DRIFT.shotV + sh.vy * 0.5, life: DRIFT.shotLife });
      s.events.push({ type: 'shot' });
    }
    for (const k of s.rocks) {
      k.x = wrap(k.x + k.vx * d, s.w);
      k.y = wrap(k.y + k.vy * d, 1);
      k.rot += k.spin * d;
    }
    for (const p of s.shots) {
      p.x = wrap(p.x + p.vx * d, s.w);
      p.y = wrap(p.y + p.vy * d, 1);
      p.life -= d;
    }
    const born = [];
    for (const p of s.shots) {
      if (p.life <= 0) continue;
      for (const k of s.rocks) {
        if (k.gone) continue;
        const R = DRIFT.rocks[k.size];
        if (dist2(p.x, p.y, k.x, k.y) > R * R) continue;
        k.gone = true;
        p.life = 0;
        s.score += DRIFT.pts[k.size];
        s.events.push({ type: 'rock', size: k.size, x: k.x, y: k.y, pts: DRIFT.pts[k.size] });
        if (k.size > 1) {
          const sp = Math.hypot(k.vx, k.vy) * 1.35 + 0.03;
          const a = Math.atan2(k.vy, k.vx);
          for (const o of [-0.6, 0.6]) {
            const aa = a + o + (r() - 0.5) * 0.3;
            born.push({ x: k.x, y: k.y, vx: Math.cos(aa) * sp, vy: Math.sin(aa) * sp, size: k.size - 1, rot: r() * 6.28, spin: (r() - 0.5) * 3, seed: Math.floor(r() * 1e6) });
          }
        }
        break;
      }
    }
    s.rocks = s.rocks.filter((k) => !k.gone).concat(born);
    s.shots = s.shots.filter((p) => p.life > 0);
    if (s.inv <= 0) {
      for (const k of s.rocks) {
        const R = DRIFT.rocks[k.size] * 0.9 + DRIFT.shipR * 0.7;
        if (dist2(sh.x, sh.y, k.x, k.y) < R * R) {
          s.dead = true;
          s.why = 'hit';
          break;
        }
      }
    }
    if (!s.dead && !s.rocks.length) {
      driftWave(s, r);
      s.inv = Math.max(s.inv, 0.8);
    }
    return s;
  }

  // ---------- Runner ----------
  // Jump the blocks, duck under the bars. The track speeds up the whole way.
  const RUN = { ground: 0.82, x: 0.22, pw: 0.05, ph: 0.13, duckH: 0.065, jumpV: 1.5, g: 4.4, barLow: 0.085, barHigh: 0.45 };
  const runSpeed = (t) => Math.min(1.9, 0.62 + (isNum(t) ? t : 0) * 0.011);
  function runnerNew(aspect) {
    const w = clamp(isNum(aspect) ? aspect : 1.7, 1.2, 2.8);
    return { w, t: 0, dist: 0, y: RUN.ground, vy: 0, duck: false, ground: true, obs: [], nextAt: w * 0.9, dead: false, why: null, events: [] };
  }
  function runnerSpawn(s, r) {
    const bar = s.t > 6 && r() < 0.3;
    const x = s.w + 0.05;
    if (bar) s.obs.push({ x, kind: 'bar', w: 0.05 + r() * 0.05, top: RUN.ground - RUN.barHigh, bot: RUN.ground - RUN.barLow });
    else {
      const hgt = 0.055 + r() * 0.065;
      s.obs.push({ x, kind: 'block', w: 0.035 + r() * 0.055, top: RUN.ground - hgt, bot: RUN.ground });
      // later on, sometimes a second block right behind it (one longer jump clears both)
      if (s.t > 25 && r() < 0.25) s.obs.push({ x: x + 0.13, kind: 'block', w: 0.04, top: RUN.ground - 0.06, bot: RUN.ground });
    }
  }
  /** The runner's box: { x, y, w, h } (y is the top). */
  function runnerBox(s) {
    const hgt = s.duck && s.ground ? RUN.duckH : RUN.ph;
    return { x: RUN.x - RUN.pw / 2, y: s.y - hgt, w: RUN.pw, h: hgt };
  }
  /** One frame. inp: { jump: bool (pressed or held), duck: bool (held) }. */
  function runnerStep(s, dt, inp, rand) {
    s.events = [];
    if (s.dead) return s;
    const r = rng(rand);
    const d = stepDt(dt);
    const i = inp || {};
    s.t += d;
    const sp = runSpeed(s.t);
    s.dist += sp * d;
    s.duck = !!i.duck;
    if (i.jump && s.ground) {
      s.vy = -RUN.jumpV;
      s.ground = false;
      s.events.push({ type: 'jump' });
    }
    if (!s.ground) {
      s.vy += RUN.g * (i.duck ? 2.6 : 1) * d; // holding duck in the air drops you faster
      s.y += s.vy * d;
      if (s.y >= RUN.ground) {
        s.y = RUN.ground;
        s.vy = 0;
        s.ground = true;
      }
    }
    for (const o of s.obs) o.x -= sp * d;
    s.obs = s.obs.filter((o) => o.x + o.w > -0.05);
    s.nextAt -= sp * d;
    if (s.nextAt <= 0) {
      runnerSpawn(s, r);
      // the space to the next one: never less than a jump needs, shrinking variety over time
      s.nextAt = sp * (0.95 + r() * Math.max(0.35, 1.1 - s.t * 0.006)) + 0.12;
    }
    const p = runnerBox(s);
    for (const o of s.obs) {
      if (p.x < o.x + o.w && p.x + p.w > o.x && p.y < o.bot && p.y + p.h > o.top) {
        s.dead = true;
        s.why = o.kind === 'bar' ? 'bar' : 'block';
        break;
      }
    }
    return s;
  }

  // ---------- Lanes ----------
  // Four lanes, traffic coming at you, faster and denser. A lane is always left open.
  const LANES = { n: 4, w: 1, carW: 0.15, carH: 0.14, py: 0.8, ph: 0.13, pw: 0.14, slide: 14 };
  const lanesSpeed = (t) => Math.min(2.2, 0.55 + (isNum(t) ? t : 0) * 0.012);
  const lanesEvery = (t) => Math.max(0.4, 0.95 - (isNum(t) ? t : 0) * 0.006);
  const laneX = (k) => (k + 0.5) * (LANES.w / LANES.n);
  function lanesNew() {
    return { w: LANES.w, t: 0, dist: 0, lane: 1, px: 1, cars: [], next: 0.6, open: 1, dead: false, why: null, events: [] };
  }
  /** One frame. inp: { move: −1 | 0 | 1 (a lane change this frame), lane: a lane to steer to (mouse) or null }. */
  function lanesStep(s, dt, inp, rand) {
    s.events = [];
    if (s.dead) return s;
    const r = rng(rand);
    const d = stepDt(dt);
    const i = inp || {};
    s.t += d;
    if (isNum(i.lane)) s.lane = clamp(Math.round(i.lane), 0, LANES.n - 1);
    else if (i.move) s.lane = clamp(s.lane + Math.sign(i.move), 0, LANES.n - 1);
    const diff = s.lane - s.px;
    s.px += Math.sign(diff) * Math.min(Math.abs(diff), LANES.slide * d);
    const sp = lanesSpeed(s.t);
    s.dist += sp * d;
    for (const c of s.cars) c.y += sp * c.mul * d;
    s.cars = s.cars.filter((c) => c.y < 1.1);
    if (s.t >= s.next) {
      const many = Math.min(LANES.n - 1, 1 + (s.t > 12 ? 1 : 0) + (s.t > 45 ? 1 : 0));
      // keep one lane open, and keep it within reach of the last open lane
      const open = clamp(s.open + Math.round((r() - 0.5) * 2.4), 0, LANES.n - 1);
      const free = [];
      for (let k = 0; k < LANES.n; k++) if (k !== open) free.push(k);
      for (let k = free.length - 1; k > 0; k--) {
        const j = Math.floor(r() * (k + 1)) % (k + 1);
        [free[k], free[j]] = [free[j], free[k]];
      }
      for (const k of free.slice(0, many)) s.cars.push({ lane: k, y: -LANES.carH - 0.02, mul: 1, hue: Math.floor(r() * 4) % 4 });
      s.open = open;
      s.next = s.t + lanesEvery(s.t);
    }
    const x = laneX(s.px);
    for (const c of s.cars) {
      const inX = Math.abs(laneX(c.lane) - x) < (LANES.carW + LANES.pw) / 2 - 0.02;
      const inY = c.y < LANES.py + LANES.ph && c.y + LANES.carH > LANES.py;
      if (inX && inY) {
        s.dead = true;
        s.why = 'crash';
        break;
      }
    }
    return s;
  }

  // ---------- Orbit ----------
  // You circle a core on one of two rings. Swap rings to slip past debris; later, comets cross
  // both rings. Everything speeds up.
  const ORB = { rings: [0.18, 0.33], pr: 0.018, mr: 0.022, cr: 0.016, warn: 0.7, swapS: 0.14 };
  const orbitSpin = (t) => 1.5 + Math.min(1.3, (isNum(t) ? t : 0) * 0.012);
  const orbitEvery = (t) => Math.max(0.45, 1.4 - (isNum(t) ? t : 0) * 0.011);
  function orbitNew() {
    return { t: 0, a: -Math.PI / 2, ring: 1, rr: ORB.rings[1], dir: 1, mines: [], comets: [], next: 1.2, dead: false, why: null, events: [] };
  }
  /** Where something on ring radius rr at angle a is (the core is at 0,0). */
  const orbitPos = (a, rr) => ({ x: Math.cos(a) * rr, y: Math.sin(a) * rr });
  const angDiff = (a, b) => {
    let x = (a - b) % (Math.PI * 2);
    if (x > Math.PI) x -= Math.PI * 2;
    if (x < -Math.PI) x += Math.PI * 2;
    return x;
  };
  /** One frame. inp: { swap: bool (pressed this frame: change ring), flip: bool (pressed: reverse) }. */
  function orbitStep(s, dt, inp, rand) {
    s.events = [];
    if (s.dead) return s;
    const r = rng(rand);
    const d = stepDt(dt);
    const i = inp || {};
    s.t += d;
    if (i.swap) s.ring = 1 - s.ring;
    if (i.flip) s.dir = -s.dir;
    const target = ORB.rings[s.ring];
    const gap = ORB.rings[1] - ORB.rings[0];
    const diff = target - s.rr;
    s.rr += Math.sign(diff) * Math.min(Math.abs(diff), (gap / ORB.swapS) * d);
    const w = orbitSpin(s.t);
    s.a += s.dir * w * d;
    if (s.t >= s.next) {
      const comet = s.t > 20 && r() < 0.3;
      if (comet) {
        // from outside, straight across, not aimed right at you
        const a = r() * Math.PI * 2;
        const R = 0.62;
        const aim = a + Math.PI + (r() - 0.5) * 0.8;
        const v = 0.45 + Math.min(0.35, s.t * 0.003);
        s.comets.push({ x: Math.cos(a) * R, y: Math.sin(a) * R, vx: Math.cos(aim) * v, vy: Math.sin(aim) * v, warn: ORB.warn });
      } else {
        const ring = Math.floor(r() * 2) % 2;
        let a;
        let tries = 0;
        do {
          a = r() * Math.PI * 2;
          tries++;
        } while (ring === s.ring && Math.abs(angDiff(a, s.a)) < 0.9 && tries < 20);
        const spin = (r() < 0.5 ? -1 : 1) * (0.4 + r() * 0.6) * Math.min(1.6, 0.6 + s.t * 0.01);
        s.mines.push({ ring, a, spin, warn: ORB.warn, life: 6 + r() * 4 });
      }
      s.next = s.t + orbitEvery(s.t);
    }
    for (const m of s.mines) {
      m.warn = Math.max(0, m.warn - d);
      m.a += m.spin * d;
      m.life -= d;
    }
    s.mines = s.mines.filter((m) => m.life > 0);
    for (const c of s.comets) {
      c.warn = Math.max(0, c.warn - d);
      if (c.warn <= 0) {
        c.x += c.vx * d;
        c.y += c.vy * d;
      }
    }
    s.comets = s.comets.filter((c) => c.warn > 0 || Math.hypot(c.x, c.y) < 0.75);
    const p = orbitPos(s.a, s.rr);
    for (const m of s.mines) {
      if (m.warn > 0) continue;
      const q = orbitPos(m.a, ORB.rings[m.ring]);
      if (dist2(p.x, p.y, q.x, q.y) < (ORB.pr + ORB.mr) ** 2 * 0.8) s.dead = true;
    }
    for (const c of s.comets) if (c.warn <= 0 && dist2(p.x, p.y, c.x, c.y) < (ORB.pr + ORB.cr) ** 2 * 0.8) s.dead = true;
    if (s.dead) s.why = 'hit';
    return s;
  }

  return {
    GAME_IDS,
    TIMED,
    cleanBests,
    recordBest,
    DIRS,
    snakeNew,
    snakeStep,
    snakeCanTurn,
    snakeTickMs,
    BRK,
    breakerNew,
    breakerStep,
    breakerRow,
    breakerSpeed,
    breakerDropEvery,
    breakerPadW,
    brickRect,
    BF,
    PIECES,
    LINE_POINTS,
    bfNew,
    bfMove,
    bfRotate,
    bfSoft,
    bfHard,
    bfHold,
    bfTick,
    bfGhostY,
    bfGravity,
    bfFits,
    DODGE,
    dodgeNew,
    dodgeStep,
    dodgeEvery,
    dodgeSpeed,
    dodgePatterns,
    DRIFT,
    driftNew,
    driftStep,
    RUN,
    runSpeed,
    runnerNew,
    runnerStep,
    runnerBox,
    LANES,
    laneX,
    lanesNew,
    lanesStep,
    lanesSpeed,
    lanesEvery,
    ORB,
    orbitNew,
    orbitStep,
    orbitPos,
    orbitSpin,
  };
});
