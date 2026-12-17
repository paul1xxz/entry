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
  // Three short games: Flick (shapes all over the screen), Track (weaving comets that
  // take many hits), Micro (small shapes close to your crosshair). 30 or 60 seconds.
  //
  // Light: the one requestAnimationFrame loop runs only while a run is playing. Idle,
  // paused or finished, one still picture is drawn and nothing ticks.
  // Safety: no full-screen flashes (hit effects are small and local); with
  // prefers-reduced-motion the tunnel is slower, does not twist and nothing shakes.

  // ---------- pure parts (also loaded by test/rush.test.js under node) ----------
  const GAMES = ['flick', 'track', 'micro'];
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

  /** A finished run. stats: { game, seconds, shots, hits, pops, perfects, bestCombo, escapes, score }. */
  function summarizeRush(stats) {
    const s = stats && typeof stats === 'object' ? stats : {};
    const n = (v) => (isNum(v) && v > 0 ? Math.floor(v) : 0);
    const shots = n(s.shots);
    const hits = Math.min(n(s.hits), shots);
    const pops = n(s.pops);
    const perfects = Math.min(n(s.perfects), pops);
    return {
      game: GAMES.includes(s.game) ? s.game : 'flick',
      seconds: s.seconds === 60 ? 60 : 30,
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

  const Core = { GAMES, SECONDS, RULES, SHAPES, MULT_STEP, MULT_MAX, NEAR_Z, multiplier, multProgress, points, level, spawnEvery, spawnShape, shapeAt, hitShape, summarizeRush };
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
  const CALLOUTS = { 10: 'Nice', 25: 'On fire', 50: 'Unreal', 75: 'Untouchable', 100: 'Transcendent' };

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
    let game = GAMES.includes(opts.game) ? opts.game : 'flick';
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
        pops: [], // floating score text
        callout: null,
        shake: 0,
        travel: 0, // how far the tunnel has scrolled
        twist: 0,
        combo: 0,
        marks: [],
        stats: { game, seconds, shots: 0, hits: 0, pops: 0, perfects: 0, bestCombo: 0, escapes: 0, score: 0 },
        summary: null,
        newBest: false,
        locked: false,
        noLock: false,
      };
    }
    g = fresh();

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
      g.left = 0;
      g.summary = summarizeRush(g.stats);
      if (g.summary.shots > 0 && typeof opts.onResult === 'function') {
        const res = opts.onResult(g.summary);
        g.newBest = !!(res && res.newBest) && g.summary.score > 0;
      }
      release();
      draw();
      paint();
    }
    function stop() {
      stopLoop();
      release();
      g = fresh();
    }

    function step(now) {
      frame = 0;
      if (!canvas.isConnected) return stop();
      if (g.phase !== 'run') return;
      const dt = g.last ? Math.min(60, now - g.last) : 0;
      g.last = now;
      g.now += dt;
      g.left -= dt;
      const calm = reduced();
      const mult = multiplier(g.combo);
      g.travel += (dt / 1000) * (calm ? 6 : 11 + mult * 2.2);
      if (!calm) g.twist += (dt / 1000) * (0.12 + mult * 0.03);
      // fire: infinite ammo, never reloads
      while (g.firing && g.now >= g.nextShot && g.left > 0) shoot();
      // spawn
      const lvl = level(g.now);
      if (g.now >= g.nextSpawn) {
        const alive = g.shapes.filter((s) => s.hp > 0).length;
        if (alive < RULES[g.game].maxAlive + Math.floor((lvl - 1) / 3)) g.shapes.push(spawnShape(Math.random, g.game, g.now, lvl, { yaw: g.yaw, pitch: g.pitch }));
        g.nextSpawn = g.now + spawnEvery(g.game, lvl);
      }
      // shapes that got past you
      g.shapes = g.shapes.filter((s) => {
        if (shapeAt(s, g.now).z > NEAR_Z) return true;
        g.stats.escapes += 1;
        if (g.combo >= MULT_STEP) g.callout = { text: t('rush.comboLost', null, 'Combo lost'), at: g.now, bad: true };
        g.combo = 0;
        return false;
      });
      // effects
      const k = dt / 1000;
      g.parts = g.parts.filter((p) => (p.life -= dt) > 0);
      for (const p of g.parts) {
        p.x += p.vx * k;
        p.y += p.vy * k;
        p.vx *= 0.92;
        p.vy *= 0.92;
        p.rot += p.vr * k;
      }
      g.rings = g.rings.filter((r) => g.now - r.at < 420);
      g.pops = g.pops.filter((p) => g.now - p.at < 800);
      g.marks = g.marks.filter((m) => g.now - m.at < 160);
      if (g.callout && g.now - g.callout.at > 1200) g.callout = null;
      g.shake = Math.max(0, g.shake - dt / 180);
      if (g.left <= 0) return finish();
      draw();
      frame = requestAnimationFrame(step);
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
      const P = proj(at.yaw, at.pitch);
      const col = s.hue === -1 ? GOLD : PAL[s.hue];
      if (s.hp > 0) {
        // a track hit: small sparks and a few points
        const pts = points(g.game, 'hit', false, g.combo);
        g.stats.score += pts;
        burst(P.x, P.y, col, 3, 120);
        if (Math.random() < 0.35) g.pops.push({ x: P.x, y: P.y, text: '+' + pts, at: g.now, col, small: true });
        return;
      }
      const pts = points(g.game, 'pop', hit.perfect, g.combo);
      g.stats.score += pts;
      g.stats.pops += 1;
      if (hit.perfect) g.stats.perfects += 1;
      const before = multiplier(g.combo);
      g.combo += 1;
      g.stats.bestCombo = Math.max(g.stats.bestCombo, g.combo);
      g.shapes.splice(hit.index, 1);
      const calm = reduced();
      burst(P.x, P.y, hit.perfect ? GOLD : col, calm ? 7 : 16, calm ? 220 : 380);
      g.rings.push({ x: P.x, y: P.y, at: g.now, col: hit.perfect ? GOLD : col, r0: Math.max(8, at.size * P.f) });
      g.pops.push({ x: P.x, y: P.y, text: (hit.perfect ? '★ +' : '+') + pts, at: g.now, col: hit.perfect ? GOLD : '#ffffff' });
      if (!calm) g.shake = Math.min(1, g.shake + (hit.perfect ? 0.55 : 0.35));
      const after = multiplier(g.combo);
      if (CALLOUTS[g.combo]) g.callout = { text: CALLOUTS[g.combo], at: g.now };
      else if (after > before) g.callout = { text: 'x' + after, at: g.now };
    }

    function burst(x, y, col, count, speed) {
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const v = speed * (0.4 + Math.random() * 0.8);
        g.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 420 + Math.random() * 260, max: 680, col, size: 2 + Math.random() * 4, rot: Math.random() * 6, vr: (Math.random() * 2 - 1) * 10 });
      }
      if (g.parts.length > 260) g.parts.splice(0, g.parts.length - 260);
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
        const f = (r.width / 2) / Math.tan(FOV / 2);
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
      // instantly replayable: Space or R starts a new run from the menu or the results
      if ((g.phase === 'idle' || g.phase === 'done') && (e.key === ' ' || e.key === 'r' || e.key === 'R')) {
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

    function draw() {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const dpr = fit();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const calm = reduced();
      const mult = multiplier(g.combo);
      // stage
      const bg = ctx.createRadialGradient(W / 2, H / 2, 10, W / 2, H / 2, Math.max(W, H) * 0.75);
      bg.addColorStop(0, '#3a1250');
      bg.addColorStop(0.55, '#1c0c2c');
      bg.addColorStop(1, '#0d0716');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);
      ctx.save();
      if (g.shake > 0) ctx.translate((Math.random() * 2 - 1) * 5 * g.shake, (Math.random() * 2 - 1) * 5 * g.shake);
      drawTunnel(ctx, mult, calm);
      // shapes, far first
      const list = g.shapes.map((s) => ({ s, p: shapeAt(s, g.now) })).sort((a, b) => b.p.z - a.p.z);
      for (const { s, p } of list) drawShape(ctx, s, p);
      // rings and sparks
      for (const r of g.rings) {
        const a = (g.now - r.at) / 420;
        ctx.strokeStyle = r.col;
        ctx.globalAlpha = 1 - a;
        ctx.lineWidth = 3 * (1 - a) + 1;
        ctx.beginPath();
        ctx.arc(r.x, r.y, r.r0 + a * 60, 0, Math.PI * 2);
        ctx.stroke();
      }
      for (const p of g.parts) {
        ctx.globalAlpha = Math.max(0, p.life / p.max);
        ctx.fillStyle = p.col;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.5);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      // score popups
      ctx.textAlign = 'center';
      for (const p of g.pops) {
        const a = (g.now - p.at) / 800;
        ctx.globalAlpha = 1 - a * a;
        ctx.fillStyle = p.col;
        ctx.font = `800 ${p.small ? 12 : 17}px Inter, system-ui, sans-serif`;
        ctx.fillText(p.text, p.x, p.y - 18 - a * 34);
      }
      ctx.globalAlpha = 1;
      ctx.restore();
      drawCrosshair(ctx);
      drawHud(ctx, mult);
    }

    function drawTunnel(ctx, mult, calm) {
      const SIDES = 8;
      const R = 4.2;
      const GAP = 3;
      const off = g.travel % GAP;
      // the long edges from the far end toward you
      ctx.lineWidth = 1;
      for (let i = 0; i < SIDES; i++) {
        const th = (i / SIDES) * Math.PI * 2 + g.twist;
        const a = proj3(Math.cos(th) * R, Math.sin(th) * R, 60);
        const b = proj3(Math.cos(th) * R, Math.sin(th) * R, 1.2);
        const grad = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
        grad.addColorStop(0, 'rgba(155,123,255,0)');
        grad.addColorStop(1, 'rgba(155,123,255,0.55)');
        ctx.strokeStyle = grad;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      // rings rushing toward you, coloured in turn
      for (let j = 20; j >= 0; j--) {
        const z = j * GAP - off + 1.2;
        if (z < 1.2) continue;
        const fade = Math.min(1, (60 - z) / 25) * Math.min(1, (z - 1.2) / 2);
        if (fade <= 0) continue;
        const idx = Math.floor((g.travel + 1000 * GAP - z) / GAP + 0.5);
        const col = PAL[((idx % 3) + 3) % 3];
        ctx.strokeStyle = col;
        ctx.globalAlpha = fade * (0.35 + Math.min(0.4, mult * 0.05));
        ctx.lineWidth = Math.max(1, 6 / z);
        ctx.beginPath();
        for (let i = 0; i <= SIDES; i++) {
          const th = (i / SIDES) * Math.PI * 2 + g.twist + (calm ? 0 : z * 0.012);
          const p = proj3(Math.cos(th) * R, Math.sin(th) * R, z);
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      // a soft glow at the far end that warms as the multiplier climbs (steady, never flashing)
      const c = proj3(0, 0, 60);
      const glow = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, 90 + mult * 8);
      glow.addColorStop(0, `rgba(255,77,157,${0.18 + mult * 0.03})`);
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
      const col = PAL[s.hue] || PAL[0];
      const near = clamp((s.z0 - p.z) / 6, 0, 1); // fade in from the far end
      const rot = (g.now / 1000) * s.spin;
      const hit = g.now - s.hitAt < 90;
      ctx.save();
      ctx.translate(P.x, P.y);
      ctx.globalAlpha = near;
      // halo
      const halo = ctx.createRadialGradient(0, 0, r * 0.3, 0, 0, r * 2);
      halo.addColorStop(0, col + '55');
      halo.addColorStop(1, col + '00');
      ctx.fillStyle = halo;
      ctx.fillRect(-r * 2, -r * 2, r * 4, r * 4);
      // body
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
      // the perfect zone
      ctx.fillStyle = GOLD;
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(1.5, r * 0.4 * 0.45), 0, Math.PI * 2);
      ctx.fill();
      // track comets: a health arc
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

    function drawHud(ctx, mult) {
      if (g.phase === 'idle') return;
      const font = (w, s) => `${w} ${s}px Inter, system-ui, sans-serif`;
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffffff';
      ctx.font = font(800, 26);
      ctx.fillText(String(g.stats.score), 16, 36);
      ctx.font = font(600, 12);
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.fillText(gameName(g.game).toUpperCase(), 16, 54);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#ffffff';
      ctx.font = font(800, 22);
      ctx.fillText(Math.max(0, Math.ceil(g.left / 1000)) + 's', W - 16, 34);
      // the combo bar
      const bw = Math.min(260, W * 0.4);
      const bx = W / 2 - bw / 2;
      const by = H - 26;
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fillRect(bx, by, bw, 6);
      const grad = ctx.createLinearGradient(bx, 0, bx + bw, 0);
      grad.addColorStop(0, PAL[0]);
      grad.addColorStop(0.5, PAL[1]);
      grad.addColorStop(1, PAL[2]);
      ctx.fillStyle = grad;
      ctx.fillRect(bx, by, bw * multProgress(g.combo), 6);
      ctx.textAlign = 'center';
      ctx.fillStyle = mult > 1 ? GOLD : '#ffffff';
      ctx.font = font(800, 18);
      ctx.fillText('x' + mult, W / 2, by - 8);
      ctx.font = font(600, 11);
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.textAlign = 'left';
      ctx.fillText(t('rush.combo', { n: g.combo }, `Combo ${g.combo}`), bx + bw + 10, by + 6);
      if (g.callout) {
        const a = (g.now - g.callout.at) / 1200;
        const scale = 1 + Math.max(0, 0.25 - a) * 1.6;
        ctx.save();
        ctx.translate(W / 2, H * 0.24);
        ctx.scale(scale, scale);
        ctx.globalAlpha = a < 0.75 ? 1 : (1 - a) * 4;
        ctx.textAlign = 'center';
        ctx.fillStyle = g.callout.bad ? '#ff8fa3' : GOLD;
        ctx.font = font(900, 30);
        ctx.fillText(g.callout.text.toUpperCase(), 0, 0);
        ctx.restore();
        ctx.globalAlpha = 1;
      }
    }

    // ---------- the message layer ----------
    const gameName = (k) => t('rush.game.' + k, null, { flick: 'Flick', track: 'Track', micro: 'Micro' }[k]);
    const gameHint = (k) =>
      t('rush.hint.' + k, null, {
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
      const secSeg = h(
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

    function paint() {
      arena.dataset.phase = g.phase;
      msg.replaceChildren();
      const go = (label) => h('button', { class: 'btn rush-go', type: 'button', text: label, onclick: start });
      if (g.phase === 'idle') {
        msg.append(
          h('strong', { class: 'rx-pad-title rush-title', text: 'Neon Rush' }),
          h('span', { class: 'rx-pad-sub', text: gameHint(game) }),
          chips(),
          go(t('rush.start', null, 'Start') + ' · Space'),
          h('span', { class: 'rx-pad-sub rush-small', text: t('rush.how', null, 'Hold to fire, infinite ammo. Pop shapes before they reach you; every 5 in a row raises your multiplier. Esc pauses.') }),
          sensRow()
        );
      } else if (g.phase === 'paused') {
        msg.append(
          h('strong', { class: 'rx-pad-title', text: t('rush.paused', null, 'Paused') }),
          h('span', { class: 'rx-pad-sub', text: t('rush.left', { n: Math.ceil(g.left / 1000) }, `${Math.ceil(g.left / 1000)} seconds left`) }),
          h(
            'div',
            { class: 'rx-start' },
            h('button', { class: 'btn', type: 'button', 'data-act': 'resume', text: t('rush.resume', null, 'Keep going'), onclick: resume }),
            h('button', { class: 'btn btn-quiet', type: 'button', 'data-act': 'stop', text: t('rush.stop', null, 'Stop'), onclick: () => { g = fresh(); release(); paint(); draw(); } })
          )
        );
      } else if (g.phase === 'done') {
        const s = g.summary;
        msg.append(
          h('span', { class: 'rush-kicker', text: `${gameName(s.game)} · ${s.seconds} s` }),
          h('strong', { class: 'rx-pad-title rush-score', text: String(s.score) }),
          g.newBest ? h('span', { class: 'rush-best', text: t('rush.newBest', null, 'New personal best') }) : null,
          h(
            'div',
            { class: 'rx-tiles' },
            [
              [t('rush.pops', null, 'Popped'), String(s.pops)],
              [t('rush.bestCombo', null, 'Best combo'), String(s.bestCombo)],
              [t('rush.accuracy', null, 'Accuracy'), fmtRate(s.accuracy)],
              [t('rush.perfect', null, 'Perfect'), fmtRate(s.perfectRate)],
            ].map(([k, v]) => h('div', { class: 'rx-tile' }, h('span', { text: k }), h('strong', { text: v })))
          ),
          go(t('rush.again', null, 'Go again') + ' · Space'),
          chips()
        );
      }
      if (g.phase !== 'run') requestAnimationFrame(() => g.phase !== 'run' && canvas.isConnected && draw()); // one still picture
    }

    return {
      paint,
      stop,
      pause,
      running: () => g.phase === 'run',
    };
  }

  window.ScoutRush = { Core, mount };
})();
