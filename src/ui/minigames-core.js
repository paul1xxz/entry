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

  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const rng = (rand) => (typeof rand === 'function' ? rand : Math.random);

  // ---------- best scores (kept in localStorage by the UI) ----------
  const GAME_IDS = ['flight', 'tower', 'snake', 'breaker', 'blockfall']; // the first two: mobile-core.js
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

  // ---------- your last rounds, newest last ----------
  const ROUNDS = 6;
  function cleanRounds(raw) {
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
    for (const id of GAME_IDS) {
      const list = Array.isArray(d[id]) ? d[id].filter((n) => isNum(n) && n >= 0).map(Math.floor).slice(-ROUNDS) : [];
      if (list.length) out[id] = list;
    }
    return out;
  }
  function addRound(raw, id, score) {
    const all = cleanRounds(raw);
    if (GAME_IDS.includes(id) && isNum(score) && score >= 0) all[id] = (all[id] || []).concat(Math.floor(score)).slice(-ROUNDS);
    return all;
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
  const snakeTickMs = (score) => Math.max(52, Math.round(98 - (isNum(score) ? score : 0) * 1.8));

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
    else if (i.dir) s.padX += clamp(i.dir, -1, 1) * 1.9 * d;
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
    s.locked = s.cur.cells.map(([cx, cy]) => ({ x: s.cur.x + cx, y: s.cur.y + cy, k: s.cur.k })); // for the drawing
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
    s.wiped = s.grid.map((row, y) => ({ y, row })).filter((r) => r.row.every((v) => v)); // the full rows, as they were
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

  return {
    GAME_IDS,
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
    ROUNDS,
    cleanRounds,
    addRound,
  };
});
