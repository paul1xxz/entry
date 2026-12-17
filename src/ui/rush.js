(function () {
  'use strict';
  // "Range": Neon Rush, an abstract stim-style aim game on one canvas.
  //
  // You fly down an endless neon tunnel in Scoutboard's colours. Abstract shapes
  // (diamonds, prisms, hexes, rings, stars: Scoutboard's own drawings) stream toward
  // you; pop them before they pass. Hold the mouse button for an automatic rifle with
  // infinite ammo (no reload): the first shot is exact, a long spray spreads and climbs
  // a little. Pops build a combo; every 5 raises the multiplier (up to x8) and the
  // tunnel speeds up. A shape that gets past you breaks the combo.
  //
  // Modes: Endless (the default): survive as long as you can; it keeps getting harder,
  // shapes that reach you cost health, and from 1:00 obstacles drift across the tunnel
  // (keep your crosshair off them). Switch: several tough targets at once; kill them in
  // quick succession for switch bonuses, wasted shots cost points. Plus three short timed
  // games: Flick, Track, Micro (30 or 60 seconds).
  //
  // Light: the one requestAnimationFrame loop runs only while a run is playing. Idle,
  // paused or finished, one still picture is drawn and nothing ticks.
  // Safety: no full-screen flashes (hit effects are small and local); with
  // prefers-reduced-motion the tunnel is slower, does not twist and nothing shakes.

  // ---------- pure parts (also loaded by test/rush.test.js under node) ----------
  const GAMES = ['endless', 'switch', 'flick', 'track', 'micro'];
  const TIMED = ['flick', 'track', 'micro'];
  const isEndless = (game) => game === 'endless' || game === 'switch';
  const SECONDS = [30, 60];
  const MULT_STEP = 5; // pops per multiplier step
  const MULT_MAX = 8;
  const NEAR_Z = 1.6; // a shape this close has got past you
  const DEG = Math.PI / 180;
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const SHAPES = ['diamond', 'prism', 'hex', 'ring', 'star'];

  // per game: how shapes are born and how much they are worth
  const RULES = {
    flick: { z0: 34, speed: 15, r: 0.95, hp: 1, spread: [30, 17], every: 620, maxAlive: 4, pop: 100, hit: 0, wobble: 0 },
    track: { z0: 30, speed: 4.2, r: 1.15, hp: 9, spread: [22, 12], every: 1900, maxAlive: 2, pop: 250, hit: 12, wobble: 1 },
    micro: { z0: 20, speed: 6.5, r: 0.34, hp: 1, spread: [7, 5], every: 700, maxAlive: 2, pop: 150, hit: 0, wobble: 0 },
  };

  /** The combo multiplier: 1, then +1 every 5 pops in a row, up to 8. */
  function multiplier(combo) {
    const c = isNum(combo) && combo > 0 ? Math.floor(combo) : 0;
    return Math.min(MULT_MAX, 1 + Math.floor(c / MULT_STEP));
  }
  /** How far into the current multiplier step the combo is (0..1); 1 at the top. */
  function multProgress(combo) {
    const c = isNum(combo) && combo > 0 ? Math.floor(combo) : 0;
    if (multiplier(c) >= MULT_MAX) return 1;
    return (c % MULT_STEP) / MULT_STEP;
  }
  /**
   * Points for one event. kind: 'pop' | 'hit'. A perfect (centre) pop is worth 1.5x.
   * Points are multiplied by the multiplier of the combo *before* this pop.
   */
  function points(game, kind, perfect, combo) {
    const R = RULES[game] || RULES.flick;
    const base = kind === 'pop' ? R.pop * (perfect ? 1.5 : 1) : kind === 'hit' ? R.hit : 0;
    return Math.round(base * multiplier(combo));
  }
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
    const sx = R.spread[0];
    const sy = R.spread[1];
    let a0 = (r() * 2 - 1) * sx;
    let e0 = (r() * 2 - 1) * sy;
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
      // a little forgiveness for the tiny micro shapes
      const reach = p.size * 1.08 + 0.12 * DEG;
      if (d <= reach && (!best || p.z < best.z)) best = { index, perfect: d <= p.size * 0.4, z: p.z };
    });
    return best ? { index: best.index, perfect: best.perfect } : null;
  }

  /** A finished run. stats: { game, seconds, survived (ms, endless modes), shots, hits, pops, perfects, bestCombo, escapes, score, wasted, switches }. */
  function summarizeRush(stats) {
    const s = stats && typeof stats === 'object' ? stats : {};
    const n = (v) => (isNum(v) && v > 0 ? Math.floor(v) : 0);
    const shots = n(s.shots);
    const hits = Math.min(n(s.hits), shots);
    const pops = n(s.pops);
    const perfects = Math.min(n(s.perfects), pops);
    return {
      game: GAMES.includes(s.game) ? s.game : 'flick',
      seconds: isEndless(s.game) ? null : s.seconds === 60 ? 60 : 30,
      survived: isEndless(s.game) ? n(s.survived) : null,
      wasted: n(s.wasted),
      switches: n(s.switches),
      score: n(s.score),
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


  // ---------- Endless and Switch: one difficulty curve, tuned by simulation ----------
  // Tuning (checked in test/rush.test.js with survivalSim): players are modelled by how long
  // they take to kill one shape (`kill`, s), how cleanly (`clean`, share of attempts that land)
  // and how well they keep off obstacles (`dodge`, 0..1). With
  //   beginner { kill 1.35, clean 0.85, dodge 0.2 }  → about 0:40
  //   decent   { kill 0.95, clean 0.92, dodge 0.45 } → about 1:45
  //   good     { kill 0.68, clean 0.96, dodge 0.7 }  → about 5:00
  //   great    { kill 0.56, clean 0.97, dodge 0.8 }  → about 6:30 (still short of 10:00)
  //   elite    { kill 0.47, clean 0.985, dodge 0.88 } → just past 10:00, the major achievement.
  // These profiles are assumptions about real players, not measurements; retune RATE if real
  // runs land elsewhere. Shapes arrive at RATE (per second, linear between anchors, then on the
  // last slope), each that reaches you costs escape health, each pop heals HEAL. Obstacles start
  // at 1:00 nearly harmless and are hard by 5:00.
  const HP_MAX = 100;
  const HEAL = 0.8;
  const OBSTACLES_FROM = 60;
  const MILESTONES = [60, 120, 300, 600];
  const RATE = [[0, 0.75], [20, 0.95], [70, 1.2], [290, 1.62], [520, 2.0], [800, 2.6]];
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
   * Difficulty at `sec` seconds survived: rate (shapes/s), spawnMs, speed (×), size (×),
   * escape (health per shape that reaches you), points (× for pops), tough (share of 3-hit
   * shapes) and obstacles { count, dps (health/s while your crosshair is on one), r (deg), speed (deg/s) }.
   */
  function endlessAt(sec) {
    const s = Math.max(0, isNum(sec) ? sec : 0);
    const rate = anchored(RATE, s);
    const o = s >= OBSTACLES_FROM ? Math.min(1, (s - OBSTACLES_FROM) / 240) : 0;
    const on = s >= OBSTACLES_FROM;
    return {
      rate,
      spawnMs: Math.round(1000 / rate),
      speed: 1 + s / 900,
      size: Math.max(0.55, 1 - s / 900),
      escape: 9 + s / 75,
      points: 1 + s / 90,
      tough: s >= 120 ? Math.min(0.35, (s - 120) / 600) : 0,
      obstacles: on
        ? { count: 1 + Math.floor(o * 3 + Math.max(0, s - 300) / 150), dps: 1.5 + 12 * o * o + Math.max(0, s - 300) / 50, r: 2.2 + 3 * o, speed: 4 + 12 * o }
        : { count: 0, dps: 0, r: 0, speed: 0 },
    };
  }
  /** Points for surviving one more second at `sec`: grows with time. */
  const timePoints = (sec) => Math.round(10 * (1 + Math.max(0, sec) / 60));
  /** The milestone (s) crossed going from prev to now (seconds), or null. */
  function milestoneCrossed(prev, now) {
    for (const m of MILESTONES) if (prev < m && now >= m) return m;
    return null;
  }
  /** mm:ss */
  function fmtClock(ms) {
    const s = Math.max(0, Math.floor((isNum(ms) ? ms : 0) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  /** Expected survival (seconds) of a modelled player on the curve above. Deterministic (expected values). */
  function survivalSim(p, cap) {
    const limit = cap || 1500;
    const dt = 0.1;
    let hp = HP_MAX;
    let t = 0;
    while (hp > 0 && t < limit) {
      const c = endlessAt(t);
      const window = 2.27 / c.speed; // seconds from a shape's birth to reaching you (Flick's base)
      const share = Math.min(1, 1 / p.kill / c.rate);
      const inTime = 1 / (1 + Math.exp(-(window - p.kill) / 0.12));
      const pk = share * inTime * p.clean;
      hp -= c.rate * dt * (1 - pk) * c.escape;
      hp = Math.min(HP_MAX, hp + c.rate * dt * pk * HEAL);
      const ob = c.obstacles;
      const exposure = Math.min(0.9, ob.count * (ob.r / 3) * 0.04 * (ob.speed / 10 + 0.5) * (1 - p.dodge));
      hp -= ob.dps * exposure * dt;
      t += dt;
    }
    return Math.round(t * 10) / 10;
  }

  // Switch: several tough targets hover ahead and slowly close in.
  const SWITCH_WINDOW = 1200; // ms: a kill this soon after the last one earns a switch bonus
  const WASTE_MS = 250; // ms after a kill: misses in here are wasted shots (overkill)
  const WASTE_POINTS = 10;
  /** Switch difficulty at `sec`: alive targets, hits to kill, approach speed (m/s), weave (deg), escape damage, heal per kill, points ×. */
  function switchAt(sec) {
    const s = Math.max(0, isNum(sec) ? sec : 0);
    return {
      alive: Math.min(7, 3 + Math.floor(s / 50)),
      hp: Math.min(7, 3 + Math.floor(s / 80)),
      speed: 0.55 + s / 260,
      weave: Math.min(14, 4 + s / 25),
      escape: 14 + s / 30,
      heal: 2,
      points: 1 + s / 90,
    };
  }
  /** Switch bonus for a kill `gapMs` after the previous kill: up to 200, nothing after SWITCH_WINDOW. */
  function switchBonus(gapMs) {
    if (!isNum(gapMs) || gapMs < 0 || gapMs > SWITCH_WINDOW) return 0;
    return Math.round(200 * (1 - gapMs / SWITCH_WINDOW));
  }
  /** Is a miss at `t` a wasted shot (fired into a target that just died)? */
  const isWasted = (t, lastKillAt) => isNum(lastKillAt) && t - lastKillAt >= 0 && t - lastKillAt <= WASTE_MS;

  // Hype: pops fill a meter; full meter = FRENZY_MS of double points and golden shapes.
  const HYPE_PER_POP = 0.08;
  const FRENZY_MS = 6000;
  /** Hype after a pop (perfects count 1.5×), 0..1. */
  const hypeAfter = (h, perfect) => Math.min(1, (isNum(h) ? h : 0) + HYPE_PER_POP * (perfect ? 1.5 : 1));
  /** Colour tier for a combo: 0 calm, 1 warm (10+), 2 hot (25+), 3 blazing (50+). */
  const comboTier = (c) => (c >= 50 ? 3 : c >= 25 ? 2 : c >= 10 ? 1 : 0);

  const Core = { GAMES, TIMED, isEndless, HP_MAX, HEAL, OBSTACLES_FROM, MILESTONES, RATE, endlessAt, timePoints, milestoneCrossed, fmtClock, survivalSim, SWITCH_WINDOW, WASTE_MS, WASTE_POINTS, switchAt, switchBonus, isWasted, HYPE_PER_POP, FRENZY_MS, hypeAfter, comboTier, SECONDS, RULES, SHAPES, MULT_STEP, MULT_MAX, NEAR_Z, multiplier, multProgress, points, level, spawnEvery, spawnShape, shapeAt, hitShape, summarizeRush };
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
  const CALLOUTS = { 10: 'Nice', 20: 'Heating up', 25: 'On fire', 40: 'Blazing', 50: 'Unreal', 75: 'Untouchable', 100: 'Transcendent', 150: 'Ascended', 200: 'Beyond' };

  // Colours per combo tier (calm, warm, hot, blazing): the tunnel and sparks shift as you heat up.
  const TIER_PAL = [
    ['#ff4d9d', '#9b7bff', '#2fd9ff'],
    ['#ff4d9d', '#ff8a3d', '#9b7bff'],
    ['#ff5a36', '#ffb020', '#ff4d9d'],
    ['#ffd166', '#ffffff', '#ff4d9d'],
  ];
  const FRENZY_PAL = ['#ffd166', '#ff9f1c', '#fff1a8'];
  const BEAT_MS = 469; // a steady 128 bpm pulse (visual only)
  const MAX_PARTS = 320;
  const MAX_POPS = 40;
  const DANCES = {
    wiggle: 1400, robot: 1800, spin: 1200, sway: 1600, jump: 1300, flop: 2200, point: 1300, eek: 700, flinch: 450, wave: 1600,
  };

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
    let seconds = opts.seconds === 60 ? 60 : 30;

    function fresh() {
      return {
        phase: 'idle', // idle | run | paused | done
        game,
        seconds,
        now: 0,
        left: seconds * 1000,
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
        pops: [], // floating score text, flying to the score
        callout: null,
        shake: 0,
        travel: 0, // how far the tunnel has scrolled
        twist: 0,
        combo: 0,
        marks: [],
        stats: { game, seconds, survived: 0, shots: 0, hits: 0, pops: 0, perfects: 0, bestCombo: 0, escapes: 0, score: 0, wasted: 0, switches: 0 },
        summary: null,
        result: null,
        locked: false,
        noLock: false,
        // endless modes
        hp: HP_MAX,
        hurtAt: -1e9,
        touching: false,
        obstacles: [],
        nextObstacle: 0,
        lastSec: 0,
        hype: 0,
        frenzyUntil: -1,
        lastKillAt: null,
        nearAt: -1e9,
        bot: { move: 'aim', at: 0, until: 0, recoil: 0, look: 0 },
        scoreShown: 0,
      };
    }
    g = fresh();
    const frenzy = () => g.now < g.frenzyUntil;
    const palette = () => (frenzy() ? FRENZY_PAL : TIER_PAL[comboTier(g.combo)]);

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
      g.nextSpawn = 250;
      g.nextObstacle = OBSTACLES_FROM * 1000;
      dance('wave', 900);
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
    function finish() {
      stopLoop();
      g.phase = 'done';
      g.firing = false;
      if (!isEndless(g.game)) g.left = 0;
      g.stats.survived = Math.round(g.now);
      g.summary = summarizeRush(g.stats);
      g.result = null;
      if (g.summary.shots > 0 && typeof opts.onResult === 'function') g.result = opts.onResult(g.summary) || null;
      const best = !!(g.result && (g.result.newBest || g.result.newBestTime));
      g.bot = { move: best ? 'jump' : isEndless(g.game) ? 'flop' : 'sway', at: g.now - (best ? 500 : 1500), until: Infinity, recoil: 0, look: 0 };
      release();
      draw();
      paint();
    }
    function stop() {
      stopLoop();
      release();
      g = fresh();
    }
    function dance(move, ms) {
      const b = g.bot;
      // a dance in progress isn't cut short by a smaller reaction
      if (b.until > g.now && (move === 'eek' || move === 'flinch') && b.move !== 'aim' && b.move !== 'eek' && b.move !== 'flinch') return;
      g.bot = { ...b, move, at: g.now, until: g.now + (ms || DANCES[move] || 1200) };
    }
    function callout(text, opt) {
      g.callout = { text, at: g.now, bad: !!(opt && opt.bad), big: !!(opt && opt.big) };
    }

    function step(now) {
      frame = 0;
      if (!canvas.isConnected) return stop();
      if (g.phase !== 'run') return;
      const dt = g.last ? Math.min(60, now - g.last) : 0;
      g.last = now;
      advance(dt);
      if (g.phase !== 'run') return;
      draw();
      frame = requestAnimationFrame(step);
    }

    /** Moves the run forward by dt ms (also used to fast-forward for the vault screenshots). */
    function advance(dt) {
      g.now += dt;
      const sec = g.now / 1000;
      const endless = isEndless(g.game);
      if (!endless) g.left -= dt;
      const calm = reduced();
      const mult = multiplier(g.combo);
      g.travel += (dt / 1000) * (calm ? 6 : 11 + mult * 2.2 + (frenzy() ? 8 : 0) + (endless ? Math.min(10, sec / 30) : 0));
      if (!calm) g.twist += (dt / 1000) * (0.12 + mult * 0.03 + (frenzy() ? 0.2 : 0));
      // fire: infinite ammo, never reloads
      while (g.firing && g.now >= g.nextShot && (endless || g.left > 0)) shoot();
      // spawn
      if (g.now >= g.nextSpawn) spawn(sec);
      // shapes that got past you
      g.shapes = g.shapes.filter((s) => {
        if (shapeAt(s, g.now).z > NEAR_Z) return true;
        g.stats.escapes += 1;
        if (g.combo >= MULT_STEP) callout(t('rush.comboLost', null, 'Combo lost'), { bad: true });
        g.combo = 0;
        if (endless) {
          const dmg = g.game === 'switch' ? switchAt(sec).escape : endlessAt(sec).escape;
          hurt(dmg);
        }
        return false;
      });
      if (g.game === 'endless') obstacles(dt, sec);
      // time survived: points every second, milestones
      if (endless) {
        const whole = Math.floor(sec);
        if (whole > g.lastSec) {
          for (let k = g.lastSec + 1; k <= whole; k++) g.stats.score += timePoints(k);
          const m = milestoneCrossed(g.lastSec, whole);
          if (m) milestone(m);
          g.lastSec = whole;
        }
      }
      // effects
      const k = dt / 1000;
      g.parts = g.parts.filter((p) => (p.life -= dt) > 0);
      for (const p of g.parts) {
        p.x += p.vx * k;
        p.y += p.vy * k;
        p.vy += (p.g || 0) * k;
        p.vx *= 0.92;
        p.vy *= 0.92;
        p.rot += p.vr * k;
      }
      g.rings = g.rings.filter((r) => g.now - r.at < (r.life || 420));
      g.pops = g.pops.filter((p) => g.now - p.at < 900);
      g.marks = g.marks.filter((m) => g.now - m.at < 160);
      if (g.callout && g.now - g.callout.at > (g.callout.big ? 1800 : 1200)) g.callout = null;
      g.shake = Math.max(0, g.shake - dt / 180);
      g.bot.recoil = Math.max(0, g.bot.recoil - dt / 90);
      if (g.bot.until <= g.now && g.bot.move !== 'aim') g.bot = { ...g.bot, move: 'aim' };
      g.scoreShown += (g.stats.score - g.scoreShown) * Math.min(1, k * 10);
      // fire trail around the crosshair on a hot streak
      if (!calm && comboTier(g.combo) >= 2 && Math.random() < 0.6) {
        const P = palette();
        g.parts.push({ x: W / 2 + (Math.random() * 2 - 1) * 10, y: H / 2 + 8, vx: (Math.random() * 2 - 1) * 30, vy: -60 - Math.random() * 80, g: -40, life: 380, max: 380, col: P[Math.floor(Math.random() * 3)], size: 3 + Math.random() * 3, rot: 0, vr: 4, flame: true });
      }
      if (g.parts.length > MAX_PARTS) g.parts.splice(0, g.parts.length - MAX_PARTS);
      if (endless && g.hp <= 0) return finish();
      if (!endless && g.left <= 0) return finish();
    }

    function hurt(dmg) {
      g.hp = Math.max(0, g.hp - dmg);
      if (g.now - g.hurtAt > 350) {
        g.hurtAt = g.now; // the red edge shows at most about three times a second
        dance('flinch');
      }
      if (!reduced()) g.shake = Math.min(1, g.shake + 0.25);
    }

    function milestone(m) {
      const text = m >= 600 ? '10:00 · MAJOR ACHIEVEMENT' : `${fmtClock(m * 1000)} SURVIVED`;
      callout(text, { big: true });
      const P = palette();
      for (let i = 0; i < (reduced() ? 1 : 3); i++) burst(W / 2 + (i - 1) * 120, H * 0.3, P[i % 3], 18, 360);
      g.rings.push({ x: W / 2, y: H * 0.28, at: g.now, col: GOLD, r0: 30, life: 900 });
      dance(m >= 300 ? 'robot' : 'jump', m >= 300 ? 2200 : 1500);
    }

    function spawn(sec) {
      const lvl = level(g.now);
      const fz = frenzy();
      if (g.game === 'switch') {
        const c = switchAt(sec);
        const alive = g.shapes.filter((s) => s.hp > 0).length;
        if (alive < c.alive) {
          const r = Math.random;
          g.shapes.push({ game: 'switch', shape: SHAPES[Math.floor(r() * SHAPES.length)], hue: fz && r() < 0.3 ? -1 : Math.floor(r() * 3), a0: (r() * 2 - 1) * 24, e0: (r() * 2 - 1) * 12, z0: 15 + r() * 4, speed: c.speed, r: 1.05, hp: c.hp, maxHp: c.hp, born: g.now, amp: c.weave * (0.5 + r() * 0.5), ampE: c.weave * 0.4, freq: 0.5 + r() * 0.6, phase: r() * Math.PI * 2, spin: (r() * 2 - 1) * 1.5, hitAt: -1e9 });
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
        if (Math.random() < (fz ? 0.25 : 0.03)) s.hue = -1; // a rare golden shape: worth triple
        g.shapes.push(s);
        g.nextSpawn = g.now + c.spawnMs * (0.75 + Math.random() * 0.5);
        return;
      }
      const alive = g.shapes.filter((s) => s.hp > 0).length;
      if (alive < RULES[g.game].maxAlive + Math.floor((lvl - 1) / 3)) {
        const s = spawnShape(Math.random, g.game, g.now, lvl, { yaw: g.yaw, pitch: g.pitch });
        if (Math.random() < (fz ? 0.25 : 0.03)) s.hue = -1;
        g.shapes.push(s);
      }
      g.nextSpawn = g.now + spawnEvery(g.game, lvl);
    }

    function obstacles(dt, sec) {
      const c = endlessAt(sec).obstacles;
      const k = dt / 1000;
      if (c.count && g.obstacles.length < c.count && g.now >= g.nextObstacle) {
        const dir = Math.random() < 0.5 ? 1 : -1;
        g.obstacles.push({ yaw: -dir * 46, pitch: (Math.random() * 2 - 1) * 16, vy: dir * c.speed * (0.8 + Math.random() * 0.4), vp: (Math.random() * 2 - 1) * c.speed * 0.25, r: c.r, born: g.now, spin: Math.random() * 6 });
        g.nextObstacle = g.now + 1500 + Math.random() * 2500;
      }
      const ay = g.yaw / DEG;
      const ap = g.pitch / DEG;
      g.touching = false;
      g.obstacles = g.obstacles.filter((o) => {
        o.yaw += o.vy * k;
        o.pitch += o.vp * k;
        if (Math.abs(o.pitch) > 20) o.vp = -o.vp;
        o.spin += k * 2;
        if (Math.hypot(ay - o.yaw, ap - o.pitch) < o.r) {
          g.touching = true;
          g.hp = Math.max(0, g.hp - c.dps * k);
          if (Math.random() < 0.5) g.parts.push({ x: W / 2 + (Math.random() * 2 - 1) * 14, y: H / 2 + (Math.random() * 2 - 1) * 14, vx: (Math.random() * 2 - 1) * 90, vy: (Math.random() * 2 - 1) * 90, life: 260, max: 260, col: '#ff5a36', size: 2 + Math.random() * 2, rot: 0, vr: 8 });
          if (g.now - g.hurtAt > 700) {
            g.hurtAt = g.now;
            dance('eek');
          }
        }
        return Math.abs(o.yaw) < 50;
      });
    }

    function shoot() {
      const S = opts.scoring;
      const n = S.sprayIndex(g.spray, g.lastShot, g.now);
      g.spray = n;
      g.lastShot = g.now;
      g.nextShot = Math.max(g.nextShot + S.SHOT_MS, g.now + S.SHOT_MS / 2);
      g.stats.shots += 1;
      g.bot.recoil = 1;
      const off = S.recoilOffset(n);
      const rad = S.spreadDeg(n) * Math.sqrt(Math.random());
      const ang = Math.random() * Math.PI * 2;
      const dir = { yaw: g.yaw + (off.yaw * RECOIL_SCALE + rad * Math.cos(ang)) * DEG, pitch: g.pitch + (off.pitch * RECOIL_SCALE + rad * Math.sin(ang)) * DEG };
      const hit = hitShape(dir, g.shapes, g.now);
      if (!hit) return miss(dir);
      const s = g.shapes[hit.index];
      const at = shapeAt(s, g.now);
      g.stats.hits += 1;
      s.hp -= 1;
      s.hitAt = g.now;
      g.marks.push({ at: g.now });
      const P = proj(at.yaw, at.pitch);
      const col = s.hue === -1 ? GOLD : palette()[s.hue % 3];
      if (s.hp > 0) {
        // a hit that doesn't pop yet: sparks and a few points
        const pts = g.game === 'switch' ? Math.round(15 * multiplier(g.combo)) : points(g.game === 'endless' ? 'track' : g.game, 'hit', false, g.combo);
        g.stats.score += pts;
        burst(P.x, P.y, col, 5, 160);
        if (Math.random() < 0.5) floatText(P.x, P.y, '+' + pts, col, true);
        return;
      }
      popShape(hit.index, hit.perfect, 0);
    }

    function miss(dir) {
      // near miss: a shape just outside the shot gets sparks (and a little hype for the bot)
      for (const s of g.shapes) {
        const p = shapeAt(s, g.now);
        if (p.z <= NEAR_Z) continue;
        const d = Math.hypot(dir.yaw - p.yaw, dir.pitch - p.pitch);
        if (d > p.size * 1.08 && d < p.size * 2.2) {
          const P = proj(dir.yaw, dir.pitch);
          burst(P.x, P.y, '#ffffff', 3, 90);
          if (g.now - g.nearAt > 1500) {
            g.nearAt = g.now;
            floatText(P.x, P.y, 'close!', '#ffffff', true);
            if (g.bot.move === 'aim') dance('eek', 600);
          }
          break;
        }
      }
      if (g.game === 'switch' && isWasted(g.now, g.lastKillAt)) {
        g.stats.wasted += 1;
        g.stats.score = Math.max(0, g.stats.score - WASTE_POINTS);
        floatText(W / 2, H / 2 - 30, '−' + WASTE_POINTS + ' wasted', '#ff8fa3', true);
      }
    }

    function popShape(index, perfect, depth) {
      const s = g.shapes[index];
      const at = shapeAt(s, g.now);
      const sec = g.now / 1000;
      const golden = s.hue === -1;
      let pts;
      if (g.game === 'switch') {
        const c = switchAt(sec);
        const gap = g.lastKillAt == null ? Infinity : g.now - g.lastKillAt;
        const bonus = switchBonus(gap);
        pts = Math.round(150 * multiplier(g.combo) * c.points * (perfect ? 1.5 : 1)) + bonus;
        if (bonus > 0) {
          g.stats.switches += 1;
          const P = proj(at.yaw, at.pitch);
          floatText(P.x, P.y + 20, `SWITCH +${bonus}`, '#2fd9ff', true);
        }
        g.hp = Math.min(HP_MAX, g.hp + c.heal);
      } else {
        const base = points(g.game === 'endless' ? 'flick' : g.game, 'pop', perfect, g.combo);
        const scale = g.game === 'endless' ? endlessAt(sec).points : 1;
        pts = Math.round(base * scale);
        if (g.game === 'endless') g.hp = Math.min(HP_MAX, g.hp + HEAL);
      }
      if (golden) pts *= 3;
      if (frenzy()) pts *= 2;
      g.stats.score += pts;
      g.stats.pops += 1;
      if (perfect) g.stats.perfects += 1;
      const before = multiplier(g.combo);
      g.combo += 1;
      g.lastKillAt = g.now;
      g.stats.bestCombo = Math.max(g.stats.bestCombo, g.combo);
      g.shapes.splice(index, 1);
      const calm = reduced();
      const P = proj(at.yaw, at.pitch);
      const pal = palette();
      const col = golden ? GOLD : pal[s.hue % 3] || pal[0];
      burst(P.x, P.y, perfect || golden ? GOLD : col, calm ? 8 : 18 + comboTier(g.combo) * 4, calm ? 220 : 400);
      if (!calm) burst(P.x, P.y, '#ffffff', 5, 520);
      g.rings.push({ x: P.x, y: P.y, at: g.now, col: perfect || golden ? GOLD : col, r0: Math.max(8, at.size * P.f) });
      if (golden && !calm) g.rings.push({ x: P.x, y: P.y, at: g.now, col: '#ffffff', r0: Math.max(14, at.size * P.f * 1.6), life: 700 });
      floatText(P.x, P.y, (golden ? '✦ +' : perfect ? '★ +' : '+') + pts, golden || perfect ? GOLD : '#ffffff', false);
      if (!calm) g.shake = Math.min(1, g.shake + (perfect ? 0.45 : 0.28));
      // hype → frenzy
      if (!frenzy()) {
        g.hype = hypeAfter(g.hype, perfect || golden);
        if (g.hype >= 1) {
          g.hype = 0;
          g.frenzyUntil = g.now + FRENZY_MS;
          callout('FRENZY ×2', { big: true });
          dance('spin', 1600);
        }
      }
      const after = multiplier(g.combo);
      if (CALLOUTS[g.combo]) {
        callout(CALLOUTS[g.combo]);
        dance(['wiggle', 'robot', 'sway', 'point'][Math.floor(g.combo / 10) % 4]);
      } else if (after > before) callout('x' + after);
      // chain: perfect, golden and frenzy pops set off shapes close by (up to two more)
      if (depth < 2 && (perfect || golden || frenzy())) {
        let near = -1;
        let best = 9 * DEG;
        g.shapes.forEach((o, i) => {
          if (o.hp <= 0) return;
          const q = shapeAt(o, g.now);
          if (q.z <= NEAR_Z) return;
          const d = Math.hypot(q.yaw - at.yaw, q.pitch - at.pitch);
          if (d < best) {
            best = d;
            near = i;
          }
        });
        if (near >= 0) {
          const q = shapeAt(g.shapes[near], g.now);
          const Q = proj(q.yaw, q.pitch);
          g.rings.push({ x: Q.x, y: Q.y, at: g.now, col: GOLD, r0: 10, life: 500, chain: { x: P.x, y: P.y } });
          g.shapes[near].hp = 0;
          popShape(near, false, depth + 1);
          if (depth === 0) floatText(Q.x, Q.y - 20, 'CHAIN!', GOLD, true);
        }
      }
    }

    function floatText(x, y, text, col, small) {
      g.pops.push({ x, y, text, at: g.now, col, small });
      if (g.pops.length > MAX_POPS) g.pops.splice(0, g.pops.length - MAX_POPS);
    }
    function burst(x, y, col, count, speed) {
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const v = speed * (0.4 + Math.random() * 0.8);
        g.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 420 + Math.random() * 260, max: 680, col, size: 2 + Math.random() * 4, rot: Math.random() * 6, vr: (Math.random() * 2 - 1) * 10 });
      }
      if (g.parts.length > MAX_PARTS) g.parts.splice(0, g.parts.length - MAX_PARTS);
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
    const beat = () => (reduced() || g.phase !== 'run' ? 0 : Math.pow(Math.max(0, Math.cos(((g.now % BEAT_MS) / BEAT_MS) * Math.PI * 2)), 6));

    function draw() {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const dpr = fit();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const calm = reduced();
      const mult = multiplier(g.combo);
      const tier = comboTier(g.combo);
      // stage: warms with the combo tier, gold in a frenzy
      const bg = ctx.createRadialGradient(W / 2, H / 2, 10, W / 2, H / 2, Math.max(W, H) * 0.75);
      const inner = frenzy() ? '#4a2a10' : ['#3a1250', '#45133f', '#4d1530', '#4a1f22'][tier];
      bg.addColorStop(0, inner);
      bg.addColorStop(0.55, '#1c0c2c');
      bg.addColorStop(1, '#0d0716');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);
      ctx.save();
      if (g.shake > 0) ctx.translate((Math.random() * 2 - 1) * 5 * g.shake, (Math.random() * 2 - 1) * 5 * g.shake);
      drawTunnel(ctx, mult, calm);
      for (const o of g.obstacles) drawObstacle(ctx, o);
      // shapes, far first
      const list = g.shapes.map((s) => ({ s, p: shapeAt(s, g.now) })).sort((a, b) => b.p.z - a.p.z);
      for (const { s, p } of list) drawShape(ctx, s, p);
      // rings, chain beams and sparks
      for (const r of g.rings) {
        const life = r.life || 420;
        const a = (g.now - r.at) / life;
        ctx.strokeStyle = r.col;
        ctx.globalAlpha = Math.max(0, 1 - a);
        if (r.chain) {
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(r.chain.x, r.chain.y);
          ctx.lineTo(r.x, r.y);
          ctx.stroke();
        }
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
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.5);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      // score popups float up, then stream toward the score
      ctx.textAlign = 'center';
      for (const p of g.pops) {
        const a = (g.now - p.at) / 900;
        const up = Math.min(1, a / 0.45);
        const fly = Math.max(0, (a - 0.45) / 0.55);
        const ease = fly * fly;
        const x = p.x + (40 - p.x) * (p.small ? 0 : ease);
        const y = p.y - 18 - up * 30 + (30 - (p.y - 48)) * (p.small ? 0 : ease);
        ctx.globalAlpha = p.small ? 1 - a * a : 1 - ease * 0.6;
        ctx.fillStyle = p.col;
        ctx.font = `800 ${p.small ? 12 : 17 + Math.round((1 - up) * 6)}px Inter, system-ui, sans-serif`;
        ctx.fillText(p.text, x, y);
      }
      ctx.globalAlpha = 1;
      ctx.restore();
      drawBot(ctx);
      drawCrosshair(ctx);
      drawEdges(ctx);
      drawHud(ctx, mult);
    }

    function drawTunnel(ctx, mult, calm) {
      const SIDES = 8;
      const R = 4.2;
      const GAP = 3;
      const off = g.travel % GAP;
      const pal = palette();
      const b = beat();
      // the long edges from the far end toward you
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
        ctx.globalAlpha = fade * (0.35 + Math.min(0.4, mult * 0.05) + b * 0.15);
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
      // a soft glow at the far end that warms as the multiplier climbs (steady, never flashing)
      const c = proj3(0, 0, 60);
      const glow = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, 90 + mult * 8 + b * 20);
      const gc = frenzy() ? '255,209,102' : '255,77,157';
      glow.addColorStop(0, `rgba(${gc},${0.18 + mult * 0.03})`);
      glow.addColorStop(1, `rgba(${gc},0)`);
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
      const golden = s.hue === -1;
      const col = golden ? GOLD : palette()[s.hue % 3] || PAL[0];
      const near = clamp((s.z0 - p.z) / 6, 0, 1); // fade in from the far end
      const rot = (g.now / 1000) * s.spin;
      const hit = g.now - s.hitAt < 90;
      ctx.save();
      ctx.translate(P.x, P.y);
      ctx.globalAlpha = near;
      const halo = ctx.createRadialGradient(0, 0, r * 0.3, 0, 0, r * (golden ? 2.8 : 2));
      halo.addColorStop(0, col + (golden ? '88' : '55'));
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
      ctx.arc(0, 0, Math.max(1.5, r * 0.4 * 0.45), 0, Math.PI * 2);
      ctx.fill();
      if (golden) {
        ctx.strokeStyle = GOLD;
        ctx.lineWidth = 1.5;
        polygon(ctx, 4, r * 1.7, -rot * 0.7, 0.35);
        ctx.stroke();
      }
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

    function drawObstacle(ctx, o) {
      const P = proj(o.yaw * DEG, o.pitch * DEG);
      const r = Math.tan(o.r * DEG) * F;
      const age = clamp((g.now - o.born) / 500, 0, 1);
      ctx.save();
      ctx.translate(P.x, P.y);
      ctx.globalAlpha = age;
      const glow = ctx.createRadialGradient(0, 0, r * 0.4, 0, 0, r * 1.6);
      glow.addColorStop(0, 'rgba(255,60,40,0.35)');
      glow.addColorStop(1, 'rgba(255,60,40,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(-r * 2, -r * 2, r * 4, r * 4);
      ctx.fillStyle = '#2a0a12';
      ctx.strokeStyle = '#ff5a36';
      ctx.lineWidth = 2;
      polygon(ctx, 10, r, o.spin, 0.72);
      ctx.fill();
      ctx.stroke();
      // warning stripes
      ctx.strokeStyle = 'rgba(255,176,32,0.9)';
      ctx.setLineDash([4, 5]);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.45, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    function drawCrosshair(ctx) {
      const cx = W / 2;
      const cy = H / 2;
      ctx.strokeStyle = g.touching ? '#ff5a36' : '#ffffff';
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

    /** Red at the edges when you take damage, gold border glow in a frenzy. Never the whole screen. */
    function drawEdges(ctx) {
      const since = g.now - g.hurtAt;
      if (since < 350) {
        const a = 0.35 * (1 - since / 350);
        const grad = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42, W / 2, H / 2, Math.max(W, H) * 0.72);
        grad.addColorStop(0, 'rgba(255,40,60,0)');
        grad.addColorStop(1, `rgba(255,40,60,${a})`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);
      }
      if (frenzy()) {
        const pulse = reduced() ? 0.5 : 0.5 + 0.5 * Math.sin((g.now / 1000) * Math.PI * 2 * 0.9); // under 1 Hz
        ctx.strokeStyle = `rgba(255,209,102,${0.35 + pulse * 0.35})`;
        ctx.lineWidth = 6;
        ctx.strokeRect(3, 3, W - 6, H - 6);
      }
    }

    // ---------- Blip: the little robot at the bottom (original design, procedural moves) ----------
    function drawBot(ctx) {
      const size = Math.min(160, H * 0.32);
      const baseX = W * 0.26;
      const baseY = H - 6;
      const b = g.bot;
      const calm = reduced();
      const u = Math.max(0, g.now - b.at); // ms into the move
      const T = u / 1000;
      let dx = 0, dy = 0, rot = 0, sx = 1, sy = 1, armL = -0.6, armR = 0.6, head = 0, eyes = 'open';
      const move = g.phase === 'idle' ? 'idle' : b.move;
      const k = calm ? 0.35 : 1;
      switch (move) {
        case 'wiggle':
          dx = Math.sin(T * 18) * 8 * k;
          rot = Math.sin(T * 18) * 0.12 * k;
          armL = -1.8 + Math.sin(T * 18) * 0.6;
          armR = 1.8 - Math.sin(T * 18) * 0.6;
          eyes = 'happy';
          break;
        case 'robot': {
          const step = Math.floor(T * 4) % 4;
          armL = [-1.57, -0.2, -1.57, -2.6][step];
          armR = [0.2, 1.57, 2.6, 1.57][step];
          head = [0, 0.25, 0, -0.25][step] * k;
          dx = [0, 3, 0, -3][step] * k;
          eyes = 'visor';
          break;
        }
        case 'spin':
          sx = Math.cos(T * 12 * k);
          dy = -Math.abs(Math.sin(T * 6)) * 10 * k;
          armL = -2.4;
          armR = 2.4;
          eyes = 'happy';
          break;
        case 'sway':
          rot = Math.sin(T * 7) * 0.22 * k;
          dx = Math.sin(T * 7) * 10 * k;
          armL = -0.9 + Math.sin(T * 7) * 0.5;
          armR = 0.9 + Math.sin(T * 7) * 0.5;
          eyes = 'happy';
          break;
        case 'jump':
          dy = -Math.abs(Math.sin(T * 7)) * 34 * k;
          sy = 1 + Math.sin(T * 14) * 0.08 * k;
          sx = 2 - sy;
          armL = -2.7;
          armR = 2.7;
          eyes = 'star';
          break;
        case 'flop': {
          const f = clamp(T / 0.5, 0, 1);
          rot = f * f * 1.45;
          dy = f * size * 0.12;
          armL = -0.3;
          armR = 0.4 + Math.sin(T * 3) * 0.1;
          eyes = 'x';
          break;
        }
        case 'point':
          armL = -0.5;
          armR = 2.4;
          rot = -0.1;
          dy = -Math.abs(Math.sin(T * 5)) * 6 * k;
          head = -0.15;
          eyes = 'happy';
          break;
        case 'eek':
          sx = 0.92;
          sy = 0.9;
          dx = Math.sin(T * 60) * 3 * k;
          armL = -2.2;
          armR = 2.2;
          eyes = 'wide';
          break;
        case 'flinch':
          dx = -6 * Math.max(0, 1 - T * 2) * k;
          rot = -0.15 * Math.max(0, 1 - T * 2);
          eyes = 'shut';
          break;
        case 'wave':
          armR = 2.2 + Math.sin(T * 14) * 0.5;
          armL = -0.5;
          eyes = 'happy';
          break;
        case 'idle':
          armR = 2.3;
          armL = -0.5;
          eyes = 'happy';
          break;
        default: {
          // aiming at the crosshair, a little recoil on each shot
          const ang = Math.atan2(H / 2 - (baseY - size * 0.62), W / 2 - baseX);
          armR = ang + Math.PI / 2;
          armL = -0.5 + Math.sin(g.now / 500) * 0.05;
          dx = -b.recoil * 3;
          dy = Math.sin(g.now / 400) * 1.5 * k;
          eyes = g.touching ? 'wide' : 'open';
        }
      }
      const pal = palette();
      ctx.save();
      ctx.translate(baseX + dx, baseY + dy);
      // shadow
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.ellipse(0, -2, size * 0.32, size * 0.06, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.rotate(rot);
      ctx.scale(sx, sy);
      const bodyR = size * 0.34;
      const cy = -size * 0.42;
      // feet
      ctx.fillStyle = '#5b2a7a';
      for (const fx of [-0.16, 0.16]) {
        ctx.beginPath();
        ctx.ellipse(size * fx, -size * 0.06, size * 0.09, size * 0.05, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      // arms (behind the body edge)
      const arm = (side, a) => {
        ctx.save();
        ctx.translate(side * bodyR * 0.92, cy + size * 0.02);
        ctx.rotate(a);
        ctx.strokeStyle = '#c23a83';
        ctx.lineWidth = size * 0.07;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, -size * 0.28);
        ctx.stroke();
        ctx.fillStyle = '#ffd6ea';
        ctx.beginPath();
        ctx.arc(0, -size * 0.3, size * 0.055, 0, Math.PI * 2);
        ctx.fill();
        if (side > 0 && move === 'aim') {
          // the blaster, with a muzzle spark on each shot
          ctx.fillStyle = '#1b1426';
          ctx.fillRect(-size * 0.04, -size * 0.42, size * 0.08, size * 0.16);
          ctx.fillStyle = pal[2];
          ctx.fillRect(-size * 0.025, -size * 0.44, size * 0.05, size * 0.04);
          if (b.recoil > 0.4) {
            ctx.fillStyle = GOLD;
            ctx.beginPath();
            ctx.arc(0, -size * 0.48, size * 0.05 * b.recoil, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      };
      arm(-1, armL);
      arm(1, armR);
      // body: a chunky round robot in the app's pink, with a belly light in the combo colour
      const bodyG = ctx.createRadialGradient(-bodyR * 0.35, cy - bodyR * 0.4, bodyR * 0.1, 0, cy, bodyR);
      bodyG.addColorStop(0, '#ff9cc8');
      bodyG.addColorStop(1, '#d6337f');
      ctx.fillStyle = bodyG;
      ctx.beginPath();
      ctx.arc(0, cy, bodyR, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = pal[(Math.floor(g.now / 250) % 3)];
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.arc(0, cy + bodyR * 0.45, bodyR * 0.14, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      // head
      ctx.save();
      ctx.translate(0, cy - bodyR * 0.95);
      ctx.rotate(head);
      ctx.fillStyle = '#2a1838';
      ctx.beginPath();
      ctx.ellipse(0, 0, bodyR * 0.78, bodyR * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();
      // antenna with a bulb that bobs
      ctx.strokeStyle = '#9b7bff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -bodyR * 0.48);
      ctx.lineTo(Math.sin(g.now / 200) * 3 * k, -bodyR * 0.85);
      ctx.stroke();
      ctx.fillStyle = frenzy() ? GOLD : '#2fd9ff';
      ctx.beginPath();
      ctx.arc(Math.sin(g.now / 200) * 3 * k, -bodyR * 0.88, size * 0.035, 0, Math.PI * 2);
      ctx.fill();
      // visor face
      ctx.fillStyle = '#2fd9ff';
      ctx.strokeStyle = '#2fd9ff';
      ctx.lineWidth = 2.5;
      const ex = bodyR * 0.3;
      const ey = 0;
      const er = size * 0.05;
      for (const sxn of [-1, 1]) {
        const x = sxn * ex;
        ctx.beginPath();
        if (eyes === 'happy') {
          ctx.arc(x, ey + er * 0.4, er, Math.PI * 1.1, Math.PI * 1.9);
          ctx.stroke();
        } else if (eyes === 'x') {
          ctx.moveTo(x - er, ey - er);
          ctx.lineTo(x + er, ey + er);
          ctx.moveTo(x + er, ey - er);
          ctx.lineTo(x - er, ey + er);
          ctx.stroke();
        } else if (eyes === 'star') {
          ctx.fillStyle = GOLD;
          ctx.beginPath();
          for (let i = 0; i < 10; i++) {
            const rr = i % 2 ? er * 0.6 : er * 1.4;
            const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
            if (i === 0) ctx.moveTo(x + Math.cos(a) * rr, ey + Math.sin(a) * rr);
            else ctx.lineTo(x + Math.cos(a) * rr, ey + Math.sin(a) * rr);
          }
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = '#2fd9ff';
        } else if (eyes === 'shut') {
          ctx.moveTo(x - er, ey);
          ctx.lineTo(x + er, ey);
          ctx.stroke();
        } else if (eyes === 'visor') {
          ctx.fillRect(x - er * 1.2, ey - er * 0.4, er * 2.4, er * 0.8);
        } else {
          const blink = move === 'aim' && g.now % 3200 < 120;
          ctx.ellipse(x, ey, er * (eyes === 'wide' ? 1.25 : 0.8), blink ? 1 : er * (eyes === 'wide' ? 1.3 : 1), 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
      ctx.restore();
      // musical notes while dancing
      if (!calm && ['wiggle', 'robot', 'spin', 'sway', 'jump', 'point'].includes(move) && g.phase === 'run') {
        ctx.fillStyle = pal[1];
        ctx.font = `700 ${Math.round(size * 0.16)}px Inter, system-ui, sans-serif`;
        for (let i = 0; i < 2; i++) {
          const ph = ((u / 900 + i * 0.5) % 1);
          ctx.globalAlpha = 1 - ph;
          ctx.fillText(i ? '♫' : '♪', baseX + size * (0.35 + i * 0.12), baseY - size * (0.9 + ph * 0.5));
        }
        ctx.globalAlpha = 1;
      }
    }

    function drawHud(ctx, mult) {
      if (g.phase === 'idle') return;
      const font = (w, s) => `${w} ${s}px Inter, system-ui, sans-serif`;
      const endless = isEndless(g.game);
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffffff';
      ctx.font = font(800, 26);
      ctx.fillText(String(Math.round(g.phase === 'run' ? g.scoreShown : g.stats.score)), 16, 36);
      ctx.font = font(600, 12);
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.fillText(gameName(g.game).toUpperCase() + (frenzy() ? ' · FRENZY ×2' : ''), 16, 54);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#ffffff';
      ctx.font = font(800, 22);
      ctx.fillText(endless ? fmtClock(g.now) : Math.max(0, Math.ceil(g.left / 1000)) + 's', W - 16, 34);
      if (endless) {
        ctx.font = font(600, 11);
        ctx.fillStyle = 'rgba(255,255,255,0.75)';
        ctx.fillText('SURVIVED', W - 16, 50);
        // health
        const hw = Math.min(280, W * 0.36);
        const hx = W / 2 - hw / 2;
        ctx.fillStyle = 'rgba(255,255,255,0.14)';
        ctx.fillRect(hx, 16, hw, 9);
        const hp = g.hp / HP_MAX;
        ctx.fillStyle = hp > 0.5 ? '#3ddc84' : hp > 0.25 ? '#ffb020' : '#ff4d6d';
        ctx.fillRect(hx, 16, hw * hp, 9);
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.font = font(700, 10);
        ctx.fillText(`HEALTH ${Math.ceil(g.hp)}`, W / 2, 38);
        if (g.game === 'endless' && g.now / 1000 >= OBSTACLES_FROM - 5 && g.now / 1000 < OBSTACLES_FROM + 4) {
          ctx.fillStyle = '#ffb020';
          ctx.fillText(g.now / 1000 < OBSTACLES_FROM ? 'OBSTACLES INCOMING · KEEP YOUR CROSSHAIR OFF THEM' : 'KEEP YOUR CROSSHAIR OFF THE SPIKES', W / 2, 54);
        }
      }
      // the hype meter (fills with pops; full = frenzy)
      const hyW = Math.min(180, W * 0.22);
      const hyX = W - 16 - hyW;
      const hyY = H - 30;
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.fillRect(hyX, hyY, hyW, 6);
      const hype = frenzy() ? (g.frenzyUntil - g.now) / FRENZY_MS : g.hype;
      ctx.fillStyle = frenzy() ? GOLD : '#ff9f1c';
      ctx.fillRect(hyX, hyY, hyW * clamp(hype, 0, 1), 6);
      ctx.textAlign = 'right';
      ctx.font = font(700, 10);
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.fillText(frenzy() ? 'FRENZY' : 'HYPE', W - 16, hyY - 5);
      // the combo bar
      const bw = Math.min(260, W * 0.34);
      const bx = W / 2 - bw / 2;
      const by = H - 26;
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fillRect(bx, by, bw, 6);
      const pal = palette();
      const grad = ctx.createLinearGradient(bx, 0, bx + bw, 0);
      grad.addColorStop(0, pal[0]);
      grad.addColorStop(0.5, pal[1]);
      grad.addColorStop(1, pal[2]);
      ctx.fillStyle = grad;
      ctx.fillRect(bx, by, bw * multProgress(g.combo), 6);
      ctx.textAlign = 'center';
      ctx.fillStyle = mult > 1 ? GOLD : '#ffffff';
      ctx.font = font(800, 18 + comboTier(g.combo) * 2);
      ctx.fillText('x' + mult, W / 2, by - 8);
      ctx.font = font(600, 11);
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.textAlign = 'left';
      ctx.fillText(t('rush.combo', { n: g.combo }, `Combo ${g.combo}`), bx + bw + 10, by + 6);
      if (g.callout) {
        const life = g.callout.big ? 1800 : 1200;
        const a = (g.now - g.callout.at) / life;
        const scale = 1 + Math.max(0, 0.25 - a) * 1.6;
        ctx.save();
        ctx.translate(W / 2, H * 0.24);
        ctx.scale(scale, scale);
        ctx.globalAlpha = a < 0.75 ? 1 : (1 - a) * 4;
        ctx.textAlign = 'center';
        ctx.fillStyle = g.callout.bad ? '#ff8fa3' : GOLD;
        ctx.font = font(900, g.callout.big ? 34 : 30);
        ctx.fillText(g.callout.text.toUpperCase(), 0, 0);
        ctx.restore();
        ctx.globalAlpha = 1;
      }
    }

    // ---------- the message layer ----------
    const gameName = (k) => t('rush.game.' + k, null, { endless: 'Endless', switch: 'Switch', flick: 'Flick', track: 'Track', micro: 'Micro' }[k]);
    const gameHint = (k) =>
      t('rush.hint.' + k, null, {
        endless: 'Survive as long as you can. It never stops getting harder; spikes appear at 1:00. 10:00 is a major achievement.',
        switch: 'Several tough targets at once. Kill them back to back for switch bonuses; shots into a target that just died are wasted.',
        flick: 'Shapes fly in all over the screen. One hit pops them.',
        track: 'Weaving comets that take many hits. Stay on them.',
        micro: 'Small shapes right by your crosshair. Tiny, careful moves.',
      }[k]);
    const fmtRate = (v) => (isNum(v) ? Math.round(v * 100) + '%' : '–');

    function chips() {
      const gameSeg = h(
        'div',
        { class: 'seg rush-seg', role: 'group', 'aria-label': t('rush.gameLabel', null, 'Game') },
        GAMES.map((k) =>
          h('button', {
            class: 'seg-btn' + (k === game ? ' on' : ''),
            type: 'button',
            'aria-pressed': k === game ? 'true' : 'false',
            'data-game': k,
            text: gameName(k),
            onclick: () => {
              game = k;
              if (typeof opts.onPrefs === 'function') opts.onPrefs({ game, seconds });
              g = fresh();
              paint();
            },
          })
        )
      );
      const secSeg = isEndless(game)
        ? null
        : h(
            'div',
            { class: 'seg rush-seg', role: 'group', 'aria-label': t('rush.lengthLabel', null, 'Length') },
            SECONDS.map((sec) =>
              h('button', {
                class: 'seg-btn' + (sec === seconds ? ' on' : ''),
                type: 'button',
                'aria-pressed': sec === seconds ? 'true' : 'false',
                text: sec + ' s',
                onclick: () => {
                  seconds = sec;
                  if (typeof opts.onPrefs === 'function') opts.onPrefs({ game, seconds });
                  g = fresh();
                  paint();
                },
              })
            )
          );
      return h('div', { class: 'rush-chips' }, gameSeg, secSeg);
    }
    function sensRow() {
      const out = h('output', { class: 'rx-sens-val', text: (opts.getSens ? opts.getSens() : 1).toFixed(2) });
      const sens = h('input', { type: 'range', min: '0.2', max: '3', step: '0.05', value: String(opts.getSens ? opts.getSens() : 1), id: 'rx-sens', 'aria-label': t('rush.sens', null, 'Mouse sensitivity') });
      sens.addEventListener('input', () => {
        const v = Math.max(0.2, Math.min(3, Number(sens.value) || 1));
        if (opts.setSens) opts.setSens(v);
        out.textContent = v.toFixed(2);
      });
      return h('label', { class: 'rx-sens', for: 'rx-sens' }, h('span', { text: t('rush.sens', null, 'Mouse sensitivity') }), sens, out);
    }
    function bestLine(k) {
      const b = typeof opts.getBests === 'function' ? opts.getBests(k) : null;
      if (!b) return null;
      const parts = [];
      if (b.time) parts.push(`Best time ${fmtClock(b.time)}`);
      if (b.score) parts.push(`best score ${b.score}`);
      if (b.badge) parts.push('★ 10:00 club');
      return parts.length ? h('span', { class: 'rx-pad-sub rush-small', text: parts.join(' · ') }) : null;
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
            go(t('rush.start', null, 'Start') + ' · Space'),
            bestLine(game),
            h('span', { class: 'rx-pad-sub rush-small', text: t('rush.how2', null, 'Hold to fire, infinite ammo. Every 5 pops in a row raise your multiplier; fill the hype meter for a frenzy. R restarts, Esc pauses.') }),
            sensRow(),
          ].filter(Boolean)
        );
      } else if (g.phase === 'paused') {
        msg.append(
          h('strong', { class: 'rx-pad-title', text: t('rush.paused', null, 'Paused') }),
          h('span', { class: 'rx-pad-sub', text: isEndless(g.game) ? `Survived ${fmtClock(g.now)} · health ${Math.ceil(g.hp)}` : t('rush.left', { n: Math.ceil(g.left / 1000) }, `${Math.ceil(g.left / 1000)} seconds left`) }),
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
        const endless = isEndless(s.game);
        const tiles = endless
          ? [
              ['Survived', fmtClock(s.survived)],
              [s.game === 'switch' ? 'Kills' : t('rush.pops', null, 'Popped'), String(s.pops)],
              [t('rush.bestCombo', null, 'Best combo'), String(s.bestCombo)],
              s.game === 'switch' ? ['Switches · wasted', `${s.switches} · ${s.wasted}`] : [t('rush.accuracy', null, 'Accuracy'), fmtRate(s.accuracy)],
            ]
          : [
              [t('rush.pops', null, 'Popped'), String(s.pops)],
              [t('rush.bestCombo', null, 'Best combo'), String(s.bestCombo)],
              [t('rush.accuracy', null, 'Accuracy'), fmtRate(s.accuracy)],
              [t('rush.perfect', null, 'Perfect'), fmtRate(s.perfectRate)],
            ];
        msg.append(
          ...[
            h('span', { class: 'rush-kicker', text: endless ? `${gameName(s.game)} · survived ${fmtClock(s.survived)}` : `${gameName(s.game)} · ${s.seconds} s` }),
            h('strong', { class: 'rx-pad-title rush-score', text: String(s.score) }),
            r.badge ? h('span', { class: 'rush-best rush-badge', text: '★ Major achievement: 10 minutes survived' }) : null,
            r.newBestTime ? h('span', { class: 'rush-best', text: 'New best time' }) : null,
            r.newBest ? h('span', { class: 'rush-best', text: t('rush.newBest', null, 'New personal best') }) : null,
            h('div', { class: 'rx-tiles' }, tiles.map(([k, v]) => h('div', { class: 'rx-tile' }, h('span', { text: k }), h('strong', { text: v })))),
            go(t('rush.again', null, 'Go again') + ' · Space'),
            chips(),
          ].filter(Boolean)
        );
      }
      if (g.phase !== 'run') requestAnimationFrame(() => g.phase !== 'run' && canvas.isConnected && draw()); // one still picture
    }

    const api = {
      paint,
      stop,
      pause,
      running: () => g.phase === 'run',
      /** Vault screenshots only: fast-forward a running game by `ms` in 50 ms steps, drawing once. */
      _skip(ms) {
        if (g.phase !== 'run') return;
        const was = g.firing;
        for (let k = 0; k < ms; k += 50) {
          // a stand-in player: keeps shooting at the nearest shape so the run survives
          const s = g.shapes.map((x) => ({ x, p: shapeAt(x, g.now) })).filter((o) => o.p.z > NEAR_Z).sort((a, b) => a.p.z - b.p.z)[0];
          if (s) {
            g.yaw = clamp(s.p.yaw, -YAW_MAX, YAW_MAX);
            g.pitch = clamp(s.p.pitch, -PITCH_MAX, PITCH_MAX);
          }
          g.firing = true;
          g.hp = Math.max(g.hp, 60);
          advance(50);
          if (g.phase !== 'run') return;
        }
        g.firing = was;
        draw();
      },
      _dance(move) {
        dance(move, 4000);
        draw();
      },
    };
    window.ScoutRush.last = api;
    return api;
  }

  window.ScoutRush = { Core, mount };
})();
