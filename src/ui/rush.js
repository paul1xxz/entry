(function () {
  'use strict';
  const tr = (k, v, fb) => { const L = typeof window !== 'undefined' && window.ScoutI18n; return L ? L.t(k, v, fb) : fb == null ? k : v ? String(fb).replace(/\{(\w+)\}/g, (m, x) => (v[x] != null ? String(v[x]) : m)) : fb; };
  // "Range": Neon Rush, an abstract stim-style aim game on one canvas.
  //
  // You fly down an endless neon tunnel. Abstract shapes (diamonds, prisms, hexes,
  // rings, stars) stream toward you; pop them before they reach you. Hold the mouse
  // button for an automatic rifle with infinite ammo (no reload).
  //
  // Every mode is endless: shapes that reach you cost health, every kill heals a little,
  // and it keeps getting harder until you go down. There is no score: the survival
  // timer (big, top-middle) is what counts, and your best time per mode is kept.
  // Modes: Endless (the default), Switch (several tough targets at once), Track
  // (weaving comets that take many hits) and Micro (tiny shapes near your crosshair).
  //
  // Kills get a small popup in a feed at the top-right edge (never over the crosshair).
  // When your health runs out, a cartoon gorilla in boxing gloves (an original character)
  // charges down the tunnel and punches the screen: cracked glass, K.O.! Then your time.
  //
  // Light: the one requestAnimationFrame loop runs only while a run (or the knockout)
  // is playing. Idle, paused or finished, one still picture is drawn and nothing ticks.
  // Safety: no full-screen flashes (hit effects are small and local); with
  // prefers-reduced-motion the tunnel is slower, does not twist, nothing shakes and the
  // knockout is toned down (no lunge, the crack just appears).

  // ---------- pure parts (also loaded by test/rush.test.js under node) ----------
  const GAMES = ['endless', 'switch', 'track', 'micro'];
  const isEndless = (game) => GAMES.includes(game); // every mode is endless now
  const NEAR_Z = 1.6; // a shape this close has got past you
  const DEG = Math.PI / 180;
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const SHAPES = ['diamond', 'prism', 'hex', 'ring', 'star'];

  // how shapes are born: flick is the base of Endless; track and micro have their own
  const RULES = {
    flick: { z0: 34, speed: 15, r: 0.95, hp: 1, spread: [30, 17], every: 620, maxAlive: 4, wobble: 0 },
    track: { z0: 30, speed: 4.2, r: 1.15, hp: 9, spread: [22, 12], every: 1900, maxAlive: 2, wobble: 1 },
    micro: { z0: 20, speed: 6.5, r: 0.34, hp: 1, spread: [7, 5], every: 700, maxAlive: 2, wobble: 0 },
  };

  /** Difficulty level from the time played (ms): 1 at the start, +1 every 10 s. */
  function level(elapsed) {
    return 1 + Math.floor(Math.max(0, isNum(elapsed) ? elapsed : 0) / 10000);
  }
  /** Milliseconds until the next shape: faster as the level climbs, never under 45%. */
  function spawnEvery(game, lvl) {
    const R = RULES[game] || RULES.flick;
    const l = Math.max(1, isNum(lvl) ? lvl : 1);
    return Math.round(R.every * Math.max(0.45, 1 - (l - 1) * 0.08));
  }

  /**
   * A new shape. Angles (yaw a0, pitch e0) are in degrees from the tunnel's centre.
   * Micro shapes are born near `aim` ({ yaw, pitch } in radians).
   */
  function spawnShape(rand, game, now, lvl, aim) {
    const r = typeof rand === 'function' ? rand : Math.random;
    const R = RULES[game] || RULES.flick;
    const l = Math.max(1, isNum(lvl) ? lvl : 1);
    let a0 = (r() * 2 - 1) * R.spread[0];
    let e0 = (r() * 2 - 1) * R.spread[1];
    if (game === 'micro' && aim) {
      a0 = clamp(aim.yaw / DEG + a0, -30, 30);
      e0 = clamp(aim.pitch / DEG + e0, -18, 18);
    }
    return {
      game,
      shape: SHAPES[Math.floor(r() * SHAPES.length) % SHAPES.length],
      hue: Math.floor(r() * 3), // index into the palette
      a0,
      e0,
      z0: R.z0,
      speed: R.speed * (1 + (l - 1) * 0.06),
      r: R.r,
      hp: R.hp,
      maxHp: R.hp,
      born: isNum(now) ? now : 0,
      amp: R.wobble ? 6 + r() * 8 : 0,
      ampE: R.wobble ? 3 + r() * 4 : 0,
      freq: R.wobble ? 0.9 + r() * 0.9 : 0,
      phase: r() * Math.PI * 2,
      spin: (r() * 2 - 1) * 2.2,
      hitAt: -1e9,
    };
  }
  /** Where a shape is at time t: { yaw, pitch } (radians), z (metres ahead), size (angular radius, radians). */
  function shapeAt(s, t) {
    const tau = Math.max(0, (t - s.born) / 1000);
    const z = s.z0 - s.speed * tau;
    const a = s.a0 + s.amp * Math.sin(s.freq * tau + s.phase);
    const e = s.e0 + s.ampE * Math.sin(s.freq * 1.3 * tau + s.phase * 0.7);
    const zz = Math.max(0.05, z);
    return { yaw: a * DEG, pitch: e * DEG, z, size: Math.atan(s.r / zz) };
  }
  /**
   * Which shape a shot hits: the nearest one whose disc contains the shot direction.
   * Returns { index, perfect } or null. Perfect = inside the inner 40%.
   */
  function hitShape(dir, shapes, t) {
    let best = null;
    (Array.isArray(shapes) ? shapes : []).forEach((s, index) => {
      if (!s || s.hp <= 0) return;
      const p = shapeAt(s, t);
      if (p.z <= NEAR_Z) return;
      const d = Math.hypot(dir.yaw - p.yaw, dir.pitch - p.pitch);
      const reach = p.size * 1.08 + 0.12 * DEG; // a little forgiveness for the tiny micro shapes
      if (d <= reach && (!best || p.z < best.z)) best = { index, perfect: d <= p.size * 0.4, z: p.z };
    });
    return best ? { index: best.index, perfect: best.perfect } : null;
  }

  /**
   * A finished run: the time survived is the result. No score.
   * stats: { game, survived (ms), shots, hits, pops (kills), perfects, bestCombo (best streak), escapes }.
   */
  function summarizeRush(stats) {
    const s = stats && typeof stats === 'object' ? stats : {};
    const n = (v) => (isNum(v) && v > 0 ? Math.floor(v) : 0);
    const shots = n(s.shots);
    const hits = Math.min(n(s.hits), shots);
    const pops = n(s.pops);
    const perfects = Math.min(n(s.perfects), pops);
    return {
      game: GAMES.includes(s.game) ? s.game : 'endless',
      survived: n(s.survived),
      shots,
      hits,
      pops,
      perfects,
      escapes: n(s.escapes),
      bestCombo: n(s.bestCombo),
      accuracy: shots ? hits / shots : null,
      perfectRate: pops ? perfects / pops : null,
    };
  }

  // ---------- one difficulty curve, tuned by simulation ----------
  // 1.1.0: faster from the first second (more shapes, quicker, from the start; each one that
  // reaches you hurts a little less early on), re-tuned so the milestones still hold.
  // 1.2.3: much harder over time. A gentle first ~20 s, then it never stops climbing: from
  // 2:00 a new level every 30 s (LEVEL_FROM, LEVEL_EVERY) adds speed, damage, double
  // spawns, weaving shapes and smaller shapes on top of the steady climb.
  // Tuning (checked in test/rush.test.js with survivalSim): players are modelled by how long
  // they take to kill one shape (`kill`, s) and how cleanly (`clean`, share that land):
  //   beginner { kill 1.35, clean 0.85 }  → about 0:35
  //   decent   { kill 0.95, clean 0.92 }  → about 1:20
  //   good     { kill 0.68, clean 0.96 }  → about 3:00
  //   elite    { kill 0.47, clean 0.985 } → about 5:00
  //   10:00 is near-impossible: even { kill 0.3, clean 0.998 } falls around 8:00.
  // These profiles are assumptions about real players, not measurements. Shapes arrive at
  // RATE (per second, linear between anchors, then on the last slope; a share `multi` of
  // spawns bring a second shape), each that reaches you costs escape health, each kill heals
  // HEAL. Smaller, weaving and 3-hit shapes take longer to kill. No obstacles.
  const HP_MAX = 100;
  const HEAL = 0.8;
  const MILESTONES = [60, 120, 300, 600];
  const RATE = [[0, 1.15], [20, 1.3], [80, 1.44], [300, 1.66], [600, 2.3]];
  const LEVEL_FROM = 120; // s: the stepped levels start at 2:00...
  const LEVEL_EVERY = 30; // ...and go up every 30 s, forever
  /** The stepped level at `sec` seconds: 0 before 2:00, then 1, 2, 3... every 30 s. */
  function levelAt(sec) {
    const s = Math.max(0, isNum(sec) ? sec : 0);
    return s < LEVEL_FROM ? 0 : 1 + Math.floor((s - LEVEL_FROM) / LEVEL_EVERY);
  }
  function anchored(A, x) {
    if (x <= A[0][0]) return A[0][1];
    for (let i = 1; i < A.length; i++) {
      if (x <= A[i][0]) {
        const [x0, y0] = A[i - 1];
        const [x1, y1] = A[i];
        return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
      }
    }
    const [x0, y0] = A[A.length - 2];
    const [x1, y1] = A[A.length - 1];
    return y1 + ((y1 - y0) * (x - x1)) / (x1 - x0);
  }
  /**
   * Endless at `sec` seconds survived: rate (spawns/s), spawnMs, speed (×), size (×), escape
   * (health per shape that reaches you), tough (share of 3-hit shapes), multi (share of spawns
   * that bring a second shape), erratic (share of shapes that weave), weave (degrees), level.
   */
  function endlessAt(sec) {
    const s = Math.max(0, isNum(sec) ? sec : 0);
    const lv = levelAt(s);
    const rate = anchored(RATE, s) * (1 + 0.007 * lv);
    return {
      rate,
      spawnMs: Math.round(1000 / rate),
      speed: 1.1 + s / 800 + 0.012 * lv,
      size: Math.max(0.4, 1 - s / 900 - 0.012 * lv),
      escape: 5 + s / 75 + Math.max(0, s - 60) / 80 + 0.12 * lv,
      tough: s >= 90 ? Math.min(0.5, (s - 90) / 600 + 0.02 * lv) : 0,
      multi: s >= 60 ? Math.min(0.6, (s - 60) / 4000 + 0.004 * lv) : 0,
      erratic: s >= 45 ? Math.min(0.85, (s - 45) / 450 + 0.04 * lv) : 0,
      weave: 4 + s / 45 + lv,
      level: lv,
    };
  }
  /** Switch at `sec`: alive targets, hits to kill, approach speed (m/s), weave (deg), escape damage, heal per kill. */
  function switchAt(sec) {
    const s = Math.max(0, isNum(sec) ? sec : 0);
    return {
      alive: Math.min(7, 3 + Math.floor(s / 40)),
      hp: Math.min(7, 3 + Math.floor(s / 80)),
      speed: 0.7 + s / 240 + 0.05 * levelAt(s),
      weave: Math.min(14, 4 + s / 25) + levelAt(s),
      escape: 14 + s / 30 + 1.5 * levelAt(s),
      heal: 2,
    };
  }
  /** Track and Micro at `sec`: most alive at once, ms between shapes, speed (×), size (×), escape damage, heal per kill. */
  function modeAt(game, sec) {
    const s = Math.max(0, isNum(sec) ? sec : 0);
    const lv = levelAt(s);
    if (game === 'track') return { maxAlive: Math.min(6, 2 + Math.floor(s / 40)) + Math.floor(lv / 4), spawnMs: Math.max(600, Math.round(1400 - s * 5)), speed: 1.15 + s / 300 + 0.04 * lv, size: 1, escape: 12 + s / 40 + lv, heal: 3 };
    return { maxAlive: Math.min(5, 2 + Math.floor(s / 50)) + Math.floor(lv / 4), spawnMs: Math.max(280, Math.round(540 - s * 1.6)), speed: 1.12 + s / 400 + 0.03 * lv, size: Math.max(0.45, Math.max(0.6, 1 - s / 600) - 0.01 * lv), escape: 8 + s / 60 + 0.6 * lv, heal: 0.8 };
  }
  /** The milestone (s) crossed going from prev to now (seconds), or null. */
  function milestoneCrossed(prev, now) {
    for (const m of MILESTONES) if (prev < m && now >= m) return m;
    return null;
  }
  /** m:ss */
  function fmtClock(ms) {
    const s = Math.max(0, Math.floor((isNum(ms) ? ms : 0) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  /** m:ss.t, the big timer */
  function fmtTimer(ms) {
    const v = Math.max(0, isNum(ms) ? ms : 0);
    return `${fmtClock(v)}.${Math.floor((v % 1000) / 100)}`;
  }
  /** Expected survival (seconds) of a modelled player on the Endless curve. Deterministic (expected values). */
  function survivalSim(p, cap) {
    const limit = cap || 1500;
    const dt = 0.1;
    let hp = HP_MAX;
    let t = 0;
    while (hp > 0 && t < limit) {
      const c = endlessAt(t);
      const window = 2.27 / c.speed; // seconds from a shape's birth to reaching you
      const rate = c.rate * (1 + c.multi); // shapes per second
      // smaller, weaving and 3-hit shapes take longer
      const kill = p.kill * (1 + 0.003 * c.erratic * c.weave) * Math.pow(1 / c.size, 0.06) * (1 + 0.6 * c.tough);
      const share = Math.min(1, 1 / kill / rate);
      const inTime = 1 / (1 + Math.exp(-(window - kill) / 0.12));
      const pk = share * inTime * p.clean;
      hp -= rate * dt * (1 - pk) * c.escape;
      hp = Math.min(HP_MAX, hp + rate * dt * pk * HEAL);
      t += dt;
    }
    return Math.round(t * 10) / 10;
  }

  // ---------- kill feedback: a small kill feed at the edge, streak calls ----------
  const KILL_WORDS = ['CLEAN!', 'POP!', 'NICE!', 'BOOM!', 'CRISP!', 'ZAP!', 'SNIPED!', 'BANG!', 'WOW!', 'SHEESH!', 'YOINK!', 'EZ!'];
  const MULTI_MS = 1200; // kills this close together make a double, triple...
  const STREAKS = { 10: 'ON FIRE', 25: 'UNSTOPPABLE', 50: 'LEGENDARY', 100: 'BEYOND' };
  /** The popup word for the n-th kill (1-based); perfect (dead-centre) kills say so. */
  const killWord = (n, perfect) => (perfect ? 'PERFECT!' : KILL_WORDS[(((Math.floor(n) || 1) - 1) % KILL_WORDS.length + KILL_WORDS.length) % KILL_WORDS.length]);
  /** The call for `multi` kills in quick succession, or null for one. */
  const multiWord = (multi) => (multi >= 5 ? 'RAMPAGE!' : { 2: 'DOUBLE!', 3: 'TRIPLE!', 4: 'QUAD!' }[multi] || null);
  /** Kills in a row so far, counting this one, when it came `gapMs` after the last kill. */
  const multiAfter = (multi, gapMs) => (isNum(gapMs) && gapMs >= 0 && gapMs <= MULTI_MS ? (multi || 1) + 1 : 1);
  // Kill popups: small, in a feed at the top-right edge, gone quickly.
  const POP_MS = 650;
  const POP_MAX = 4;
  /**
   * Where the kill feed's lines go on a W×H canvas: { x, y0, gap, size, right } (right-aligned at x).
   * Always in the top-right corner, below the edge and clear of the centre (the crosshair).
   */
  function popLayout(W, H) {
    const w = Math.max(200, isNum(W) ? W : 200);
    const h = Math.max(150, isNum(H) ? H : 150);
    const size = h < 420 ? 12 : 13;
    return { x: w - 12, y0: 14 + size, gap: size + 9, size, right: true, maxY: 14 + size + (POP_MAX - 1) * (size + 9) };
  }
  /** Does the centre box (where you aim) stay clear of the feed? */
  function popClearOfCentre(W, H) {
    const L = popLayout(W, H);
    const box = Math.min(W, H) * 0.18; // half the size of the aiming area around the crosshair
    const left = L.x - 120; // the widest popup
    return L.maxY + 6 < H / 2 - box || left > W / 2 + box;
  }
  // The knockout: the gorilla charges down the tunnel, winds up, punches the screen, and the
  // glass cracks (K.O.!). Shorter and calmer with reduced motion.
  const KO_MS = 2600;
  const KO_MS_CALM = 1500;
  /** Which part of the knockout `ms` into it: 'charge' | 'windup' | 'smash' | 'crack' | 'done'. */
  function koStage(ms, calm) {
    const total = calm ? KO_MS_CALM : KO_MS;
    const f = (isNum(ms) ? ms : 0) / total;
    if (f >= 1) return 'done';
    if (f < 0.36) return 'charge';
    if (f < 0.46) return 'windup';
    if (f < 0.54) return 'smash';
    return 'crack';
  }
  /** Cracked glass from an impact at (x, y): radial lines with jagged bends plus ring pieces. Deterministic for a seed. */
  function crackLines(x, y, R, seed) {
    let k = (Math.floor(seed) || 1) >>> 0;
    const rnd = () => ((k = (k * 1664525 + 1013904223) >>> 0) / 4294967296);
    const lines = [];
    const n = 11;
    const spokes = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rnd() * 0.4;
      const pts = [[x, y]];
      let r = 0;
      let aa = a;
      while (r < R) {
        r += R * (0.12 + rnd() * 0.14);
        aa += (rnd() * 2 - 1) * 0.18;
        pts.push([x + Math.cos(aa) * r, y + Math.sin(aa) * r]);
      }
      spokes.push(pts);
      lines.push(pts);
    }
    for (const ring of [0.16, 0.34, 0.55]) {
      for (let i = 0; i < n; i++) {
        if (rnd() < 0.3) continue;
        const A = spokes[i];
        const B = spokes[(i + 1) % n];
        const ia = Math.min(A.length - 1, Math.max(1, Math.round(ring * A.length)));
        const ib = Math.min(B.length - 1, Math.max(1, Math.round(ring * B.length)));
        lines.push([A[ia], [(A[ia][0] + B[ib][0]) / 2 + (rnd() * 2 - 1) * 6, (A[ia][1] + B[ib][1]) / 2 + (rnd() * 2 - 1) * 6], B[ib]]);
      }
    }
    return lines;
  }

  const Core = { GAMES, isEndless, HP_MAX, HEAL, MILESTONES, RATE, LEVEL_FROM, LEVEL_EVERY, levelAt, endlessAt, switchAt, modeAt, milestoneCrossed, fmtClock, fmtTimer, survivalSim, RULES, SHAPES, NEAR_Z, level, spawnEvery, spawnShape, shapeAt, hitShape, summarizeRush, KILL_WORDS, MULTI_MS, STREAKS, killWord, multiWord, multiAfter, POP_MS, POP_MAX, popLayout, popClearOfCentre, KO_MS, KO_MS_CALM, koStage, crackLines };
  if (typeof module === 'object' && module && module.exports) module.exports = Core;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  // ---------- the game on the page ----------
  const FOV = 100 * DEG;
  const SENS_BASE = 0.0011;
  const YAW_MAX = 38 * DEG;
  const PITCH_MAX = 24 * DEG;
  const RECOIL_SCALE = 0.35; // the rifle's climb, softened for a fast arcade game
  // the app's colours on a dark stage: pink, violet, cyan, with warm gold for perfects
  const PAL = ['#ff4d9d', '#9b7bff', '#2fd9ff'];
  const GOLD = '#ffd166';
  // Colours per streak tier (calm, warm, hot, blazing): the tunnel and sparks shift as you heat up.
  const TIER_PAL = [
    ['#ff4d9d', '#9b7bff', '#2fd9ff'],
    ['#ff4d9d', '#ff8a3d', '#9b7bff'],
    ['#ff5a36', '#ffb020', '#ff4d9d'],
    ['#ffd166', '#ffffff', '#ff4d9d'],
  ];
  const tierOf = (c) => (c >= 50 ? 3 : c >= 25 ? 2 : c >= 10 ? 1 : 0);
  const POP_COLS = ['#ffd166', '#2fd9ff', '#ff4d9d', '#b9ff5c', '#ffffff', '#c9a7ff'];
  const BEAT_MS = 469; // a steady 128 bpm pulse (visual only)
  const MAX_PARTS = 320;
  

  function mount(opts) {
    const { canvas, msg, arena, h } = opts;
    const t = (k, v, fb) => (window.ScoutI18n ? window.ScoutI18n.t(k, v, fb) : fb);
    const reduced = () => {
      try {
        return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      } catch {
        return false;
      }
    };
    let frame = 0;
    let g = null; // the run, see fresh()
    let game = GAMES.includes(opts.game) ? opts.game : 'endless';

    function fresh() {
      return {
        phase: 'idle', // idle | run | paused | ko | done
        game,
        now: 0,
        last: 0,
        yaw: 0,
        pitch: 0,
        firing: false,
        nextShot: 0,
        lastShot: null,
        spray: -1,
        nextSpawn: 0,
        shapes: [],
        parts: [], // particles
        rings: [], // expanding hit rings
        pops: [], // kill popups
        callout: null,
        shake: 0,
        travel: 0, // how far the tunnel has scrolled
        twist: 0,
        combo: 0, // kills in a row without a shape getting past (only for colours and calls)
        multi: 1,
        marks: [],
        stats: { game, survived: 0, shots: 0, hits: 0, pops: 0, perfects: 0, bestCombo: 0, escapes: 0 },
        summary: null,
        result: null,
        locked: false,
        noLock: false,
        hp: HP_MAX,
        hurtAt: -1e9,
        lastSec: 0,
        levelUp: null, // { n, at }: the last new level, for the note under the timer
        lastKillAt: null,
        koAt: 0,
        crack: null,
      };
    }
    g = fresh();
    const palette = () => TIER_PAL[tierOf(g.combo)];

    function stopLoop() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    }
    function release() {
      try {
        if (document.pointerLockElement === canvas) document.exitPointerLock();
      } catch {
        /* nothing to release */
      }
    }
    function grab() {
      try {
        const p = canvas.requestPointerLock();
        if (p && typeof p.catch === 'function') p.catch(() => (g.noLock = true));
      } catch {
        g.noLock = true;
      }
      canvas.focus({ preventScroll: true });
    }

    function start() {
      stopLoop();
      g = fresh();
      g.phase = 'run';
      g.nextSpawn = 120;
      paint();
      grab();
      loop();
    }
    function loop() {
      stopLoop();
      g.last = 0;
      frame = requestAnimationFrame(step);
    }
    function pause() {
      if (g.phase !== 'run') return;
      stopLoop();
      g.phase = 'paused';
      g.firing = false;
      draw();
      paint();
    }
    function resume() {
      if (g.phase !== 'paused') return;
      g.phase = 'run';
      g.nextShot = g.now;
      paint();
      grab();
      loop();
    }
    /** Health ran out: the gorilla comes for the screen, then the results. */
    function knockout() {
      g.phase = 'ko';
      g.firing = false;
      g.koAt = g.now;
      g.stats.survived = Math.round(g.now);
      g.callout = null;
      release();
      // whatever was still flying fizzles out
      for (const s of g.shapes) {
        const p = shapeAt(s, g.now);
        if (p.z <= NEAR_Z) continue;
        const P = proj(p.yaw, p.pitch);
        burst(P.x, P.y, palette()[s.hue % 3], 6, 140);
      }
      g.shapes = [];
      g.pops = [];
      paint();
    }
    function finish() {
      stopLoop();
      g.phase = 'done';
      g.firing = false;
      g.summary = summarizeRush(g.stats);
      g.result = null;
      if (typeof opts.onResult === 'function' && g.summary.survived > 0) g.result = opts.onResult(g.summary) || null;
      release();
      draw();
      paint();
    }
    function stop() {
      stopLoop();
      release();
      g = fresh();
    }
    // The kill words and streak callouts, in the chosen language (the English list is the tested one).
    const HYPE = {
      'CLEAN!': () => tr('rush.wClean', null, 'CLEAN!'), 'POP!': () => tr('rush.wPop', null, 'POP!'), 'NICE!': () => tr('rush.wNice', null, 'NICE!'), 'BOOM!': () => tr('rush.wBoom', null, 'BOOM!'),
      'CRISP!': () => tr('rush.wCrisp', null, 'CRISP!'), 'ZAP!': () => tr('rush.wZap', null, 'ZAP!'), 'SNIPED!': () => tr('rush.wSniped', null, 'SNIPED!'), 'BANG!': () => tr('rush.wBang', null, 'BANG!'),
      'WOW!': () => tr('rush.wWow', null, 'WOW!'), 'SHEESH!': () => tr('rush.wSheesh', null, 'SHEESH!'), 'YOINK!': () => tr('rush.wYoink', null, 'YOINK!'), 'EZ!': () => tr('rush.wEz', null, 'EZ!'),
      'PERFECT!': () => tr('rush.wPerfect', null, 'PERFECT!'), 'DOUBLE!': () => tr('rush.wDouble', null, 'DOUBLE!'), 'TRIPLE!': () => tr('rush.wTriple', null, 'TRIPLE!'), 'QUAD!': () => tr('rush.wQuad', null, 'QUAD!'),
      'RAMPAGE!': () => tr('rush.wRampage', null, 'RAMPAGE!'), 'ON FIRE': () => tr('rush.wOnFire', null, 'ON FIRE'), UNSTOPPABLE: () => tr('rush.wUnstoppable', null, 'UNSTOPPABLE'), LEGENDARY: () => tr('rush.wLegendary', null, 'LEGENDARY'), BEYOND: () => tr('rush.wBeyond', null, 'BEYOND'),
    };
    const hype = (w) => (HYPE[w] ? HYPE[w]() : w);
    function callout(text, opt) {
      g.callout = { text, at: g.now, bad: !!(opt && opt.bad), big: !!(opt && opt.big) };
    }

    function step(now) {
      frame = 0;
      if (!canvas.isConnected) return stop();
      if (g.phase !== 'run' && g.phase !== 'ko') return;
      const dt = g.last ? Math.min(60, now - g.last) : 0;
      g.last = now;
      advance(dt);
      if (g.phase !== 'run' && g.phase !== 'ko') return;
      draw();
      frame = requestAnimationFrame(step);
    }

    /** Moves the run forward by dt ms (also used to fast-forward for the screenshots). */
    function advance(dt) {
      g.now += dt;
      const calm = reduced();
      effects(dt, calm);
      if (g.phase === 'ko') {
        g.travel += (dt / 1000) * (calm ? 2 : 4);
        const st = koStage(g.now - g.koAt, calm);
        if ((st === 'smash' || st === 'crack') && !g.crack) {
          // the glove meets the glass a little off-centre
          const ix = W * 0.52;
          const iy = H * 0.5;
          g.crack = { x: ix, y: iy, at: g.now, lines: crackLines(ix, iy, Math.hypot(W, H) * 0.75, Math.floor(g.koAt) + 7) };
          if (!calm) g.shake = 1;
          burst(ix, iy, '#ffffff', calm ? 6 : 26, calm ? 160 : 520);
        }
        if (st === 'done') finish();
        return;
      }
      const sec = g.now / 1000;
      g.travel += (dt / 1000) * (calm ? 6 : 12 + tierOf(g.combo) * 3 + Math.min(10, sec / 30));
      if (!calm) g.twist += (dt / 1000) * (0.12 + tierOf(g.combo) * 0.05);
      // fire: infinite ammo, never reloads
      while (g.firing && g.now >= g.nextShot) shoot();
      if (g.now >= g.nextSpawn) spawn(sec);
      // shapes that got past you cost health
      g.shapes = g.shapes.filter((s) => {
        if (shapeAt(s, g.now).z > NEAR_Z) return true;
        g.stats.escapes += 1;
        if (g.combo >= 5) callout(t('rush.streakLost', null, 'Streak lost'), { bad: true });
        g.combo = 0;
        hurt(g.game === 'switch' ? switchAt(sec).escape : g.game === 'endless' ? endlessAt(sec).escape : modeAt(g.game, sec).escape);
        return false;
      });
      const whole = Math.floor(sec);
      if (whole > g.lastSec) {
        const m = milestoneCrossed(g.lastSec, whole);
        if (m) milestone(m);
        // a new level (every 30 s from 2:00): a small note under the timer
        const lv = levelAt(whole);
        if (lv > levelAt(g.lastSec)) g.levelUp = { n: lv + 1, at: g.now };
        g.lastSec = whole;
      }
      if (g.hp <= 0) knockout();
    }

    function effects(dt, calm) {
      const k = dt / 1000;
      g.parts = g.parts.filter((p) => (p.life -= dt) > 0);
      for (const p of g.parts) {
        p.x += p.vx * k;
        p.y += p.vy * k;
        p.vy += (p.g || 0) * k;
        p.vx *= 0.94;
        p.vy *= 0.94;
        p.rot += p.vr * k;
      }
      g.rings = g.rings.filter((r) => g.now - r.at < (r.life || 420));
      g.pops = g.pops.filter((p) => g.now - p.at < POP_MS);
      g.marks = g.marks.filter((m) => g.now - m.at < 160);
      if (g.callout && g.now - g.callout.at > (g.callout.big ? 1400 : 800)) g.callout = null;
      g.shake = Math.max(0, g.shake - dt / 180);
      // sparks rise around the crosshair on a hot streak
      if (!calm && g.phase === 'run' && tierOf(g.combo) >= 2 && Math.random() < 0.6) {
        const P = palette();
        g.parts.push({ x: W / 2 + (Math.random() * 2 - 1) * 10, y: H / 2 + 8, vx: (Math.random() * 2 - 1) * 30, vy: -60 - Math.random() * 80, g: -40, life: 380, max: 380, col: P[Math.floor(Math.random() * 3)], size: 3 + Math.random() * 3, rot: 0, vr: 4, flame: true });
      }
      if (calm) g.shake = 0;
      if (g.parts.length > MAX_PARTS) g.parts.splice(0, g.parts.length - MAX_PARTS);
    }

    function hurt(dmg) {
      g.hp = Math.max(0, g.hp - dmg);
      if (g.now - g.hurtAt > 350) {
        g.hurtAt = g.now; // the red edge shows at most about three times a second
      }
      if (!reduced()) g.shake = Math.min(1, g.shake + 0.25);
    }

    function milestone(m) {
      const text = m >= 600 ? tr('rush.majorCallout', null, '10:00 · MAJOR ACHIEVEMENT') : tr('rush.survived', { v: fmtClock(m * 1000) }, '{v} SURVIVED');
      callout(text, { big: true });
      const P = palette();
      for (let i = 0; i < (reduced() ? 1 : 3); i++) burst(W / 2 + (i - 1) * 120, H * 0.3, P[i % 3], 18, 360);
      g.rings.push({ x: W / 2, y: H * 0.3, at: g.now, col: GOLD, r0: 30, life: 900 });
    }

    function spawn(sec) {
      if (g.game === 'switch') {
        const c = switchAt(sec);
        const alive = g.shapes.filter((s) => s.hp > 0).length;
        if (alive < c.alive) {
          const r = Math.random;
          g.shapes.push({ game: 'switch', shape: SHAPES[Math.floor(r() * SHAPES.length)], hue: Math.floor(r() * 3), a0: (r() * 2 - 1) * 24, e0: (r() * 2 - 1) * 12, z0: 15 + r() * 4, speed: c.speed, r: 1.05, hp: c.hp, maxHp: c.hp, born: g.now, amp: c.weave * (0.5 + r() * 0.5), ampE: c.weave * 0.4, freq: 0.5 + r() * 0.6, phase: r() * Math.PI * 2, spin: (r() * 2 - 1) * 1.5, hitAt: -1e9 });
        }
        g.nextSpawn = g.now + 380;
        return;
      }
      if (g.game === 'endless') {
        const c = endlessAt(sec);
        const s = spawnShape(Math.random, 'flick', g.now, 1, null);
        s.game = 'endless';
        s.speed = RULES.flick.speed * c.speed;
        s.r = RULES.flick.r * c.size;
        if (Math.random() < c.tough) {
          s.hp = 3;
          s.maxHp = 3;
          s.r *= 1.15;
        }
        const weave = (x) => {
          if (Math.random() >= c.erratic) return x;
          x.amp = c.weave * (0.6 + Math.random() * 0.4);
          x.ampE = c.weave * 0.45;
          x.freq = 0.9 + Math.random() * (0.6 + c.level * 0.05);
          return x;
        };
        g.shapes.push(weave(s));
        if (Math.random() < c.multi) {
          // a second shape from somewhere else, at the same moment
          const t2 = spawnShape(Math.random, 'flick', g.now, 1, null);
          Object.assign(t2, { game: 'endless', speed: s.speed, r: RULES.flick.r * c.size });
          g.shapes.push(weave(t2));
        }
        g.nextSpawn = g.now + c.spawnMs * (0.75 + Math.random() * 0.5);
        return;
      }
      // Track and Micro
      const c = modeAt(g.game, sec);
      const alive = g.shapes.filter((s) => s.hp > 0).length;
      if (alive < c.maxAlive) {
        const s = spawnShape(Math.random, g.game, g.now, 1, { yaw: g.yaw, pitch: g.pitch });
        s.speed *= c.speed;
        s.r *= c.size;
        g.shapes.push(s);
      }
      g.nextSpawn = g.now + c.spawnMs * (0.8 + Math.random() * 0.4);
    }

    function shoot() {
      const S = opts.scoring;
      const n = S.sprayIndex(g.spray, g.lastShot, g.now);
      g.spray = n;
      g.lastShot = g.now;
      g.nextShot = Math.max(g.nextShot + S.SHOT_MS, g.now + S.SHOT_MS / 2);
      g.stats.shots += 1;
      const off = S.recoilOffset(n);
      const rad = S.spreadDeg(n) * Math.sqrt(Math.random());
      const ang = Math.random() * Math.PI * 2;
      const dir = { yaw: g.yaw + (off.yaw * RECOIL_SCALE + rad * Math.cos(ang)) * DEG, pitch: g.pitch + (off.pitch * RECOIL_SCALE + rad * Math.sin(ang)) * DEG };
      const hit = hitShape(dir, g.shapes, g.now);
      if (!hit) return;
      const s = g.shapes[hit.index];
      const at = shapeAt(s, g.now);
      g.stats.hits += 1;
      s.hp -= 1;
      s.hitAt = g.now;
      g.marks.push({ at: g.now });
      if (s.hp > 0) {
        const P = proj(at.yaw, at.pitch);
        burst(P.x, P.y, palette()[s.hue % 3], 5, 160);
        return;
      }
      kill(hit.index, hit.perfect);
    }

    function kill(index, perfect) {
      const s = g.shapes[index];
      const at = shapeAt(s, g.now);
      const sec = g.now / 1000;
      const heal = g.game === 'switch' ? switchAt(sec).heal : g.game === 'endless' ? HEAL : modeAt(g.game, sec).heal;
      g.hp = Math.min(HP_MAX, g.hp + heal);
      g.stats.pops += 1;
      if (perfect) g.stats.perfects += 1;
      g.combo += 1;
      g.multi = multiAfter(g.multi, g.lastKillAt == null ? Infinity : g.now - g.lastKillAt);
      g.lastKillAt = g.now;
      g.stats.bestCombo = Math.max(g.stats.bestCombo, g.combo);
      g.shapes.splice(index, 1);
      const calm = reduced();
      const P = proj(at.yaw, at.pitch);
      const pal = palette();
      const col = pal[s.hue % 3] || pal[0];
      // the burst: shards, confetti and a ring (local to the kill, never the whole screen)
      burst(P.x, P.y, perfect ? GOLD : col, calm ? 8 : 20 + tierOf(g.combo) * 4, calm ? 220 : 420);
      if (!calm) confetti(P.x, P.y, 10);
      g.rings.push({ x: P.x, y: P.y, at: g.now, col: perfect ? GOLD : col, r0: Math.max(8, at.size * P.f) });
      // the popup word, in the small kill feed at the edge
      const n = g.stats.pops;
      g.pops.push({ text: hype(killWord(n, perfect)), at: g.now, col: perfect ? GOLD : POP_COLS[n % POP_COLS.length] });
      if (g.pops.length > POP_MAX) g.pops.splice(0, g.pops.length - POP_MAX);
      if (!calm) g.shake = Math.min(1, g.shake + (perfect ? 0.45 : 0.3));
      const mw = multiWord(g.multi);
      if (STREAKS[g.combo]) callout(hype(STREAKS[g.combo]), { big: true });
      else if (mw) callout(hype(mw));
    }

    function burst(x, y, col, count, speed) {
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const v = speed * (0.4 + Math.random() * 0.8);
        g.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 420 + Math.random() * 260, max: 680, col, size: 2 + Math.random() * 4, rot: Math.random() * 6, vr: (Math.random() * 2 - 1) * 10 });
      }
      if (g.parts.length > MAX_PARTS) g.parts.splice(0, g.parts.length - MAX_PARTS);
    }
    function confetti(x, y, count) {
      for (let i = 0; i < count; i++) {
        const a = -Math.PI / 2 + (Math.random() * 2 - 1) * 1.1;
        const v = 180 + Math.random() * 220;
        g.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 520, life: 700 + Math.random() * 300, max: 1000, col: POP_COLS[Math.floor(Math.random() * POP_COLS.length)], size: 4 + Math.random() * 3, rot: Math.random() * 6, vr: (Math.random() * 2 - 1) * 14, flake: true });
      }
    }

    // ---------- input ----------
    canvas.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      if (g.phase !== 'run') return;
      e.preventDefault();
      if (!g.locked && !g.noLock) grab();
      g.firing = true;
      g.nextShot = Math.max(g.nextShot, g.now);
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    const onMove = (e) => {
      if (g.phase !== 'run') return;
      if (g.locked) {
        const k = SENS_BASE * (opts.getSens ? opts.getSens() : 1);
        g.yaw = clamp(g.yaw + (e.movementX || 0) * k, -YAW_MAX, YAW_MAX);
        g.pitch = clamp(g.pitch - (e.movementY || 0) * k, -PITCH_MAX, PITCH_MAX);
      } else if (g.noLock && e.target === canvas) {
        // no captured mouse: the crosshair follows the pointer
        const r = canvas.getBoundingClientRect();
        const f = r.width / 2 / Math.tan(FOV / 2);
        g.yaw = clamp(Math.atan((e.clientX - r.left - r.width / 2) / f), -YAW_MAX, YAW_MAX);
        g.pitch = clamp(-Math.atan((e.clientY - r.top - r.height / 2) / f), -PITCH_MAX, PITCH_MAX);
      }
    };
    const onUp = (e) => {
      if (e.button === 0) g.firing = false;
    };
    const onKey = (e) => {
      if (!arena.isConnected || arena.hidden) return;
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== 'range') return;
      if (g.phase === 'run' && e.key === 'Escape') return pause();
      if (e.repeat) return;
      // instantly replayable: Space or R starts a new run from the menu or the results; R restarts mid-run
      if ((g.phase === 'idle' || g.phase === 'done') && (e.key === ' ' || e.key === 'r' || e.key === 'R')) {
        e.preventDefault();
        start();
      } else if (g.phase === 'run' && (e.key === 'r' || e.key === 'R')) {
        e.preventDefault();
        start();
      } else if (g.phase === 'paused' && e.key === ' ') {
        e.preventDefault();
        resume();
      }
    };
    const onLock = () => {
      const locked = document.pointerLockElement === canvas;
      g.locked = locked;
      if (!locked && g.phase === 'run' && !g.noLock) pause();
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerlockchange', onLock);
    document.addEventListener('pointerlockerror', () => (g.noLock = true));
    window.addEventListener('blur', () => pause());

    // ---------- drawing ----------
    let W = 0;
    let H = 0;
    let F = 1;
    function fit() {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      W = Math.max(200, Math.round(canvas.clientWidth));
      H = Math.max(150, Math.round(canvas.clientHeight));
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
      }
      F = W / 2 / Math.tan(FOV / 2);
      return dpr;
    }
    /** Screen point for a direction (radians), relative to where you aim. */
    function proj(yaw, pitch) {
      return { x: W / 2 + Math.tan(yaw - g.yaw) * F, y: H / 2 - Math.tan(pitch - g.pitch) * F, f: F };
    }
    /** Screen point for a point in the tunnel (x right, y up, z ahead, metres). */
    function proj3(x, y, z) {
      return proj(Math.atan2(x, z), Math.atan2(y, z));
    }
    const playing = () => g.phase === 'run' || g.phase === 'ko';
    const beat = () => (reduced() || !playing() ? 0 : Math.pow(Math.max(0, Math.cos(((g.now % BEAT_MS) / BEAT_MS) * Math.PI * 2)), 6));
    const font = (w, s) => `${w} ${s}px Inter, system-ui, sans-serif`;

    function draw() {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const dpr = fit();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const calm = reduced();
      const tier = tierOf(g.combo);
      // stage: warms with the streak
      const bg = ctx.createRadialGradient(W / 2, H / 2, 10, W / 2, H / 2, Math.max(W, H) * 0.75);
      bg.addColorStop(0, ['#3a1250', '#45133f', '#4d1530', '#4a1f22'][tier]);
      bg.addColorStop(0.55, '#1c0c2c');
      bg.addColorStop(1, '#0d0716');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);
      ctx.save();
      if (g.shake > 0 && !calm) ctx.translate((Math.random() * 2 - 1) * 6 * g.shake, (Math.random() * 2 - 1) * 6 * g.shake);
      drawTunnel(ctx, tier, calm);
      const list = g.shapes.map((s) => ({ s, p: shapeAt(s, g.now) })).sort((a, b) => b.p.z - a.p.z);
      for (const { s, p } of list) drawShape(ctx, s, p);
      if (g.phase === 'ko' || (g.phase === 'done' && g.koAt)) drawGorilla(ctx);
      drawEffects(ctx);
      ctx.restore();
      if (g.phase === 'run' || g.phase === 'paused') drawPops(ctx, calm);
      if (g.crack) drawCrack(ctx, calm);
      if (g.phase === 'run' || g.phase === 'paused') drawCrosshair(ctx);
      drawEdges(ctx);
      drawHud(ctx);
    }

    function drawEffects(ctx) {
      for (const r of g.rings) {
        const life = r.life || 420;
        const a = (g.now - r.at) / life;
        ctx.strokeStyle = r.col;
        ctx.globalAlpha = Math.max(0, 1 - a);
        ctx.lineWidth = 3 * (1 - a) + 1;
        ctx.beginPath();
        ctx.arc(r.x, r.y, r.r0 + a * 60, 0, Math.PI * 2);
        ctx.stroke();
      }
      for (const p of g.parts) {
        ctx.globalAlpha = Math.max(0, p.life / p.max);
        ctx.fillStyle = p.col;
        if (p.flame) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * (p.life / p.max), 0, Math.PI * 2);
          ctx.fill();
          continue;
        }
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        if (p.flake) ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
        else ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.5);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }

    /** Kill popups: a small feed in the top-right corner (newest on top), each gone in POP_MS. Never near the crosshair. */
    function drawPops(ctx, calm) {
      const L = popLayout(W, H);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.font = font(900, L.size);
      const list = g.pops.slice().reverse();
      list.forEach((p, i) => {
        const u = g.now - p.at;
        const a = u / POP_MS;
        const slide = calm ? 0 : Math.max(0, 1 - u / 90) * 14;
        const y = L.y0 + i * L.gap - L.size / 2;
        ctx.globalAlpha = a < 0.55 ? 1 : Math.max(0, (1 - a) / 0.45);
        const w = ctx.measureText(p.text).width;
        ctx.fillStyle = 'rgba(20,8,32,0.72)';
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(L.x - w - 10 + slide, y - L.size / 2 - 4, w + 14, L.size + 8, 6);
        else ctx.rect(L.x - w - 10 + slide, y - L.size / 2 - 4, w + 14, L.size + 8);
        ctx.fill();
        ctx.fillStyle = p.col;
        ctx.fillText(p.text, L.x - 3 + slide, y + 0.5);
      });
      ctx.globalAlpha = 1;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
    }

    /** The punched screen: cracked glass from the impact, a dim wash and a big K.O.! */
    function drawCrack(ctx, calm) {
      const c = g.crack;
      const u = g.phase === 'done' ? 9999 : g.now - c.at;
      const grow = calm ? 1 : clamp(u / 160, 0, 1);
      ctx.save();
      ctx.fillStyle = `rgba(10,4,18,${0.32 * grow})`;
      ctx.fillRect(0, 0, W, H);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      for (const pass of [0, 1]) {
        ctx.strokeStyle = pass ? 'rgba(255,255,255,0.85)' : 'rgba(0,0,0,0.45)';
        ctx.lineWidth = pass ? 1.4 : 3.2;
        for (const line of c.lines) {
          ctx.beginPath();
          const n = Math.max(2, Math.ceil(line.length * grow));
          for (let i = 0; i < n; i++) {
            const [x, y] = line[i];
            if (i === 0) ctx.moveTo(x + pass * 0.5, y + pass * 0.5);
            else ctx.lineTo(x + pass * 0.5, y + pass * 0.5);
          }
          ctx.stroke();
        }
      }
      // the shattered spot where the glove landed
      const hole = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, 40);
      hole.addColorStop(0, 'rgba(255,255,255,0.7)');
      hole.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = hole;
      ctx.beginPath();
      ctx.arc(c.x, c.y, 40, 0, Math.PI * 2);
      ctx.fill();
      if (g.phase !== 'done') {
        const a = clamp((u - 120) / 200, 0, 1);
        const sc = calm ? 1 : 1 + Math.max(0, 0.35 - a * 0.35);
        ctx.translate(W / 2, H * 0.26);
        ctx.scale(sc, sc);
        ctx.rotate(calm ? 0 : -0.06);
        ctx.globalAlpha = a;
        ctx.font = font(900, clamp(Math.round(H * 0.16), 40, 92));
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 8;
        ctx.strokeStyle = '#140820';
        ctx.strokeText('K.O.!', 0, 0);
        ctx.fillStyle = GOLD;
        ctx.fillText('K.O.!', 0, 0);
      }
      ctx.restore();
      ctx.textBaseline = 'alphabetic';
    }

    function drawTunnel(ctx, tier, calm) {
      const SIDES = 8;
      const R = 4.2;
      const GAP = 3;
      const off = g.travel % GAP;
      const pal = palette();
      const b = beat();
      ctx.lineWidth = 1;
      for (let i = 0; i < SIDES; i++) {
        const th = (i / SIDES) * Math.PI * 2 + g.twist;
        const a = proj3(Math.cos(th) * R, Math.sin(th) * R, 60);
        const c = proj3(Math.cos(th) * R, Math.sin(th) * R, 1.2);
        const grad = ctx.createLinearGradient(a.x, a.y, c.x, c.y);
        grad.addColorStop(0, 'rgba(155,123,255,0)');
        grad.addColorStop(1, `rgba(155,123,255,${0.55 + b * 0.2})`);
        ctx.strokeStyle = grad;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(c.x, c.y);
        ctx.stroke();
      }
      // rings rushing toward you, coloured in turn; they swell gently on the beat
      for (let j = 20; j >= 0; j--) {
        const z = j * GAP - off + 1.2;
        if (z < 1.2) continue;
        const fade = Math.min(1, (60 - z) / 25) * Math.min(1, (z - 1.2) / 2);
        if (fade <= 0) continue;
        const idx = Math.floor((g.travel + 1000 * GAP - z) / GAP + 0.5);
        ctx.strokeStyle = pal[((idx % 3) + 3) % 3];
        ctx.globalAlpha = fade * (0.4 + tier * 0.08 + b * 0.15);
        ctx.lineWidth = Math.max(1, (6 + b * 4) / z);
        ctx.beginPath();
        const rr = R * (1 + b * 0.03);
        for (let i = 0; i <= SIDES; i++) {
          const th = (i / SIDES) * Math.PI * 2 + g.twist + (calm ? 0 : z * 0.012);
          const p = proj3(Math.cos(th) * rr, Math.sin(th) * rr, z);
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      // a soft glow at the far end (steady, never flashing)
      const c = proj3(0, 0, 60);
      const glow = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, 100 + tier * 16 + b * 20);
      glow.addColorStop(0, `rgba(255,77,157,${0.2 + tier * 0.05})`);
      glow.addColorStop(1, 'rgba(255,77,157,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, W, H);
    }

    function polygon(ctx, n, r, rot, inner) {
      ctx.beginPath();
      for (let i = 0; i < n * (inner ? 2 : 1); i++) {
        const rr = inner && i % 2 ? r * inner : r;
        const a = rot + (i / (n * (inner ? 2 : 1))) * Math.PI * 2 - Math.PI / 2;
        if (i === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
        else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      ctx.closePath();
    }
    function drawShape(ctx, s, p) {
      if (p.z <= NEAR_Z) return;
      const P = proj(p.yaw, p.pitch);
      const r = Math.max(3, Math.tan(p.size) * F);
      const col = palette()[s.hue % 3] || PAL[0];
      const near = clamp((s.z0 - p.z) / 6, 0, 1); // fade in from the far end
      const rot = (g.now / 1000) * s.spin;
      const hit = g.now - s.hitAt < 90;
      ctx.save();
      ctx.translate(P.x, P.y);
      ctx.globalAlpha = near;
      const halo = ctx.createRadialGradient(0, 0, r * 0.3, 0, 0, r * 2);
      halo.addColorStop(0, col + '55');
      halo.addColorStop(1, col + '00');
      ctx.fillStyle = halo;
      ctx.fillRect(-r * 3, -r * 3, r * 6, r * 6);
      ctx.fillStyle = hit ? '#ffffff' : col + 'cc';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1.2, r * 0.08);
      if (s.shape === 'diamond') polygon(ctx, 4, r, rot);
      else if (s.shape === 'prism') polygon(ctx, 3, r * 1.1, rot);
      else if (s.shape === 'hex') polygon(ctx, 6, r, rot);
      else if (s.shape === 'star') polygon(ctx, 5, r * 1.15, rot, 0.5);
      else {
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.arc(0, 0, r * 0.62, 0, Math.PI * 2, true);
      }
      ctx.fill('evenodd');
      ctx.stroke();
      ctx.fillStyle = GOLD;
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(1.5, r * 0.18), 0, Math.PI * 2);
      ctx.fill();
      if (s.maxHp > 1) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.35, -Math.PI / 2, -Math.PI / 2 + (s.hp / s.maxHp) * Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    function drawCrosshair(ctx) {
      const cx = W / 2;
      const cy = H / 2;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        ctx.moveTo(cx + dx * 4, cy + dy * 4);
        ctx.lineTo(cx + dx * 10, cy + dy * 10);
      }
      ctx.stroke();
      if (g.marks.length) {
        ctx.strokeStyle = GOLD;
        ctx.beginPath();
        for (const [dx, dy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
          ctx.moveTo(cx + dx * 6, cy + dy * 6);
          ctx.lineTo(cx + dx * 12, cy + dy * 12);
        }
        ctx.stroke();
      }
    }

    /** Red at the edges when you take damage. Never the whole screen. */
    function drawEdges(ctx) {
      const since = g.now - g.hurtAt;
      if (since < 350 && g.phase === 'run') {
        const a = 0.35 * (1 - since / 350);
        const grad = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42, W / 2, H / 2, Math.max(W, H) * 0.72);
        grad.addColorStop(0, 'rgba(255,40,60,0)');
        grad.addColorStop(1, `rgba(255,40,60,${a})`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);
      }
    }

    // ---------- the gorilla: an original cartoon bruiser in pink boxing gloves ----------
    // He runs at you down the tunnel (front view), pulls back a glove and punches the screen.
    function drawGorilla(ctx) {
      const calm = reduced();
      const total = calm ? KO_MS_CALM : KO_MS;
      const u = g.phase === 'done' ? total : g.now - g.koAt;
      const st = g.phase === 'done' ? 'crack' : koStage(u, calm);
      const T = u / 1000;
      const base = Math.min(W, H);
      // charge: from far down the tunnel to filling the screen
      const cf = calm ? 1 : clamp(u / (total * 0.36), 0, 1);
      const G = base * (0.12 + 0.88 * cf * cf);
      const cx = W / 2 + (calm ? 0 : Math.sin(T * 18) * G * 0.03 * (1 - cf));
      const cy = H / 2 + G * 0.35 - (calm ? 0 : Math.abs(Math.sin(T * 18)) * G * 0.04);
      const fur = '#3b3346';
      const furDark = '#2a2433';
      ctx.save();
      if (st === 'crack') ctx.globalAlpha = calm ? 0.8 : 0.85;
      ctx.translate(cx, cy);
      // shoulders and chest
      ctx.fillStyle = fur;
      ctx.beginPath();
      ctx.ellipse(0, G * 0.05, G * 0.55, G * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#7d6f8c';
      ctx.beginPath();
      ctx.ellipse(0, G * 0.12, G * 0.3, G * 0.26, 0, 0, Math.PI * 2);
      ctx.fill();
      // head
      const hy = -G * 0.38;
      ctx.fillStyle = fur;
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(s * G * 0.22, hy + G * 0.02, G * 0.07, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.ellipse(0, hy, G * 0.24, G * 0.22, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#b9a7cc';
      ctx.beginPath();
      ctx.ellipse(0, hy + G * 0.07, G * 0.16, G * 0.12, 0, 0, Math.PI * 2);
      ctx.fill();
      // pink headband
      ctx.fillStyle = '#ff4d9d';
      ctx.fillRect(-G * 0.235, hy - G * 0.13, G * 0.47, G * 0.05);
      // grumpy brow, eyes, nostrils, roar
      ctx.fillStyle = furDark;
      ctx.beginPath();
      ctx.ellipse(0, hy - G * 0.045, G * 0.17, G * 0.035, 0, 0, Math.PI * 2);
      ctx.fill();
      for (const s of [-1, 1]) {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(s * G * 0.07, hy - G * 0.005, G * 0.03, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#120a18';
        ctx.beginPath();
        ctx.arc(s * G * 0.065, hy, G * 0.015, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = furDark;
        ctx.beginPath();
        ctx.arc(s * G * 0.025, hy + G * 0.05, G * 0.012, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#3a0a24';
      ctx.beginPath();
      ctx.ellipse(0, hy + G * 0.115, G * 0.07, st === 'charge' ? G * 0.025 : G * 0.04, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-G * 0.05, hy + G * 0.09, G * 0.1, G * 0.014);
      // gloves: pumping while he runs, one pulled back on the windup, one huge in your face on the smash
      const glove = (x, y, r) => {
        const gg = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
        gg.addColorStop(0, '#ff9cc8');
        gg.addColorStop(1, '#e83e8c');
        ctx.fillStyle = gg;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#5a0630';
        ctx.lineWidth = Math.max(2, r * 0.06);
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(x - r * 0.55, y + r * 0.72, r * 1.1, r * 0.3);
      };
      const pump = calm ? 0 : Math.sin(T * 18);
      if (st === 'charge') {
        glove(-G * 0.48, -G * 0.02 + pump * G * 0.08, G * 0.15);
        glove(G * 0.48, -G * 0.02 - pump * G * 0.08, G * 0.15);
      } else if (st === 'windup') {
        glove(-G * 0.42, G * 0.0, G * 0.16);
        glove(G * 0.62, -G * 0.28, G * 0.14);
      } else {
        glove(-G * 0.45, G * 0.02, G * 0.16);
        glove(G * 0.5, -G * 0.08, G * 0.15);
      }
      ctx.restore();
      if (st === 'smash' && !calm) {
        // the punch: a glove rushing at the camera
        const f = clamp((u - total * 0.46) / (total * 0.08), 0, 1);
        const r = base * (0.12 + f * 0.6);
        ctx.save();
        const x = W * 0.52;
        const y = H * 0.5;
        const gg = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
        gg.addColorStop(0, '#ffb3d6');
        gg.addColorStop(1, '#e83e8c');
        ctx.fillStyle = gg;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#5a0630';
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.restore();
      }
    }

    // ---------- HUD: the timer is the score, big and top-middle ----------
    function drawHud(ctx) {
      if (g.phase === 'idle' || g.phase === 'done') return;
      if (g.crack) return; // the punched screen has the stage to itself (the time shows on the results)
      const ms = g.phase === 'ko' ? g.stats.survived : g.now;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      const big = clamp(Math.round(H * 0.1), 34, 56);
      ctx.font = font(900, big);
      ctx.shadowColor = 'rgba(255,77,157,0.85)';
      ctx.shadowBlur = 16;
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(20,8,32,0.9)';
      ctx.lineJoin = 'round';
      ctx.strokeText(fmtTimer(ms), W / 2, 12 + big);
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(fmtTimer(ms), W / 2, 12 + big);
      // health, under the timer
      const hw = Math.min(240, W * 0.34);
      const hx = W / 2 - hw / 2;
      const hy = 24 + big;
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fillRect(hx, hy, hw, 7);
      const hp = g.hp / HP_MAX;
      ctx.fillStyle = hp > 0.5 ? '#3ddc84' : hp > 0.25 ? '#ffb020' : '#ff4d6d';
      ctx.fillRect(hx, hy, hw * hp, 7);
      ctx.font = font(700, 11);
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      const best = typeof opts.getBests === 'function' ? opts.getBests(g.game) : null;
      const bestTxt = best && best.time ? ` · ${t('rush.bestShort', null, 'BEST')} ${fmtClock(best.time)}` : '';
      // for a moment after a new level, that line says so (small, under the timer, far from the crosshair)
      if (g.levelUp && g.phase === 'run' && g.now - g.levelUp.at < 1800) {
        ctx.font = font(900, 12);
        ctx.fillStyle = GOLD;
        ctx.fillText(t('rush.levelUp', { n: g.levelUp.n }, 'LEVEL {n} · HARDER').replace('{n}', String(g.levelUp.n)), W / 2, hy + 22);
      } else ctx.fillText(gameName(g.game).toUpperCase() + bestTxt, W / 2, hy + 22);
      if (g.callout) {
        const life = g.callout.big ? 1400 : 800;
        const a = (g.now - g.callout.at) / life;
        const scale = reduced() ? 1 : 1 + Math.max(0, 0.2 - a) * 2;
        // small and right under the timer: it never reaches the crosshair
        ctx.translate(W / 2, hy + 44);
        ctx.scale(scale, scale);
        ctx.globalAlpha = a < 0.6 ? 1 : Math.max(0, (1 - a) / 0.4);
        ctx.font = font(900, g.callout.big ? 20 : 17);
        ctx.lineWidth = 4;
        ctx.strokeStyle = 'rgba(20,8,32,0.9)';
        ctx.strokeText(g.callout.text.toUpperCase(), 0, 0);
        ctx.fillStyle = g.callout.bad ? '#ff8fa3' : GOLD;
        ctx.fillText(g.callout.text.toUpperCase(), 0, 0);
      }
      ctx.restore();
    }

    // ---------- the message layer ----------
    const gameName = (k) => ({ endless: tr('rx.endless', null, 'Endless'), switch: tr('rx.switch', null, 'Switch'), track: tr('rx.track', null, 'Track'), micro: tr('rx.micro', null, 'Micro') })[k];
    const gameHint = (k) =>
      ({
        endless: tr('rush.surviveAsLongAs', null, 'Survive as long as you can. It never stops getting harder. 10:00 is a major achievement.'),
        switch: tr('rush.severalToughTargetsAt', null, 'Several tough targets at once, closing in. Kill them back to back.'),
        track: tr('rush.weavingCometsThatTake', null, 'Weaving comets that take many hits. Stay on them.'),
        micro: tr('rush.smallShapesRightBy', null, 'Small shapes right by your crosshair. Tiny, careful moves.'),
      })[k];
    const fmtRate = (v) => (isNum(v) ? Math.round(v * 100) + '%' : '–');

    function chips() {
      return h(
        'div',
        { class: 'rush-chips' },
        h(
          'div',
          { class: 'seg rush-seg', role: 'group', 'aria-label': t('rush.gameLabel', null, 'Mode') },
          GAMES.map((k) =>
            h('button', {
              class: 'seg-btn' + (k === game ? ' on' : ''),
              type: 'button',
              'aria-pressed': k === game ? 'true' : 'false',
              'data-game': k,
              text: gameName(k),
              onclick: () => {
                game = k;
                if (typeof opts.onPrefs === 'function') opts.onPrefs({ game });
                g = fresh();
                paint();
              },
            })
          )
        )
      );
    }
    function sensRow() {
      const out = h('output', { class: 'rx-sens-val', text: (opts.getSens ? opts.getSens() : 1).toFixed(2) });
      const id = 'rx-sens-' + Math.random().toString(36).slice(2, 7);
      const sens = h('input', { type: 'range', min: '0.2', max: '3', step: '0.05', value: String(opts.getSens ? opts.getSens() : 1), id, 'aria-label': t('rush.sens', null, 'Mouse sensitivity') });
      sens.addEventListener('input', () => {
        const v = Math.max(0.2, Math.min(3, Number(sens.value) || 1));
        if (opts.setSens) opts.setSens(v);
        out.textContent = v.toFixed(2);
      });
      return h('label', { class: 'rx-sens', for: id }, h('span', { text: t('rush.sens', null, 'Mouse sensitivity') }), sens, out);
    }
    function bestLine(k) {
      const b = typeof opts.getBests === 'function' ? opts.getBests(k) : null;
      if (!b || !b.time) return null;
      return h('span', { class: 'rx-pad-sub rush-small', text: tr('rush.bestTimeLine', { time: fmtClock(b.time), v: b.badge ? tr('rx.club', null, ' · ★ 10:00 club') : '' }, 'Best time {time}{v}') });
    }

    function paint() {
      arena.dataset.phase = g.phase;
      msg.replaceChildren();
      const go = (label) => h('button', { class: 'btn rush-go', type: 'button', text: label, onclick: start });
      if (g.phase === 'idle') {
        msg.append(
          ...[
            h('strong', { class: 'rx-pad-title rush-title', text: 'Neon Rush' }),
            h('span', { class: 'rx-pad-sub', text: gameHint(game) }),
            chips(),
            go(t('rush.start', null, 'Start') + tr('mg.space', null, ' · Space')),
            bestLine(game),
            opts.compact ? null : h('span', { class: 'rx-pad-sub rush-small', text: t('rush.how3', null, 'Hold to fire, infinite ammo. Shapes that reach you cost health; every kill heals a little. R restarts, Esc pauses.') }),
            opts.compact ? null : sensRow(),
          ].filter(Boolean)
        );
      } else if (g.phase === 'paused') {
        msg.append(
          h('strong', { class: 'rx-pad-title', text: t('rush.paused', null, 'Paused') }),
          h('span', { class: 'rx-pad-sub', text: tr('rush.health', { now: fmtTimer(g.now), hp: Math.ceil(g.hp) }, '{now} · health {hp}') }),
          h(
            'div',
            { class: 'rx-start' },
            h('button', { class: 'btn', type: 'button', 'data-act': 'resume', text: t('rush.resume', null, 'Keep going'), onclick: resume }),
            h('button', { class: 'btn btn-quiet', type: 'button', 'data-act': 'stop', text: t('rush.stop', null, 'Stop'), onclick: () => { g = fresh(); release(); paint(); draw(); } })
          )
        );
      } else if (g.phase === 'done') {
        const s = g.summary;
        const r = g.result || {};
        const best = typeof opts.getBests === 'function' ? opts.getBests(s.game) : null;
        const tiles = [
          [t('rush.kills', null, 'Kills'), String(s.pops)],
          [t('rush.bestStreak', null, 'Best streak'), String(s.bestCombo)],
          [t('rush.accuracy', null, 'Accuracy'), fmtRate(s.accuracy)],
          [t('rush.bestTime', null, 'Best time'), best && best.time ? fmtClock(best.time) : fmtClock(s.survived)],
        ];
        msg.append(
          ...[
            h('span', { class: 'rush-kicker', text: `${gameName(s.game)} · ${t('rush.koBy', null, 'K.O. by the gorilla')}` }),
            h('strong', { class: 'rx-pad-title rush-time', text: fmtTimer(s.survived) }),
            r.badge ? h('span', { class: 'rush-best rush-badge', text: tr('rush.majorAchievementMinutesSurvived', null, '★ Major achievement: 10 minutes survived') }) : null,
            r.newBestTime ? h('span', { class: 'rush-best', text: t('rush.newBestTime', null, 'New best time!') }) : null,
            h('div', { class: 'rx-tiles' }, tiles.map(([k, v]) => h('div', { class: 'rx-tile' }, h('span', { text: k }), h('strong', { text: v })))),
            go(t('rush.again', null, 'Go again') + tr('mg.space', null, ' · Space')),
            chips(),
          ].filter(Boolean)
        );
      }
      if (g.phase !== 'run' && g.phase !== 'ko') requestAnimationFrame(() => g.phase !== 'run' && g.phase !== 'ko' && canvas.isConnected && draw()); // one still picture
    }

    const api = {
      paint,
      stop,
      pause,
      running: () => g.phase === 'run' || g.phase === 'ko',
      phase: () => g.phase,
      /** Screenshots only: fast-forward a running game by `ms` in 50 ms steps, drawing once. */
      _skip(ms, keepAlive) {
        if (g.phase !== 'run' && g.phase !== 'ko') return;
        const was = g.firing;
        for (let k = 0; k < ms; k += 50) {
          if (g.phase === 'run') {
            // a stand-in player: keeps shooting at the nearest shape so the run survives
            const s = g.shapes.map((x) => ({ x, p: shapeAt(x, g.now) })).filter((o) => o.p.z > NEAR_Z).sort((a, b) => a.p.z - b.p.z)[0];
            if (s) {
              g.yaw = clamp(s.p.yaw, -YAW_MAX, YAW_MAX);
              g.pitch = clamp(s.p.pitch, -PITCH_MAX, PITCH_MAX);
            }
            g.firing = true;
            if (keepAlive !== false) g.hp = Math.max(g.hp, 60);
          }
          advance(50);
          if (g.phase !== 'run' && g.phase !== 'ko') return;
        }
        g.firing = was;
        draw();
      },
      /** Screenshots only: health runs out now. */
      /** Screenshots only: let time run without shooting (shapes pile up), health kept. */
      _idle(ms) {
        if (g.phase !== 'run') return;
        for (let k = 0; k < ms; k += 50) {
          g.firing = false;
          g.hp = Math.max(g.hp, 60);
          advance(50);
        }
        draw();
      },
      _die() {
        if (g.phase !== 'run') return;
        g.hp = 0;
        advance(0);
        draw();
      },
    };
    window.ScoutRush.last = api;
    return api;
  }

  window.ScoutRush = { Core, mount };
})();
