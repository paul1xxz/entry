(function () {
  'use strict';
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
  // Noodle, the goofy bean in the middle (an original character), dances after every
  // kill, a different dance each time. When your health runs out, a cartoon gorilla in
  // boxing gloves charges in and bonks him (comic, no gore), then your time is shown.
  //
  // Light: the one requestAnimationFrame loop runs only while a run (or the knockout)
  // is playing. Idle, paused or finished, one still picture is drawn and nothing ticks.
  // Safety: no full-screen flashes (hit effects are small and local); with
  // prefers-reduced-motion the tunnel is slower, does not twist, nothing shakes and the
  // dances and the knockout are toned down.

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
  // Tuning (checked in test/rush.test.js with survivalSim): players are modelled by how long
  // they take to kill one shape (`kill`, s) and how cleanly (`clean`, share that land):
  //   beginner { kill 1.35, clean 0.85 } → about 0:40
  //   decent   { kill 0.95, clean 0.92 } → about 1:45
  //   good     { kill 0.68, clean 0.96 } → about 5:00
  //   elite    { kill 0.47, clean 0.985 } → just past 10:00, the major achievement.
  // These profiles are assumptions about real players, not measurements. Shapes arrive at
  // RATE (per second, linear between anchors, then on the last slope), each that reaches
  // you costs escape health, each kill heals HEAL. Nothing else hurts: no obstacles.
  const HP_MAX = 100;
  const HEAL = 0.8;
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
  /** Endless at `sec` seconds survived: rate (shapes/s), spawnMs, speed (×), size (×), escape (health per shape that reaches you), tough (share of 3-hit shapes). */
  function endlessAt(sec) {
    const s = Math.max(0, isNum(sec) ? sec : 0);
    const rate = anchored(RATE, s);
    return {
      rate,
      spawnMs: Math.round(1000 / rate),
      speed: 1 + s / 900,
      size: Math.max(0.55, 1 - s / 900),
      escape: 9 + s / 75 + Math.max(0, s - 60) / 90,
      tough: s >= 120 ? Math.min(0.35, (s - 120) / 600) : 0,
    };
  }
  /** Switch at `sec`: alive targets, hits to kill, approach speed (m/s), weave (deg), escape damage, heal per kill. */
  function switchAt(sec) {
    const s = Math.max(0, isNum(sec) ? sec : 0);
    return {
      alive: Math.min(7, 3 + Math.floor(s / 50)),
      hp: Math.min(7, 3 + Math.floor(s / 80)),
      speed: 0.55 + s / 260,
      weave: Math.min(14, 4 + s / 25),
      escape: 14 + s / 30,
      heal: 2,
    };
  }
  /** Track and Micro at `sec`: most alive at once, ms between shapes, speed (×), size (×), escape damage, heal per kill. */
  function modeAt(game, sec) {
    const s = Math.max(0, isNum(sec) ? sec : 0);
    if (game === 'track') return { maxAlive: Math.min(6, 2 + Math.floor(s / 45)), spawnMs: Math.max(700, Math.round(1900 - s * 6)), speed: 1 + s / 300, size: 1, escape: 12 + s / 40, heal: 3 };
    return { maxAlive: Math.min(5, 2 + Math.floor(s / 60)), spawnMs: Math.max(320, Math.round(700 - s * 2)), speed: 1 + s / 400, size: Math.max(0.6, 1 - s / 600), escape: 8 + s / 60, heal: 0.8 };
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
      const share = Math.min(1, 1 / p.kill / c.rate);
      const inTime = 1 / (1 + Math.exp(-(window - p.kill) / 0.12));
      const pk = share * inTime * p.clean;
      hp -= c.rate * dt * (1 - pk) * c.escape;
      hp = Math.min(HP_MAX, hp + c.rate * dt * pk * HEAL);
      t += dt;
    }
    return Math.round(t * 10) / 10;
  }

  // ---------- kill feedback: popups, streak calls and one dance per kill ----------
  const KILL_WORDS = ['CLEAN!', 'POP!', 'NICE!', 'BOOM!', 'CRISP!', 'ZAP!', 'SNIPED!', 'BANG!', 'WOW!', 'SHEESH!', 'YOINK!', 'EZ!'];
  const MULTI_MS = 1200; // kills this close together make a double, triple...
  const STREAKS = { 10: 'ON FIRE', 25: 'UNSTOPPABLE', 50: 'LEGENDARY', 100: 'BEYOND' };
  /** The popup word for the n-th kill (1-based); perfect (dead-centre) kills say so. */
  const killWord = (n, perfect) => (perfect ? 'PERFECT!' : KILL_WORDS[(((Math.floor(n) || 1) - 1) % KILL_WORDS.length + KILL_WORDS.length) % KILL_WORDS.length]);
  /** The call for `multi` kills in quick succession, or null for one. */
  const multiWord = (multi) => (multi >= 5 ? 'RAMPAGE!' : { 2: 'DOUBLE!', 3: 'TRIPLE!', 4: 'QUAD!' }[multi] || null);
  /** Kills in a row so far, counting this one, when it came `gapMs` after the last kill. */
  const multiAfter = (multi, gapMs) => (isNum(gapMs) && gapMs >= 0 && gapMs <= MULTI_MS ? (multi || 1) + 1 : 1);
  // Noodle's dances (all original moves), one per kill, in turn.
  const DANCE_LIST = ['wiggle', 'robot', 'twirl', 'bounce', 'noodle', 'point', 'chicken', 'shimmy', 'swim', 'kick', 'lasso', 'starjump'];
  const DANCE_MS = 950;
  /** The dance for the n-th kill (1-based): every kill gets the next one. */
  const danceFor = (n) => DANCE_LIST[((((Math.floor(n) || 1) - 1) % DANCE_LIST.length) + DANCE_LIST.length) % DANCE_LIST.length];
  // The knockout: the gorilla charges, winds up, bonks, then flexes. Shorter and calmer with reduced motion.
  const KO_MS = 3000;
  const KO_MS_CALM = 1600;
  /** Which part of the knockout `ms` into it: 'charge' | 'windup' | 'bonk' | 'flex' | 'done'. */
  function koStage(ms, calm) {
    const total = calm ? KO_MS_CALM : KO_MS;
    const f = (isNum(ms) ? ms : 0) / total;
    if (f >= 1) return 'done';
    if (f < 0.23) return 'charge';
    if (f < 0.33) return 'windup';
    if (f < 0.66) return 'bonk';
    return 'flex';
  }

  const Core = { GAMES, isEndless, HP_MAX, HEAL, MILESTONES, RATE, endlessAt, switchAt, modeAt, milestoneCrossed, fmtClock, fmtTimer, survivalSim, RULES, SHAPES, NEAR_Z, level, spawnEvery, spawnShape, shapeAt, hitShape, summarizeRush, KILL_WORDS, MULTI_MS, STREAKS, killWord, multiWord, multiAfter, DANCE_LIST, DANCE_MS, danceFor, KO_MS, KO_MS_CALM, koStage };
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
  const MAX_POPS = 24;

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
        lastKillAt: null,
        koAt: 0,
        bot: { move: 'idle', at: 0, until: Infinity, bump: 0 },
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
      g.nextSpawn = 250;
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
    /** Health ran out: the gorilla comes for Noodle, then the results. */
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
      g.bot = { move: 'ko', at: g.now, until: Infinity, bump: 0 };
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
    function dance(move, ms) {
      g.bot = { move, at: g.now, until: g.now + (ms || DANCE_MS), bump: g.bot.bump };
    }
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
        if (st === 'bonk' && !g.bonked) {
          g.bonked = true;
          if (!calm) g.shake = 1;
          burst(W / 2 - guySize() * 0.15, H - 6 - guySize() * 0.55, GOLD, calm ? 6 : 22, calm ? 160 : 380);
        }
        if (st === 'flex' && !g.flexed) {
          g.flexed = true;
          callout('K.O.!', { big: true, bad: true });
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
      g.pops = g.pops.filter((p) => g.now - p.at < (p.life || 900));
      g.marks = g.marks.filter((m) => g.now - m.at < 160);
      if (g.callout && g.now - g.callout.at > (g.callout.big ? 1800 : 1100)) g.callout = null;
      g.shake = Math.max(0, g.shake - dt / 180);
      g.bot.bump = Math.max(0, g.bot.bump - dt / 120);
      if (g.phase === 'run' && g.bot.until <= g.now && g.bot.move !== 'aim') g.bot = { move: 'aim', at: g.now, until: Infinity, bump: 0 };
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
        if (g.hp > 0) dance('flinch', 420);
      }
      if (!reduced()) g.shake = Math.min(1, g.shake + 0.25);
    }

    function milestone(m) {
      const text = m >= 600 ? '10:00 · MAJOR ACHIEVEMENT' : `${fmtClock(m * 1000)} SURVIVED`;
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
        g.shapes.push(s);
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
      // the popup word
      const n = g.stats.pops;
      g.pops.push({ x: P.x, y: P.y, text: killWord(n, perfect), at: g.now, col: perfect ? GOLD : POP_COLS[n % POP_COLS.length], tilt: ((n % 5) - 2) * 0.07, life: 900 });
      if (g.pops.length > MAX_POPS) g.pops.splice(0, g.pops.length - MAX_POPS);
      if (!calm) g.shake = Math.min(1, g.shake + (perfect ? 0.45 : 0.3));
      const mw = multiWord(g.multi);
      if (STREAKS[g.combo]) callout(STREAKS[g.combo], { big: true });
      else if (mw) callout(mw);
      // and Noodle dances: the next dance in the list, every kill
      dance(danceFor(n), DANCE_MS);
      g.bot.bump = 1;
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
      drawGuy(ctx);
      const list = g.shapes.map((s) => ({ s, p: shapeAt(s, g.now) })).sort((a, b) => b.p.z - a.p.z);
      for (const { s, p } of list) drawShape(ctx, s, p);
      if (g.phase === 'ko' || (g.phase === 'done' && g.koAt)) drawGorilla(ctx);
      drawEffects(ctx);
      drawPops(ctx, calm);
      ctx.restore();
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

    function starburst(ctx, r, spikes, inner) {
      ctx.beginPath();
      for (let i = 0; i < spikes * 2; i++) {
        const rr = i % 2 ? r * inner : r * (0.92 + ((i * 37) % 10) / 60);
        const a = (i / (spikes * 2)) * Math.PI * 2 - Math.PI / 2;
        if (i === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr * 0.62);
        else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr * 0.62);
      }
      ctx.closePath();
    }
    /** Kill popups: a punchy word on a comic starburst that pops in, then floats up and fades. */
    function drawPops(ctx, calm) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const p of g.pops) {
        const u = g.now - p.at;
        const a = u / (p.life || 900);
        const pop = calm ? 1 : u < 110 ? 0.4 + (u / 110) * 0.9 : u < 220 ? 1.3 - ((u - 110) / 110) * 0.3 : 1;
        // up and to the right of the kill, so it never covers the streak call under the timer
        const rise = calm ? a * 14 : 6 + a * 34;
        const x = clamp(p.x + 92, 80, W - 80);
        const y = clamp(p.y - 22 - rise, Math.max(165, H * 0.4), H - 40);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(calm ? 0 : p.tilt);
        ctx.scale(pop, pop);
        ctx.globalAlpha = a < 0.6 ? 1 : Math.max(0, (1 - a) / 0.4);
        ctx.font = font(900, 20);
        const w = ctx.measureText(p.text).width;
        ctx.fillStyle = 'rgba(20,8,32,0.86)';
        ctx.strokeStyle = p.col;
        ctx.lineWidth = 2;
        starburst(ctx, w * 0.5 + 22, 11, 0.8);
        ctx.fill();
        ctx.stroke();
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#140820';
        ctx.lineJoin = 'round';
        ctx.strokeText(p.text, 0, 1);
        ctx.fillStyle = p.col;
        ctx.fillText(p.text, 0, 1);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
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

    // ---------- Noodle: the goofy bean in the middle (original design, procedural moves) ----------
    // Arm angles: 0 points straight up, positive turns toward the right, ±π hangs down.
    // Leg angles: 0 points straight down, positive puts the foot to the right.
    const guySize = () => clamp(H * 0.36, 80, 210);
    const REST = { dx: 0, dy: 0, rot: 0, sx: 1, sy: 1, armL: -2.75, armR: 2.75, bendL: -0.5, bendR: 0.5, legL: -0.12, legR: 0.12, eyes: 'open', mouth: 'grin', brow: 0, look: null };
    function pose(move, T, k, calm) {
      const p = Object.assign({}, REST);
      const s = (f, ph) => Math.sin(T * f + (ph || 0));
      switch (move) {
        case 'idle':
          p.dy = s(3) * 2 * k;
          p.armR = 0.5 + s(6) * 0.35;
          p.bendR = 0.3;
          p.eyes = 'happy';
          break;
        case 'wave':
          p.armR = 0.4 + s(14) * 0.45;
          p.bendR = 0.2;
          p.eyes = 'happy';
          p.brow = 1;
          break;
        case 'flinch':
          p.dx = -5 * Math.max(0, 1 - T * 2.4) * k;
          p.rot = -0.12 * Math.max(0, 1 - T * 2.4);
          p.eyes = 'shut';
          p.mouth = 'o';
          p.armL = -2.2;
          p.armR = 2.2;
          break;
        case 'wiggle':
          p.dx = s(16) * 8 * k;
          p.rot = s(16) * 0.14 * k;
          p.armL = -0.4 + s(16) * 0.4;
          p.armR = 0.4 + s(16) * 0.4;
          p.legL = -0.2 + s(16) * 0.15 * k;
          p.legR = 0.2 + s(16) * 0.15 * k;
          p.eyes = 'happy';
          break;
        case 'robot': {
          const st = Math.floor(T * 6) % 4;
          p.armL = [-1.57, -1.57, -0.15, -2.9][st];
          p.armR = [1.57, 0.15, 1.57, 2.9][st];
          p.bendL = 0;
          p.bendR = 0;
          p.dx = [0, 3, 0, -3][st] * k;
          p.eyes = 'wide';
          p.mouth = 'flat';
          break;
        }
        case 'twirl':
          p.sx = calm ? 1 : Math.cos(T * 13);
          p.dy = -Math.abs(s(6.5)) * 8 * k;
          p.armL = -1.35;
          p.armR = 1.35;
          p.eyes = 'happy';
          break;
        case 'bounce': {
          const up = Math.abs(s(9));
          p.dy = -up * 26 * k;
          p.sy = 1 + (0.5 - up) * 0.12 * k;
          p.sx = 2 - p.sy;
          p.armL = -0.3;
          p.armR = 0.3;
          p.legL = -0.1 - up * 0.35;
          p.legR = 0.1 + up * 0.35;
          p.eyes = 'star';
          p.mouth = 'o';
          break;
        }
        case 'noodle':
          p.armL = -1.6 + s(11) * 1.1 * k;
          p.armR = 1.6 + s(11, 2) * 1.1 * k;
          p.bendL = s(7) * 1.6;
          p.bendR = s(7, 1.5) * 1.6;
          p.rot = s(5.5) * 0.1 * k;
          p.legL = -0.12 + s(11, 1) * 0.2 * k;
          p.legR = 0.12 + s(11, 3) * 0.2 * k;
          p.eyes = 'wide';
          p.mouth = 'o';
          break;
        case 'point': {
          const up = Math.floor(T * 3.4) % 2 === 0;
          p.armR = up ? 0.55 : 2.4;
          p.bendR = 0;
          p.armL = -2.3;
          p.bendL = -1.4;
          p.dx = (up ? 4 : -4) * k;
          p.rot = (up ? -0.08 : 0.08) * k;
          p.legR = up ? 0.35 : 0.12;
          p.eyes = 'happy';
          p.brow = 1;
          break;
        }
        case 'chicken':
          p.armL = -2.0 + s(18) * 0.35;
          p.armR = 2.0 - s(18) * 0.35;
          p.bendL = -1.7;
          p.bendR = 1.7;
          p.dy = s(18) * 2 * k;
          p.dx = s(6) * 5 * k;
          p.mouth = 'o';
          p.brow = 1;
          break;
        case 'shimmy':
          p.dx = s(40) * 3 * k;
          p.rot = s(40) * 0.04 * k;
          p.armL = -1.9 + s(40) * 0.15;
          p.armR = 1.9 + s(40, 1) * 0.15;
          p.eyes = 'happy';
          break;
        case 'swim':
          p.armL = -1.57 + s(9) * 1.2 * k;
          p.armR = 1.57 + s(9, Math.PI) * 1.2 * k;
          p.rot = s(4.5) * 0.08 * k;
          p.mouth = 'smile';
          break;
        case 'kick': {
          const side = Math.floor(T * 4) % 2;
          p.legL = side ? -0.95 * Math.max(k, 0.5) : -0.1;
          p.legR = side ? 0.1 : 0.95 * Math.max(k, 0.5);
          p.armL = side ? -0.6 : -2.6;
          p.armR = side ? 2.6 : 0.6;
          p.dy = -3;
          p.eyes = 'happy';
          p.mouth = 'o';
          break;
        }
        case 'lasso':
          p.armR = 0.15 + s(14) * 0.6 * k;
          p.bendR = s(14, 1) * 0.8;
          p.armL = -2.3;
          p.bendL = -1.4;
          p.dx = s(7) * 6 * k;
          p.eyes = 'happy';
          p.brow = 1;
          break;
        case 'starjump': {
          const o = (s(10) + 1) / 2;
          p.armL = -(2.8 - o * 2.3);
          p.armR = 2.8 - o * 2.3;
          p.legL = -(0.08 + o * 0.45);
          p.legR = 0.08 + o * 0.45;
          p.dy = -o * 14 * k;
          p.eyes = 'happy';
          break;
        }
        default:
          // between kills: bopping to the beat, eyes on the action
          p.dy = -beat() * 4;
          p.armL = -2.7 + s(4) * 0.08;
          p.armR = 2.7 - s(4) * 0.08;
          p.look = { x: clamp(g.yaw / YAW_MAX, -1, 1), y: -0.8 };
      }
      return p;
    }

    function drawGuy(ctx) {
      const S = guySize();
      const calm = reduced();
      const k = calm ? 0.35 : 1;
      const b = g.bot;
      const T = Math.max(0, g.now - b.at) / 1000;
      let baseX = W / 2;
      const ground = H - 6;
      let p;
      let lift = 0;
      let flip = 0;
      let stars = false;
      if (g.phase === 'idle') p = pose('idle', 0.3, k, calm);
      else if (b.move === 'ko') {
        // the knockout: scared while the gorilla charges, then bonked away, then flat out
        const u = g.now - g.koAt;
        const total = calm ? KO_MS_CALM : KO_MS;
        const st = koStage(u, calm);
        p = Object.assign({}, REST);
        if (st === 'charge' || st === 'windup') {
          p.eyes = 'wide';
          p.mouth = 'o';
          p.armL = -0.5;
          p.armR = 0.5;
          p.brow = 1;
          p.dx = calm ? 0 : Math.sin(u / 18) * 1.5;
          p.look = { x: -1, y: 0 };
        } else {
          const t0 = total * 0.33;
          const fl = clamp((u - t0) / (total * 0.33), 0, 1);
          p.eyes = 'x';
          p.mouth = 'wavy';
          p.armL = -1.9;
          p.armR = 1.9;
          p.legL = -0.3;
          p.legR = 0.4;
          if (calm) {
            flip = Math.PI / 2 * Math.min(1, fl * 2);
            baseX += S * 0.15 * Math.min(1, fl * 2);
          } else {
            baseX += fl * S * 0.95;
            lift = Math.sin(fl * Math.PI) * S * 0.85;
            flip = fl * (Math.PI * 2 + Math.PI / 2);
          }
          stars = st === 'flex' || (g.phase === 'done');
        }
      } else if (g.phase === 'done') {
        p = pose('idle', 0, k, calm);
      } else p = pose(b.move, T, k, calm);
      if (g.phase === 'done' && g.koAt) {
        // the results show him where he landed
        p = Object.assign({}, REST, { eyes: 'x', mouth: 'wavy', armL: -1.9, armR: 1.9, legL: -0.3, legR: 0.4 });
        baseX = W / 2 + (calm ? S * 0.15 : S * 0.95);
        flip = Math.PI / 2;
        stars = true;
      }
      const lying = Math.sin(flip) * S * 0.2; // keeps him on the floor when he lies down
      // shadow (it stays on the floor when he flies)
      const flat = lift ? 0 : Math.abs(Math.sin(flip));
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.ellipse(baseX + S * 0.45 * flat, ground - 2, S * (0.26 + 0.26 * flat) * (1 - Math.min(0.6, lift / S)), S * 0.05, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.save();
      ctx.translate(baseX + p.dx, ground + p.dy - lift - lying);
      ctx.rotate(p.rot + flip);
      ctx.scale(p.sx, p.sy);
      drawNoodle(ctx, S, p, T);
      ctx.restore();
      if (stars) {
        // dizzy stars over his head
        const hx = baseX + S * 0.66;
        const hy = ground - S * 0.32;
        for (let i = 0; i < 3; i++) {
          const a = (g.now / (calm ? 900 : 380)) + (i * Math.PI * 2) / 3;
          ctx.save();
          ctx.translate(hx + Math.cos(a) * S * 0.16, hy + Math.sin(a) * S * 0.05);
          ctx.fillStyle = GOLD;
          polygon(ctx, 5, S * 0.05, a, 0.45);
          ctx.fill();
          ctx.restore();
        }
      }
      // musical notes while dancing
      if (!calm && g.phase === 'run' && DANCE_LIST.includes(b.move)) {
        ctx.fillStyle = PAL[2];
        ctx.font = font(700, Math.round(S * 0.14));
        ctx.textAlign = 'center';
        for (let i = 0; i < 2; i++) {
          const ph = (T * 1.2 + i * 0.5) % 1;
          ctx.globalAlpha = 1 - ph;
          ctx.fillText(i ? '♫' : '♪', baseX + (i ? 1 : -1) * S * (0.3 + ph * 0.08), ground - S * (0.9 + ph * 0.35));
        }
        ctx.globalAlpha = 1;
      }
    }

    /** Draws Noodle with his feet at (0, 0). */
    function drawNoodle(ctx, S, p, T) {
      const bodyCol = '#ff5fa8';
      const limb = '#c2185b';
      const bw = S * 0.21;
      const cy = -S * 0.5;
      // legs and sneakers
      ctx.lineCap = 'round';
      for (const side of [-1, 1]) {
        const a = side < 0 ? p.legL : p.legR;
        const hx = side * S * 0.08;
        const hy = -S * 0.21;
        const L = S * 0.19;
        const fx = hx + Math.sin(a) * L;
        const fy = hy + Math.cos(a) * L;
        ctx.strokeStyle = limb;
        ctx.lineWidth = S * 0.045;
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.quadraticCurveTo(hx + side * S * 0.03, (hy + fy) / 2, fx, fy);
        ctx.stroke();
        ctx.save();
        ctx.translate(fx + side * S * 0.025, fy - S * 0.005);
        ctx.rotate(a * 0.5);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.ellipse(0, 0, S * 0.075, S * 0.038, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#2fd9ff';
        ctx.fillRect(-S * 0.06, -S * 0.005, S * 0.12, S * 0.014);
        ctx.fillStyle = '#7a1250';
        ctx.fillRect(-S * 0.075, S * 0.022, S * 0.15, S * 0.014);
        ctx.restore();
      }
      // arms: bendy noodles with big white mitts
      const arm = (side, a, bend) => {
        const sx = side * bw * 0.92;
        const sy = cy + S * 0.02;
        const L = S * 0.27;
        const hx = sx + Math.sin(a) * L;
        const hy = sy - Math.cos(a) * L;
        const mx = (sx + hx) / 2 + Math.cos(a) * bend * L * 0.3;
        const my = (sy + hy) / 2 + Math.sin(a) * bend * L * 0.3;
        ctx.strokeStyle = limb;
        ctx.lineWidth = S * 0.045;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.quadraticCurveTo(mx, my, hx, hy);
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#3a0a24';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(hx, hy, S * 0.045, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      };
      arm(-1, p.armL, p.bendL);
      arm(1, p.armR, p.bendR);
      // the bean
      const bodyG = ctx.createRadialGradient(-bw * 0.4, cy - S * 0.14, S * 0.02, 0, cy, S * 0.34);
      bodyG.addColorStop(0, '#ffb3d6');
      bodyG.addColorStop(0.55, bodyCol);
      bodyG.addColorStop(1, '#d81b72');
      ctx.fillStyle = bodyG;
      ctx.beginPath();
      ctx.ellipse(0, cy, bw, S * 0.31, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#7a1250';
      ctx.lineWidth = 2;
      ctx.stroke();
      // belly
      ctx.fillStyle = 'rgba(255,214,234,0.55)';
      ctx.beginPath();
      ctx.ellipse(0, cy + S * 0.14, S * 0.13, S * 0.11, 0, 0, Math.PI * 2);
      ctx.fill();
      // sweatband (clipped to the bean) with a little bolt
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(0, cy, bw, S * 0.31, 0, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = '#2fd9ff';
      ctx.fillRect(-bw, cy - S * 0.245, bw * 2, S * 0.05);
      ctx.fillStyle = GOLD;
      ctx.beginPath();
      const bx = S * 0.1;
      const by = cy - S * 0.22;
      ctx.moveTo(bx - S * 0.012, by - S * 0.022);
      ctx.lineTo(bx + S * 0.016, by - S * 0.022);
      ctx.lineTo(bx + S * 0.002, by - S * 0.002);
      ctx.lineTo(bx + S * 0.018, by - S * 0.002);
      ctx.lineTo(bx - S * 0.014, by + S * 0.026);
      ctx.lineTo(bx - S * 0.002, by + S * 0.004);
      ctx.lineTo(bx - S * 0.018, by + S * 0.004);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      // one springy curl of hair on top
      const wob = Math.sin(g.now / 140) * S * 0.02;
      ctx.strokeStyle = '#5b2a7a';
      ctx.lineWidth = S * 0.028;
      ctx.beginPath();
      ctx.moveTo(S * 0.01, cy - S * 0.3);
      ctx.bezierCurveTo(S * 0.06 + wob, cy - S * 0.42, -S * 0.08 + wob, cy - S * 0.46, -S * 0.04 + wob, cy - S * 0.38);
      ctx.bezierCurveTo(-S * 0.01 + wob, cy - S * 0.34, S * 0.04 + wob, cy - S * 0.39, S * 0.02 + wob, cy - S * 0.41);
      ctx.stroke();
      // cheeks
      ctx.fillStyle = 'rgba(255,140,190,0.7)';
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(side * S * 0.13, cy - S * 0.04, S * 0.03, S * 0.018, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      // eyes: one big, one smaller (googly)
      const look = p.look || { x: Math.sin(T * 9) * 0.5, y: -0.3 };
      const eyesAt = [[-S * 0.075, cy - S * 0.1, S * 0.068], [S * 0.08, cy - S * 0.115, S * 0.054]];
      for (const [ex, ey, er] of eyesAt) {
        ctx.lineWidth = Math.max(1.5, S * 0.012);
        ctx.strokeStyle = '#2a0a1e';
        if (p.eyes === 'happy') {
          ctx.beginPath();
          ctx.arc(ex, ey + er * 0.35, er * 0.7, Math.PI * 1.1, Math.PI * 1.9);
          ctx.lineWidth = S * 0.02;
          ctx.stroke();
          continue;
        }
        if (p.eyes === 'shut') {
          ctx.beginPath();
          ctx.moveTo(ex - er * 0.7, ey);
          ctx.lineTo(ex + er * 0.7, ey);
          ctx.lineWidth = S * 0.02;
          ctx.stroke();
          continue;
        }
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(ex, ey, er * (p.eyes === 'wide' ? 1.15 : 1), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        if (p.eyes === 'x') {
          ctx.beginPath();
          ctx.lineWidth = S * 0.016;
          ctx.moveTo(ex - er * 0.5, ey - er * 0.5);
          ctx.lineTo(ex + er * 0.5, ey + er * 0.5);
          ctx.moveTo(ex + er * 0.5, ey - er * 0.5);
          ctx.lineTo(ex - er * 0.5, ey + er * 0.5);
          ctx.stroke();
        } else if (p.eyes === 'star') {
          ctx.fillStyle = GOLD;
          ctx.save();
          ctx.translate(ex, ey);
          polygon(ctx, 5, er * 0.75, 0, 0.45);
          ctx.fill();
          ctx.restore();
        } else {
          const pr = er * (p.eyes === 'wide' ? 0.32 : 0.45);
          ctx.fillStyle = '#1a0612';
          ctx.beginPath();
          ctx.arc(ex + look.x * (er - pr) * 0.8, ey + look.y * (er - pr) * 0.8, pr, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(ex + look.x * (er - pr) * 0.8 - pr * 0.35, ey + look.y * (er - pr) * 0.8 - pr * 0.35, pr * 0.3, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // brows
      ctx.strokeStyle = '#5b2a7a';
      ctx.lineWidth = S * 0.018;
      const br = p.brow ? S * 0.025 : 0;
      ctx.beginPath();
      ctx.moveTo(-S * 0.12, cy - S * 0.18 - br);
      ctx.lineTo(-S * 0.04, cy - S * 0.195 - br);
      ctx.moveTo(S * 0.045, cy - S * 0.2 - br);
      ctx.lineTo(S * 0.115, cy - S * 0.185 - br);
      ctx.stroke();
      // mouth
      const my = cy + S * 0.01;
      ctx.lineWidth = S * 0.014;
      ctx.strokeStyle = '#2a0a1e';
      if (p.mouth === 'grin') {
        ctx.fillStyle = '#3a0a24';
        ctx.beginPath();
        ctx.moveTo(-S * 0.1, my - S * 0.01);
        ctx.quadraticCurveTo(0, my + S * 0.015, S * 0.1, my - S * 0.02);
        ctx.quadraticCurveTo(S * 0.06, my + S * 0.11, -S * 0.01, my + S * 0.1);
        ctx.quadraticCurveTo(-S * 0.08, my + S * 0.09, -S * 0.1, my - S * 0.01);
        ctx.fill();
        ctx.fillStyle = '#ff8fb8';
        ctx.beginPath();
        ctx.ellipse(S * 0.01, my + S * 0.075, S * 0.045, S * 0.022, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(-S * 0.03, my - S * 0.002, S * 0.03, S * 0.035);
      } else if (p.mouth === 'o') {
        ctx.fillStyle = '#3a0a24';
        ctx.beginPath();
        ctx.ellipse(0, my + S * 0.04, S * 0.035, S * 0.045, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.mouth === 'smile') {
        ctx.beginPath();
        ctx.arc(0, my, S * 0.07, 0.2, Math.PI - 0.2);
        ctx.stroke();
      } else if (p.mouth === 'flat') {
        ctx.beginPath();
        ctx.moveTo(-S * 0.06, my + S * 0.04);
        ctx.lineTo(S * 0.06, my + S * 0.04);
        ctx.stroke();
      } else {
        ctx.beginPath();
        for (let i = 0; i <= 6; i++) {
          const x = -S * 0.07 + (i * S * 0.14) / 6;
          const y = my + S * 0.04 + (i % 2 ? -1 : 1) * S * 0.012;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    }

    // ---------- the gorilla: an original cartoon bruiser in pink boxing gloves ----------
    function drawGorilla(ctx) {
      const S = guySize();
      const G = S * 1.2;
      const calm = reduced();
      const total = calm ? KO_MS_CALM : KO_MS;
      const u = g.phase === 'done' ? total : g.now - g.koAt;
      const st = g.phase === 'done' ? 'flex' : koStage(u, calm);
      const ground = H - 6;
      const endX = W / 2 - S * 0.2 - G * 0.5;
      const cf = clamp(u / (total * 0.23), 0, 1);
      const ease = 1 - (1 - cf) * (1 - cf);
      const x = calm ? endX : -G * 0.6 + (endX + G * 0.6) * ease;
      const T = u / 1000;
      let lean = 0;
      let dy = 0;
      let front = { a: 2.2, len: 0.36 }; // arm angle (0 up, + toward the right) and reach
      let back = { a: 2.4, len: 0.32 };
      let roar = false;
      let legSwing = 0;
      if (st === 'charge' && !calm) {
        lean = 0.18;
        dy = -Math.abs(Math.sin(T * 20)) * G * 0.04;
        front.a = 2.1 + Math.sin(T * 20) * 0.7;
        back.a = 2.1 - Math.sin(T * 20) * 0.7;
        legSwing = Math.sin(T * 20) * 0.5;
      } else if (st === 'windup' || (st === 'charge' && calm)) {
        lean = -0.12;
        front = { a: -2.3, len: 0.3 };
        back.a = 1.8;
        roar = true;
      } else if (st === 'bonk') {
        const pf = clamp((u - total * 0.33) / 90, 0, 1);
        lean = 0.15 * pf;
        front = { a: 1.45, len: 0.3 + 0.14 * pf };
        back.a = 2.0;
        roar = true;
      } else {
        // flex: both gloves up, pumping in turn
        const beatL = calm ? 0 : Math.sin(T * 12);
        front = { a: 0.35 + beatL * 0.25, len: 0.34 };
        back = { a: -0.45 + beatL * 0.25, len: 0.34 };
        roar = true;
        dy = calm ? 0 : -Math.abs(Math.sin(T * 7)) * G * 0.02;
      }
      ctx.save();
      ctx.translate(x, ground + dy);
      // shadow
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.ellipse(0, -2, G * 0.34, G * 0.05, 0, 0, Math.PI * 2);
      ctx.fill();
      // legs
      const fur = '#3b3346';
      const furDark = '#2a2433';
      ctx.lineCap = 'round';
      for (const side of [-1, 1]) {
        const a = side * legSwing;
        ctx.strokeStyle = furDark;
        ctx.lineWidth = G * 0.12;
        ctx.beginPath();
        ctx.moveTo(side * G * 0.1, -G * 0.22);
        ctx.lineTo(side * G * 0.12 + Math.sin(a) * G * 0.12, -G * 0.05);
        ctx.stroke();
        ctx.fillStyle = '#6e6280';
        ctx.beginPath();
        ctx.ellipse(side * G * 0.12 + Math.sin(a) * G * 0.12 + G * 0.03, -G * 0.03, G * 0.08, G * 0.035, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.rotate(lean);
      const shoulderY = -G * 0.6;
      const glove = (sx, arm, behind) => {
        const hx = sx + Math.sin(arm.a) * G * arm.len;
        const hy = shoulderY - Math.cos(arm.a) * G * arm.len;
        ctx.strokeStyle = behind ? furDark : fur;
        ctx.lineWidth = G * 0.13;
        ctx.beginPath();
        ctx.moveTo(sx, shoulderY);
        ctx.lineTo(hx, hy);
        ctx.stroke();
        // cuff and glove
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(hx, hy, G * 0.07, 0, Math.PI * 2);
        ctx.fill();
        const gx = hx + Math.sin(arm.a) * G * 0.05;
        const gy = hy - Math.cos(arm.a) * G * 0.05;
        const gg = ctx.createRadialGradient(gx - G * 0.03, gy - G * 0.03, G * 0.01, gx, gy, G * 0.1);
        gg.addColorStop(0, '#ff9cc8');
        gg.addColorStop(1, behind ? '#b0125f' : '#e83e8c');
        ctx.fillStyle = gg;
        ctx.beginPath();
        ctx.arc(gx, gy, G * 0.095, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#5a0630';
        ctx.lineWidth = 2;
        ctx.stroke();
        return { x: gx, y: gy };
      };
      glove(-G * 0.12, back, true);
      // torso
      ctx.fillStyle = fur;
      ctx.beginPath();
      ctx.ellipse(0, -G * 0.45, G * 0.28, G * 0.28, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#7d6f8c';
      ctx.beginPath();
      ctx.ellipse(G * 0.07, -G * 0.42, G * 0.16, G * 0.19, 0, 0, Math.PI * 2);
      ctx.fill();
      // head
      const hx = G * 0.12;
      const hy = -G * 0.8;
      ctx.fillStyle = fur;
      ctx.beginPath();
      ctx.arc(hx - G * 0.13, hy + G * 0.01, G * 0.045, 0, Math.PI * 2); // ear
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(hx, hy, G * 0.16, G * 0.15, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#b9a7cc';
      ctx.beginPath();
      ctx.ellipse(hx + G * 0.06, hy + G * 0.035, G * 0.11, G * 0.09, 0, 0, Math.PI * 2);
      ctx.fill();
      // pink headband, to match
      ctx.fillStyle = '#ff4d9d';
      ctx.beginPath();
      ctx.ellipse(hx, hy - G * 0.075, G * 0.155, G * 0.03, 0, Math.PI, Math.PI * 2);
      ctx.rect(hx - G * 0.155, hy - G * 0.08, G * 0.31, G * 0.028);
      ctx.fill();
      // grumpy brow and eyes
      ctx.fillStyle = furDark;
      ctx.beginPath();
      ctx.ellipse(hx + G * 0.05, hy - G * 0.03, G * 0.11, G * 0.03, -0.12, 0, Math.PI * 2);
      ctx.fill();
      for (const ex of [hx + G * 0.015, hx + G * 0.09]) {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(ex, hy - G * 0.005, G * 0.022, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#120a18';
        ctx.beginPath();
        ctx.arc(ex + G * 0.008, hy - G * 0.002, G * 0.011, 0, Math.PI * 2);
        ctx.fill();
      }
      // nostrils and mouth
      ctx.fillStyle = '#2a2433';
      for (const nx of [hx + G * 0.07, hx + G * 0.11]) {
        ctx.beginPath();
        ctx.arc(nx, hy + G * 0.035, G * 0.01, 0, Math.PI * 2);
        ctx.fill();
      }
      if (roar) {
        ctx.fillStyle = '#3a0a24';
        ctx.beginPath();
        ctx.ellipse(hx + G * 0.09, hy + G * 0.085, G * 0.045, G * 0.03, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(hx + G * 0.055, hy + G * 0.058, G * 0.07, G * 0.012);
      } else {
        ctx.strokeStyle = '#2a2433';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(hx + G * 0.05, hy + G * 0.085);
        ctx.lineTo(hx + G * 0.13, hy + G * 0.075);
        ctx.stroke();
      }
      const hit = glove(G * 0.14, front, false);
      ctx.restore();
      // BONK! where the glove lands
      if (st === 'bonk' && u - total * 0.33 < (calm ? 500 : 650)) {
        const a = (u - total * 0.33) / (calm ? 500 : 650);
        const sc = calm ? 1 : a < 0.2 ? 0.5 + a * 3 : 1.1;
        ctx.save();
        ctx.translate(x + hit.x + S * 0.12, ground + dy + hit.y - S * 0.08);
        ctx.rotate(calm ? 0 : -0.12);
        ctx.scale(sc, sc);
        ctx.globalAlpha = a > 0.8 ? (1 - a) * 5 : 1;
        ctx.fillStyle = GOLD;
        ctx.strokeStyle = '#ff4d9d';
        ctx.lineWidth = 3;
        starburst(ctx, S * 0.5, 12, 0.7);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#c2185b';
        ctx.font = font(900, Math.round(S * 0.2));
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('BONK!', 0, 2);
        ctx.restore();
        ctx.textBaseline = 'alphabetic';
      }
    }

    // ---------- HUD: the timer is the score, big and top-middle ----------
    function drawHud(ctx) {
      if (g.phase === 'idle' || g.phase === 'done') return;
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
      ctx.fillText(gameName(g.game).toUpperCase() + bestTxt, W / 2, hy + 22);
      if (g.callout) {
        const life = g.callout.big ? 1800 : 1100;
        const a = (g.now - g.callout.at) / life;
        const scale = reduced() ? 1 : 1 + Math.max(0, 0.2 - a) * 2;
        ctx.translate(W / 2, hy + 62);
        ctx.scale(scale, scale);
        ctx.globalAlpha = a < 0.75 ? 1 : Math.max(0, (1 - a) * 4);
        ctx.font = font(900, g.callout.big ? 32 : 28);
        ctx.lineWidth = 5;
        ctx.strokeStyle = 'rgba(20,8,32,0.9)';
        ctx.strokeText(g.callout.text.toUpperCase(), 0, 0);
        ctx.fillStyle = g.callout.bad ? '#ff8fa3' : GOLD;
        ctx.fillText(g.callout.text.toUpperCase(), 0, 0);
      }
      ctx.restore();
    }

    // ---------- the message layer ----------
    const gameName = (k) => t('rush.game.' + k, null, { endless: 'Endless', switch: 'Switch', track: 'Track', micro: 'Micro' }[k]);
    const gameHint = (k) =>
      t('rush.hint.' + k, null, {
        endless: 'Survive as long as you can. It never stops getting harder. 10:00 is a major achievement.',
        switch: 'Several tough targets at once, closing in. Kill them back to back.',
        track: 'Weaving comets that take many hits. Stay on them.',
        micro: 'Small shapes right by your crosshair. Tiny, careful moves.',
      }[k]);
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
      return h('span', { class: 'rx-pad-sub rush-small', text: `Best time ${fmtClock(b.time)}${b.badge ? ' · ★ 10:00 club' : ''}` });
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
            opts.compact ? null : h('span', { class: 'rx-pad-sub rush-small', text: t('rush.how3', null, 'Hold to fire, infinite ammo. Shapes that reach you cost health; every kill heals a little. R restarts, Esc pauses.') }),
            opts.compact ? null : sensRow(),
          ].filter(Boolean)
        );
      } else if (g.phase === 'paused') {
        msg.append(
          h('strong', { class: 'rx-pad-title', text: t('rush.paused', null, 'Paused') }),
          h('span', { class: 'rx-pad-sub', text: `${fmtTimer(g.now)} · health ${Math.ceil(g.hp)}` }),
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
            h('span', { class: 'rush-kicker', text: `${gameName(s.game)} · ${t('rush.koBy', null, 'bonked by the gorilla')}` }),
            h('strong', { class: 'rx-pad-title rush-time', text: fmtTimer(s.survived) }),
            r.badge ? h('span', { class: 'rush-best rush-badge', text: '★ Major achievement: 10 minutes survived' }) : null,
            r.newBestTime ? h('span', { class: 'rush-best', text: t('rush.newBestTime', null, 'New best time!') }) : null,
            h('div', { class: 'rx-tiles' }, tiles.map(([k, v]) => h('div', { class: 'rx-tile' }, h('span', { text: k }), h('strong', { text: v })))),
            go(t('rush.again', null, 'Go again') + ' · Space'),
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
