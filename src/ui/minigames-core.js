(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.ScoutMiniCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // The rules of the single-player games on Live match (src/ui/minigames.js draws them).
  // Pure functions only: no DOM, no timers. Checked by test/minigames.test.js.
  //
  //   snake    Snake: eat, grow, don't hit the walls or yourself. Faster as you grow.
  //   anagram  Anagram rush: unscramble gaming words against the clock; each one adds time.
  //   toss     Paper toss: flick a paper ball into the bin, with wind. Streak = score.
  //   merge    Merge: slide tiles, equal tiles merge (2048-style).
  //   flap     Flap: tap to fly through gaps in neon gates.
  //   stack    Stack: drop sliding blocks on the tower; the overhang is cut off.
  //   echo     Echo: repeat a growing sequence of four pads.

  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const rng = (rand) => (typeof rand === 'function' ? rand : Math.random);

  // ---------- best scores (kept in localStorage by the UI) ----------
  const GAME_IDS = ['snake', 'anagram', 'toss', 'merge', 'flap', 'stack', 'echo'];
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

  // ---------- Anagram rush ----------
  // Plain gaming words (no names or trademarks). 4–7 letters.
  const WORDS = ['AIM', 'PEEK', 'RUSH', 'FLANK', 'CLUTCH', 'PLANT', 'DEFUSE', 'ROTATE', 'SNIPER', 'RIFLE', 'SHIELD', 'SPRAY', 'RELOAD', 'ARMOR', 'RANKED', 'QUEUE', 'ROUND', 'HEADSHOT', 'SMOKE', 'FLASH', 'TRADE', 'ENTRY', 'LURK', 'ULTIMATE', 'ECONOMY', 'PISTOL', 'SCOPE', 'RECOIL', 'TACTIC', 'VICTORY', 'DEFEAT', 'OVERTIME', 'SPAWN', 'CROUCH', 'STRAFE', 'PRACTICE', 'TARGET', 'TEAMMATE', 'CALLOUT', 'MINIMAP', 'BUDGET', 'HOLD', 'RETAKE', 'ATTACK', 'DEFEND', 'SITE', 'BOMB', 'WALL', 'CORNER', 'ANGLE', 'TIMER', 'POINT', 'SCORE', 'LEGEND', 'GLORY', 'CROWN', 'ROOKIE', 'MASTER', 'PLAYER', 'SQUAD', 'PARTY', 'BLADE', 'ORBIT', 'NEON', 'PIXEL', 'COMBO', 'STREAK', 'BONUS'];
  const sorted = (w) => String(w).toUpperCase().split('').sort().join('');
  /** The letters of `word` shuffled, never left in the original order (if it can be helped). */
  function scramble(word, rand) {
    const r = rng(rand);
    const w = String(word).toUpperCase();
    if (new Set(w).size < 2) return w;
    for (let tries = 0; tries < 20; tries++) {
      const a = w.split('');
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(r() * (i + 1)) % (i + 1);
        [a[i], a[j]] = [a[j], a[i]];
      }
      const out = a.join('');
      if (out !== w) return out;
    }
    return w.slice(1) + w[0];
  }
  /** Is `guess` right for `word`? The word itself, or another word from the list with the same letters. */
  function anagramOk(guess, word) {
    const g = String(guess || '').trim().toUpperCase();
    const w = String(word).toUpperCase();
    if (!g) return false;
    if (g === w) return true;
    return sorted(g) === sorted(w) && WORDS.includes(g);
  }
  const ANAGRAM_START_MS = 45000;
  /** Points and time for a solved word: longer words are worth more and add more time. */
  const anagramReward = (word) => {
    const n = String(word).length;
    return { points: n * 10, addMs: 2000 + Math.max(0, n - 4) * 700 };
  };
  /** The next word: a random one not among the last few (`recent`). Words get longer as you go. */
  function anagramNext(solved, recent, rand) {
    const r = rng(rand);
    const k = isNum(solved) ? solved : 0;
    const maxLen = k < 3 ? 5 : k < 7 ? 6 : k < 12 ? 7 : 8;
    const minLen = k < 5 ? 3 : 4;
    const pool = WORDS.filter((w) => w.length >= minLen && w.length <= maxLen && !(recent || []).includes(w));
    const list = pool.length ? pool : WORDS;
    return list[Math.floor(r() * list.length) % list.length];
  }

  // ---------- Paper toss ----------
  // Units: the room is 1 wide; the ball starts at (0.5, 0) near you and flies away (z up to 1).
  // A flick gives vx (sideways) and power; wind pushes sideways while it flies.
  const TOSS = { binX: 0.5, binZ: 1, binHalf: 0.07, flight: 1.0 };
  /** Wind for the n-th throw (0-based): calm at first, then stronger; -1..1 in units of the room per second. */
  function tossWind(n, rand) {
    const r = rng(rand);
    const k = isNum(n) ? n : 0;
    if (k < 2) return 0;
    const max = Math.min(0.9, 0.15 + k * 0.06);
    return Math.round((r() * 2 - 1) * max * 100) / 100;
  }
  /**
   * Where a throw lands at the bin's distance. aimX: sideways velocity from the flick (-1..1),
   * power: 0..1.3 (1 reaches the bin exactly). Returns { x, z, made, short, long }.
   */
  function tossLand(aimX, power, wind) {
    const p = clamp(isNum(power) ? power : 0, 0, 1.3);
    const t = TOSS.flight;
    const x = TOSS.binX + (isNum(aimX) ? aimX : 0) * 0.5 * t + 0.5 * (isNum(wind) ? wind : 0) * 0.35 * t * t;
    const z = p;
    const inX = Math.abs(x - TOSS.binX) <= TOSS.binHalf;
    const inZ = z >= 0.9 && z <= 1.1;
    return { x, z, made: inX && inZ, short: z < 0.9, long: z > 1.1 };
  }
  /** The ball's position along a throw at u (0..1 of the flight): { x, z, y } with y the arc height. */
  function tossPath(aimX, power, wind, u) {
    const k = clamp(isNum(u) ? u : 0, 0, 1);
    const end = tossLand(aimX, power, wind);
    const t = TOSS.flight * k;
    const x = TOSS.binX + (isNum(aimX) ? aimX : 0) * 0.5 * t + 0.5 * (isNum(wind) ? wind : 0) * 0.35 * t * t;
    return { x, z: end.z * k, y: Math.sin(Math.PI * k) * 0.45 };
  }

  // ---------- Merge (2048-style) ----------
  const N4 = 4;
  const emptyBoard = () => Array.from({ length: N4 }, () => Array(N4).fill(0));
  /** Adds a 2 (90%) or a 4 on a random empty cell. Returns a new board. */
  function addTile(board, rand) {
    const r = rng(rand);
    const b = board.map((row) => row.slice());
    const free = [];
    b.forEach((row, y) => row.forEach((v, x) => !v && free.push([x, y])));
    if (!free.length) return b;
    const [x, y] = free[Math.floor(r() * free.length) % free.length];
    b[y][x] = r() < 0.9 ? 2 : 4;
    return b;
  }
  function mergeNew(rand) {
    return addTile(addTile(emptyBoard(), rand), rand);
  }
  /** One row slid left: { row, gained }. Each tile merges at most once per move. */
  function slideRow(row) {
    const vals = row.filter((v) => v);
    const out = [];
    let gained = 0;
    for (let i = 0; i < vals.length; i++) {
      if (vals[i] === vals[i + 1]) {
        out.push(vals[i] * 2);
        gained += vals[i] * 2;
        i++;
      } else out.push(vals[i]);
    }
    while (out.length < row.length) out.push(0);
    return { row: out, gained };
  }
  /** Slide the board ('left' | 'right' | 'up' | 'down'): { board, moved, gained }. */
  function slide(board, dir) {
    const n = board.length;
    const get = (i, j) => (dir === 'left' ? board[i][j] : dir === 'right' ? board[i][n - 1 - j] : dir === 'up' ? board[j][i] : board[n - 1 - j][i]);
    const out = emptyBoard();
    let gained = 0;
    for (let i = 0; i < n; i++) {
      const line = [];
      for (let j = 0; j < n; j++) line.push(get(i, j));
      const r = slideRow(line);
      gained += r.gained;
      for (let j = 0; j < n; j++) {
        if (dir === 'left') out[i][j] = r.row[j];
        else if (dir === 'right') out[i][n - 1 - j] = r.row[j];
        else if (dir === 'up') out[j][i] = r.row[j];
        else out[n - 1 - j][i] = r.row[j];
      }
    }
    const moved = out.some((row, y) => row.some((v, x) => v !== board[y][x]));
    return { board: out, moved, gained };
  }
  const canMove = (board) => ['left', 'right', 'up', 'down'].some((d) => slide(board, d).moved);

  // ---------- Flap ----------
  const FLAP = { gravity: 1.9, kick: -0.62, speed: 0.36, gap: 0.3, every: 1.25, r: 0.028, x: 0.25 };
  /** A new run: the flyer at mid height, no gates yet. Units: the screen is 1 high and `aspect` wide. */
  const flapNew = (aspect) => ({ y: 0.5, vy: 0, t: 0, gates: [], next: 0.9, score: 0, dead: false, aspect: isNum(aspect) && aspect > 0.5 ? aspect : 1.6 });
  /** Advances by dt seconds; `flap` true gives an upward kick. Gates pass from right to left. */
  function flapStep(state, dt, flap, rand) {
    const r = rng(rand);
    const s = { ...state, gates: state.gates.map((g) => ({ ...g })) };
    if (s.dead) return s;
    const d = clamp(isNum(dt) ? dt : 0, 0, 0.05);
    if (flap) s.vy = FLAP.kick;
    s.vy += FLAP.gravity * d;
    s.y += s.vy * d;
    s.t += d;
    const speed = FLAP.speed * (1 + Math.min(0.6, s.score * 0.02));
    for (const g of s.gates) g.x -= speed * d;
    if (s.t >= s.next) {
      const gap = Math.max(0.22, FLAP.gap - s.score * 0.003);
      s.gates.push({ x: s.aspect + 0.05, mid: 0.25 + r() * 0.5, gap, passed: false });
      s.next = s.t + FLAP.every;
    }
    const fx = FLAP.x * s.aspect;
    for (const g of s.gates) {
      if (!g.passed && g.x + 0.04 < fx) {
        g.passed = true;
        s.score += 1;
      }
      const inX = Math.abs(g.x - fx) < 0.04 + FLAP.r;
      if (inX && (s.y - FLAP.r < g.mid - g.gap / 2 || s.y + FLAP.r > g.mid + g.gap / 2)) s.dead = true;
    }
    s.gates = s.gates.filter((g) => g.x > -0.1);
    if (s.y + FLAP.r >= 1 || s.y - FLAP.r <= 0) s.dead = true;
    return s;
  }

  // ---------- Stack ----------
  /** A new tower: a base block in the middle (x, w in units of the play width 1). */
  const stackNew = () => ({ blocks: [{ x: 0.3, w: 0.4 }], score: 0, perfects: 0, dead: false });
  /** The moving block's speed (play widths per second) for the next layer. */
  const stackSpeed = (score) => Math.min(1.4, 0.55 + (isNum(score) ? score : 0) * 0.035);
  /**
   * Drops the moving block at x (same width as the top). Overhang is cut; within 1.5% it snaps
   * into place (perfect, no cut). No overlap ends the game. Returns the new state and `cut` (the bit that fell).
   */
  function stackDrop(state, x) {
    const s = { ...state, blocks: state.blocks.slice() };
    if (s.dead) return { state: s, cut: null, perfect: false };
    const top = s.blocks[s.blocks.length - 1];
    const px = isNum(x) ? x : top.x;
    if (Math.abs(px - top.x) <= 0.015) {
      s.blocks.push({ x: top.x, w: top.w });
      s.score += 1;
      s.perfects += 1;
      return { state: s, cut: null, perfect: true };
    }
    const left = Math.max(px, top.x);
    const right = Math.min(px + top.w, top.x + top.w);
    if (right - left <= 0.002) {
      s.dead = true;
      return { state: s, cut: { x: px, w: top.w }, perfect: false };
    }
    s.blocks.push({ x: left, w: right - left });
    s.score += 1;
    const cut = px < top.x ? { x: px, w: top.x - px } : { x: top.x + top.w, w: px + top.w - (top.x + top.w) };
    return { state: s, cut, perfect: false };
  }

  // ---------- Echo (repeat the sequence) ----------
  const PADS = 4;
  /** The sequence with one more random pad. */
  const echoGrow = (seq, rand) => (Array.isArray(seq) ? seq : []).concat(Math.floor(rng(rand)() * PADS) % PADS);
  /** Checks the player's presses so far against the sequence: 'ok' (keep going) | 'round' (all done) | 'wrong'. */
  function echoCheck(seq, presses) {
    for (let i = 0; i < presses.length; i++) if (presses[i] !== seq[i]) return 'wrong';
    return presses.length === seq.length ? 'round' : 'ok';
  }
  /** How fast the sequence is shown: ms per pad, quicker as it grows. */
  const echoShowMs = (len) => Math.max(260, 560 - (isNum(len) ? len : 0) * 25);

  return {
    GAME_IDS,
    cleanBests,
    recordBest,
    DIRS,
    snakeNew,
    snakeStep,
    snakeCanTurn,
    snakeTickMs,
    WORDS,
    scramble,
    anagramOk,
    anagramReward,
    anagramNext,
    ANAGRAM_START_MS,
    TOSS,
    tossWind,
    tossLand,
    tossPath,
    emptyBoard,
    addTile,
    mergeNew,
    slideRow,
    slide,
    canMove,
    FLAP,
    flapNew,
    flapStep,
    stackNew,
    stackSpeed,
    stackDrop,
    PADS,
    echoGrow,
    echoCheck,
    echoShowMs,
  };
});
