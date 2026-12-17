(function () {
  'use strict';
  // The single-player games on Live match (rules in minigames-core.js): Snake, Anagram rush,
  // Paper toss, Merge, Flap, Stack and Echo. Original art in the app's neon theme.
  //
  // Light: a game's animation frame runs only while that game is being played. Keys are
  // listened to on the game itself (it takes focus when it starts), so nothing here reacts
  // to typing elsewhere. Best scores are kept in this window's localStorage.
  // Safety: no full-screen flashes; with prefers-reduced-motion nothing shakes.

  const C = window.ScoutMiniCore;
  if (!C) return;
  const BEST_KEY = 'scoutboard.liveGames.best';
  const PINK = '#ff4d9d';
  const VIOLET = '#9b7bff';
  const CYAN = '#2fd9ff';
  const GOLD = '#ffd166';
  const INK = '#140820';
  const STAGE_TOP = '#2a0f3d';
  const STAGE_BOT = '#0d0716';
  const font = (w, s) => `${w} ${s}px Inter, system-ui, sans-serif`;
  const tr = (k, v, fb) => (window.ScoutI18n ? window.ScoutI18n.t(k, v, fb) : fb);
  const reduced = () => {
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  };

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

  // ---------- the frame every game shares: score line, stage and a start/results layer ----------
  function shell(h, id, opts) {
    const score = h('strong', { class: 'mg-score', text: '0' });
    const best = h('span', { class: 'mg-best muted' });
    const stage = h('div', { class: 'mg-stage mg-stage-' + id, tabindex: '0', 'aria-label': opts.title });
    const layer = h('div', { class: 'mg-layer' });
    const root = h('div', { class: 'mg-game', 'data-game': id }, h('div', { class: 'mg-bar' }, h('span', { class: 'mg-bar-label muted', text: opts.scoreLabel || tr('lg.score', null, 'Score') }), score, best), h('div', { class: 'mg-wrap' }, stage, layer));
    const showBest = () => {
      const b = loadBests()[id];
      best.textContent = b ? tr('lg.best', { n: b }, `Best ${b}`) : '';
    };
    showBest();
    const setScore = (n) => (score.textContent = String(n));
    /** The start or results layer. result: null for the start screen, else { score, newBest, why }. */
    function card(result, onGo) {
      layer.replaceChildren();
      layer.hidden = false;
      const go = h('button', { class: 'btn mg-go', type: 'button', text: (result ? tr('lg.again', null, 'Again') : tr('lg.play', null, 'Play')) + ' · Space', onclick: onGo });
      if (result) {
        layer.append(
          h('span', { class: 'mg-kicker', text: result.why || tr('lg.over', null, 'Game over') }),
          h('strong', { class: 'mg-big', text: String(result.score) }),
          result.newBest ? h('span', { class: 'mg-new', text: tr('lg.newBest', null, 'New best!') }) : null,
          go
        );
      } else {
        layer.append(h('strong', { class: 'mg-title', text: opts.title }), h('span', { class: 'mg-hint', text: opts.hint }), go);
      }
      // Space starts from the card too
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
    return { root, stage, layer, setScore, showBest, card, hide };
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
    c.strokeStyle = 'rgba(155,123,255,0.09)';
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
  function glowRect(c, x, y, w, h, col, r) {
    c.save();
    c.shadowColor = col;
    c.shadowBlur = 12;
    c.fillStyle = col;
    c.beginPath();
    if (c.roundRect) c.roundRect(x, y, w, h, r || 4);
    else c.rect(x, y, w, h);
    c.fill();
    c.restore();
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
  const KEYDIR = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', w: 'up', s: 'down', a: 'left', d: 'right', W: 'up', S: 'down', A: 'left', D: 'right' };

  // ---------- Snake ----------
  function snake(h) {
    const ui = shell(h, 'snake', { title: tr('lg.snake', null, 'Snake'), hint: tr('lg.snakeHint', null, 'Arrow keys or WASD. Eat, grow, don’t crash. It speeds up as you grow.') });
    const cv = canvasIn(h, ui.stage);
    let s = null;
    let queue = [];
    let acc = 0;
    let playing = false;
    const loop = looper((dt) => {
      acc += dt * 1000;
      const tick = C.snakeTickMs(s.score);
      while (acc >= tick && playing) {
        acc -= tick;
        s = C.snakeStep(s, queue.shift());
        ui.setScore(s.score);
        if (s.dead) end();
      }
      draw();
      return playing;
    });
    function size() {
      const W = cv.canvas.clientWidth || 600;
      const H = cv.canvas.clientHeight || 340;
      const cell = Math.max(14, Math.floor(Math.min(W / 28, H / 16)));
      return { cols: Math.floor(W / cell), rows: Math.floor(H / cell), cell };
    }
    function start() {
      const z = size();
      s = C.snakeNew(z.cols, z.rows);
      queue = [];
      acc = 0;
      playing = true;
      ui.setScore(0);
      ui.hide();
      ui.stage.focus({ preventScroll: true });
      loop.start();
    }
    function end() {
      playing = false;
      const nb = saveScore('snake', s.score);
      ui.showBest();
      ui.card({ score: s.score, newBest: nb, why: tr('lg.crashed', null, 'Crashed') }, start);
    }
    function draw() {
      const c = cv.ctx();
      const W = cv.W();
      const H = cv.H();
      backdrop(c, W, H);
      if (!s) return;
      const cell = Math.min(W / s.w, H / s.h);
      const ox = (W - cell * s.w) / 2;
      const oy = (H - cell * s.h) / 2;
      // the board's own grid, on the cells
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
      if (s.food) {
        const [fx, fy] = s.food;
        c.save();
        c.shadowColor = GOLD;
        c.shadowBlur = 14;
        c.fillStyle = GOLD;
        c.beginPath();
        c.arc(ox + (fx + 0.5) * cell, oy + (fy + 0.5) * cell, cell * 0.32, 0, Math.PI * 2);
        c.fill();
        c.restore();
      }
      s.body.forEach(([x, y], i) => {
        const k = i / Math.max(1, s.body.length - 1);
        const col = i === 0 ? '#ffffff' : k < 0.5 ? PINK : VIOLET;
        glowRect(c, ox + x * cell + 1.5, oy + y * cell + 1.5, cell - 3, cell - 3, col, cell * 0.28);
      });
    }
    ui.stage.addEventListener('keydown', (e) => {
      const d = KEYDIR[e.key];
      if (d && playing) {
        e.preventDefault();
        const lastDir = queue.length ? queue[queue.length - 1] : s.dir;
        if (C.snakeCanTurn(lastDir, d) && d !== lastDir && queue.length < 3) queue.push(d);
      } else if (e.key === ' ' && !playing) {
        e.preventDefault();
        start();
      }
    });
    ui.card(null, start);
    requestAnimationFrame(draw);
    return {
      root: ui.root,
      stop() {
        playing = false;
        loop.stop();
      },
      paint: draw,
      running: () => playing,
      _demo() {
        // screenshots: a snake that has eaten a few
        start();
        loop.stop();
        const [hx, hy] = s.body[0];
        s = { ...s, body: [[hx, hy], [hx - 1, hy], [hx - 2, hy], [hx - 3, hy], [hx - 3, hy + 1], [hx - 3, hy + 2], [hx - 4, hy + 2], [hx - 5, hy + 2], [hx - 6, hy + 2]], score: 6, food: [hx + 4, hy - 2] };
        ui.setScore(6);
        draw();
      },
    };
  }

  // ---------- Anagram rush ----------
  function anagram(h) {
    const ui = shell(h, 'anagram', { title: tr('lg.anagram', null, 'Anagram rush'), hint: tr('lg.anagramHint', null, 'Unscramble the word and press Enter. Every word adds time. Tab skips (costs 3 s).') });
    const tiles = h('div', { class: 'ana-tiles', 'aria-live': 'polite' });
    const input = h('input', { class: 'ana-input', type: 'text', autocomplete: 'off', spellcheck: 'false', maxlength: '10', 'aria-label': tr('lg.anagramType', null, 'Type the word') });
    const timeBar = h('div', { class: 'ana-time' }, h('span', { class: 'ana-time-fill' }));
    const flash = h('span', { class: 'ana-flash' });
    ui.stage.append(h('div', { class: 'ana-box' }, timeBar, tiles, input, flash));
    let word = '';
    let left = 0;
    let score = 0;
    let solved = 0;
    let recent = [];
    let playing = false;
    const fill = timeBar.firstChild;
    const loop = looper((dt) => {
      left -= dt * 1000;
      fill.style.setProperty('--left', String(Math.max(0, Math.min(1, left / C.ANAGRAM_START_MS))));
      timeBar.classList.toggle('low', left < 8000);
      if (left <= 0) {
        end();
        return false;
      }
      return playing;
    });
    function show() {
      tiles.replaceChildren(...C.scramble(word).split('').map((ch, i) => h('span', { class: 'ana-tile', text: ch, vars: { '--i': String(i) } })));
    }
    function next() {
      word = C.anagramNext(solved, recent);
      recent = recent.concat(word).slice(-8);
      show();
      input.value = '';
    }
    function start() {
      score = 0;
      solved = 0;
      recent = [];
      left = C.ANAGRAM_START_MS;
      playing = true;
      ui.setScore(0);
      ui.hide();
      flash.textContent = '';
      next();
      input.disabled = false;
      input.focus({ preventScroll: true });
      loop.start();
    }
    function end() {
      playing = false;
      input.disabled = true;
      const nb = saveScore('anagram', score);
      ui.showBest();
      ui.card({ score, newBest: nb, why: tr('lg.timeUp', null, 'Time’s up') + ' · ' + word }, start);
    }
    input.addEventListener('keydown', (e) => {
      if (!playing) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        if (C.anagramOk(input.value, word)) {
          const r = C.anagramReward(word);
          score += r.points;
          solved += 1;
          left = Math.min(C.ANAGRAM_START_MS * 1.5, left + r.addMs);
          ui.setScore(score);
          flash.textContent = `+${r.points}`;
          flash.className = 'ana-flash ok';
          next();
        } else {
          flash.textContent = tr('lg.nope', null, 'Not quite');
          flash.className = 'ana-flash bad';
          input.select();
        }
      } else if (e.key === 'Tab') {
        e.preventDefault();
        left -= 3000;
        flash.textContent = word;
        flash.className = 'ana-flash';
        next();
      }
    });
    ui.card(null, start);
    input.disabled = true;
    return {
      root: ui.root,
      stop() {
        playing = false;
        loop.stop();
      },
      paint() {},
      running: () => playing,
      _demo() {
        start();
        loop.stop();
        score = 140;
        solved = 4;
        ui.setScore(score);
        left = C.ANAGRAM_START_MS * 0.62;
        fill.style.setProperty('--left', '0.62');
        word = 'CLUTCH';
        tiles.replaceChildren(...'TCHLUC'.split('').map((ch, i) => h('span', { class: 'ana-tile', text: ch, vars: { '--i': String(i) } })));
        input.value = 'CLU';
        flash.textContent = '+60';
        flash.className = 'ana-flash ok';
      },
    };
  }

  // ---------- Paper toss ----------
  function toss(h) {
    const ui = shell(h, 'toss', { title: tr('lg.toss', null, 'Paper toss'), hint: tr('lg.tossHint', null, 'Flick the paper ball up toward the bin: drag and let go. Mind the wind. One miss ends the streak.'), scoreLabel: tr('lg.streak', null, 'Streak') });
    const cv = canvasIn(h, ui.stage);
    let n = 0;
    let wind = 0;
    let throwing = null; // { aimX, power, at, land }
    let drag = null;
    let playing = false;
    let note = '';
    const loop = looper(() => {
      if (!throwing) return false;
      const u = (performance.now() - throwing.at) / 850;
      if (u >= 1) {
        const land = throwing.land;
        throwing = null;
        if (land.made) {
          n += 1;
          ui.setScore(n);
          note = tr('lg.in', null, 'In!');
          wind = C.tossWind(n);
        } else {
          note = land.short ? tr('lg.short', null, 'Short') : land.long ? tr('lg.long', null, 'Too far') : tr('lg.wide', null, 'Wide');
          draw();
          end();
          return false;
        }
        draw();
        return false;
      }
      draw(u);
      return true;
    });
    function start() {
      n = 0;
      wind = 0;
      note = '';
      throwing = null;
      playing = true;
      ui.setScore(0);
      ui.hide();
      ui.stage.focus({ preventScroll: true });
      draw();
    }
    function end() {
      playing = false;
      const nb = saveScore('toss', n);
      ui.showBest();
      ui.card({ score: n, newBest: nb, why: note }, start);
    }
    // the room in perspective: z 0 is at your hands, z 1 at the bin
    function at(x, z, y) {
      const W = cv.W();
      const H = cv.H();
      const k = 1 - z * 0.62; // farther is smaller
      const horizon = H * 0.3;
      const floorY = H - 18 - (H - 18 - horizon) * (1 - k) / 0.62 * 0.95;
      return { x: W / 2 + (x - 0.5) * W * 0.9 * k, y: floorY - (y || 0) * H * 0.9 * k, k };
    }
    function draw(u) {
      const c = cv.ctx();
      const W = cv.W();
      const H = cv.H();
      backdrop(c, W, H);
      // floor lines
      c.strokeStyle = 'rgba(47,217,255,0.18)';
      for (let i = 0; i <= 6; i++) {
        const a = at(i / 6, 0);
        const b = at(i / 6, 1.25);
        c.beginPath();
        c.moveTo(a.x, a.y);
        c.lineTo(b.x, b.y);
        c.stroke();
      }
      // the bin
      const B = at(C.TOSS.binX, 1);
      const bw = W * 0.9 * B.k * C.TOSS.binHalf * 2.2;
      const bh = bw * 1.1;
      c.fillStyle = 'rgba(155,123,255,0.35)';
      c.strokeStyle = VIOLET;
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(B.x - bw / 2, B.y - bh);
      c.lineTo(B.x + bw / 2, B.y - bh);
      c.lineTo(B.x + bw * 0.38, B.y);
      c.lineTo(B.x - bw * 0.38, B.y);
      c.closePath();
      c.fill();
      c.stroke();
      c.strokeStyle = PINK;
      c.beginPath();
      c.ellipse(B.x, B.y - bh, bw / 2, bw * 0.12, 0, 0, Math.PI * 2);
      c.stroke();
      // wind
      c.textAlign = 'center';
      c.font = font(800, 13);
      c.fillStyle = CYAN;
      const wtxt = wind ? `${tr('lg.wind', null, 'Wind')} ${wind > 0 ? '→' : '←'} ${Math.abs(wind).toFixed(2)}` : tr('lg.noWind', null, 'No wind');
      c.fillText(wtxt, W / 2, 24);
      if (note && !throwing) {
        c.font = font(900, 16);
        c.fillStyle = note === tr('lg.in', null, 'In!') ? GOLD : '#ff8fa3';
        c.fillText(note, W / 2, 46);
      }
      // the ball (crumpled paper: a lumpy white ball)
      let P;
      if (throwing && u != null) {
        const p = C.tossPath(throwing.aimX, throwing.power, wind, u);
        P = at(p.x, p.z, p.y);
      } else P = at(0.5, 0);
      const r = Math.max(5, 15 * P.k);
      c.save();
      c.translate(P.x, P.y - r);
      c.rotate(throwing && u != null ? u * 9 : 0);
      c.fillStyle = '#f4eefc';
      c.strokeStyle = '#b9a7cc';
      c.lineWidth = 1.5;
      c.beginPath();
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2;
        const rr = r * (0.86 + ((i * 7) % 5) / 25);
        if (i === 0) c.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
        else c.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      c.closePath();
      c.fill();
      c.stroke();
      c.beginPath();
      c.moveTo(-r * 0.4, -r * 0.1);
      c.lineTo(r * 0.2, r * 0.3);
      c.moveTo(-r * 0.1, -r * 0.5);
      c.lineTo(r * 0.3, -r * 0.1);
      c.stroke();
      c.restore();
      // the drag, while aiming
      if (drag && drag.x2 != null) {
        c.strokeStyle = 'rgba(255,209,102,0.7)';
        c.setLineDash([5, 5]);
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(drag.x1, drag.y1);
        c.lineTo(drag.x2, drag.y2);
        c.stroke();
        c.setLineDash([]);
      }
    }
    const pos = (e) => {
      const r = cv.canvas.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    cv.canvas.addEventListener('pointerdown', (e) => {
      if (!playing || throwing) return;
      const [x, y] = pos(e);
      drag = { x1: x, y1: y, t: performance.now() };
      try {
        cv.canvas.setPointerCapture(e.pointerId);
      } catch {
        /* fine without */
      }
    });
    cv.canvas.addEventListener('pointermove', (e) => {
      if (!drag) return;
      [drag.x2, drag.y2] = pos(e);
      draw();
    });
    cv.canvas.addEventListener('pointerup', (e) => {
      if (!drag) return;
      const [x, y] = pos(e);
      const dx = x - drag.x1;
      const dy = drag.y1 - y;
      drag = null;
      if (dy < 12) return draw(); // not a throw
      const power = dy / (cv.H() * 0.5);
      const aimX = dx / (cv.W() * 0.35);
      throwing = { aimX, power, at: performance.now(), land: C.tossLand(aimX, power, wind) };
      note = '';
      loop.start();
    });
    ui.stage.addEventListener('keydown', (e) => {
      if (e.key === ' ' && !playing) {
        e.preventDefault();
        start();
      }
    });
    ui.card(null, start);
    requestAnimationFrame(() => draw());
    return {
      root: ui.root,
      stop() {
        playing = false;
        throwing = null;
        loop.stop();
      },
      paint: () => draw(),
      running: () => playing,
      _demo() {
        start();
        n = 3;
        wind = -0.32;
        ui.setScore(3);
        throwing = { aimX: 0.12, power: 1, at: 0, land: C.tossLand(0.12, 1, wind) };
        draw(0.55);
        throwing = null;
      },
    };
  }

  // ---------- Merge (2048-style) ----------
  function merge(h) {
    const ui = shell(h, 'merge', { title: tr('lg.merge', null, 'Merge'), hint: tr('lg.mergeHint', null, 'Arrow keys or WASD slide every tile. Equal tiles merge. Reach 2048.') });
    const grid = h('div', { class: 'merge-grid' });
    ui.stage.append(grid);
    let b = C.emptyBoard();
    let score = 0;
    let playing = false;
    function draw() {
      grid.replaceChildren(
        ...b.flat().map((v) => h('span', { class: 'merge-cell' + (v ? ' v' + Math.min(v, 4096) : ''), text: v ? String(v) : '' }))
      );
    }
    function start() {
      b = C.mergeNew();
      score = 0;
      playing = true;
      ui.setScore(0);
      ui.hide();
      draw();
      ui.stage.focus({ preventScroll: true });
    }
    function end() {
      playing = false;
      const nb = saveScore('merge', score);
      ui.showBest();
      ui.card({ score, newBest: nb, why: tr('lg.noMoves', null, 'No moves left') }, start);
    }
    ui.stage.addEventListener('keydown', (e) => {
      const d = KEYDIR[e.key];
      if (d && playing) {
        e.preventDefault();
        const r = C.slide(b, d);
        if (!r.moved) return;
        b = C.addTile(r.board);
        score += r.gained;
        ui.setScore(score);
        draw();
        if (!C.canMove(b)) end();
      } else if (e.key === ' ' && !playing) {
        e.preventDefault();
        start();
      }
    });
    draw();
    ui.card(null, start);
    return {
      root: ui.root,
      stop() {
        playing = false;
      },
      paint() {},
      running: () => playing,
      _demo() {
        start();
        b = [[2, 4, 8, 16], [0, 2, 32, 64], [0, 0, 4, 128], [0, 0, 2, 256]];
        score = 1184;
        ui.setScore(score);
        draw();
      },
    };
  }

  // ---------- Flap ----------
  function flap(h) {
    const ui = shell(h, 'flap', { title: tr('lg.flap', null, 'Flap'), hint: tr('lg.flapHint', null, 'Space or click to fly up. Slip through the neon gates.') });
    const cv = canvasIn(h, ui.stage);
    let s = null;
    let kick = false;
    let playing = false;
    const loop = looper((dt) => {
      s = C.flapStep(s, dt, kick);
      kick = false;
      ui.setScore(s.score);
      draw();
      if (s.dead) {
        end();
        return false;
      }
      return playing;
    });
    function start() {
      s = C.flapNew((cv.canvas.clientWidth || 600) / (cv.canvas.clientHeight || 340));
      kick = true;
      playing = true;
      ui.setScore(0);
      ui.hide();
      ui.stage.focus({ preventScroll: true });
      loop.start();
    }
    function end() {
      playing = false;
      const nb = saveScore('flap', s.score);
      ui.showBest();
      ui.card({ score: s.score, newBest: nb, why: tr('lg.crashed', null, 'Crashed') }, start);
    }
    function draw() {
      const c = cv.ctx();
      const W = cv.W();
      const H = cv.H();
      backdrop(c, W, H);
      if (!s) return;
      const u = H; // one unit is the height
      for (const g of s.gates) {
        const x = g.x * u;
        const top = (g.mid - g.gap / 2) * u;
        const bot = (g.mid + g.gap / 2) * u;
        glowRect(c, x - 0.04 * u, -10, 0.08 * u, top + 10, PINK, 6);
        glowRect(c, x - 0.04 * u, bot, 0.08 * u, H - bot + 10, VIOLET, 6);
      }
      // the flyer: a little neon comet with a tail
      const fx = C.FLAP.x * s.aspect * u;
      const fy = s.y * u;
      const r = C.FLAP.r * u;
      const tail = c.createLinearGradient(fx - r * 5, fy, fx, fy);
      tail.addColorStop(0, 'rgba(47,217,255,0)');
      tail.addColorStop(1, 'rgba(47,217,255,0.7)');
      c.fillStyle = tail;
      c.beginPath();
      c.moveTo(fx - r * 5, fy);
      c.lineTo(fx, fy - r * 0.8);
      c.lineTo(fx, fy + r * 0.8);
      c.closePath();
      c.fill();
      c.save();
      c.shadowColor = CYAN;
      c.shadowBlur = 16;
      c.fillStyle = '#ffffff';
      c.beginPath();
      c.arc(fx, fy, r, 0, Math.PI * 2);
      c.fill();
      c.restore();
      c.fillStyle = INK;
      c.beginPath();
      c.arc(fx + r * 0.35, fy - r * 0.2, r * 0.22, 0, Math.PI * 2);
      c.fill();
    }
    const press = (e) => {
      if (e.type === 'keydown' && e.key !== ' ' && e.key !== 'ArrowUp' && e.key !== 'w') return;
      if (e.repeat) return;
      e.preventDefault();
      if (playing) kick = true;
      else if (e.type === 'keydown') start();
    };
    ui.stage.addEventListener('keydown', press);
    ui.stage.addEventListener('pointerdown', press);
    ui.card(null, start);
    requestAnimationFrame(draw);
    return {
      root: ui.root,
      stop() {
        playing = false;
        loop.stop();
      },
      paint: draw,
      running: () => playing,
      _demo() {
        start();
        loop.stop();
        for (let i = 0; i < 260; i++) {
          const g = s.gates.find((x) => x.x > C.FLAP.x * s.aspect - 0.1);
          const target = g ? g.mid + 0.03 : 0.5;
          s = C.flapStep(s, 1 / 60, s.y > target && s.vy > -0.25);
          if (s.dead) break;
        }
        ui.setScore(s.score);
        draw();
      },
    };
  }

  // ---------- Stack ----------
  function stack(h) {
    const ui = shell(h, 'stack', { title: tr('lg.stack', null, 'Stack'), hint: tr('lg.stackHint', null, 'Space or click to drop the sliding block. Whatever hangs over is cut off.') });
    const cv = canvasIn(h, ui.stage);
    let s = null;
    let x = 0;
    let dir = 1;
    let falling = [];
    let playing = false;
    let flashAt = -1e9;
    const loop = looper((dt) => {
      const top = s.blocks[s.blocks.length - 1];
      x += dir * C.stackSpeed(s.score) * dt;
      if (x + top.w > 1.15) dir = -1;
      if (x < -0.15) dir = 1;
      for (const f of falling) {
        f.vy += 2.2 * dt;
        f.y += f.vy * dt;
      }
      falling = falling.filter((f) => f.y < 2);
      draw();
      return playing || falling.length > 0;
    });
    function start() {
      s = C.stackNew();
      x = -0.1;
      dir = 1;
      falling = [];
      playing = true;
      ui.setScore(0);
      ui.hide();
      ui.stage.focus({ preventScroll: true });
      loop.start();
    }
    function drop() {
      const r = C.stackDrop(s, x);
      const level = s.blocks.length;
      s = r.state;
      if (r.cut) falling.push({ x: r.cut.x, w: r.cut.w, level, y: 0, vy: 0 });
      if (r.perfect) flashAt = performance.now();
      ui.setScore(s.score);
      if (s.dead) {
        playing = false;
        const nb = saveScore('stack', s.score);
        ui.showBest();
        ui.card({ score: s.score, newBest: nb, why: tr('lg.missed', null, 'Missed the tower') }, start);
        return;
      }
      x = dir > 0 ? -0.12 : 1.12 - s.blocks[s.blocks.length - 1].w;
    }
    const COLS = [PINK, '#e0559e', '#c15fb0', VIOLET, '#7f8cff', '#5fb3ff', CYAN];
    function draw() {
      const c = cv.ctx();
      const W = cv.W();
      const H = cv.H();
      backdrop(c, W, H);
      if (!s) return;
      const bh = Math.max(14, Math.round(H / 16));
      const pw = Math.min(W * 0.6, 520);
      const ox = (W - pw) / 2;
      const visible = Math.floor((H * 0.62) / bh);
      const shift = Math.max(0, s.blocks.length - visible);
      const yOf = (i) => H - 12 - (i - shift + 1) * bh;
      s.blocks.forEach((b, i) => {
        if (i < shift) return;
        glowRect(c, ox + b.x * pw, yOf(i), b.w * pw, bh - 2, COLS[i % COLS.length], 3);
      });
      for (const f of falling) {
        c.globalAlpha = Math.max(0, 1 - f.y);
        glowRect(c, ox + f.x * pw, yOf(f.level) + f.y * H, f.w * pw, bh - 2, '#ff8fa3', 3);
        c.globalAlpha = 1;
      }
      if (playing) {
        const top = s.blocks[s.blocks.length - 1];
        glowRect(c, ox + x * pw, yOf(s.blocks.length), top.w * pw, bh - 2, '#ffffff', 3);
      }
      if (performance.now() - flashAt < 500) {
        c.font = font(900, 14);
        c.textAlign = 'right';
        c.fillStyle = GOLD;
        c.fillText(tr('lg.perfect', null, 'Perfect!'), W - 12, 22);
      }
    }
    const press = (e) => {
      if (e.type === 'keydown' && e.key !== ' ') return;
      if (e.repeat) return;
      e.preventDefault();
      if (playing) drop();
      else if (e.type === 'keydown') start();
    };
    ui.stage.addEventListener('keydown', press);
    ui.stage.addEventListener('pointerdown', press);
    ui.card(null, start);
    requestAnimationFrame(draw);
    return {
      root: ui.root,
      stop() {
        playing = false;
        falling = [];
        loop.stop();
      },
      paint: draw,
      running: () => playing,
      _demo() {
        start();
        loop.stop();
        for (const px of [0.33, 0.3, 0.27, 0.31, 0.3, 0.33, 0.3]) {
          x = px;
          drop();
        }
        x = 0.55;
        falling.forEach((f) => (f.y = 0.08));
        draw();
      },
    };
  }

  // ---------- Echo ----------
  function echo(h) {
    const ui = shell(h, 'echo', { title: tr('lg.echo', null, 'Echo'), hint: tr('lg.echoHint', null, 'Watch the pads light up, then repeat them. Click or press 1–4. One more each round.'), scoreLabel: tr('lg.rounds', null, 'Rounds') });
    const pads = [0, 1, 2, 3].map((i) => h('button', { class: 'echo-pad p' + i, type: 'button', 'aria-label': String(i + 1), text: String(i + 1) }));
    const status = h('span', { class: 'echo-status muted' });
    ui.stage.append(h('div', { class: 'echo-box' }, h('div', { class: 'echo-pads' }, pads), status));
    let seq = [];
    let presses = [];
    let showing = false;
    let playing = false;
    let timers = [];
    const clear = () => {
      timers.forEach(clearTimeout);
      timers = [];
    };
    const later = (fn, ms) => timers.push(setTimeout(fn, ms));
    function lit(i, ms) {
      pads[i].classList.add('lit');
      later(() => pads[i].classList.remove('lit'), ms);
    }
    function play() {
      showing = true;
      presses = [];
      status.textContent = tr('lg.watch', null, 'Watch…');
      const ms = C.echoShowMs(seq.length);
      seq.forEach((p, k) => later(() => lit(p, ms * 0.7), 450 + k * ms));
      later(() => {
        showing = false;
        status.textContent = tr('lg.yourTurn', null, 'Your turn');
      }, 450 + seq.length * ms);
    }
    function start() {
      clear();
      seq = C.echoGrow([]);
      playing = true;
      ui.setScore(0);
      ui.hide();
      ui.stage.focus({ preventScroll: true });
      play();
    }
    function hit(i) {
      if (!playing || showing) return;
      lit(i, 180);
      presses.push(i);
      const r = C.echoCheck(seq, presses);
      if (r === 'wrong') {
        playing = false;
        clear();
        const n = seq.length - 1;
        const nb = saveScore('echo', n);
        ui.showBest();
        status.textContent = '';
        ui.card({ score: n, newBest: nb, why: tr('lg.wrongPad', null, 'Wrong pad') }, start);
      } else if (r === 'round') {
        ui.setScore(seq.length);
        seq = C.echoGrow(seq);
        showing = true;
        later(play, 500);
      }
    }
    pads.forEach((p, i) => p.addEventListener('click', () => hit(i)));
    ui.stage.addEventListener('keydown', (e) => {
      const k = '1234'.indexOf(e.key);
      if (k >= 0 && !e.repeat) {
        e.preventDefault();
        hit(k);
      } else if (e.key === ' ' && !playing) {
        e.preventDefault();
        start();
      }
    });
    ui.card(null, start);
    return {
      root: ui.root,
      stop() {
        playing = false;
        clear();
        pads.forEach((p) => p.classList.remove('lit'));
      },
      paint() {},
      running: () => playing,
      _demo() {
        start();
        clear();
        seq = [0, 2, 1, 3, 2, 0];
        ui.setScore(5);
        showing = false;
        status.textContent = tr('lg.yourTurn', null, 'Your turn');
        pads[2].classList.add('lit');
      },
    };
  }

  const MAKERS = { snake, anagram, toss, merge, flap, stack, echo };
  /** Makes game `id` with the app's h(): { root, stop(), paint(), running() }, or null. */
  function make(id, h) {
    return MAKERS[id] ? MAKERS[id](h) : null;
  }
  window.ScoutMiniGames = { make, loadBests, ids: Object.keys(MAKERS), reduced };
})();
