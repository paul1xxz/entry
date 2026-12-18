(function () {
  'use strict';
  // The single-player games on Live match (rules in minigames-core.js): Snake, Block breaker,
  // Blockfall and five survival games (Bullet dodge, Drifter, Runner, Lanes, Orbit).
  // Original art in the app's neon theme.
  //
  // Light: a game's animation frame runs only while that game is being played. Keys are
  // listened to on the game itself (it takes focus when it starts), so nothing here reacts
  // to typing elsewhere. A game pauses when Entry loses focus, the game loses focus or the
  // window is hidden. Best scores (and best times) are kept in this window's localStorage.
  // Safety: no full-screen flashes; with prefers-reduced-motion nothing shakes, blinks or bursts.
  // Popups are small and sit in the top-right corner, never over the middle of the play area.

  const C = window.ScoutMiniCore;
  if (!C) return;
  const BEST_KEY = 'scoutboard.liveGames.best';
  const PINK = '#ff4d9d';
  const VIOLET = '#9b7bff';
  const CYAN = '#2fd9ff';
  const GOLD = '#ffd166';
  const MINT = '#8ff0c8';
  const CORAL = '#ff8f6b';
  const BLUE = '#6f8cff';
  const STAGE_TOP = '#2a0f3d';
  const STAGE_BOT = '#0d0716';
  const WELL = 'rgba(8,4,16,0.72)';
  const TAU = Math.PI * 2;
  const font = (w, s) => `${w} ${s}px Inter, system-ui, sans-serif`;
  const tr = (k, v, fb) => (window.ScoutI18n ? window.ScoutI18n.t(k, v, fb) : fb);
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const reduced = () => {
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  };
  const timed = (id) => C.TIMED.includes(id);
  /** m:ss.t */
  function fmtTime(ms) {
    const t = Math.max(0, Math.floor((ms || 0) / 100));
    const m = Math.floor(t / 600);
    const sec = Math.floor((t % 600) / 10);
    return `${m}:${String(sec).padStart(2, '0')}.${t % 10}`;
  }
  /** A best as shown: a time for the survival games, else the score. */
  const fmtBest = (id, v) => (timed(id) ? fmtTime(v) : String(v));

  function loadBests() {
    try {
      return C.cleanBests(localStorage.getItem(BEST_KEY));
    } catch {
      return {};
    }
  }
  function saveScore(id, score) {
    const r = C.recordBest(loadBests(), id, score);
    if (r.newBest) {
      try {
        localStorage.setItem(BEST_KEY, JSON.stringify(r.bests));
      } catch {
        /* kept until the window closes */
      }
    }
    return r.newBest;
  }

  // ---------- the frame every game shares: score line, stage and a start/pause/results card ----------
  function shell(h, id, opts) {
    const isTimed = timed(id);
    const score = h('strong', { class: 'mg-score', text: isTimed ? '' : '0' });
    const status = h('span', { class: 'mg-status muted' });
    const best = h('span', { class: 'mg-best muted' });
    const stage = h('div', { class: 'mg-stage mg-stage-' + id, tabindex: '0', 'aria-label': opts.title });
    const layer = h('div', { class: 'mg-layer' });
    const label = isTimed ? opts.title : tr('lg.score', null, 'Score');
    const root = h('div', { class: 'mg-game', 'data-game': id }, h('div', { class: 'mg-bar' }, h('span', { class: 'mg-bar-label muted', text: label }), score, status, best), h('div', { class: 'mg-wrap' }, stage, layer));
    const showBest = () => {
      const b = loadBests()[id];
      best.textContent = b ? tr('lg.best', { n: fmtBest(id, b) }, `Best ${fmtBest(id, b)}`) : '';
    };
    showBest();
    const setScore = (n) => {
      if (!isTimed) score.textContent = String(n);
    };
    const setStatus = (t) => {
      if (status.textContent !== t) status.textContent = t || '';
    };
    /**
     * The card over the stage. kind: 'start' | 'pause' | 'result'.
     * info for results: { score, newBest, why, extra }; for pause: { score }.
     */
    function card(kind, info, onGo) {
      layer.replaceChildren();
      layer.hidden = false;
      const word = kind === 'result' ? tr('lg.again', null, 'Again') : kind === 'pause' ? tr('lg.resume', null, 'Resume') : tr('lg.play', null, 'Play');
      const go = h('button', { class: 'btn mg-go', type: 'button', text: word + tr('mg.space', null, ' · Space'), onclick: onGo });
      const box = h('div', { class: 'mg-card mg-card-' + kind });
      if (kind === 'result') {
        // (append() would write "null" for a missing line, so the optional ones are filtered out)
        box.append(
          ...[
            h('span', { class: 'mg-kicker', text: info.why || tr('lg.over', null, 'Game over') }),
            h('strong', { class: 'mg-big', text: fmtBest(id, info.score) }),
            info.extra ? h('span', { class: 'mg-extra', text: info.extra }) : null,
            info.newBest ? h('span', { class: 'mg-new', text: tr('lg.newBest', null, 'New best!') }) : null,
            go,
          ].filter(Boolean)
        );
      } else if (kind === 'pause') {
        box.append(h('span', { class: 'mg-kicker mg-kicker-calm', text: tr('lg.paused', null, 'Paused') }), h('strong', { class: 'mg-big mg-big-calm', text: fmtBest(id, info.score) }), go);
      } else {
        box.append(h('strong', { class: 'mg-title', text: opts.title }), h('span', { class: 'mg-hint', text: opts.hint }), go);
      }
      layer.classList.toggle('mg-layer-clear', kind !== 'start');
      layer.append(box);
      // Space works from the card too
      layer.onkeydown = (e) => {
        if (e.key === ' ' && !e.repeat) {
          e.preventDefault();
          onGo();
        }
      };
    }
    const hide = () => {
      layer.hidden = true;
      layer.replaceChildren();
    };
    return { root, stage, layer, setScore, setStatus, showBest, card, hide };
  }

  /** A canvas filling the stage, sized for the screen's pixel density. Returns { canvas, ctx(), W(), H() }. */
  function canvasIn(h, stage) {
    const canvas = h('canvas', { class: 'mg-canvas' });
    stage.append(canvas);
    let W = 0;
    let H = 0;
    function ctx() {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      W = Math.max(200, Math.round(canvas.clientWidth || 600));
      H = Math.max(150, Math.round(canvas.clientHeight || 340));
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
      }
      const c = canvas.getContext('2d');
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      return c;
    }
    return { canvas, ctx, W: () => W, H: () => H };
  }
  function backdrop(c, W, H) {
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, STAGE_TOP);
    g.addColorStop(1, STAGE_BOT);
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    c.strokeStyle = 'rgba(155,123,255,0.08)';
    c.lineWidth = 1;
    c.beginPath();
    for (let x = 0; x < W; x += 32) {
      c.moveTo(x + 0.5, 0);
      c.lineTo(x + 0.5, H);
    }
    for (let y = 0; y < H; y += 32) {
      c.moveTo(0, y + 0.5);
      c.lineTo(W, y + 0.5);
    }
    c.stroke();
  }
  function rr(c, x, y, w, h, r) {
    c.beginPath();
    if (c.roundRect) c.roundRect(x, y, w, h, r);
    else c.rect(x, y, w, h);
  }
  function glowRect(c, x, y, w, h, col, r, blur) {
    c.save();
    c.shadowColor = col;
    c.shadowBlur = blur == null ? 12 : blur;
    c.fillStyle = col;
    rr(c, x, y, w, h, r || 4);
    c.fill();
    c.restore();
  }
  function glowDot(c, x, y, r, col, blur) {
    c.save();
    c.shadowColor = col;
    c.shadowBlur = blur == null ? 12 : blur;
    c.fillStyle = col;
    c.beginPath();
    c.arc(x, y, r, 0, TAU);
    c.fill();
    c.restore();
  }
  /** A framed play field (for games that don't fill the whole stage). */
  function field(c, x, y, w, h, col) {
    c.fillStyle = WELL;
    rr(c, x, y, w, h, 8);
    c.fill();
    c.strokeStyle = col || 'rgba(255,77,157,0.45)';
    c.lineWidth = 2;
    c.stroke();
  }
  /** A requestAnimationFrame loop that only runs between start() and stop(). */
  function looper(tick) {
    let frame = 0;
    let last = 0;
    const step = (now) => {
      const dt = last ? Math.min(50, now - last) / 1000 : 0;
      last = now;
      frame = requestAnimationFrame(step);
      if (tick(dt) === false) stop();
    };
    function start() {
      stop();
      last = 0;
      frame = requestAnimationFrame(step);
    }
    function stop() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    }
    return { start, stop, running: () => !!frame };
  }
  const KEYN = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', w: 'up', s: 'down', a: 'left', d: 'right', ' ': 'action', Shift: 'shift' };
  const keyName = (k) => KEYN[k] || KEYN[String(k).toLowerCase()] || String(k).toLowerCase();
  const DIR_KEYS = ['up', 'down', 'left', 'right'];

  /**
   * The runner every game uses: start card, the frame loop, keys and mouse, pause (on blur,
   * Esc, hidden window), the survival timer top-middle, corner popups, sparks and the results card.
   * cfg: { title, hint, make(W, H), view(W, H, s) → { ox, oy, k } (world → pixels),
   *        step(s, dt, io), key?(name, s, repeat, io), draw(c, s, v, W, H, io),
   *        why(s), extra?(s), status?(s), demo?(io) }
   */
  function arcade(h, id, cfg) {
    const isTimed = timed(id);
    const ui = shell(h, id, { title: cfg.title, hint: cfg.hint });
    const cv = canvasIn(h, ui.stage);
    let s = null;
    let phase = 'idle'; // idle | run | paused | done
    let pops = [];
    let sparks = [];
    let clock = 0;
    let view = { ox: 0, oy: 0, k: 1 };
    const held = new Set();
    const pressed = new Set();
    const mouse = { x: null, y: null, on: false, down: false, click: false };
    const scoreOf = (st) => (isTimed ? Math.round(st.t * 1000) : st.score);
    const io = {
      held,
      pressed,
      mouse,
      get calm() {
        return reduced();
      },
      get clock() {
        return clock;
      },
      /** A small popup in the top-right corner (never near the middle). */
      pop(text, col) {
        pops.unshift({ text: String(text), col: col || GOLD, at: clock });
        if (pops.length > 4) pops.length = 4;
      },
      /** A few sparks at a world point (skipped with reduced motion). */
      burst(x, y, col, n) {
        if (reduced()) return;
        for (let i = 0; i < (n || 8); i++) {
          const a = Math.random() * TAU;
          const v = 0.15 + Math.random() * 0.35;
          sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.45, col });
        }
        if (sparks.length > 160) sparks.splice(0, sparks.length - 160);
      },
    };
    const loop = looper((dt) => {
      if (phase !== 'run') return false;
      clock += dt;
      s = cfg.step(s, dt, io) || s;
      for (const p of sparks) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt;
      }
      sparks = sparks.filter((p) => p.life > 0);
      pressed.clear();
      mouse.click = false;
      ui.setScore(scoreOf(s));
      if (cfg.status) ui.setStatus(cfg.status(s));
      if (s.dead) end();
      draw();
      return phase === 'run';
    });
    function fresh() {
      const W = cv.canvas.clientWidth || 600;
      const H = cv.canvas.clientHeight || 340;
      return cfg.make(W, H);
    }
    function start() {
      s = fresh();
      phase = 'run';
      pops = [];
      sparks = [];
      clock = 0;
      held.clear();
      pressed.clear();
      mouse.click = false;
      mouse.down = false;
      mouse.on = false; // the pointer steers only once it moves during the run
      mouse.sx = null;
      ui.setScore(scoreOf(s));
      ui.setStatus(cfg.status ? cfg.status(s) : '');
      ui.hide();
      ui.stage.classList.add('mg-playing');
      ui.stage.focus({ preventScroll: true });
      loop.start();
    }
    function pause() {
      if (phase !== 'run') return;
      phase = 'paused';
      loop.stop();
      held.clear();
      mouse.down = false;
      mouse.on = false;
      mouse.sx = null;
      ui.stage.classList.remove('mg-playing');
      draw();
      ui.card('pause', { score: scoreOf(s) }, resume);
    }
    function resume() {
      if (phase !== 'paused') return;
      phase = 'run';
      ui.hide();
      ui.stage.classList.add('mg-playing');
      ui.stage.focus({ preventScroll: true });
      loop.start();
    }
    function end() {
      phase = 'done';
      loop.stop();
      ui.stage.classList.remove('mg-playing');
      const sc = scoreOf(s);
      const nb = saveScore(id, sc);
      ui.showBest();
      ui.card('result', { score: sc, newBest: nb, why: cfg.why(s), extra: cfg.extra ? cfg.extra(s) : '' }, start);
    }
    const go = () => (phase === 'paused' ? resume() : start());

    function drawTimer(c, W, H) {
      const ms = scoreOf(s);
      const big = clamp(Math.round(H * 0.1), 28, 48);
      c.save();
      c.textAlign = 'center';
      c.textBaseline = 'alphabetic';
      c.font = font(900, big);
      c.lineJoin = 'round';
      c.lineWidth = 5;
      c.strokeStyle = 'rgba(20,8,32,0.9)';
      c.shadowColor = 'rgba(255,77,157,0.85)';
      c.shadowBlur = 14;
      c.strokeText(fmtTime(ms), W / 2, 8 + big);
      c.shadowBlur = 0;
      c.fillStyle = '#fff';
      c.fillText(fmtTime(ms), W / 2, 8 + big);
      c.restore();
    }
    function drawPops(c, W) {
      const life = 1.1;
      pops = pops.filter((p) => clock - p.at < life);
      c.save();
      c.textAlign = 'right';
      c.textBaseline = 'top';
      c.font = font(800, 12);
      c.lineJoin = 'round';
      pops.forEach((p, i) => {
        const a = (clock - p.at) / life;
        c.globalAlpha = a < 0.6 ? 1 : Math.max(0, (1 - a) / 0.4);
        const y = 10 + i * 17;
        c.lineWidth = 3;
        c.strokeStyle = 'rgba(20,8,32,0.9)';
        c.strokeText(p.text, W - 12, y);
        c.fillStyle = p.col;
        c.fillText(p.text, W - 12, y);
      });
      c.restore();
    }
    function draw() {
      const c = cv.ctx();
      const W = cv.W();
      const H = cv.H();
      backdrop(c, W, H);
      if (!s) s = fresh(); // the idle preview
      view = cfg.view(W, H, s);
      cfg.draw(c, s, view, W, H, io);
      for (const p of sparks) {
        c.globalAlpha = Math.max(0, p.life / 0.45);
        c.fillStyle = p.col;
        c.fillRect(view.ox + p.x * view.k - 1.5, view.oy + p.y * view.k - 1.5, 3, 3);
      }
      c.globalAlpha = 1;
      if (isTimed && (phase === 'run' || phase === 'paused')) drawTimer(c, W, H);
      if (phase === 'run' || phase === 'paused') drawPops(c, W);
    }
    // keys: only while the game has focus
    ui.stage.addEventListener('keydown', (e) => {
      const name = keyName(e.key);
      if (phase !== 'run') {
        if (name === 'action' && !e.repeat) {
          e.preventDefault();
          go();
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        pause();
        return;
      }
      if (DIR_KEYS.includes(name) || name === 'action' || (cfg.keys && cfg.keys.includes(name))) e.preventDefault();
      if (DIR_KEYS.includes(name)) mouse.on = false; // keys take over from the mouse
      held.add(name);
      if (!e.repeat) pressed.add(name);
      if (cfg.key) cfg.key(name, s, e.repeat, io);
    });
    ui.stage.addEventListener('keyup', (e) => held.delete(keyName(e.key)));
    // pause when the game, Entry or the window loses focus
    ui.stage.addEventListener('focusout', (e) => {
      if (!e.relatedTarget || !ui.root.contains(e.relatedTarget)) pause();
    });
    window.addEventListener('blur', pause);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) pause();
    });
    const toWorld = (e) => {
      const b = cv.canvas.getBoundingClientRect();
      return { x: (e.clientX - b.left - view.ox) / view.k, y: (e.clientY - b.top - view.oy) / view.k };
    };
    // The pointer only steers after it has really moved during a run (not where it rested to
    // press Play), and stops steering when it leaves the game.
    cv.canvas.addEventListener('mousemove', (e) => {
      const p = toWorld(e);
      mouse.x = p.x;
      mouse.y = p.y;
      if (phase !== 'run') return;
      if (mouse.sx === null || mouse.sx === undefined) {
        mouse.sx = e.clientX;
        mouse.sy = e.clientY;
        return;
      }
      if (!mouse.on && Math.hypot(e.clientX - mouse.sx, e.clientY - mouse.sy) >= 6) mouse.on = true;
    });
    cv.canvas.addEventListener('mouseleave', () => {
      mouse.on = false;
      mouse.sx = null;
    });
    cv.canvas.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || phase !== 'run') return;
      const p = toWorld(e);
      mouse.x = p.x;
      mouse.y = p.y;
      mouse.down = true;
      mouse.click = true;
    });
    window.addEventListener('mouseup', () => (mouse.down = false));
    ui.card('start', null, start);
    requestAnimationFrame(draw);
    return {
      root: ui.root,
      /** Closing the panel or switching games: a run in progress waits, paused. */
      stop() {
        if (phase === 'run') pause();
        loop.stop();
      },
      paint: draw,
      running: () => phase === 'run',
      /** Screenshots: a mid-game picture (the loop is stopped; no card). */
      _demo() {
        start();
        loop.stop();
        const sim = cfg.demo ? cfg.demo(io) : null;
        if (sim) s = sim;
        ui.setScore(scoreOf(s));
        if (cfg.status) ui.setStatus(cfg.status(s));
        draw();
      },
      /** Screenshots: the results card for the mid-game picture. */
      _demoEnd() {
        this._demo();
        s.dead = true;
        s.why = s.why || 'hit';
        phase = 'done';
        ui.card('result', { score: scoreOf(s), newBest: true, why: cfg.why(s), extra: cfg.extra ? cfg.extra(s) : '' }, start);
      },
    };
  }
  /** Runs a step function for `secs` of game time at 60 fps (demo pictures). */
  function simulate(s, secs, stepFn) {
    for (let k = 0; k < secs * 60 && !s.dead; k++) s = stepFn(s, 1 / 60) || s;
    return s;
  }
  /** A repeatable random source for the demo pictures. */
  function seeded(n) {
    let k = n >>> 0;
    return () => ((k = (k * 1664525 + 1013904223) >>> 0) / 4294967296);
  }
  const centred = (W, H, ww, wh, pad) => {
    const k = Math.min((W - (pad || 0) * 2) / ww, (H - (pad || 0) * 2) / wh);
    return { k, ox: (W - ww * k) / 2, oy: (H - wh * k) / 2 };
  };
  const hint = (k, fb) => tr(k, null, fb);

  // ---------- Snake ----------
  function snake(h) {
    return arcade(h, 'snake', {
      title: tr('lg.snake', null, 'Snake'),
      hint: hint('lg.snakeHint', tr('lg.snakeHint', null, 'Arrow keys or WASD. Eat, grow, don’t crash. It speeds up as you grow.')),
      make(W, H) {
        const cell = Math.max(14, Math.floor(Math.min(W / 28, H / 16)));
        return Object.assign(C.snakeNew(Math.floor(W / cell), Math.floor(H / cell)), { acc: 0, queue: [], t: 0 });
      },
      view: (W, H, s) => centred(W, H, s.w, s.h),
      key(name, s) {
        if (!C.DIRS[name]) return;
        const lastDir = s.queue.length ? s.queue[s.queue.length - 1] : s.dir;
        if (C.snakeCanTurn(lastDir, name) && name !== lastDir && s.queue.length < 3) s.queue.push(name);
      },
      step(s, dt, io) {
        s.acc += dt * 1000;
        s.t += dt;
        let tick = C.snakeTickMs(s.score);
        while (s.acc >= tick && !s.dead) {
          s.acc -= tick;
          const food = s.food;
          const next = C.snakeStep(s, s.queue.shift());
          if (next.score > s.score && food) io.burst(food[0] + 0.5, food[1] + 0.5, GOLD, 10);
          s = Object.assign(next, { acc: s.acc, queue: s.queue, t: s.t });
          tick = C.snakeTickMs(s.score);
        }
        return s;
      },
      draw(c, s, v) {
        const cell = v.k;
        const { ox, oy } = v;
        c.fillStyle = STAGE_BOT;
        c.fillRect(ox, oy, cell * s.w, cell * s.h);
        c.strokeStyle = 'rgba(155,123,255,0.1)';
        c.lineWidth = 1;
        c.beginPath();
        for (let x = 1; x < s.w; x++) {
          c.moveTo(Math.round(ox + x * cell) + 0.5, oy);
          c.lineTo(Math.round(ox + x * cell) + 0.5, oy + cell * s.h);
        }
        for (let y = 1; y < s.h; y++) {
          c.moveTo(ox, Math.round(oy + y * cell) + 0.5);
          c.lineTo(ox + cell * s.w, Math.round(oy + y * cell) + 0.5);
        }
        c.stroke();
        c.strokeStyle = 'rgba(255,77,157,0.45)';
        c.lineWidth = 2;
        c.strokeRect(ox + 1, oy + 1, cell * s.w - 2, cell * s.h - 2);
        if (s.food) glowDot(c, ox + (s.food[0] + 0.5) * cell, oy + (s.food[1] + 0.5) * cell, cell * 0.32, GOLD, 14);
        s.body.forEach(([x, y], i) => {
          const k = i / Math.max(1, s.body.length - 1);
          const col = i === 0 ? '#ffffff' : k < 0.5 ? PINK : VIOLET;
          glowRect(c, ox + x * cell + 1.5, oy + y * cell + 1.5, cell - 3, cell - 3, col, cell * 0.28);
        });
      },
      why: () => tr('lg.crashed', null, 'Crashed'),
      demo() {
        const W = 800;
        const s = this.make(W, 340);
        const hx = Math.floor(s.w / 2);
        const hy = Math.floor(s.h / 2);
        return Object.assign(s, { body: [[hx, hy], [hx - 1, hy], [hx - 2, hy], [hx - 3, hy], [hx - 3, hy + 1], [hx - 3, hy + 2], [hx - 4, hy + 2], [hx - 5, hy + 2], [hx - 6, hy + 2]], score: 6, food: [hx + 4, hy - 2] });
      },
    });
  }

  // ---------- Block breaker ----------
  const BRICK_COLS = { 1: CYAN, 2: VIOLET, 3: PINK };
  function breaker(h) {
    const B = C.BRK;
    const lives = (s) => '●'.repeat(Math.max(0, s.lives)) + '○'.repeat(Math.max(0, B.lives - s.lives));
    return arcade(h, 'breaker', {
      title: tr('lg.breaker', null, 'Block breaker'),
      hint: hint('lg.breakerHint', tr('lg.breakerHint', null, 'Mouse or ←/→ moves the paddle; Space or click serves. New rows keep coming: don’t let them reach the line.')),
      make: () => C.breakerNew(),
      view: (W, H) => centred(W, H, B.w, 1, 6),
      step(s, dt, io) {
        const dir = (io.held.has('right') ? 1 : 0) - (io.held.has('left') ? 1 : 0);
        C.breakerStep(s, dt, { x: io.mouse.on ? io.mouse.x : null, dir, launch: io.pressed.has('action') || io.pressed.has('up') || io.mouse.click });
        for (const e of s.events) {
          if (e.type === 'brick') io.burst(e.x, e.y, BRICK_COLS[e.max] || CYAN, 10);
          else if (e.type === 'row') io.pop('▼ +1', CORAL);
          else if (e.type === 'clear') io.pop('+100', GOLD);
          else if (e.type === 'lost') io.pop(lives(s), '#ff8fa3');
        }
        return s;
      },
      status: (s) => lives(s),
      draw(c, s, v) {
        const X = (x) => v.ox + x * v.k;
        const Y = (y) => v.oy + y * v.k;
        field(c, X(0), Y(0), B.w * v.k, v.k);
        // the line the bricks must not reach
        c.save();
        c.setLineDash([6, 6]);
        c.strokeStyle = 'rgba(255,143,163,0.45)';
        c.lineWidth = 1.5;
        c.beginPath();
        c.moveTo(X(0.01), Y(B.danger));
        c.lineTo(X(B.w - 0.01), Y(B.danger));
        c.stroke();
        c.restore();
        for (const b of s.bricks) {
          const q = C.brickRect(b);
          const col = BRICK_COLS[b.max] || CYAN;
          c.globalAlpha = 0.45 + 0.55 * (b.hp / b.max);
          c.fillStyle = col;
          rr(c, X(q.x), Y(q.y), q.w * v.k, q.h * v.k, 3);
          c.fill();
          c.fillStyle = 'rgba(255,255,255,0.35)';
          c.fillRect(X(q.x) + 2, Y(q.y) + 2, q.w * v.k - 4, 2);
          c.globalAlpha = 1;
          if (b.hp < b.max) {
            c.strokeStyle = 'rgba(13,7,22,0.7)';
            c.lineWidth = 1.5;
            c.beginPath();
            c.moveTo(X(q.x + q.w * 0.3), Y(q.y));
            c.lineTo(X(q.x + q.w * 0.45), Y(q.y + q.h * 0.6));
            c.lineTo(X(q.x + q.w * 0.6), Y(q.y + q.h));
            c.stroke();
          }
        }
        glowRect(c, X(s.padX - s.padW / 2), Y(B.padY), s.padW * v.k, B.padH * v.k, PINK, 6, 14);
        c.fillStyle = 'rgba(255,255,255,0.7)';
        c.fillRect(X(s.padX - s.padW / 2) + 4, Y(B.padY) + 2, s.padW * v.k - 8, 2);
        glowDot(c, X(s.ball.x), Y(s.ball.y), B.ballR * v.k, '#ffffff', 14);
        if (s.ball.stuck) {
          // a little arrow: serve
          c.strokeStyle = 'rgba(255,209,102,0.9)';
          c.lineWidth = 2;
          c.beginPath();
          const bx = X(s.ball.x);
          const by = Y(s.ball.y) - B.ballR * v.k - 8;
          c.moveTo(bx - 6, by);
          c.lineTo(bx, by - 6);
          c.lineTo(bx + 6, by);
          c.stroke();
        }
      },
      why: (s) => (s.why === 'bricks' ? tr('lg.bricksDown', null, 'The bricks reached you') : tr('lg.noBalls', null, 'Out of balls')),
      demo() {
        const r = seeded(7);
        let s = C.breakerNew(r);
        s.lives = 2;
        s = simulate(s, 40, (st, dt) => C.breakerStep(st, dt, { x: st.ball.x + 0.03, launch: true }, r));
        s.ball = { x: 0.62, y: 0.55, vx: 0.4, vy: -0.6, stuck: false };
        s.padX = 0.55;
        s.dead = false;
        return s;
      },
    });
  }

  // ---------- Blockfall ----------
  const PIECE_COLS = { I: PINK, O: VIOLET, T: CYAN, S: GOLD, Z: MINT, J: CORAL, L: BLUE };
  function blockfall(h) {
    const F = C.BF;
    function cellAt(c, x, y, k, col, alpha) {
      c.globalAlpha = alpha == null ? 1 : alpha;
      c.fillStyle = col;
      rr(c, x + 1, y + 1, k - 2, k - 2, Math.max(2, k * 0.18));
      c.fill();
      c.fillStyle = 'rgba(255,255,255,0.32)';
      c.fillRect(x + 3, y + 3, k - 6, Math.max(2, k * 0.14));
      c.fillStyle = 'rgba(13,7,22,0.22)';
      c.fillRect(x + 3, y + k - 3 - Math.max(2, k * 0.12), k - 6, Math.max(2, k * 0.12));
      c.globalAlpha = 1;
    }
    function mini(c, key, cx, cy, k) {
      if (!key) return;
      const cells = C.PIECES[key].cells;
      const xs = cells.map((p) => p[0]);
      const ys = cells.map((p) => p[1]);
      const w = Math.max(...xs) - Math.min(...xs) + 1;
      const hh = Math.max(...ys) - Math.min(...ys) + 1;
      for (const [x, y] of cells) cellAt(c, cx - (w * k) / 2 + (x - Math.min(...xs)) * k, cy - (hh * k) / 2 + (y - Math.min(...ys)) * k, k, PIECE_COLS[key]);
    }
    const lvl = (s) => tr('lg.level', { n: s.level }, `Level ${s.level}`);
    const lines = (s) => tr('lg.lines', { n: s.lines }, `Lines ${s.lines}`);
    function after(s, io, level) {
      if (s.cleared) {
        io.pop('+' + C.LINE_POINTS[s.cleared] * level, GOLD);
        if (s.level > level) io.pop(lvl(s), CYAN);
      }
    }
    return arcade(h, 'blockfall', {
      title: tr('lg.blockfall', null, 'Blockfall'),
      hint: hint('lg.blockfallHint', tr('lg.blockfallHint', null, '←/→ move, ↑ or X turns, Z turns back, ↓ drops faster, Space drops, C holds. Clear lines; it speeds up.')),
      keys: ['x', 'z', 'c', 'shift'],
      make: () => C.bfNew(),
      view(W, H) {
        const k = Math.max(8, Math.floor(Math.min((H - 12) / F.h, (W - 40) / 22)));
        return { k, ox: Math.round(W / 2 - (F.w * k) / 2), oy: Math.round((H - F.h * k) / 2) };
      },
      key(name, s, repeat, io) {
        const level = s.level;
        if (name === 'left') C.bfMove(s, -1);
        else if (name === 'right') C.bfMove(s, 1);
        else if (name === 'down') C.bfSoft(s);
        else if (repeat) return;
        else if (name === 'up' || name === 'x') C.bfRotate(s, 1);
        else if (name === 'z') C.bfRotate(s, -1);
        else if (name === 'c' || name === 'shift') C.bfHold(s);
        else if (name === 'action') {
          C.bfHard(s);
          after(s, io, level);
          s.cleared = 0;
        }
      },
      step(s, dt, io) {
        const level = s.level;
        C.bfTick(s, dt);
        after(s, io, level);
        return s;
      },
      status: (s) => lines(s) + ' · ' + lvl(s),
      draw(c, s, v) {
        const k = v.k;
        const X = (x) => v.ox + x * k;
        const Y = (y) => v.oy + y * k;
        field(c, X(0) - 4, Y(0) - 4, F.w * k + 8, F.h * k + 8);
        c.strokeStyle = 'rgba(155,123,255,0.08)';
        c.lineWidth = 1;
        c.beginPath();
        for (let x = 1; x < F.w; x++) {
          c.moveTo(X(x) + 0.5, Y(0));
          c.lineTo(X(x) + 0.5, Y(F.h));
        }
        for (let y = 1; y < F.h; y++) {
          c.moveTo(X(0), Y(y) + 0.5);
          c.lineTo(X(F.w), Y(y) + 0.5);
        }
        c.stroke();
        s.grid.forEach((row, y) => row.forEach((key, x) => key && cellAt(c, X(x), Y(y), k, PIECE_COLS[key])));
        if (s.cur && !s.dead) {
          const gy = C.bfGhostY(s);
          c.strokeStyle = PIECE_COLS[s.cur.k];
          c.globalAlpha = 0.5;
          c.lineWidth = 1.5;
          for (const [cx, cy] of s.cur.cells) if (gy + cy >= 0) c.strokeRect(X(s.cur.x + cx) + 2.5, Y(gy + cy) + 2.5, k - 5, k - 5);
          c.globalAlpha = 1;
          for (const [cx, cy] of s.cur.cells) if (s.cur.y + cy >= 0) cellAt(c, X(s.cur.x + cx), Y(s.cur.y + cy), k, PIECE_COLS[s.cur.k]);
        }
        // next and hold, beside the well
        const side = Math.max(56, k * 4.4);
        const mk = Math.max(8, Math.round(k * 0.7));
        c.font = font(800, 11);
        c.textAlign = 'center';
        c.fillStyle = 'rgba(255,255,255,0.65)';
        const rx = X(F.w) + 14 + side / 2;
        const lx = X(0) - 14 - side / 2;
        c.fillText(tr('lg.next', null, 'Next').toUpperCase(), rx, Y(0) + 12);
        c.fillText(tr('lg.hold', null, 'Hold').toUpperCase(), lx, Y(0) + 12);
        field(c, rx - side / 2, Y(0) + 20, side, mk * 3 * 3 + 10, 'rgba(155,123,255,0.35)');
        field(c, lx - side / 2, Y(0) + 20, side, mk * 3 + 10, 'rgba(155,123,255,0.35)');
        s.queue.slice(0, F.preview).forEach((key, i) => mini(c, key, rx, Y(0) + 25 + mk * 1.5 + i * mk * 3, mk));
        c.globalAlpha = s.held ? 0.4 : 1;
        mini(c, s.hold, lx, Y(0) + 25 + mk * 1.5, mk);
        c.globalAlpha = 1;
      },
      why: () => tr('lg.toppedOut', null, 'Topped out'),
      extra: (s) => lines(s) + ' · ' + lvl(s),
      demo() {
        const r = seeded(3);
        const s = C.bfNew(r);
        const rows = ['TTZZ.LLLOO', 'ITZZSSLJOO', 'ITTSSOOJJJ', 'IZZTOO.SSJ', 'ILZZOOSSJJ'];
        rows.forEach((row, i) => (s.grid[F.h - rows.length + i] = row.split('').map((ch) => (ch === '.' ? '' : ch))));
        s.grid[F.h - 6] = ['', '', 'L', 'L', '', '', '', '', '', ''];
        s.lines = 14;
        s.level = 2;
        s.score = 2650;
        s.hold = 'T';
        s.cur.y += 5;
        return s;
      },
    });
  }

  // ---------- Bullet dodge ----------
  function dodge(h) {
    const D = C.DODGE;
    return arcade(h, 'dodge', {
      title: tr('lg.dodge', null, 'Bullet dodge'),
      hint: hint('lg.dodgeHint', tr('lg.dodgeHint', null, 'Move with the mouse or WASD. Don’t get hit. The patterns get nastier the longer you last.')),
      make: (W, H) => C.dodgeNew(W / H),
      view: (W, H, s) => ({ k: H, ox: (W - s.w * H) / 2, oy: 0 }),
      step(s, dt, io) {
        const dx = (io.held.has('right') ? 1 : 0) - (io.held.has('left') ? 1 : 0);
        const dy = (io.held.has('down') ? 1 : 0) - (io.held.has('up') ? 1 : 0);
        return C.dodgeStep(s, dt, { to: io.mouse.on ? { x: io.mouse.x, y: io.mouse.y } : null, dx, dy });
      },
      draw(c, s, v, W, H, io) {
        const X = (x) => v.ox + x * v.k;
        const Y = (y) => v.oy + y * v.k;
        for (const e of s.em) {
          c.strokeStyle = VIOLET;
          c.lineWidth = 2;
          c.beginPath();
          c.arc(X(e.x), Y(e.y), 9, e.a, e.a + Math.PI * 1.4);
          c.stroke();
        }
        const br = D.br * v.k;
        c.fillStyle = 'rgba(255,77,157,0.28)';
        c.beginPath();
        for (const b of s.b) {
          c.moveTo(X(b.x) + br * 1.8, Y(b.y));
          c.arc(X(b.x), Y(b.y), br * 1.8, 0, TAU);
        }
        c.fill();
        c.fillStyle = '#ffd1e6';
        c.beginPath();
        for (const b of s.b) {
          c.moveTo(X(b.x) + br, Y(b.y));
          c.arc(X(b.x), Y(b.y), br, 0, TAU);
        }
        c.fill();
        if (io.mouse.on && !s.dead) {
          c.strokeStyle = 'rgba(47,217,255,0.4)';
          c.lineWidth = 1;
          c.beginPath();
          c.arc(X(io.mouse.x), Y(io.mouse.y), 6, 0, TAU);
          c.stroke();
        }
        glowDot(c, X(s.p.x), Y(s.p.y), D.pr * v.k + 3, CYAN, 16);
        glowDot(c, X(s.p.x), Y(s.p.y), D.pr * v.k - 1, '#ffffff', 0);
      },
      why: () => tr('lg.hit', null, 'Hit'),
      demo() {
        const r = seeded(11);
        let s = C.dodgeNew(1280 / 360);
        let k = 0;
        // 46 s of patterns (the picture ignores hits so the screen is as busy as a real run)
        s = simulate(s, 46, (st, dt) => {
          C.dodgeStep(st, dt, { dx: Math.sin(k++ / 40), dy: Math.cos(k / 55) * 0.7 }, r);
          st.dead = false;
          return st;
        });
        s.p = { x: s.w * 0.42, y: 0.6 };
        s.b = s.b.filter((b) => Math.hypot(b.x - s.p.x, b.y - s.p.y) > 0.06);
        return s;
      },
    });
  }

  // ---------- Drifter ----------
  function rockPath(c, k, X, Y, R) {
    // a lumpy outline from the rock's seed
    let q = k.seed >>> 0;
    const nx = () => ((q = (q * 1664525 + 1013904223) >>> 0) / 4294967296);
    c.beginPath();
    const n = 9;
    for (let i = 0; i < n; i++) {
      const a = k.rot + (i / n) * TAU;
      const rad = R * (0.75 + nx() * 0.3);
      const px = X + Math.cos(a) * rad;
      const py = Y + Math.sin(a) * rad;
      if (i) c.lineTo(px, py);
      else c.moveTo(px, py);
    }
    c.closePath();
  }
  function drift(h) {
    const D = C.DRIFT;
    const wave = (s) => tr('lg.wave', { n: s.wave }, `Wave ${s.wave}`);
    return arcade(h, 'drift', {
      title: tr('lg.drift', null, 'Drifter'),
      hint: hint('lg.driftHint', tr('lg.driftHint', null, '←/→ turn, ↑ thrusts, Space (or click) shoots. Rocks split when hit. Clear a wave and a bigger one comes.')),
      make: (W, H) => C.driftNew(W / H),
      view: (W, H, s) => ({ k: H, ox: (W - s.w * H) / 2, oy: 0 }),
      step(s, dt, io) {
        const turn = (io.held.has('right') ? 1 : 0) - (io.held.has('left') ? 1 : 0);
        C.driftStep(s, dt, { turn, thrust: io.held.has('up'), fire: io.held.has('action') || io.mouse.down });
        s.thrusting = io.held.has('up');
        for (const e of s.events) {
          if (e.type === 'rock') io.burst(e.x, e.y, e.size === 3 ? VIOLET : e.size === 2 ? PINK : GOLD, 6 + e.size * 3);
          else if (e.type === 'wave') io.pop(wave(s), CYAN);
        }
        return s;
      },
      status: wave,
      draw(c, s, v, W, H, io) {
        const X = (x) => v.ox + x * v.k;
        const Y = (y) => v.oy + y * v.k;
        // a few fixed stars
        c.fillStyle = 'rgba(255,255,255,0.35)';
        for (let i = 0; i < 40; i++) c.fillRect(X(((i * 0.6180339) % 1) * s.w), Y((i * 0.4142135 * 1.7) % 1), 1.5, 1.5);
        for (const k of s.rocks) {
          rockPath(c, k, X(k.x), Y(k.y), D.rocks[k.size] * v.k);
          c.fillStyle = 'rgba(155,123,255,0.16)';
          c.fill();
          c.strokeStyle = k.size === 3 ? VIOLET : k.size === 2 ? '#c58bff' : PINK;
          c.lineWidth = 2;
          c.stroke();
        }
        for (const p of s.shots) glowDot(c, X(p.x), Y(p.y), 2.5, GOLD, 8);
        const sh = s.ship;
        const blink = s.inv > 0 && !io.calm && Math.floor(io.clock * 10) % 2;
        if (!blink) {
          c.save();
          c.translate(X(sh.x), Y(sh.y));
          c.rotate(sh.a);
          const R = D.shipR * v.k;
          if (s.thrusting && !s.dead) {
            c.fillStyle = CORAL;
            c.beginPath();
            c.moveTo(-R * 0.45, R * 0.8);
            c.lineTo(0, R * (1.5 + (io.calm ? 0 : Math.random() * 0.4)));
            c.lineTo(R * 0.45, R * 0.8);
            c.fill();
          }
          c.shadowColor = PINK;
          c.shadowBlur = 12;
          c.strokeStyle = '#ffffff';
          c.fillStyle = 'rgba(255,77,157,0.35)';
          c.lineWidth = 2;
          c.beginPath();
          c.moveTo(0, -R * 1.2);
          c.lineTo(R * 0.85, R);
          c.lineTo(0, R * 0.55);
          c.lineTo(-R * 0.85, R);
          c.closePath();
          c.fill();
          c.stroke();
          c.restore();
        }
        if (s.inv > 0) {
          c.strokeStyle = 'rgba(47,217,255,0.5)';
          c.lineWidth = 1.5;
          c.beginPath();
          c.arc(X(sh.x), Y(sh.y), D.shipR * v.k * 2, 0, TAU);
          c.stroke();
        }
      },
      why: () => tr('lg.hit', null, 'Hit'),
      extra: wave,
      demo() {
        const r = seeded(5);
        let s = C.driftNew(1280 / 360, r);
        let k = 0;
        s = simulate(s, 6, (st, dt) => C.driftStep(st, dt, { turn: Math.sin(k++ / 30), fire: true, thrust: k % 90 < 20 }, r));
        s.dead = false;
        s.inv = 0;
        s.thrusting = true;
        s.ship.vx = 0.1;
        return s;
      },
    });
  }

  // ---------- Runner ----------
  function runner(h) {
    const R = C.RUN;
    let lastFast = 0;
    return arcade(h, 'runner', {
      title: tr('lg.runner', null, 'Runner'),
      hint: hint('lg.runnerHint', tr('lg.runnerHint', null, 'Space, ↑ or click jumps; hold ↓ to duck (or to drop faster). It keeps getting faster.')),
      make(W, H) {
        lastFast = 0;
        return C.runnerNew(W / H);
      },
      view: (W, H, s) => ({ k: H, ox: (W - s.w * H) / 2, oy: 0 }),
      step(s, dt, io) {
        C.runnerStep(s, dt, { jump: io.held.has('action') || io.held.has('up') || io.mouse.down, duck: io.held.has('down') });
        const n = Math.floor(s.t / 20);
        if (n > lastFast) {
          lastFast = n;
          io.pop(tr('lg.faster', null, 'Faster!'), CORAL);
        }
        return s;
      },
      draw(c, s, v, W, H, io) {
        const X = (x) => v.ox + x * v.k;
        const Y = (y) => v.oy + y * v.k;
        const gy = Y(R.ground);
        // a low neon sun and the floor grid
        const sun = c.createLinearGradient(0, gy - H * 0.42, 0, gy);
        sun.addColorStop(0, 'rgba(255,209,102,0.55)');
        sun.addColorStop(1, 'rgba(255,77,157,0.35)');
        c.fillStyle = sun;
        c.beginPath();
        c.arc(W * 0.72, gy, H * 0.26, Math.PI, 0);
        c.fill();
        c.fillStyle = STAGE_BOT;
        for (let i = 0; i < 5; i++) c.fillRect(W * 0.72 - H * 0.27, gy - H * (0.03 + i * 0.045), H * 0.54, 2 + i * 0.6);
        c.fillStyle = '#12081f';
        c.fillRect(0, gy, W, H - gy);
        c.strokeStyle = 'rgba(255,77,157,0.3)';
        c.lineWidth = 1;
        c.beginPath();
        const off = (s.dist * v.k) % 40;
        for (let x = -off; x < W + 40; x += 40) {
          c.moveTo(x, gy);
          c.lineTo(x - (W / 2 - x) * 0.9, H);
        }
        for (let k = 1; k < 4; k++) {
          const y = gy + (H - gy) * (k / 4) ** 1.6;
          c.moveTo(0, y);
          c.lineTo(W, y);
        }
        c.stroke();
        c.save();
        c.shadowColor = PINK;
        c.shadowBlur = 10;
        c.strokeStyle = PINK;
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(0, gy);
        c.lineTo(W, gy);
        c.stroke();
        c.restore();
        for (const o of s.obs) {
          if (o.kind === 'bar') {
            c.fillStyle = 'rgba(155,123,255,0.25)';
            c.fillRect(X(o.x), Y(o.top), o.w * v.k, (o.bot - o.top) * v.k);
            glowRect(c, X(o.x) - 2, Y(o.bot) - 4, o.w * v.k + 4, 4, VIOLET, 2, 12);
            c.fillStyle = VIOLET;
            c.fillRect(X(o.x), Y(o.top), 3, (o.bot - o.top) * v.k);
            c.fillRect(X(o.x + o.w) - 3, Y(o.top), 3, (o.bot - o.top) * v.k);
          } else glowRect(c, X(o.x), Y(o.top), o.w * v.k, (o.bot - o.top) * v.k, CYAN, 3, 12);
        }
        // the runner: a little neon figure with a visor
        const b = C.runnerBox(s);
        const bx = X(b.x);
        const by = Y(b.y);
        const bw = b.w * v.k;
        const bh = b.h * v.k;
        const ducking = b.h < R.ph;
        glowRect(c, bx, by, bw, bh * (ducking ? 1 : 0.72), PINK, bw * 0.35, 14);
        c.fillStyle = '#1a0010';
        rr(c, bx + bw * 0.35, by + bh * (ducking ? 0.22 : 0.14), bw * 0.58, bh * (ducking ? 0.28 : 0.16), 3);
        c.fill();
        c.fillStyle = CYAN;
        c.fillRect(bx + bw * 0.5, by + bh * (ducking ? 0.3 : 0.18), bw * 0.38, 2);
        if (!ducking) {
          const ph = io.calm || !s.ground ? 0.5 : (Math.sin(s.dist * 26) + 1) / 2;
          c.strokeStyle = '#ffd1e6';
          c.lineWidth = 3;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(bx + bw * 0.3, by + bh * 0.72);
          c.lineTo(bx + bw * (0.1 + ph * 0.3), by + bh);
          c.moveTo(bx + bw * 0.7, by + bh * 0.72);
          c.lineTo(bx + bw * (0.9 - ph * 0.3), by + bh);
          c.stroke();
          c.lineCap = 'butt';
        }
      },
      why: () => tr('lg.hit', null, 'Hit'),
      demo() {
        const r = seeded(9);
        let s = C.runnerNew(1280 / 360);
        s = simulate(s, 30, (st, dt) => {
          const near = st.obs.find((o) => o.x > C.RUN.x - 0.05 && o.x < C.RUN.x + 0.25);
          return C.runnerStep(st, dt, { jump: near && near.kind === 'block', duck: near && near.kind === 'bar' }, r);
        });
        s.dead = false;
        s.ground = false;
        s.y = C.RUN.ground - 0.17;
        s.obs = s.obs.filter((o) => o.x > C.RUN.x + 0.12);
        return s;
      },
    });
  }

  // ---------- Lanes ----------
  const CAR_COLS = [VIOLET, CYAN, GOLD, MINT];
  function lanes(h) {
    const L = C.LANES;
    function car(c, x, y, w, hh, col, mine) {
      glowRect(c, x, y, w, hh, col, w * 0.28, 10);
      c.fillStyle = 'rgba(13,7,22,0.75)';
      rr(c, x + w * 0.16, y + hh * (mine ? 0.2 : 0.5), w * 0.68, hh * 0.28, 3);
      c.fill();
      c.fillStyle = mine ? '#ff2d55' : '#fff6d6';
      const ly = mine ? y + hh - 4 : y + hh - 5;
      c.fillRect(x + w * 0.12, ly, w * 0.2, 3);
      c.fillRect(x + w * 0.68, ly, w * 0.2, 3);
    }
    return arcade(h, 'lanes', {
      title: tr('lg.lanes', null, 'Lanes'),
      hint: hint('lg.lanesHint', tr('lg.lanesHint', null, '←/→ or the mouse switch lanes. The traffic gets faster and denser; a lane is always open.')),
      make: () => C.lanesNew(),
      view: (W, H) => ({ k: H, ox: (W - H) / 2, oy: 0 }),
      step(s, dt, io) {
        const move = (io.pressed.has('right') ? 1 : 0) - (io.pressed.has('left') ? 1 : 0);
        const lane = io.mouse.on && !move ? Math.floor(clamp(io.mouse.x, 0, 0.999) * L.n) : null;
        return C.lanesStep(s, dt, { move, lane });
      },
      draw(c, s, v, W, H) {
        const X = (x) => v.ox + x * v.k;
        const Y = (y) => v.oy + y * v.k;
        const lw = (L.w / L.n) * v.k;
        c.fillStyle = '#0b0614';
        c.fillRect(X(0), 0, L.w * v.k, H);
        // kerbs
        for (const side of [X(0) - 6, X(L.w) + 2]) {
          const off = (s.dist * v.k) % 24;
          for (let y = -24 + off; y < H; y += 24) {
            c.fillStyle = Math.floor((y - off) / 24) % 2 ? PINK : 'rgba(255,255,255,0.75)';
            c.fillRect(side, y, 4, 12);
          }
        }
        c.strokeStyle = 'rgba(255,255,255,0.28)';
        c.lineWidth = 2;
        c.setLineDash([16, 18]);
        c.lineDashOffset = -((s.dist * v.k) % 34);
        c.beginPath();
        for (let k = 1; k < L.n; k++) {
          c.moveTo(X(0) + k * lw, 0);
          c.lineTo(X(0) + k * lw, H);
        }
        c.stroke();
        c.setLineDash([]);
        for (const cr of s.cars) car(c, X(C.laneX(cr.lane) - L.carW / 2), Y(cr.y), L.carW * v.k, L.carH * v.k, CAR_COLS[cr.hue], false);
        car(c, X(C.laneX(s.px) - L.pw / 2), Y(L.py), L.pw * v.k, L.ph * v.k, PINK, true);
      },
      why: () => tr('lg.crashed', null, 'Crashed'),
      demo() {
        const r = seeded(4);
        let s = C.lanesNew();
        s = simulate(s, 26, (st, dt) => {
          const free = [0, 1, 2, 3].filter((k) => !st.cars.some((c) => c.lane === k && c.y > 0.2 && c.y < 0.95));
          return C.lanesStep(st, dt, { lane: free.includes(st.lane) ? st.lane : free[0] }, r);
        });
        s.dead = false;
        s.cars = s.cars.filter((c) => !(Math.abs(c.lane - s.px) < 0.6 && c.y > 0.55));
        return s;
      },
    });
  }

  // ---------- Orbit ----------
  function orbit(h) {
    const O = C.ORB;
    return arcade(h, 'orbit', {
      title: tr('lg.orbit', null, 'Orbit'),
      hint: hint('lg.orbitHint', tr('lg.orbitHint', null, 'Space or click swaps rings; ←/→ reverses. Slip past the debris and the comets.')),
      make: () => {
        const s = C.orbitNew();
        s.trail = [];
        return s;
      },
      view: (W, H) => ({ k: H, ox: W / 2, oy: H * 0.57 }),
      step(s, dt, io) {
        const p = io.pressed;
        C.orbitStep(s, dt, { swap: p.has('action') || p.has('up') || p.has('down') || io.mouse.click, flip: p.has('left') || p.has('right') });
        s.trail.unshift(C.orbitPos(s.a, s.rr));
        if (s.trail.length > 10) s.trail.length = 10;
        return s;
      },
      draw(c, s, v, W, H, io) {
        const X = (x) => v.ox + x * v.k;
        const Y = (y) => v.oy + y * v.k;
        const core = c.createRadialGradient(X(0), Y(0), 2, X(0), Y(0), v.k * 0.09);
        core.addColorStop(0, '#fff6d6');
        core.addColorStop(0.4, GOLD);
        core.addColorStop(1, 'rgba(255,77,157,0)');
        c.fillStyle = core;
        c.beginPath();
        c.arc(X(0), Y(0), v.k * 0.09, 0, TAU);
        c.fill();
        O.rings.forEach((rad, i) => {
          c.strokeStyle = i === s.ring ? 'rgba(47,217,255,0.45)' : 'rgba(155,123,255,0.25)';
          c.lineWidth = i === s.ring ? 2 : 1.5;
          c.beginPath();
          c.arc(X(0), Y(0), rad * v.k, 0, TAU);
          c.stroke();
        });
        for (const m of s.mines) {
          const q = C.orbitPos(m.a, O.rings[m.ring]);
          const r = O.mr * v.k;
          if (m.warn > 0) {
            c.globalAlpha = io.calm ? 0.6 : 0.35 + 0.5 * Math.abs(Math.sin(io.clock * 14));
            c.strokeStyle = CORAL;
            c.setLineDash([3, 3]);
            c.lineWidth = 1.5;
            c.beginPath();
            c.arc(X(q.x), Y(q.y), r, 0, TAU);
            c.stroke();
            c.setLineDash([]);
            c.globalAlpha = Math.min(1, m.life);
          } else {
            c.globalAlpha = Math.min(1, m.life * 2);
            glowDot(c, X(q.x), Y(q.y), r, PINK, 12);
            c.fillStyle = '#1a0010';
            c.beginPath();
            c.arc(X(q.x), Y(q.y), r * 0.4, 0, TAU);
            c.fill();
          }
          c.globalAlpha = 1;
        }
        for (const cm of s.comets) {
          if (cm.warn > 0) {
            c.strokeStyle = 'rgba(47,217,255,0.25)';
            c.setLineDash([4, 6]);
            c.lineWidth = 1.5;
            c.beginPath();
            c.moveTo(X(cm.x), Y(cm.y));
            c.lineTo(X(cm.x + cm.vx * 3), Y(cm.y + cm.vy * 3));
            c.stroke();
            c.setLineDash([]);
          } else {
            const tail = c.createLinearGradient(X(cm.x), Y(cm.y), X(cm.x - cm.vx * 0.25), Y(cm.y - cm.vy * 0.25));
            tail.addColorStop(0, 'rgba(47,217,255,0.8)');
            tail.addColorStop(1, 'rgba(47,217,255,0)');
            c.strokeStyle = tail;
            c.lineWidth = O.cr * v.k * 1.4;
            c.lineCap = 'round';
            c.beginPath();
            c.moveTo(X(cm.x), Y(cm.y));
            c.lineTo(X(cm.x - cm.vx * 0.25), Y(cm.y - cm.vy * 0.25));
            c.stroke();
            c.lineCap = 'butt';
            glowDot(c, X(cm.x), Y(cm.y), O.cr * v.k, '#e8fbff', 12);
          }
        }
        if (!io.calm) {
          (s.trail || []).forEach((p, i) => {
            c.globalAlpha = 0.35 * (1 - i / 10);
            c.fillStyle = CYAN;
            c.beginPath();
            c.arc(X(p.x), Y(p.y), O.pr * v.k * (1 - i / 14), 0, TAU);
            c.fill();
          });
          c.globalAlpha = 1;
        }
        const p = C.orbitPos(s.a, s.rr);
        glowDot(c, X(p.x), Y(p.y), O.pr * v.k + 2, CYAN, 16);
        glowDot(c, X(p.x), Y(p.y), O.pr * v.k - 2, '#ffffff', 0);
      },
      why: () => tr('lg.hit', null, 'Hit'),
      demo() {
        const r = seeded(12);
        let s = this.make();
        s = simulate(s, 33, (st, dt) => C.orbitStep(st, dt, {}, r));
        s.dead = false;
        s.trail = [];
        for (let i = 0; i < 10; i++) s.trail.push(C.orbitPos(s.a - s.dir * i * 0.04, s.rr));
        s.mines = s.mines.filter((m) => {
          const q = C.orbitPos(m.a, O.rings[m.ring]);
          const p = C.orbitPos(s.a, s.rr);
          return Math.hypot(q.x - p.x, q.y - p.y) > 0.08;
        });
        if (!s.comets.length) s.comets.push({ x: -0.5, y: -0.3, vx: 0.5, vy: 0.2, warn: 0 });
        return s;
      },
    });
  }

  const MAKERS = { snake, breaker, blockfall, dodge, drift, runner, lanes, orbit };
  /** Makes game `id` with the app's h(): { root, stop(), paint(), running() }, or null. */
  function make(id, h) {
    return MAKERS[id] ? MAKERS[id](h) : null;
  }
  window.ScoutMiniGames = { make, loadBests, fmtBest, ids: Object.keys(MAKERS), reduced };
})();
