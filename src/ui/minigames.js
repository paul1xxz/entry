(function () {
  'use strict';
  // The games on Live match: the frame they share, plus Snake, Block breaker and Blockfall
  // (rules in minigames-core.js). mobilegames.js adds the other two to the same frame.
  //
  // Light: a game's animation frame runs only while that game is being played. Keys are
  // listened to on the game itself (it takes focus when it starts), so nothing here reacts
  // to typing elsewhere. A game pauses when Entry loses focus, the game loses focus or the
  // window is hidden. Best scores and your last rounds are kept in this window's localStorage.
  // Pictures, effects and sounds: gamekit.js.

  const C = window.ScoutMiniCore;
  if (!C) return;
  const BEST_KEY = 'scoutboard.liveGames.best';
  const ROUNDS_KEY = 'scoutboard.liveGames.rounds';
  const K = window.ScoutGameKit;
  if (!K) return;
  const { reduced } = K;
  const TAU = Math.PI * 2;
  const tr = (k, v, fb) => (window.ScoutI18n ? window.ScoutI18n.t(k, v, fb) : String(fb).replace(/\{(\w+)\}/g, (m, n) => (v && n in v ? v[n] : m)));

  function read(key, clean) {
    try {
      return clean(localStorage.getItem(key));
    } catch {
      return {};
    }
  }
  function write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* storage blocked: not kept */
    }
  }
  const loadBests = () => read(BEST_KEY, C.cleanBests);
  /** Keeps a finished round. Returns { newBest, was } (was: the best before it, or 0). */
  function saveScore(id, score) {
    const was = loadBests()[id] || 0;
    const r = C.recordBest(loadBests(), id, score);
    if (r.newBest) write(BEST_KEY, r.bests);
    write(ROUNDS_KEY, C.addRound(read(ROUNDS_KEY, C.cleanRounds), id, score));
    return { newBest: r.newBest, was };
  }
  /** How a round compares with your best, in words. */
  function against(score, r) {
    if (r.newBest) return tr('lg.newBest', null, 'New best!');
    if (!r.was) return '';
    return r.was === score ? tr('lg.sameBest', null, 'Level with your best') : tr('lg.offBest', { n: r.was - score }, '{n} off your best');
  }

  // ---------- the frame every game shares: the stage with a start/pause/results card, and a line under it ----------
  function shell(h, id, opts) {
    const best = h('span', { class: 'mg-best' });
    const rounds = h('span', { class: 'mg-rounds' });
    const stage = h('div', { class: 'mg-stage mg-stage-' + id, tabindex: '0', 'aria-label': opts.title });
    const layer = h('div', { class: 'mg-layer' });
    const left = opts.foot || h('span', { class: 'mg-now', text: opts.hint });
    const sound = h('button', { class: 'mg-sound', type: 'button' });
    const drawSound = () => {
      sound.textContent = K.soundOn() ? tr('lg.soundOn', null, 'Sound on') : tr('lg.soundOff', null, 'Sound off');
      sound.setAttribute('aria-pressed', String(K.soundOn()));
    };
    sound.addEventListener('click', () => {
      K.setSound(!K.soundOn());
      drawSound();
    });
    sound.addEventListener('focus', drawSound);
    drawSound();
    const root = h('div', { class: 'mg-game', 'data-game': id }, h('div', { class: 'mg-wrap' }, stage, layer), h('div', { class: 'mg-bar muted' }, left, rounds, best, sound));
    const showBest = () => {
      const b = loadBests()[id];
      const last = read(ROUNDS_KEY, C.cleanRounds)[id] || [];
      best.textContent = b ? tr('lg.best', { n: b }, 'Best {n}') : '';
      rounds.textContent = last.length > 1 ? tr('lg.last', { list: last.join('  ') }, 'Last rounds {list}') : '';
    };
    showBest();
    let onLayer = null;
    /**
     * The card over the stage. kind: 'start' | 'pause' | 'result'.
     * info for results: { score, compare, good, why, extra }; for pause: { score, why }.
     */
    function card(kind, info, onGo) {
      layer.replaceChildren();
      layer.hidden = false;
      const word = kind === 'result' ? tr('lg.again', null, 'Again') : kind === 'pause' ? tr('lg.resume', null, 'Resume') : tr('lg.clickPlay', null, 'Click to play');
      const go = h('button', { class: 'btn mg-go', type: 'button', text: word });
      const lines =
        kind === 'start'
          ? [h('strong', { class: 'mg-title', text: opts.title }), go, h('span', { class: 'mg-hint', text: opts.hint })]
          : [
              h('span', { class: 'mg-kicker', text: info.why || tr('lg.paused', null, 'Paused') }),
              h('strong', { class: 'mg-big', text: String(info.score) }),
              info.compare ? h('span', { class: 'mg-compare' + (info.good ? ' good' : ''), text: info.compare }) : null,
              info.extra ? h('span', { class: 'mg-extra', text: info.extra }) : null,
              go,
              h('span', { class: 'mg-hint', text: tr('rx.orPressSpace', null, 'or press Space') }),
            ];
      layer.className = 'mg-layer mg-layer-' + kind;
      layer.append(h('div', { class: 'mg-card' }, ...lines.filter(Boolean)));
      // A round often ends mid-click or mid-press: the card takes no input for a moment.
      const from = performance.now() + (kind === 'result' ? 600 : 0);
      const run = () => {
        if (performance.now() >= from) onGo();
      };
      onLayer = run;
      layer.onkeydown = (e) => {
        if (e.key !== ' ' && e.key !== 'Enter') return;
        e.preventDefault(); // the button would press itself as well
        if (!e.repeat) run();
      };
      if (kind !== 'start') go.focus({ preventScroll: true });
    }
    // The whole picture starts the game, not only the button.
    layer.addEventListener('click', () => onLayer && onLayer());
    const hide = () => {
      layer.hidden = true;
      layer.replaceChildren();
      onLayer = null;
    };
    return { root, stage, layer, showBest, card, hide };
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
  /** Copies a ready-scaled picture onto whole screen pixels, so it stays crisp. d: the canvas's pixel density. */
  function blit(c, img, x, y, d) {
    if (img) c.drawImage(img, Math.round(x * d) / d, Math.round(y * d) / d, img.width / d, img.height / d);
  }
  /** A play field standing in front of the scenery (drawn once per size, in device pixels). */
  function board(x, l, t, w, h, d) {
    const box = (o, r, col) => {
      x.fillStyle = col;
      x.beginPath();
      if (x.roundRect) x.roundRect(l - o, t - o, w + o * 2, h + o * 2, r);
      else x.rect(l - o, t - o, w + o * 2, h + o * 2);
      x.fill();
    };
    x.fillStyle = 'rgba(20,34,70,0.22)';
    x.beginPath();
    if (x.roundRect) x.roundRect(l - 9 * d + 5 * d, t - 9 * d + 7 * d, w + 18 * d, h + 18 * d, 14 * d);
    x.fill();
    box(9 * d, 14 * d, '#c98a4b');
    box(7.5 * d, 12.5 * d, '#eab676');
    box(3 * d, 8 * d, '#9a6238');
    box(1.5 * d, 6 * d, '#1b2750');
    const g = x.createLinearGradient(0, t, 0, t + h);
    g.addColorStop(0, '#2a3a70');
    g.addColorStop(1, '#1e2a56');
    x.fillStyle = g;
    x.fillRect(l, t, w, h);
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
   * The runner these games use: start card, the frame loop, keys and mouse, pause (on blur,
   * Esc, hidden window), effects and the results card.
   * cfg: { title, hint, make(W, H), view(W, H, s) → { ox, oy, k } (world → pixels),
   *        step(s, dt, io), key?(name, s, repeat, io), draw(c, s, v, W, H, io),
   *        down?, move?, up?(p, s, io): the mouse button and pointer, p in the view's units,
   *        why(s), extra?(s), demo(io): a game part-way through (also the still picture before a start) }
   * io: held, pressed, mouse, clock, fx (gamekit bits, in pixels), shake, art (its scaler), play
   * (sounds), d (pixel density), at(x, y) (world → pixels), over (0…1 once the game has ended).
   */
  function arcade(h, id, cfg) {
    const ui = shell(h, id, { title: cfg.title, hint: cfg.hint });
    const cv = canvasIn(h, ui.stage);
    let s = null;
    let phase = 'idle'; // idle | run | outro | paused | done
    let clock = 0;
    let overAt = 0;
    let view = { ox: 0, oy: 0, k: 1 };
    const OUTRO = 0.8; // seconds to see how it ended before the card
    const held = new Set();
    const pressed = new Set();
    const mouse = { x: null, y: null, on: false, down: false, click: false };
    const fx = K.bits();
    const shake = K.shaker();
    let push = { x: 0, y: 0 };
    const io = {
      held,
      pressed,
      mouse,
      fx,
      shake,
      art: K.scaler(),
      play: K.play,
      d: 1,
      get clock() {
        return clock;
      },
      get over() {
        return phase === 'outro' ? Math.min(1, (clock - overAt) / OUTRO) : phase === 'done' ? 1 : 0;
      },
      at: (x, y) => [view.ox + x * view.k, view.oy + y * view.k],
      get k() {
        return view.k;
      },
      get view() {
        return view;
      },
    };
    const loop = looper((dt) => {
      if (phase !== 'run' && phase !== 'outro') return false;
      clock += dt;
      if (phase === 'run') {
        s = cfg.step(s, dt, io) || s;
        pressed.clear();
        mouse.click = false;
        if (s.dead) {
          phase = 'outro';
          overAt = clock;
          shake.add(7);
          K.play.over();
        }
      } else if (clock - overAt >= OUTRO) end();
      fx.step(dt);
      push = shake.step(dt);
      draw();
      return phase === 'run' || phase === 'outro';
    });
    function fresh() {
      const W = cv.canvas.clientWidth || 600;
      const H = cv.canvas.clientHeight || 340;
      return cfg.make(W, H);
    }
    function start() {
      s = fresh();
      phase = 'run';
      fx.clear();
      shake.clear();
      push = { x: 0, y: 0 };
      clock = 0;
      held.clear();
      pressed.clear();
      mouse.click = false;
      mouse.down = false;
      mouse.on = false; // the pointer steers only once it moves during the run
      mouse.sx = null;
      ui.hide();
      ui.stage.classList.add('mg-playing');
      ui.stage.focus({ preventScroll: true });
      loop.start();
    }
    /** why: what the card says instead of "Paused" (the match was found). */
    function pause(why) {
      if (phase === 'outro') return end();
      if (phase !== 'run') return;
      phase = 'paused';
      loop.stop();
      held.clear();
      mouse.down = false;
      mouse.on = false;
      mouse.sx = null;
      ui.stage.classList.remove('mg-playing');
      draw();
      ui.card('pause', { score: s.score, why: typeof why === 'string' ? why : '' }, resume);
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
      const sc = s.score;
      const r = saveScore(id, sc);
      if (r.newBest) K.play.best();
      ui.showBest();
      ui.card('result', { score: sc, compare: against(sc, r), good: r.newBest, why: cfg.why(s), extra: cfg.extra ? cfg.extra(s) : '' }, start);
    }
    const go = () => (phase === 'paused' ? resume() : start());

    function draw() {
      const c = cv.ctx();
      const W = cv.W();
      const H = cv.H();
      io.d = cv.canvas.width / W;
      io.art.size(`${W}|${H}|${io.d}`);
      if (!s) s = cfg.demo(io); // the still picture before a start
      view = cfg.view(W, H, s, io.d);
      c.save();
      if (push.x || push.y) {
        c.fillStyle = '#7fc4f0';
        c.fillRect(0, 0, W, H);
        c.translate(push.x, push.y);
      }
      cfg.draw(c, s, view, W, H, io);
      fx.draw(c);
      c.restore();
    }
    K.onPicture(() => {
      if (phase !== 'run' && phase !== 'outro' && cv.canvas.isConnected) draw();
    });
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
    // press Play).
    cv.canvas.addEventListener('mousemove', (e) => {
      const p = toWorld(e);
      mouse.x = p.x;
      mouse.y = p.y;
      if (phase !== 'run') return;
      if (cfg.move) cfg.move(p, s, io);
      if (mouse.sx === null || mouse.sx === undefined) {
        mouse.sx = e.clientX;
        mouse.sy = e.clientY;
        return;
      }
      if (!mouse.on && Math.hypot(e.clientX - mouse.sx, e.clientY - mouse.sy) >= 6) mouse.on = true;
    });
    cv.canvas.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || phase !== 'run') return;
      const p = toWorld(e);
      mouse.x = p.x;
      mouse.y = p.y;
      mouse.down = true;
      mouse.click = true;
      if (cfg.down) cfg.down(p, s, io);
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button !== 0) return;
      const was = mouse.down;
      mouse.down = false;
      if (was && phase === 'run' && cfg.up) cfg.up(toWorld(e), s, io);
    });
    // the pointer leaving the picture doesn't stop anything: the paddle follows, a drag goes on
    window.addEventListener('mousemove', (e) => {
      if (phase !== 'run' || e.target === cv.canvas) return;
      const p = toWorld(e);
      mouse.x = p.x;
      mouse.y = p.y;
      if (mouse.down && cfg.move) cfg.move(p, s, io);
    });
    ui.card('start', null, start);
    requestAnimationFrame(draw);
    return {
      root: ui.root,
      /** Closing the panel or switching games: a run in progress waits, paused. */
      stop(why) {
        if (phase === 'run' || phase === 'outro') pause(why);
        loop.stop();
      },
      paint: draw,
      /** Straight into a new round (or back into a paused one). */
      play() {
        if (phase === 'paused') resume();
        else if (phase !== 'run' && phase !== 'outro') start();
      },
      running: () => phase === 'run' || phase === 'outro',
      /** Tests: the state as it is. */
      _s: () => s,
      /** Screenshots: a mid-game picture (the loop is stopped; no card). */
      _demo() {
        start();
        loop.stop();
        s = cfg.demo(io);
        draw();
        phase = 'idle';
      },
      /** Screenshots: the results card for the mid-game picture. */
      _demoEnd() {
        this._demo();
        phase = 'done';
        ui.card('result', { score: s.score, compare: against(s.score, { newBest: true }), good: true, why: cfg.why(s), extra: cfg.extra ? cfg.extra(s) : '' }, start);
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

  // ---------- Snake ----------
  // The garden (games/garden) is drawn at 60 pixels a square: a 32 × 14 lawn inside a hedge.
  const GARDEN = { w: 32, h: 14, pw: 52, ph: 19, ppu: 60 };
  const HEADS = 16; // the head is drawn at this many angles, so its light always comes from the upper left
  function snake(h) {
    const SOON = 40; // ms: with a turn waiting, the next step comes this soon after the last one
    /**
     * The snake's middle line as closely spaced points { x, y, s } from head to tail, corners
     * rounded. The picture trails the rules by s.lag squares along the path it took, and
     * catches up quickly after an early step.
     */
    function spine(s, lag) {
      const c = (p) => [p[0] + 0.5, p[1] + 0.5];
      const lerp = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      const path = s.body.concat(s.tails || []).map(c);
      const on = (d) => {
        const i = Math.min(path.length - 2, Math.floor(d));
        return i < 0 ? path[0] : lerp(path[i], path[i + 1], Math.min(1, d - i));
      };
      const end = Math.max(lag + 0.6, Math.min(path.length - 1, lag + s.body.length - 1 - (s.late || 0)));
      const pts = [on(lag)];
      for (let i = Math.floor(lag) + 1; i < end; i++) pts.push(path[i]);
      pts.push(on(end));
      for (let i = pts.length - 1; i > 0; i--) if (Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) < 0.02) pts.splice(i, 1);
      const out = [];
      const line = (p, q) => {
        const n = Math.max(1, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.12));
        for (let i = 0; i < n; i++) out.push(lerp(p, q, i / n));
      };
      let from = pts[0];
      for (let i = 1; i < pts.length - 1; i++) {
        const [p, q, r] = [pts[i - 1], pts[i], pts[i + 1]];
        const d1 = Math.hypot(q[0] - p[0], q[1] - p[1]);
        const d2 = Math.hypot(r[0] - q[0], r[1] - q[1]);
        const k = Math.min(0.5, i === 1 ? d1 : d1 / 2, i === pts.length - 2 ? d2 : d2 / 2);
        const a = lerp(q, p, k / d1);
        const z = lerp(q, r, k / d2);
        line(from, a);
        for (let j = 0; j < 7; j++) {
          const t = j / 7;
          out.push(lerp(lerp(a, q, t), lerp(q, z, t), t));
        }
        from = z;
      }
      line(from, pts[pts.length - 1]);
      out.push(pts[pts.length - 1]);
      let run = 0;
      return out.map((p, i) => {
        if (i) run += Math.hypot(p[0] - out[i - 1][0], p[1] - out[i - 1][1]);
        return { x: p[0], y: p[1], s: run };
      });
    }
    /** Half its width at each point: a neck, a body, a tail, and what it just ate on its way down. */
    function widths(line, s, clock) {
      const len = line[line.length - 1].s;
      return line.map((p) => {
        let w = 0.33 + 0.05 * Math.min(1, p.s / 1.4);
        const end = len - p.s;
        if (end < 2.6) w *= 0.16 + 0.84 * Math.sin(((end / 2.6) * Math.PI) / 2);
        for (const at of s.meals || []) {
          const d = p.s - (clock - at) * 7;
          w += 0.11 * Math.exp(-d * d * 5) * Math.min(1, end);
        }
        return w;
      });
    }
    function ribbon(c, line, wide, k, scale, dx, dy) {
      const l = [];
      const r = [];
      for (let i = 0; i < line.length; i++) {
        const a = line[Math.max(0, i - 1)];
        const b = line[Math.min(line.length - 1, i + 1)];
        const n = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const nx = -(b.y - a.y) / n;
        const ny = (b.x - a.x) / n;
        const w = wide[i] * scale;
        l.push([(line[i].x + dx + nx * w) * k, (line[i].y + dy + ny * w) * k]);
        r.push([(line[i].x + dx - nx * w) * k, (line[i].y + dy - ny * w) * k]);
      }
      c.beginPath();
      l.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
      for (let i = r.length - 1; i >= 0; i--) c.lineTo(r[i][0], r[i][1]);
      c.closePath();
      c.fill();
    }
    return arcade(h, 'snake', {
      title: tr('lg.snake', null, 'Snake'),
      hint: tr('lg.snakeHint', null, 'Arrow keys or WASD. Eat, grow, don’t crash. It speeds up as you grow.'),
      make: () => Object.assign(C.snakeNew(GARDEN.w, GARDEN.h), { acc: 0, queue: [], tails: [], lag: 0, late: 0, meals: [], foodAt: 0 }),
      view(W, H) {
        const k = Math.min(H / (GARDEN.h + 1.9), W / (GARDEN.w + 1.6));
        return { k, ox: (W - GARDEN.w * k) / 2, oy: (H - GARDEN.h * k) / 2 };
      },
      key(name, s) {
        if (!C.DIRS[name]) return;
        const lastDir = s.queue.length ? s.queue[s.queue.length - 1] : s.dir;
        if (C.snakeCanTurn(lastDir, name) && name !== lastDir && s.queue.length < 3) s.queue.push(name);
      },
      step(s, dt, io) {
        s.acc += dt * 1000;
        let tick = C.snakeTickMs(s.score);
        const go = ((dt * 1000) / tick) * (1 + Math.max(0, s.lag - 1) * 3);
        s.lag = Math.max(0, s.lag - go);
        s.late = Math.max(0, s.late - go);
        // A turn doesn't wait for the beat: the snake takes its next step at once.
        while (!s.dead && (s.acc >= tick || (s.queue.length && s.acc >= SOON))) {
          s.acc = s.acc >= tick ? s.acc - tick : 0;
          const last = s.body[s.body.length - 1];
          const food = s.food;
          const next = C.snakeStep(s, s.queue.shift());
          const ate = next.score > s.score;
          if (ate && food) {
            const [x, y] = io.at(food[0] + 0.5, food[1] + 0.5);
            io.fx.chips(x, y, ['#f5423c', '#ff8a7a', '#fff3d6', '#5bcb4c'], 12, io.k * 7, io.k * 0.24);
            io.fx.ring(x, y, io.k * 0.6, '#ffffff');
            io.fx.word(x, y - io.k * 0.7, '+1', io.k * 0.95, '#fff');
            io.play.eat(next.score);
            next.meals = next.meals.filter((t) => io.clock - t < 9).concat(io.clock);
            next.foodAt = io.clock;
          }
          s = Object.assign(next, { acc: s.acc, lag: next.dead ? s.lag : s.lag + 1, late: ate ? s.late + 1 : s.late, tails: next.dead || ate ? s.tails : [last].concat(s.tails).slice(0, 5) });
          tick = C.snakeTickMs(s.score);
        }
        return s;
      },
      draw(c, s, v, W, H, io) {
        const { k, ox, oy } = v;
        const d = io.d;
        c.fillStyle = '#58b04a';
        c.fillRect(0, 0, W, H);
        const pic = io.art.get('garden', 0, 0, 0, 0, GARDEN.pw * k * d, GARDEN.ph * k * d);
        blit(c, pic, W / 2 - (GARDEN.pw * k) / 2, H / 2 - (GARDEN.ph * k) / 2, d);
        c.save();
        c.translate(ox, oy);
        // the apple hops in and breathes a little
        if (s.food) {
          const born = K.outBack((io.clock - (s.foodAt || 0)) / 0.28);
          const z = 1.35 * k * (io.clock ? born * (1 + 0.04 * Math.sin(io.clock * 5)) : 1);
          const img = io.art.get('apple', 0, 0, 0, 0, 1.35 * k * d, 1.35 * k * d);
          const x = (s.food[0] + 0.5) * k;
          const y = (s.food[1] + 0.5) * k;
          c.fillStyle = 'rgba(20,70,30,0.28)';
          c.beginPath();
          c.ellipse(x + k * 0.12, y + k * 0.22, z * 0.33, z * 0.27, 0, 0, TAU);
          c.fill();
          if (img && z > 1) c.drawImage(img, x - z / 2, y - z / 2 - k * 0.06, z, z);
        }
        const line = spine(s, s.lag * (1 - Math.min(1, io.over * 5)));
        const wide = widths(line, s, io.clock);
        c.fillStyle = 'rgba(20,70,30,0.26)';
        ribbon(c, line, wide, k, 1, 0.13, 0.2);
        c.fillStyle = '#1f7a45';
        ribbon(c, line, wide, k, 1.06, 0, 0);
        c.fillStyle = '#35a854';
        ribbon(c, line, wide, k, 0.94, 0, 0);
        c.fillStyle = '#4fc25a';
        ribbon(c, line, wide, k, 0.76, -0.035, -0.05);
        // a row of paler saddles along the back
        c.fillStyle = '#c9ee6a';
        for (let at = 0.95, i = 0; ; at += 0.62) {
          while (i < line.length - 1 && line[i].s < at) i++;
          if (line[i].s < at || wide[i] < 0.12) break;
          const b = line[Math.min(line.length - 1, i + 1)];
          const a = line[Math.max(0, i - 1)];
          c.beginPath();
          c.ellipse((line[i].x - 0.02) * k, (line[i].y - 0.03) * k, 0.15 * k, wide[i] * 0.5 * k, Math.atan2(b.y - a.y, b.x - a.x), 0, TAU);
          c.fill();
        }
        c.fillStyle = 'rgba(255,255,255,0.38)';
        ribbon(c, line, wide, k, 0.13, -0.1, -0.15);
        // the head
        const p = line[0];
        const q = line[Math.min(line.length - 1, 4)];
        const D = C.DIRS[s.dir];
        const ang = Math.hypot(p.x - q.x, p.y - q.y) > 0.05 ? Math.atan2(p.y - q.y, p.x - q.x) : Math.atan2(D[1], D[0]);
        const n = ((Math.round((-ang / TAU) * HEADS) % HEADS) + HEADS) % HEADS;
        const rest = ang + (n / HEADS) * TAU;
        const wob = io.over && !reduced() ? Math.sin(io.over * 26) * 0.25 * (1 - io.over) : 0;
        c.translate(p.x * k, p.y * k);
        // a tongue, now and then
        const lick = io.clock % 2.3;
        if (io.clock && lick < 0.32 && !s.dead) {
          const L = (0.85 + 0.5 * Math.sin((lick / 0.32) * Math.PI)) * k;
          c.save();
          c.rotate(ang);
          c.strokeStyle = '#e2454f';
          c.lineWidth = Math.max(1.5, k * 0.07);
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(0.5 * k, 0);
          c.lineTo(L, 0);
          c.moveTo(L, 0);
          c.lineTo(L + 0.16 * k, -0.11 * k);
          c.moveTo(L, 0);
          c.lineTo(L + 0.16 * k, 0.11 * k);
          c.stroke();
          c.restore();
        }
        c.rotate(Math.atan2(Math.sin(rest), Math.cos(rest)) + wob);
        const z = 2.16 * k;
        const head = io.art.get('heads', n * 160, 0, 160, 160, z * d, z * d);
        if (head) c.drawImage(head, -z / 2, -z / 2, z, z);
        c.restore();
        // stars go round a sore head
        if (io.over) {
          for (let i = 0; i < 4; i++) {
            const a = io.over * 7 + (i / 4) * TAU;
            star(c, ox + (p.x + Math.cos(a) * 0.85) * k, oy + (p.y - 0.55 + Math.sin(a) * 0.35) * k, k * 0.24, '#ffd23f');
          }
        }
        // score
        const S = Math.max(20, Math.min(30, k * 0.95));
        K.plate(c, 14, 12, S * 3.1, S * 1.45);
        const icon = io.art.get('apple', 0, 0, 0, 0, S * 1.25 * d, S * 1.25 * d);
        blit(c, icon, 14 + S * 0.22, 12 + S * 0.06, d);
        K.label(c, String(s.score), 14 + S * 1.65, 12 + S * 0.74, S, { edge: false });
      },
      why: () => tr('lg.crashed', null, 'Crashed'),
      demo: () => Object.assign(C.snakeNew(GARDEN.w, GARDEN.h, seeded(4)), { body: [[8, 4], [7, 4], [6, 4], [5, 4], [5, 5], [5, 6], [5, 7], [5, 8], [6, 8], [7, 8], [7, 9], [7, 10], [6, 10], [5, 10], [4, 10]], score: 12, food: [25, 9], acc: 0, queue: [], tails: [], lag: 0.4, late: 0, meals: [], foodAt: 0 }),
    });
  }
  function star(c, x, y, r, col) {
    c.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU - Math.PI / 2;
      const q = i % 2 ? r * 0.48 : r;
      c.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q);
    }
    c.closePath();
    c.fillStyle = col;
    c.strokeStyle = K.INK;
    c.lineWidth = Math.max(1, r * 0.22);
    c.lineJoin = 'round';
    c.stroke();
    c.fill();
  }
  /** Scenery behind a play field: drawn once per size, with whatever `paint` puts on it. */
  function scene(c, io, W, H, name, sky, paint) {
    const M = 10; // a margin all round, for when the picture shakes
    const img = io.art.layer('scene', (W + M * 2) * io.d, (H + M * 2) * io.d, (x, w, h) => {
      if (!K.cover(x, name, w, h, 0.62)) return false;
      x.translate(Math.round(M * io.d), Math.round(M * io.d));
      paint(x, io.d);
      return true;
    });
    if (img) c.drawImage(img, -Math.round(M * io.d) / io.d, -Math.round(M * io.d) / io.d, img.width / io.d, img.height / io.d);
    else {
      c.fillStyle = sky;
      c.fillRect(0, 0, W, H);
    }
  }
  /** A small word over a big number, beside the field. */
  function tally(c, word, n, x, y, size) {
    K.label(c, word, x, y, size * 0.52, { align: 'center', color: '#fff' });
    K.label(c, String(n), x, y + size * 0.82, size, { align: 'center', color: '#ffd23f' });
  }

  // ---------- Block breaker ----------
  const CHIPS = ['#f34c45', '#ff9131', '#ffc62e', '#5bcb4c', '#38c6ec', '#3f74f2', '#a765ea'];
  function breaker(h) {
    const B = C.BRK;
    /** Which of the seven colours a brick has: the same for its whole row, for good. */
    const tone = (s, b) => (((s.base || 0) - b.row) % 7 + 7) % 7;
    return arcade(h, 'breaker', {
      title: tr('lg.breaker', null, 'Block breaker'),
      hint: tr('lg.breakerHint', null, 'Mouse or ←/→ moves the paddle; Space or click serves. New rows keep coming: don’t let them reach the line.'),
      make: () => Object.assign(C.breakerNew(), { base: 3, trail: [], run: 0, slideAt: -1, bounceAt: -1 }),
      view: (W, H) => centred(W, H, B.w, 1, 16),
      step(s, dt, io) {
        const dir = (io.held.has('right') ? 1 : 0) - (io.held.has('left') ? 1 : 0);
        const before = new Map(s.bricks.map((b) => [b, tone(s, b)]));
        const was = { x: s.ball.x, y: s.ball.y, stuck: s.ball.stuck };
        C.breakerStep(s, dt, { x: io.mouse.on ? io.mouse.x : null, dir, launch: io.pressed.has('action') || io.pressed.has('up') || io.mouse.click });
        const left = new Set(s.bricks);
        const gone = [...before].filter(([b]) => !left.has(b));
        for (const e of s.events) {
          const [x, y] = e.x == null ? [0, 0] : io.at(e.x, e.y);
          if (e.type === 'brick') {
            const g = gone.shift();
            const cols = e.max === 1 && g ? [CHIPS[g[1]], '#ffffff'] : e.max === 2 ? ['#a9b7cc', '#dfe6ee'] : ['#ffd257', '#e39a1f', '#fff3c4'];
            io.fx.chips(x, y, cols, 6 + e.max * 3, io.k * 0.42, io.k * 0.026);
            s.run++;
            io.play.brick(s.run - 1);
            if (s.run >= 3 || e.max > 1) io.fx.word(x, y, '+' + e.pts, io.k * (0.042 + Math.min(6, s.run) * 0.004), '#ffd23f');
            io.shake.add(1 + e.max * 0.8);
          } else if (e.type === 'hit') {
            io.fx.chips(x, y, ['#ffffff', '#ffd257'], 4, io.k * 0.3, io.k * 0.016);
            io.play.clank();
          } else if (e.type === 'paddle') {
            s.run = 0;
            s.bounceAt = io.clock;
            io.play.paddle();
          } else if (e.type === 'row') {
            s.base++;
            s.slideAt = io.clock;
          } else if (e.type === 'clear') {
            s.base += 4;
            s.slideAt = io.clock;
            const [mx, my] = io.at(B.w / 2, 0.45);
            io.fx.word(mx, my, '+100', io.k * 0.1, '#ffd23f');
            io.play.lines(4);
          } else if (e.type === 'lost') {
            s.run = 0;
            const [px, py] = io.at(was.x, 0.97);
            io.fx.puff(px, py, 7, io.k * 0.03);
            io.shake.add(6);
            if (!s.dead) io.play.lost();
          }
        }
        if (s.ball.stuck) s.trail = [];
        else {
          s.trail.push([s.ball.x, s.ball.y]);
          if (s.trail.length > 9) s.trail.shift();
        }
        return s;
      },
      draw(c, s, v, W, H, io) {
        const { k } = v;
        const d = io.d;
        const X = (x) => v.ox + x * k;
        const Y = (y) => v.oy + y * k;
        scene(c, io, W, H, 'drop_day', '#8fcaf5', (x) => board(x, v.ox * d, v.oy * d, B.w * k * d, k * d, d));
        c.save();
        c.beginPath();
        c.rect(X(0), Y(0), B.w * k, k);
        c.clip();
        // the line the bricks must not reach, louder as they get near
        const low = s.bricks.reduce((m, b) => Math.max(m, B.top + (b.row + 1) * B.rowH), 0);
        const near = K.clamp01((low - (B.danger - 0.18)) / 0.18);
        c.globalAlpha = 0.45 + 0.55 * near * (0.6 + 0.4 * Math.sin(io.clock * 9));
        c.strokeStyle = '#ff5a5f';
        c.lineWidth = Math.max(2, k * 0.007);
        c.setLineDash([k * 0.03, k * 0.024]);
        c.beginPath();
        c.moveTo(X(0.02), Y(B.danger));
        c.lineTo(X(B.w - 0.02), Y(B.danger));
        c.stroke();
        c.setLineDash([]);
        c.globalAlpha = 1;
        const slide = s.slideAt < 0 ? 0 : (1 - K.outBack((io.clock - s.slideAt) / 0.3)) * -B.rowH;
        for (const b of s.bricks) {
          const q = C.brickRect(b);
          const i = b.max === 1 ? tone(s, b) : b.max === 2 ? 7 : 8;
          const img = io.art.get('bricks', 360 + ((i % 3) - 1) * 240 - 101, 157.5 - (1 - Math.floor(i / 3)) * 105 - 33.5, 202, 67, (q.w + 0.004) * k * d, (q.h + 0.004) * k * d);
          const x = X(q.x - 0.002);
          const y = Y(q.y - 0.002 + slide);
          if (img) blit(c, img, x, y, d);
          else {
            c.fillStyle = CHIPS[i % 7];
            c.fillRect(x, y, q.w * k, q.h * k);
          }
          if (b.hp < b.max) cracks(c, x, y, q.w * k, q.h * k, b.max - b.hp, b.c);
        }
        // ball and trail
        const R = B.ballR * 1.25 * k;
        if (!reduced())
          s.trail.forEach((t, i) => {
            c.globalAlpha = 0.05 + 0.035 * i;
            c.fillStyle = '#ffe28a';
            c.beginPath();
            c.arc(X(t[0]), Y(t[1]), R * (0.4 + 0.06 * i), 0, TAU);
            c.fill();
          });
        c.globalAlpha = 1;
        if (!(s.dead && s.why === 'balls')) {
          const img = io.art.get('ball', 12, 12, 127, 127, R * 2 * d, R * 2 * d);
          if (img) c.drawImage(img, X(s.ball.x) - R, Y(s.ball.y) - R, R * 2, R * 2);
        }
        // the paddle dips when the ball lands
        const dip = s.bounceAt < 0 ? 0 : Math.max(0, 1 - (io.clock - s.bounceAt) / 0.12) * k * 0.009;
        const ph = B.padH * 1.75 * k;
        const pw = s.padW * k + ph * 0.3;
        const cap = Math.min(pw / 2, ph * 1.66);
        const px = X(s.padX) - pw / 2;
        const py = Y(B.padY) - ph * 0.16 + dip;
        const l = io.art.get('paddle', 13, 5, 101, 61, cap * d, ph * d);
        const r = io.art.get('paddle', 311, 5, 101, 61, cap * d, ph * d);
        const m = io.art.get('paddle', 130, 5, 165, 61, 40 * d, ph * d);
        if (l && r && m) {
          c.drawImage(m, px + cap - 1, py, pw - cap * 2 + 2, ph);
          c.drawImage(l, px, py, cap, ph);
          c.drawImage(r, px + pw - cap, py, cap, ph);
        }
        if (s.ball.stuck && !s.dead) {
          // which way it will go
          const y = Y(s.ball.y) - R * 2.4 - (io.clock ? Math.sin(io.clock * 6) * k * 0.006 : 0);
          c.fillStyle = '#ffd23f';
          c.beginPath();
          c.moveTo(X(s.ball.x) - R * 0.9, y);
          c.lineTo(X(s.ball.x), y - R * 1.15);
          c.lineTo(X(s.ball.x) + R * 0.9, y);
          c.closePath();
          c.fill();
        }
        c.restore();
        // beside the field: score on the left, balls on the right
        const size = Math.max(24, Math.min(46, k * 0.105));
        const gap = (v.ox - 9) / 2;
        if (gap > 34) {
          tally(c, tr('lg.score', null, 'Score'), s.score, gap, Y(0) + size * 0.5, size);
          for (let i = 0; i < B.lives; i++) K.heart(c, W - gap + (i - (B.lives - 1) / 2) * size * 0.82, Y(0) + size * 0.62, size * 0.72, i < s.lives);
        }
      },
      why: (s) => (s.why === 'bricks' ? tr('lg.bricksDown', null, 'The bricks reached you') : tr('lg.noBalls', null, 'Out of balls')),
      demo() {
        const r = seeded(7);
        let s = Object.assign(C.breakerNew(r), { base: 3, trail: [], run: 0, slideAt: -1, bounceAt: -1 });
        s = simulate(s, 46, (st, dt) => {
          C.breakerStep(st, dt, { x: st.ball.x + 0.03, launch: true }, r);
          for (const e of st.events) if (e.type === 'row') st.base++;
          return st;
        });
        s.lives = 2;
        s.ball = { x: 0.98, y: 0.62, vx: 0.4, vy: -0.6, stuck: false };
        s.trail = Array.from({ length: 9 }, (_, i) => [0.98 - (9 - i) * 0.012, 0.62 + (9 - i) * 0.016]);
        s.padX = 0.86;
        s.dead = false;
        return s;
      },
    });
  }
  function cracks(c, x, y, w, h, level, seed) {
    c.save();
    c.beginPath();
    c.rect(x + 1, y + 1, w - 2, h - 2);
    c.clip();
    c.strokeStyle = 'rgba(31,42,74,0.75)';
    c.lineWidth = Math.max(1.2, h * 0.07);
    c.lineJoin = 'round';
    const jag = [0, 0.34, -0.2, 0.28, -0.12, 0.3];
    for (let n = 0; n < level + 1; n++) {
      const at = [0.32, 0.7, 0.5][n % 3] + ((seed * 37) % 10) / 90;
      c.beginPath();
      for (let i = 0; i <= 5; i++) c.lineTo(x + w * at + jag[(i + seed + n) % 6] * h * 0.75, y + (h * i) / 5);
      c.moveTo(x + w * at, y + h * 0.5);
      c.lineTo(x + w * at + h * (n % 2 ? -0.55 : 0.6), y + h * 0.28);
      c.stroke();
    }
    c.restore();
  }

  // ---------- Blockfall ----------
  const PIECES = 'IOTSZJL';
  const PIECE_COLS = { I: '#38c6ec', O: '#ffc62e', T: '#a765ea', S: '#5bcb4c', Z: '#f34c45', J: '#3f74f2', L: '#ff9131' };
  function blockfall(h) {
    const F = C.BF;
    const cell = (io, key, k) => io.art.get('blocks', PIECES.indexOf(key) * 160 + 16, 16, 128, 128, k * io.d, k * io.d);
    function put(c, io, key, x, y, k) {
      const img = cell(io, key, k);
      if (img) blit(c, img, x, y, io.d);
      else {
        c.fillStyle = PIECE_COLS[key];
        c.fillRect(x + 1, y + 1, k - 2, k - 2);
      }
    }
    function mini(c, io, key, cx, cy, k) {
      if (!key) return;
      const cells = C.PIECES[key].cells;
      const xs = cells.map((p) => p[0]);
      const ys = cells.map((p) => p[1]);
      const w = Math.max(...xs) - Math.min(...xs) + 1;
      const hh = Math.max(...ys) - Math.min(...ys) + 1;
      for (const [x, y] of cells) put(c, io, key, cx - (w * k) / 2 + (x - Math.min(...xs)) * k, cy - (hh * k) / 2 + (y - Math.min(...ys)) * k, k);
    }
    const lvl = (s) => tr('lg.level', { n: s.level }, 'Level {n}');
    const lines = (s) => tr('lg.lines', { n: s.lines }, 'Lines {n}');
    /** What just landed: a flash, dust, rows breaking up. */
    function landed(s, io, level) {
      if (!s.locked) return;
      const { locked } = s;
      s.locked = null;
      s.flash = { cells: locked, at: io.clock };
      const rows = s.wiped || [];
      s.wiped = null;
      if (!rows.length) {
        if (!s.slam) io.play.lock();
        return;
      }
      s.wipe = { ys: rows.map((r) => r.y), at: io.clock };
      for (const { y, row } of rows)
        row.forEach((key, x) => {
          const [px, py] = io.at(x + 0.5, y + 0.5);
          io.fx.chips(px, py, [PIECE_COLS[key], '#ffffff'], 3, io.k * 8, io.k * 0.34);
        });
      const mid = rows.reduce((a, r) => a + r.y, 0) / rows.length;
      const [wx, wy] = io.at(F.w / 2, mid + 0.5);
      io.fx.word(wx, wy, '+' + C.LINE_POINTS[rows.length] * level, io.k * (1.2 + rows.length * 0.35), '#ffd23f');
      if (s.level > level) io.fx.word(wx, wy - io.k * 2.6, lvl(s), io.k * 1.5, '#fff');
      io.play.lines(rows.length);
      io.shake.add(2 + rows.length * 1.6);
    }
    return arcade(h, 'blockfall', {
      title: tr('lg.blockfall', null, 'Blockfall'),
      hint: tr('lg.blockfallHint', null, '←/→ move, ↑ or X turns, Z turns back, ↓ drops faster, Space drops, C holds. Clear lines; it speeds up.'),
      keys: ['x', 'z', 'c', 'shift'],
      make: () => Object.assign(C.bfNew(), { flash: null, wipe: null, drop: null, vis: null }),
      view(W, H, s, d) {
        const k = Math.max(8, Math.floor(Math.min((H - 32) / F.h, (W - 40) / 22) * d) / d);
        return { k, ox: Math.round((W / 2 - (F.w * k) / 2) * d) / d, oy: Math.round(((H - F.h * k) / 2) * d) / d };
      },
      key(name, s, repeat, io) {
        // holding a key is timed in step(): the keyboard's own repeat starts far too late
        if (repeat) return;
        const level = s.level;
        if (name === 'left' || name === 'right') {
          C.bfMove(s, name === 'left' ? -1 : 1);
          s.hold2 = { name, t: -0.135 };
        } else if (name === 'down') {
          C.bfSoft(s);
          s.soft = -0.05;
        }
        else if (name === 'up' || name === 'x' || name === 'z') {
          if (C.bfRotate(s, name === 'z' ? -1 : 1)) io.play.turn();
        } else if (name === 'c' || name === 'shift') C.bfHold(s);
        else if (name === 'action') {
          const from = s.cur;
          const y0 = from.y;
          s.slam = true;
          C.bfHard(s);
          if (s.locked) {
            const y1 = Math.max(...s.locked.map((q) => q.y));
            s.drop = { cells: s.locked.slice(), rows: Math.max(0, y1 - y0 - Math.max(...from.cells.map((q) => q[1]))), at: io.clock };
            const cols = [...new Set(s.locked.map((q) => q.x))];
            for (const x of cols) {
              const [px, py] = io.at(x + 0.5, Math.max(...s.locked.filter((q) => q.x === x).map((q) => q.y)) + 1);
              io.fx.puff(px, py, 3, io.k * 0.3, '#dfe9ff');
            }
          }
          io.play.slam();
          io.shake.add(2.4);
          landed(s, io, level);
          s.slam = false;
          s.cleared = 0;
        }
        if (s.locked) landed(s, io, level);
      },
      step(s, dt, io) {
        const level = s.level;
        // sideways: after a short wait, a square every 30 ms; letting go of one key while the other is down turns round
        const side = s.hold2 && io.held.has(s.hold2.name) ? s.hold2 : (s.hold2 = io.held.has('left') !== io.held.has('right') && s.hold2 ? { name: io.held.has('left') ? 'left' : 'right', t: -0.05 } : null);
        if (side) for (side.t += dt; side.t >= 0.03; side.t -= 0.03) C.bfMove(s, side.name === 'left' ? -1 : 1);
        if (io.held.has('down')) for (s.soft = (s.soft || 0) + dt; s.soft >= 0.028; s.soft -= 0.028) C.bfSoft(s);
        C.bfTick(s, dt);
        landed(s, io, level);
        // the piece glides from cell to cell, quickly
        if (s.cur) {
          if (!s.vis || s.vis.cur !== s.cur) s.vis = { cur: s.cur, x: s.cur.x, y: s.cur.y };
          const g = Math.min(1, dt * 48);
          s.vis.x += (s.cur.x - s.vis.x) * g;
          s.vis.y += (s.cur.y - s.vis.y) * g;
        }
        return s;
      },
      draw(c, s, v, W, H, io) {
        const { k } = v;
        const d = io.d;
        const X = (x) => v.ox + x * k;
        const Y = (y) => v.oy + y * k;
        const side = k * 4.8;
        const mk = Math.floor(k * 0.82 * d) / d;
        const gap = k * 0.9 + 9;
        const lx = X(0) - gap - side;
        const rx = X(F.w) + gap;
        const holdH = k * 3.3;
        const nextH = k * 9.2;
        const top = Y(0) + k * 1.5;
        scene(c, io, W, H, 'drop_dusk', '#8a86c8', (x) => {
          board(x, X(0) * d, Y(0) * d, F.w * k * d, F.h * k * d, d);
          x.fillStyle = 'rgba(255,255,255,0.035)';
          for (let i = 0; i < F.w; i++) for (let j = i % 2; j < F.h; j += 2) x.fillRect(X(i) * d, Y(j) * d, k * d, k * d);
          board(x, lx * d, top * d, side * d, holdH * d, d);
          board(x, rx * d, top * d, side * d, nextH * d, d);
        });
        K.label(c, tr('lg.hold', null, 'Hold'), lx + side / 2, top - k * 1.05, Math.max(15, k * 0.95), { align: 'center' });
        K.label(c, tr('lg.next', null, 'Next'), rx + side / 2, top - k * 1.05, Math.max(15, k * 0.95), { align: 'center' });
        c.globalAlpha = s.held ? 0.45 : 1;
        mini(c, io, s.hold, lx + side / 2, top + holdH / 2, mk);
        c.globalAlpha = 1;
        s.queue.slice(0, F.preview).forEach((key, i) => mini(c, io, key, rx + side / 2, top + nextH * ((i + 0.5) / F.preview), mk));
        const size = Math.max(20, Math.min(38, k * 1.7));
        tally(c, tr('lg.score', null, 'Score'), s.score, lx + side / 2, top + holdH + k * 2.6, size);
        K.label(c, lvl(s), lx + side / 2, top + holdH + k * 2.6 + size * 1.95, size * 0.56, { align: 'center' });
        K.label(c, lines(s), lx + side / 2, top + holdH + k * 2.6 + size * 2.7, size * 0.56, { align: 'center' });

        c.save();
        c.beginPath();
        c.rect(X(0), Y(0), F.w * k, F.h * k);
        c.clip();
        // rows above a cleared line wait a moment, then drop
        let drop = null;
        if (s.wipe) {
          const t = io.clock - s.wipe.at;
          if (t > 0.3) s.wipe = null;
          else {
            const n = s.wipe.ys.length;
            const kept = Array.from({ length: F.h }, (_, y) => y).filter((y) => !s.wipe.ys.includes(y));
            const p = t < 0.12 ? 0 : K.outCubic((t - 0.12) / 0.18);
            drop = (y) => (y < n ? 0 : (kept[y - n] - y) * (1 - p));
            c.fillStyle = `rgba(255,255,255,${0.9 * Math.max(0, 1 - t / 0.2)})`;
            for (const y of s.wipe.ys) c.fillRect(X(0), Y(y), F.w * k, k);
          }
        }
        s.grid.forEach((row, y) => row.forEach((key, x) => key && put(c, io, key, X(x), Y(y + (drop ? drop(y) : 0)), k)));
        // where a dropped piece came from
        if (s.drop) {
          const a = 1 - (io.clock - s.drop.at) / 0.18;
          if (a <= 0) s.drop = null;
          else {
            const tops = {};
            for (const q of s.drop.cells) tops[q.x] = Math.min(tops[q.x] == null ? 99 : tops[q.x], q.y);
            for (const x of Object.keys(tops)) {
              const g = c.createLinearGradient(0, Y(tops[x] - s.drop.rows), 0, Y(tops[x]));
              g.addColorStop(0, 'rgba(255,255,255,0)');
              g.addColorStop(1, `rgba(255,255,255,${0.4 * a})`);
              c.fillStyle = g;
              c.fillRect(X(Number(x)) + 1, Y(tops[x] - s.drop.rows), k - 2, s.drop.rows * k);
            }
          }
        }
        if (s.flash && !s.wipe) {
          const a = 1 - (io.clock - s.flash.at) / 0.16;
          if (a <= 0) s.flash = null;
          else {
            c.fillStyle = `rgba(255,255,255,${0.55 * a})`;
            for (const q of s.flash.cells) c.fillRect(X(q.x) + 1, Y(q.y) + 1, k - 2, k - 2);
          }
        }
        if (s.cur && !s.dead) {
          const gy = C.bfGhostY(s);
          c.strokeStyle = PIECE_COLS[s.cur.k];
          c.fillStyle = 'rgba(255,255,255,0.08)';
          c.lineWidth = Math.max(1.5, k * 0.09);
          for (const [cx, cy] of s.cur.cells) {
            if (gy + cy < 0) continue;
            const o = c.lineWidth / 2 + 1;
            c.beginPath();
            if (c.roundRect) c.roundRect(X(s.cur.x + cx) + o, Y(gy + cy) + o, k - o * 2, k - o * 2, k * 0.16);
            else c.rect(X(s.cur.x + cx) + o, Y(gy + cy) + o, k - o * 2, k - o * 2);
            c.fill();
            c.globalAlpha = 0.65;
            c.stroke();
            c.globalAlpha = 1;
          }
          const p = s.vis && s.vis.cur === s.cur ? s.vis : s.cur;
          for (const [cx, cy] of s.cur.cells) put(c, io, s.cur.k, X(p.x + cx), Y(p.y + cy), k);
        }
        // the end: the well fills with shade from the bottom up
        if (io.over) {
          c.fillStyle = 'rgba(20,28,58,0.62)';
          const n = Math.ceil(F.h * Math.min(1, io.over * 1.25));
          c.fillRect(X(0), Y(F.h - n), F.w * k, n * k);
        }
        c.restore();
      },
      why: () => tr('lg.toppedOut', null, 'Topped out'),
      extra: (s) => lines(s) + ', ' + lvl(s),
      demo() {
        const r = seeded(3);
        const s = Object.assign(C.bfNew(r), { flash: null, wipe: null, drop: null, vis: null });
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

  const MAKERS = { snake, breaker, blockfall };
  /** Makes game `id` with the app's h(): { root, stop(why), paint(), running() }, or null. */
  function make(id, h) {
    return MAKERS[id] ? MAKERS[id](h) : null;
  }
  /** Another file's game joins the list (aimgames.js). */
  function add(id, maker) {
    MAKERS[id] = maker;
  }
  window.ScoutMiniGames = { make, add, loadBests, reduced, kit: { arcade, blit, board, scene, tally, star, simulate, seeded, tr } };
})();
