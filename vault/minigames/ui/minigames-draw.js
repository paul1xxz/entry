'use strict';
// Canvas drawing for every duo minigame. All art is drawn here from shapes, in the app's theme
// colours (read from the CSS variables). Logical canvas: 640 x 360. Player 0 is pink, player 1 cyan.
// Each entry: draw(ctx, v, me, C) and optionally click(v, me, x, y) -> move, key(v, me, key) -> move.
(function () {
  const MG = self.MG;
  const W = 640, H = 360, TAU = Math.PI * 2;
  const R = {};

  // ---- helpers (shared with minigames-draw2.js through MGDraw.h) ----
  const rr = (c, x, y, w, h, r) => { c.beginPath(); c.roundRect(x, y, w, h, r); };
  const fillRR = (c, x, y, w, h, r, col) => { rr(c, x, y, w, h, r); c.fillStyle = col; c.fill(); };
  const circle = (c, x, y, r, fill, stroke, lw) => { c.beginPath(); c.arc(x, y, Math.max(0, r), 0, TAU); if (fill) { c.fillStyle = fill; c.fill(); } if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw || 2; c.stroke(); } };
  const line = (c, x1, y1, x2, y2, col, lw, cap) => { c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.strokeStyle = col; c.lineWidth = lw || 2; c.lineCap = cap || 'round'; c.stroke(); };
  const text = (c, s, x, y, o = {}) => { c.font = `${o.weight || 600} ${o.size || 14}px Inter, system-ui, sans-serif`; c.fillStyle = o.color; c.textAlign = o.align || 'center'; c.textBaseline = o.base || 'middle'; c.fillText(s, x, y); };
  const pc = (C, p) => (p === 0 ? C.p0 : C.p1);
  const psoft = (C, p) => (p === 0 ? C.p0soft : C.p1soft);
  const wrap = (c, s, maxW, size, weight) => {
    c.font = `${weight || 600} ${size}px Inter, system-ui, sans-serif`;
    const words = s.split(' '), lines = [];
    let cur = '';
    for (const w of words) { const t = cur ? cur + ' ' + w : w; if (c.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; }
    if (cur) lines.push(cur);
    return lines;
  };
  /** Clickable buttons drawn on the canvas; hit-test with the same list. */
  const button = (c, C, b, o = {}) => {
    fillRR(c, b.x, b.y, b.w, b.h, b.r == null ? b.h / 2 : b.r, o.fill || C.surface2);
    if (o.stroke) { rr(c, b.x, b.y, b.w, b.h, b.r == null ? b.h / 2 : b.r); c.strokeStyle = o.stroke; c.lineWidth = o.lw || 2; c.stroke(); }
    if (b.label) text(c, b.label, b.x + b.w / 2, b.y + b.h / 2 + 1, { size: o.size || 14, color: o.color || C.text, weight: o.weight || 600 });
  };
  const hit = (b, x, y) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
  const board = (c, C, x, y, w, h) => fillRR(c, x, y, w, h, 14, C.surface2);
  const field = (c, C, col) => { fillRR(c, 4, 4, W - 8, H - 8, 18, col || C.surface2); };
  const who = (p, me) => (p === me ? 'You' : 'Them');

  // ---- Tic-tac-toe ----
  const TT = { x: 200, y: 50, s: 80 };
  R.ttt = {
    draw(c, v, me, C) {
      board(c, C, TT.x - 10, TT.y - 10, TT.s * 3 + 20, TT.s * 3 + 20);
      for (let k = 1; k < 3; k++) { line(c, TT.x + k * TT.s, TT.y + 8, TT.x + k * TT.s, TT.y + 3 * TT.s - 8, C.line, 3); line(c, TT.x + 8, TT.y + k * TT.s, TT.x + 3 * TT.s - 8, TT.y + k * TT.s, C.line, 3); }
      v.board.forEach((p, i) => {
        if (p == null) return;
        const cx = TT.x + (i % 3) * TT.s + TT.s / 2, cy = TT.y + Math.floor(i / 3) * TT.s + TT.s / 2;
        if (p === 0) { line(c, cx - 20, cy - 20, cx + 20, cy + 20, C.p0, 9); line(c, cx + 20, cy - 20, cx - 20, cy + 20, C.p0, 9); }
        else circle(c, cx, cy, 22, null, C.p1, 9);
      });
      if (v.line) {
        const at = (i) => [TT.x + (i % 3) * TT.s + TT.s / 2, TT.y + Math.floor(i / 3) * TT.s + TT.s / 2];
        const [a, b] = [at(v.line[0]), at(v.line[2])];
        line(c, a[0], a[1], b[0], b[1], C.text, 6);
      }
      sideTags(c, C, v, me, ['X', 'O']);
    },
    click(v, me, x, y) {
      const col = Math.floor((x - TT.x) / TT.s), row = Math.floor((y - TT.y) / TT.s);
      return col >= 0 && col < 3 && row >= 0 && row < 3 ? { i: row * 3 + col } : null;
    },
  };
  /** Small "whose turn" tags left and right of a board. */
  function sideTags(c, C, v, me, marks) {
    [0, 1].forEach((p) => {
      const x = p === 0 ? 90 : W - 90, on = v.turn === p && !v.over;
      if (on) fillRR(c, x - 62, 150, 124, 60, 14, psoft(C, p));
      text(c, who(p, me), x, 170, { size: 13, color: on ? C.text : C.muted });
      text(c, marks ? marks[p] : '', x, 192, { size: 18, weight: 800, color: pc(C, p) });
    });
  }

  // ---- Connect Four ----
  const CF = { x: 159, y: 40, s: 46 };
  R.c4 = {
    draw(c, v, me, C) {
      fillRR(c, CF.x - 10, CF.y - 8, CF.s * 7 + 20, CF.s * 6 + 18, 16, C.violet);
      v.board.forEach((p, i) => {
        const cx = CF.x + (i % 7) * CF.s + CF.s / 2, cy = CF.y + Math.floor(i / 7) * CF.s + CF.s / 2;
        circle(c, cx, cy, 18, p == null ? C.bg : pc(C, p));
        if (p != null) circle(c, cx, cy, 11, null, 'rgba(255,255,255,0.35)', 2);
        if (v.line && v.line.includes(i)) circle(c, cx, cy, 21, null, C.text, 3);
        else if (i === v.last) circle(c, cx, cy, 5, 'rgba(255,255,255,0.8)');
      });
      sideTags(c, C, v, me, ['●', '●']);
    },
    click(v, me, x) { const col = Math.floor((x - CF.x) / CF.s); return col >= 0 && col < 7 ? { c: col } : null; },
  };

  // ---- Rock paper scissors ----
  const HANDS = ['r', 'p', 's'], HAND_NAME = { r: 'Rock', p: 'Paper', s: 'Scissors' };
  const RPS_BTN = HANDS.map((h, k) => ({ x: 150 + k * 120, y: 262, w: 100, h: 76, r: 16, h2: h }));
  function handIcon(c, C, h, x, y, s, col) {
    c.save(); c.translate(x, y); c.scale(s, s);
    if (h === 'r') { c.beginPath(); c.moveTo(-20, 8); c.bezierCurveTo(-26, -14, -6, -24, 8, -18); c.bezierCurveTo(24, -12, 26, 10, 12, 18); c.bezierCurveTo(0, 24, -16, 22, -20, 8); c.fillStyle = col; c.fill(); }
    else if (h === 'p') { c.rotate(-0.12); fillRR(c, -16, -21, 32, 42, 4, col); for (let k = 0; k < 4; k++) line(c, -9, -11 + k * 8, 9, -11 + k * 8, 'rgba(255,255,255,0.65)', 2); }
    else { line(c, -14, -18, 12, 12, col, 5); line(c, 14, -18, -12, 12, col, 5); circle(c, -14, 16, 7, null, col, 4); circle(c, 14, 16, 7, null, col, 4); }
    c.restore();
  }
  R.rps = {
    draw(c, v, me, C) {
      const last = v.rounds[v.rounds.length - 1];
      [0, 1].forEach((p) => {
        const x = p === 0 ? 170 : 470;
        fillRR(c, x - 120, 24, 240, 170, 18, psoft(C, p));
        text(c, who(p, me), x, 46, { size: 13, color: C.muted });
        const pick = v.picks[p];
        if (pick && pick !== 'hidden') { handIcon(c, C, pick, x, 118, 2, pc(C, p)); text(c, 'Locked in', x, 176, { size: 12, color: C.muted }); }
        else if (pick === 'hidden') { text(c, '?', x, 118, { size: 54, weight: 800, color: pc(C, p) }); text(c, 'Locked in', x, 176, { size: 12, color: C.muted }); }
        else if (last) { handIcon(c, C, last.picks[p], x, 118, 2, last.winner === p ? pc(C, p) : C.faint); text(c, HAND_NAME[last.picks[p]], x, 176, { size: 12, color: C.muted }); }
        else text(c, 'Choosing…', x, 118, { size: 14, color: C.muted });
      });
      text(c, 'vs', 320, 110, { size: 16, color: C.muted });
      for (let k = 0; k < 9; k++) {
        const r = v.rounds[k];
        circle(c, 320 - 72 + k * 18, 222, 6, r ? (r.winner === 'draw' ? C.faint : pc(C, r.winner)) : C.line);
      }
      text(c, 'Best of 5 · first to 3', 320, 244, { size: 11, color: C.muted, weight: 500 });
      RPS_BTN.forEach((b, k) => {
        const mine = v.picks[me] === b.h2;
        button(c, C, b, { fill: mine ? psoft(C, me) : C.surface2, stroke: mine ? pc(C, me) : null });
        handIcon(c, C, b.h2, b.x + b.w / 2, b.y + 30, 0.85, mine ? pc(C, me) : C.text2);
        text(c, `${HAND_NAME[b.h2]} · ${k + 1}`, b.x + b.w / 2, b.y + 63, { size: 11, color: C.muted });
      });
    },
    click(v, me, x, y) { const b = RPS_BTN.find((b) => hit(b, x, y)); return b ? { pick: b.h2 } : null; },
    key(v, me, k) { const i = '123'.indexOf(k); return i >= 0 ? { pick: HANDS[i] } : null; },
  };

  // ---- Dots and boxes ----
  const DOT = { x: 215, y: 50, s: 70 };
  R.dots = {
    draw(c, v, me, C) {
      const N = 3;
      board(c, C, DOT.x - 24, DOT.y - 24, DOT.s * N + 48, DOT.s * N + 48);
      v.boxes.forEach((p, i) => { if (p == null) return; const x = DOT.x + (i % N) * DOT.s, y = DOT.y + Math.floor(i / N) * DOT.s; fillRR(c, x + 6, y + 6, DOT.s - 12, DOT.s - 12, 8, psoft(C, p)); text(c, who(p, me), x + DOT.s / 2, y + DOT.s / 2, { size: 11, color: pc(C, p) }); });
      v.h.forEach((row, r) => row.forEach((p, k) => { const y = DOT.y + r * DOT.s, x = DOT.x + k * DOT.s; line(c, x + 8, y, x + DOT.s - 8, y, p == null ? C.line : pc(C, p), p == null ? 3 : 6); }));
      v.v.forEach((row, r) => row.forEach((p, k) => { const y = DOT.y + r * DOT.s, x = DOT.x + k * DOT.s; line(c, x, y + 8, x, y + DOT.s - 8, p == null ? C.line : pc(C, p), p == null ? 3 : 6); }));
      for (let r = 0; r <= N; r++) for (let k = 0; k <= N; k++) circle(c, DOT.x + k * DOT.s, DOT.y + r * DOT.s, 6, C.text);
      sideTags(c, C, v, me, [String(v.score[0]), String(v.score[1])]);
    },
    click(v, me, x, y) {
      let best = null;
      const consider = (k, r, col, mx, my) => { const d = Math.hypot(x - mx, y - my); if (d < 26 && (!best || d < best.d)) best = { d, m: { k, r, c: col } }; };
      v.h.forEach((row, r) => row.forEach((p, k) => p == null && consider('h', r, k, DOT.x + k * DOT.s + DOT.s / 2, DOT.y + r * DOT.s)));
      v.v.forEach((row, r) => row.forEach((p, k) => p == null && consider('v', r, k, DOT.x + k * DOT.s, DOT.y + r * DOT.s + DOT.s / 2)));
      return best && best.m;
    },
  };

  // ---- Memory race ----
  const MEM = { x: 36, y: 34, s: 70 };
  function face(c, C, f, x, y, s) {
    const cols = [C.p0, C.p1, C.violet, C.amber, C.good, C.bad, C.p0, C.p1];
    const col = cols[f];
    c.save(); c.translate(x, y); c.scale(s, s);
    c.fillStyle = col; c.strokeStyle = col; c.lineWidth = 5;
    c.beginPath();
    switch (f) {
      case 0: c.arc(0, 0, 13, 0, TAU); c.fill(); break;
      case 1: c.roundRect(-12, -12, 24, 24, 4); c.fill(); break;
      case 2: c.moveTo(0, -15); c.lineTo(14, 11); c.lineTo(-14, 11); c.closePath(); c.fill(); break;
      case 3: c.moveTo(0, -15); c.lineTo(13, 0); c.lineTo(0, 15); c.lineTo(-13, 0); c.closePath(); c.fill(); break;
      case 4: for (let k = 0; k < 10; k++) { const a = (k * Math.PI) / 5 - Math.PI / 2, r = k % 2 ? 6 : 15; c.lineTo(Math.cos(a) * r, Math.sin(a) * r); } c.closePath(); c.fill(); break;
      case 5: c.arc(0, 0, 11, 0, TAU); c.stroke(); break;
      case 6: c.moveTo(-13, 0); c.lineTo(13, 0); c.moveTo(0, -13); c.lineTo(0, 13); c.stroke(); break;
      case 7: for (let k = 0; k < 6; k++) { const a = (k * Math.PI) / 3; c.lineTo(Math.cos(a) * 14, Math.sin(a) * 14); } c.closePath(); c.fill(); break;
    }
    c.restore();
  }
  function cardBack(c, C, x, y, s, p) {
    fillRR(c, x, y, s, s, 10, psoft(C, p));
    rr(c, x + 5, y + 5, s - 10, s - 10, 7); c.strokeStyle = pc(C, p); c.globalAlpha = 0.35; c.lineWidth = 2; c.stroke(); c.globalAlpha = 1;
  }
  R.memory = {
    draw(c, v, me, C) {
      const mine = v.pl[me], them = v.pl[1 - me];
      text(c, 'Your board', MEM.x, 18, { size: 12, color: C.muted, align: 'left' });
      v.faces.forEach((f, i) => {
        const x = MEM.x + (i % 4) * MEM.s, y = MEM.y + Math.floor(i / 4) * MEM.s, s = MEM.s - 8;
        if (f == null) cardBack(c, C, x, y, s, me);
        else { fillRR(c, x, y, s, s, 10, mine.matched[i] ? C.surface2 : C.surface); rr(c, x, y, s, s, 10); c.strokeStyle = mine.matched[i] ? C.line : pc(C, me); c.lineWidth = 2; c.stroke(); c.globalAlpha = mine.matched[i] ? 0.45 : 1; face(c, C, f, x + s / 2, y + s / 2, 1.25); c.globalAlpha = 1; }
      });
      const ox = 380, oy = 60, os = 40;
      text(c, 'Their board', ox, 18, { size: 12, color: C.muted, align: 'left' });
      them.matched.forEach((m, i) => {
        const x = ox + (i % 4) * os, y = oy - 26 + Math.floor(i / 4) * os;
        if (m) fillRR(c, x, y, os - 6, os - 6, 7, C.surface2); else if (them.open.includes(i)) fillRR(c, x, y, os - 6, os - 6, 7, pc(C, 1 - me)); else cardBack(c, C, x, y, os - 6, 1 - me);
      });
      [me, 1 - me].forEach((p, k) => {
        const y = 230 + k * 50;
        text(c, who(p, me), ox, y, { size: 13, color: C.text, align: 'left' });
        fillRR(c, ox + 50, y - 7, 180, 14, 7, C.surface2);
        fillRR(c, ox + 50, y - 7, Math.max(14, (180 * v.score[p]) / 8), 14, 7, pc(C, p));
        text(c, `${v.score[p]}/8 · ${v.pl[p].moves} tries`, ox + 50, y + 20, { size: 11, color: C.muted, align: 'left', weight: 500 });
      });
    },
    click(v, me, x, y) { const col = Math.floor((x - MEM.x) / MEM.s), row = Math.floor((y - MEM.y) / MEM.s); return col >= 0 && col < 4 && row >= 0 && row < 4 ? { i: row * 4 + col } : null; },
  };

  // ---- Battleship ----
  const BSG = { s: 46, y: 60, xs: [60, 350] };
  R.battleship = {
    draw(c, v, me, C) {
      const o = 1 - me;
      [[me, 'Your fleet'], [o, v.turn === me && !v.over ? 'Enemy waters · fire!' : 'Enemy waters']].forEach(([owner, label], k) => {
        const gx = BSG.xs[k], gy = BSG.y;
        text(c, label, gx, gy - 22, { size: 13, color: k === 1 && v.turn === me && !v.over ? pc(C, me) : C.muted, align: 'left' });
        board(c, C, gx - 8, gy - 8, BSG.s * 5 + 16, BSG.s * 5 + 16);
        const shots = v.shots[1 - owner]; // what the other side fired at this grid
        for (let i = 0; i < 25; i++) {
          const x = gx + (i % 5) * BSG.s, y = gy + Math.floor(i / 5) * BSG.s;
          fillRR(c, x + 2, y + 2, BSG.s - 4, BSG.s - 4, 8, C.bg);
          const ship = v.ships[owner][i];
          if (ship >= 0) fillRR(c, x + 6, y + 6, BSG.s - 12, BSG.s - 12, 10, owner === me ? C.faint : C.text2);
          if (shots[i] === 1) circle(c, x + BSG.s / 2, y + BSG.s / 2, 5, C.muted);
          if (shots[i] === 2) { circle(c, x + BSG.s / 2, y + BSG.s / 2, 13, C.bad); line(c, x + 16, y + 16, x + BSG.s - 16, y + BSG.s - 16, '#fff', 3); line(c, x + BSG.s - 16, y + 16, x + 16, y + BSG.s - 16, '#fff', 3); }
          if (v.last && v.last.i === i && v.last.p !== owner) { rr(c, x + 2, y + 2, BSG.s - 4, BSG.s - 4, 8); c.strokeStyle = pc(C, v.last.p); c.lineWidth = 3; c.stroke(); }
        }
      });
      text(c, `Ships sunk: you ${v.sunk[me].filter(Boolean).length}/3 · them ${v.sunk[o].filter(Boolean).length}/3`, 320, 322, { size: 12, color: C.muted, weight: 500 });
    },
    click(v, me, x, y) { const gx = BSG.xs[1]; const col = Math.floor((x - gx) / BSG.s), row = Math.floor((y - BSG.y) / BSG.s); return col >= 0 && col < 5 && row >= 0 && row < 5 ? { i: row * 5 + col } : null; },
  };

  // ---- Trivia ----
  const TRB = [0, 1, 2, 3].map((k) => ({ x: 40 + (k % 2) * 285, y: 168 + Math.floor(k / 2) * 76, w: 275, h: 64, r: 14 }));
  R.trivia = {
    draw(c, v, me, C) {
      const q = v.cur;
      text(c, `Question ${v.n} of 7 · first to 4`, 40, 22, { size: 12, color: C.muted, align: 'left', weight: 500 });
      const left = 1 - q.t / MG.games.trivia.Q_TIME;
      fillRR(c, 40, 36, 560, 6, 3, C.surface2);
      if (q.reveal < 0) fillRR(c, 40, 36, Math.max(6, 560 * left), 6, 3, left < 0.25 ? C.bad : C.violet);
      const lines = wrap(c, q.q, 560, 21, 650);
      lines.forEach((l, k) => text(c, l, 320, 84 + k * 28 - (lines.length - 1) * 14, { size: 21, weight: 650, color: C.text }));
      TRB.forEach((b, k) => {
        let fill = C.surface2, stroke = null;
        if (q.right === k) { fill = C.goodsoft; stroke = C.good; }
        else if (q.chosen.includes(k) && q.reveal >= 0) fill = C.badsoft;
        if (q.chosen[me] === k && q.right !== k) stroke = pc(C, me);
        button(c, C, { ...b, label: '' }, { fill, stroke, lw: 3 });
        text(c, String(k + 1), b.x + 22, b.y + b.h / 2, { size: 12, color: C.muted });
        text(c, q.answers[k], b.x + b.w / 2 + 8, b.y + b.h / 2, { size: 16, color: C.text });
        [0, 1].forEach((p) => { if (q.chosen[p] === k) circle(c, b.x + b.w - 18 - p * 16, b.y + 16, 6, pc(C, p)); });
      });
      if (q.reveal >= 0) text(c, q.by == null ? 'Nobody got it' : q.by === me ? 'You got it!' : 'They got it first', 320, 142, { size: 13, color: q.by == null ? C.muted : pc(C, q.by) });
      else if (q.locked[me]) text(c, 'Wrong. Locked out of this one.', 320, 142, { size: 13, color: C.badink });
    },
    click(v, me, x, y) { const k = TRB.findIndex((b) => hit(b, x, y)); return k >= 0 ? { a: k } : null; },
    key(v, me, k) { const i = '1234'.indexOf(k); return i >= 0 ? { a: i } : null; },
  };

  // ---- Hangman ----
  const KEYS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((l, k) => ({ l, x: 34 + (k % 13) * 44, y: 262 + Math.floor(k / 13) * 44, w: 38, h: 38, r: 10 }));
  function letterKeys(c, C, used, good) {
    KEYS.forEach((b) => {
      const u = used.includes(b.l), g = u && good.includes(b.l);
      button(c, C, { ...b, label: b.l }, { fill: g ? C.goodsoft : u ? C.bg : C.surface2, color: u ? (g ? C.goodink : C.faint) : C.text, size: 15 });
    });
  }
  R.hangman = {
    draw(c, v, me, C) {
      const mine = v.pl[me];
      const n = v.len, sw = Math.min(46, 520 / n), x0 = 320 - (n * sw) / 2;
      text(c, `Agent or map · ${n} letters · word ${v.round + 1}`, 320, 28, { size: 12, color: C.muted, weight: 500 });
      v.mask.forEach((ch, k) => {
        const x = x0 + k * sw;
        line(c, x + 6, 132, x + sw - 6, 132, C.text2, 3);
        if (ch) text(c, ch, x + sw / 2, 110, { size: 28, weight: 750, color: v.word && !mine.guessed.includes(ch) ? C.muted : C.text });
      });
      // lives as six little spike-shaped pips (not a gallows)
      [me, 1 - me].forEach((p, k) => {
        const pl = v.pl[p], y = 176 + k * 34;
        text(c, who(p, me), 150, y, { size: 13, color: C.text, align: 'right' });
        for (let i = 0; i < 6; i++) { const x = 170 + i * 24; c.beginPath(); c.moveTo(x, y + 9); c.lineTo(x + 8, y - 9); c.lineTo(x + 16, y + 9); c.closePath(); c.fillStyle = i < 6 - pl.misses ? pc(C, p) : C.line; c.fill(); }
        const status = pl.done === 'solved' ? 'Solved!' : pl.done === 'out' ? 'Out of lives' : p === me ? `${6 - pl.misses} lives` : `${v.oppFound}/${n} letters · ${6 - pl.misses} lives`;
        text(c, status, 330, y, { size: 12, color: C.muted, align: 'left', weight: 500 });
      });
      letterKeys(c, C, mine.guessed, v.mask.filter(Boolean));
    },
    click(v, me, x, y) { const b = KEYS.find((b) => hit(b, x, y)); return b ? { l: b.l } : null; },
    key(v, me, k) { return /^[a-z]$/i.test(k) ? { l: k.toUpperCase() } : null; },
  };

  // ---- Nim ----
  const stickAt = (row, k, n) => ({ x: 320 - ((n - 1) * 34) / 2 + k * 34, y: 70 + row * 62 });
  R.nim = {
    draw(c, v, me, C) {
      [1, 3, 5, 7].forEach((n, row) => {
        fillRR(c, 320 - (n * 34) / 2 - 14, 70 + row * 62 - 30, n * 34 + 28, 60, 14, C.surface2);
        for (let k = 0; k < n; k++) {
          const s = stickAt(row, k, n), live = k < v.rows[row];
          fillRR(c, s.x - 5, s.y - 22, 10, 44, 5, live ? C.amber : C.line);
          if (live) circle(c, s.x, s.y - 22, 6, C.bad);
        }
      });
      sideTags(c, C, v, me, ['', '']);
      text(c, 'Whoever takes the last stick loses', 320, 330, { size: 12, color: C.muted, weight: 500 });
    },
    click(v, me, x, y) {
      const row = Math.round((y - 70) / 62), n = [1, 3, 5, 7][row];
      if (!n) return null;
      for (let k = 0; k < v.rows[row]; k++) { const s = stickAt(row, k, n); if (Math.abs(x - s.x) < 16 && Math.abs(y - s.y) < 28) return { row, n: v.rows[row] - k }; }
      return null;
    },
  };

  // ---- Pig ----
  const PIGB = { roll: { x: 210, y: 270, w: 100, h: 44, label: 'Roll' }, bank: { x: 330, y: 270, w: 100, h: 44, label: 'Bank' } };
  function die(c, C, d, x, y, s, col) {
    fillRR(c, x - s / 2, y - s / 2, s, s, s * 0.2, C.surface); rr(c, x - s / 2, y - s / 2, s, s, s * 0.2); c.strokeStyle = col; c.lineWidth = 3; c.stroke();
    const P = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], 6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]] }[d] || [];
    for (const [a, b] of P) circle(c, x + a * s * 0.26, y + b * s * 0.26, s * 0.08, d === 1 ? C.bad : C.text);
  }
  R.pig = {
    draw(c, v, me, C) {
      [0, 1].forEach((p) => {
        const x = p === 0 ? 110 : 530, on = v.turn === p && !v.over;
        fillRR(c, x - 90, 40, 180, 170, 18, on ? psoft(C, p) : C.surface2);
        text(c, who(p, me), x, 64, { size: 13, color: C.muted });
        text(c, String(v.totals[p]), x, 112, { size: 44, weight: 800, color: pc(C, p) });
        fillRR(c, x - 70, 160, 140, 10, 5, C.bg);
        fillRR(c, x - 70, 160, Math.max(10, (140 * Math.min(30, v.totals[p])) / 30), 10, 5, pc(C, p));
        if (on && v.run) text(c, `+${v.run} this turn`, x, 190, { size: 13, color: C.text });
      });
      if (v.roll) die(c, C, v.roll.d, 320, 130, 86, pc(C, v.roll.p)); else die(c, C, 0, 320, 130, 86, C.line);
      text(c, v.roll && v.roll.d === 1 ? 'A one! Turn points lost.' : 'First to 30 · a 1 loses the turn', 320, 205, { size: 12, color: C.muted, weight: 500 });
      const my = v.turn === me && !v.over;
      button(c, C, PIGB.roll, { fill: my ? C.p0 : C.surface2, color: my ? '#fff' : C.faint });
      button(c, C, PIGB.bank, { fill: my && v.run ? C.surface2 : C.bg, stroke: my && v.run ? C.text2 : C.line, color: my && v.run ? C.text : C.faint });
    },
    click(v, me, x, y) { return hit(PIGB.roll, x, y) ? { act: 'roll' } : hit(PIGB.bank, x, y) ? { act: 'bank' } : null; },
    key(v, me, k) { return k === 'r' ? { act: 'roll' } : k === 'b' ? { act: 'bank' } : null; },
  };

  // ================= real-time =================
  R.reaction = {
    draw(c, v, me, C) {
      const go = v.phase === 'go', done = v.phase === 'done';
      field(c, C, go ? C.good : done ? C.surface2 : C.waitbg);
      if (v.phase === 'wait') { text(c, 'Wait for green…', 320, 160, { size: 34, weight: 750, color: C.waitink }); text(c, 'Pressing early gives them the point', 320, 205, { size: 14, color: C.waitink, weight: 500 }); }
      if (go) text(c, 'NOW!', 320, 180, { size: 72, weight: 850, color: C.ongood });
      if (done && v.result) {
        const r = v.result;
        const msg = r.p == null ? 'Nobody pressed' : r.foul != null ? `${r.foul === me ? 'You' : 'They'} jumped early` : `${r.p === me ? 'You' : 'They'} win the draw`;
        text(c, msg, 320, 160, { size: 30, weight: 750, color: r.p == null ? C.text : pc(C, r.p) });
        if (r.ms) text(c, `${r.ms} ms`, 320, 205, { size: 18, color: C.muted });
      }
    },
  };

  function bigScore(c, C, v) { text(c, String(v.score[0]), W / 2 - 50, 40, { size: 32, weight: 800, color: C.p0 }); text(c, String(v.score[1]), W / 2 + 50, 40, { size: 32, weight: 800, color: C.p1 }); }
  R.pong = {
    draw(c, v, me, C) {
      field(c, C, C.surface2);
      for (let y = 16; y < H; y += 24) line(c, W / 2, y, W / 2, y + 10, C.line, 3, 'butt');
      [0, 1].forEach((p) => fillRR(c, (p ? W - 24 : 24) - 5, v.pad[p] - 32, 10, 64, 5, pc(C, p)));
      circle(c, v.ball.x, v.ball.y, 7, C.text);
      bigScore(c, C, v);
    },
  };

  R.airhockey = {
    draw(c, v, me, C) {
      const g = MG.games.airhockey;
      field(c, C, C.rink);
      rr(c, 4, 4, W - 8, H - 8, 18); c.strokeStyle = C.line; c.lineWidth = 3; c.stroke();
      line(c, W / 2, 8, W / 2, H - 8, C.p0soft2, 3);
      circle(c, W / 2, H / 2, 50, null, C.p0soft2, 3);
      [0, 1].forEach((p) => { const x = p ? W - 6 : 6; line(c, x, g.GOAL.y0, x, g.GOAL.y1, pc(C, p), 10); c.beginPath(); c.arc(p ? W : 0, H / 2, 80, p ? Math.PI / 2 : -Math.PI / 2, p ? Math.PI * 1.5 : Math.PI / 2); c.strokeStyle = C.line; c.lineWidth = 2; c.stroke(); });
      circle(c, v.puck.x, v.puck.y, g.PR, C.text);
      circle(c, v.puck.x, v.puck.y, g.PR - 5, null, C.surface2, 2);
      v.mal.forEach((m, p) => { circle(c, m.x, m.y, g.MR, pc(C, p)); circle(c, m.x, m.y, 10, 'rgba(255,255,255,0.35)'); circle(c, m.x, m.y, 6, pc(C, p)); });
      bigScore(c, C, v);
    },
  };

  R.foosball = {
    draw(c, v, me, C) {
      const g = MG.games.foosball;
      field(c, C, C.pitch);
      rr(c, 18, 18, W - 36, H - 36, 8); c.strokeStyle = C.pitchline; c.lineWidth = 2; c.stroke();
      line(c, W / 2, 18, W / 2, H - 18, C.pitchline, 2); circle(c, W / 2, H / 2, 40, null, C.pitchline, 2);
      [0, 1].forEach((p) => { fillRR(c, p ? W - 18 : 4, g.FG.y0, 14, g.FG.y1 - g.FG.y0, 4, pc(C, p)); rr(c, p ? W - 90 : 18, 120, 72, 120, 4); c.strokeStyle = C.pitchline; c.stroke(); });
      for (const r of g.RODS) line(c, r.x, 6, r.x, H - 6, C.rod, 4);
      for (const m of g.menOf(v)) {
        const kick = v.kick[m.p] > 0, dir = m.p ? -1 : 1;
        fillRR(c, m.x - 7 + (kick ? dir * 5 : 0), m.y - 13, 14, 26, 6, pc(C, m.p));
        circle(c, m.x, m.y, 4, C.rod);
      }
      circle(c, v.ball.x, v.ball.y, 7, '#ffffff', C.text, 1.5);
      bigScore(c, C, v);
    },
  };

  R.tabletennis = {
    draw(c, v, me, C) {
      const T = MG.games.tabletennis.T;
      field(c, C, C.floor);
      fillRR(c, T.x0, T.y0, T.x1 - T.x0, T.y1 - T.y0, 6, C.table);
      rr(c, T.x0 + 4, T.y0 + 4, T.x1 - T.x0 - 8, T.y1 - T.y0 - 8, 3); c.strokeStyle = 'rgba(255,255,255,0.85)'; c.lineWidth = 3; c.stroke();
      line(c, T.x0 + 4, H / 2, T.x1 - 4, H / 2, 'rgba(255,255,255,0.5)', 1.5);
      line(c, T.net, T.y0 - 12, T.net, T.y1 + 12, C.text, 4, 'butt');
      const b = v.ball;
      if (b.mark) circle(c, b.mark.x, b.mark.y, 6, null, 'rgba(255,255,255,0.7)', 1.5);
      circle(c, b.x + b.z * 0.25, b.y + b.z * 0.15, 6, 'rgba(0,0,0,0.25)');
      circle(c, b.x, b.y - b.z * 0.6, 6, C.ball, C.ballline, 1.5);
      v.pad.forEach((d, p) => { line(c, d.x, d.y, d.x + (p ? 18 : -18), d.y + 10, C.rod, 6); circle(c, d.x, d.y, 18, pc(C, p)); circle(c, d.x, d.y, 18, null, 'rgba(0,0,0,0.15)', 2); });
      text(c, v.ball.held != null ? (v.ball.held === me ? 'Your serve (Space)' : 'Their serve') : '', 320, H - 14, { size: 12, color: C.muted, weight: 500 });
      text(c, String(v.score[0]), 140, 20, { size: 22, weight: 800, color: C.p0 }); text(c, String(v.score[1]), 500, 20, { size: 22, weight: 800, color: C.p1 });
    },
  };

  R.cycles = {
    draw(c, v, me, C) {
      const g = MG.games.cycles, s = Math.min((W - 8) / g.LW, (H - 8) / g.LH), ox = (W - s * g.LW) / 2, oy = (H - s * g.LH) / 2;
      fillRR(c, ox - 4, oy - 4, s * g.LW + 8, s * g.LH + 8, 10, C.arena);
      c.globalAlpha = 0.5;
      for (let x = 0; x <= g.LW; x += 4) line(c, ox + x * s, oy, ox + x * s, oy + g.LH * s, C.arenaline, 1, 'butt');
      for (let y = 0; y <= g.LH; y += 4) line(c, ox, oy + y * s, ox + g.LW * s, oy + y * s, C.arenaline, 1, 'butt');
      c.globalAlpha = 1;
      for (let i = 0; i < v.grid.length; i++) { const ch = v.grid[i]; if (ch === '.') continue; c.fillStyle = ch === '0' ? C.p0 : C.p1; c.fillRect(ox + (i % g.LW) * s + 1, oy + Math.floor(i / g.LW) * s + 1, s - 2, s - 2); }
      v.cyc.forEach((cy) => { circle(c, ox + cy.x * s + s / 2, oy + cy.y * s + s / 2, s * 0.9, null, '#fff', 2); });
      if (v.crash) v.crash.forEach((h) => h && circle(c, ox + h.x * s + s / 2, oy + h.y * s + s / 2, 14, null, C.warn, 3));
    },
  };

  function tankBody(c, C, t, p) {
    c.save(); c.translate(t.x, t.y); c.rotate(t.a);
    fillRR(c, -16, -13, 32, 26, 6, pc(C, p));
    fillRR(c, -15, -16, 30, 5, 2, C.rod); fillRR(c, -15, 11, 30, 5, 2, C.rod);
    fillRR(c, 0, -3.5, 22, 7, 3, C.text);
    circle(c, 0, 0, 7.5, C.text);
    c.restore();
  }
  R.tanks = {
    draw(c, v, me, C) {
      const g = MG.games.tanks;
      field(c, C, C.surface2);
      for (const w of g.WALLS) fillRR(c, w.x, w.y, w.w, w.h, 5, C.wall);
      v.shots.forEach((s) => circle(c, s.x, s.y, 4, pc(C, s.p)));
      v.tank.forEach((t, p) => { if (t.inv > 0 && Math.floor(t.inv / 6) % 2) c.globalAlpha = 0.35; tankBody(c, C, t, p); c.globalAlpha = 1; });
      [0, 1].forEach((p) => { for (let k = 0; k < 3; k++) circle(c, (p ? W - 30 : 30) + (p ? -k : k) * 16, 20, 5, k < 3 - v.score[1 - p] ? pc(C, p) : C.line); });
    },
  };

  R.sumo = {
    draw(c, v, me, C) {
      const g = MG.games.sumo, ring = g.RING;
      field(c, C, C.surface2);
      circle(c, ring.x, ring.y, ring.r + 12, C.amberring);
      circle(c, ring.x, ring.y, ring.r, C.dohyo);
      circle(c, ring.x, ring.y, ring.r, null, C.amber, 4);
      line(c, ring.x - 26, ring.y - 12, ring.x - 26, ring.y + 12, C.line, 4); line(c, ring.x + 26, ring.y - 12, ring.x + 26, ring.y + 12, C.line, 4);
      v.ws.forEach((w, p) => {
        circle(c, w.x, w.y, g.SR, pc(C, p));
        circle(c, w.x, w.y, g.SR, null, v.outFlash && v.outFlash[p] ? C.bad : 'rgba(0,0,0,0.18)', 3);
        circle(c, w.x + w.fx * 9, w.y + w.fy * 9, 5, '#fff');
        if (w.cd > 0) { c.beginPath(); c.arc(w.x, w.y, g.SR + 6, -Math.PI / 2, -Math.PI / 2 + TAU * (1 - w.cd / 80)); c.strokeStyle = C.muted; c.lineWidth = 2; c.stroke(); }
        if (w.dash > 0) circle(c, w.x - w.vx * 2, w.y - w.vy * 2, g.SR * 0.8, null, pc(C, p), 2);
      });
      bigScore(c, C, v);
    },
  };

  function stone(c, C, x, y, p) { circle(c, x, y, 12, C.granite); circle(c, x, y, 8, pc(C, p)); fillRR(c, x - 2, y - 8, 4, 10, 2, '#fff'); }
  R.curling = {
    draw(c, v, me, C) {
      const g = MG.games.curling, S = g.SHEET, Hs = g.HOUSE;
      field(c, C, C.surface2);
      fillRR(c, S.x0, S.y0, S.x1 - S.x0, S.y1 - S.y0, 10, C.ice);
      [[Hs.r[0], C.p1soft2], [Hs.r[1], C.ice], [Hs.r[2], C.p0soft2]].forEach(([r, col]) => circle(c, Hs.x, Hs.y, r, col));
      circle(c, Hs.x, Hs.y, 5, C.ice);
      line(c, 100, S.y0 + 6, 100, S.y1 - 6, C.p0soft2, 2);
      const moving = v.stones.some((s) => Math.hypot(s.vx, s.vy) > 0.03);
      if (!moving && !v.over) {
        line(c, 60, H / 2, 60 + Math.cos(v.aim) * 120, H / 2 + Math.sin(v.aim) * 120, pc(C, v.turn), 2);
        fillRR(c, 30, S.y1 + 14, 140, 10, 5, C.bg);
        fillRR(c, 30, S.y1 + 14, Math.max(10, 140 * (v.charge || 0)), 10, 5, pc(C, v.turn));
        text(c, v.turn === me ? 'Your stone: aim, hold to charge, release' : 'Their stone', 180, S.y1 + 19, { size: 12, color: C.muted, align: 'left', weight: 500 });
        stone(c, C, 60, H / 2, v.turn);
      }
      v.stones.forEach((s) => stone(c, C, s.x, s.y, s.p));
      [0, 1].forEach((p) => { for (let k = 0; k < 3; k++) circle(c, (p ? W - 30 : 30) + (p ? -k : k) * 18, 30, 6, k < v.left[p] ? pc(C, p) : C.line); });
      if (v.result) text(c, v.result.p == null ? 'No stone in the house' : `${who(v.result.p, me)} score ${v.result.n}`, 320, 30, { size: 16, color: v.result.p == null ? C.text : pc(C, v.result.p) });
    },
  };

  R.golf = {
    draw(c, v, me, C) {
      const g = MG.games.golf;
      field(c, C, C.green);
      for (const w of g.GOLF_WALLS) fillRR(c, w.x, w.y, w.w, w.h, 6, C.greenwall);
      rr(c, 4, 4, W - 8, H - 8, 18); c.strokeStyle = C.greenwall; c.lineWidth = 6; c.stroke();
      circle(c, 70, 285, 22, null, C.greenline, 2);
      circle(c, g.HOLE.x, g.HOLE.y, g.HOLE.r + 2, C.hole);
      line(c, g.HOLE.x, g.HOLE.y, g.HOLE.x, g.HOLE.y - 40, C.text, 2);
      c.beginPath(); c.moveTo(g.HOLE.x, g.HOLE.y - 40); c.lineTo(g.HOLE.x + 20, g.HOLE.y - 33); c.lineTo(g.HOLE.x, g.HOLE.y - 26); c.fillStyle = C.bad; c.fill();
      v.ball.forEach((b, p) => {
        if (b.holed) return;
        if (!Math.hypot(b.vx, b.vy)) {
          const ch = b.power < 0 ? 0 : 1 - Math.abs(((b.power / 80) % 2) - 1);
          c.setLineDash([4, 5]); line(c, b.x, b.y, b.x + Math.cos(b.aim) * (30 + ch * 90), b.y + Math.sin(b.aim) * (30 + ch * 90), pc(C, p), 2); c.setLineDash([]);
        }
        circle(c, b.x, b.y, 7, '#fff', pc(C, p), 3);
      });
      [0, 1].forEach((p) => { const b = v.ball[p]; text(c, `${who(p, me)}: ${b.strokes} ${b.strokes === 1 ? 'stroke' : 'strokes'}${b.holed ? ' · in!' : ''}`, p ? W - 24 : 24, H - 22, { size: 13, color: C.ongreen, align: p ? 'right' : 'left', weight: 700 }); });
    },
  };

  R.targets = {
    draw(c, v, me, C) {
      field(c, C, C.surface2);
      const t = v.tg;
      [[t.r + 8, C.line], [t.r, C.bad], [t.r * 0.62, '#fff'], [t.r * 0.28, C.bad]].forEach(([r, col]) => circle(c, t.x, t.y, r, col));
      v.shots.forEach((s) => { c.globalAlpha = Math.max(0, 1 - (v.time - s.at) / 25); circle(c, s.x, s.y, s.hit ? 12 : 4, null, pc(C, s.p), 2); c.globalAlpha = 1; });
      v.cross.forEach((cr, p) => {
        const col = pc(C, p);
        circle(c, cr.x, cr.y, 11, null, col, 2.5);
        line(c, cr.x - 18, cr.y, cr.x - 6, cr.y, col, 2.5); line(c, cr.x + 6, cr.y, cr.x + 18, cr.y, col, 2.5);
        line(c, cr.x, cr.y - 18, cr.x, cr.y - 6, col, 2.5); line(c, cr.x, cr.y + 6, cr.x, cr.y + 18, col, 2.5);
      });
      bigScore(c, C, v);
    },
  };

  /** Theme colours, read from the CSS variables of the page (light or dark). */
  function themeColors(el) {
    const cs = getComputedStyle(el || document.documentElement);
    const g = (n, d) => (cs.getPropertyValue(n) || '').trim() || d;
    const dark = document.documentElement.dataset.theme === 'dark';
    return {
      dark,
      bg: g('--bg', '#fff'), surface: g('--surface', '#fff'), surface2: g('--surface-2', '#f7f6f9'), line: g('--line', '#e9e6ee'),
      text: g('--text', '#1d1a22'), text2: g('--text-2', '#3d3745'), muted: g('--muted', '#6f6878'), faint: g('--faint', '#a59fad'),
      p0: g('--accent', '#e83e8c'), p0soft: g('--accent-soft', '#fde7f1'), p1: g('--t-cyan', '#19b4d6'), p1soft: g('--t-cyan-soft', '#dcf4fa'),
      p0soft2: g('--accent-line', '#f7c3da'), p1soft2: dark ? '#145266' : '#a9e3f2',
      violet: g('--t-violet', '#8b6cf0'), violetsoft: g('--t-violet-soft', '#efe9ff'), amber: g('--t-amber', '#f2a20c'), ambersoft: g('--t-amber-soft', '#fff0d4'),
      good: g('--good', '#00c853'), goodsoft: g('--good-soft', '#d9f9e5'), goodink: g('--good-ink', '#007533'),
      ongood: g('--on-good', '#00391a'), bad: g('--bad', '#ff1744'), badsoft: g('--bad-soft', '#ffdfe5'), badink: g('--bad-ink', '#c7002e'), warn: g('--warn', '#d97706'),
      waitbg: dark ? '#2e2638' : '#efe9ff', waitink: dark ? '#ffffff' : '#5b3fc0',
      rink: dark ? '#1b2229' : '#f3f9fc', pitch: dark ? '#123322' : '#2e9e5b', pitchline: 'rgba(255,255,255,0.55)', rod: dark ? '#8c8496' : '#6f6878',
      floor: g('--surface-2', '#f7f6f9'), table: dark ? '#2b2a6e' : '#3b4cc0', ball: '#ffffff', ballline: '#c9c3cf',
      arena: dark ? '#0d0b10' : '#1d1a22', arenaline: dark ? '#2a2530' : '#3d3745', wall: dark ? '#4a4450' : '#cfc9d5',
      dohyo: dark ? '#3a2f1e' : '#f6e7c8', amberring: dark ? '#2a2416' : '#efe0bf', ice: dark ? '#dfe9ef' : '#ffffff', granite: '#8f8898',
      green: dark ? '#1c4a2c' : '#5cc77f', greenwall: dark ? '#7a5c3c' : '#a77b4f', greenline: 'rgba(255,255,255,0.4)', hole: '#111', ongreen: '#ffffff',
      felt: dark ? '#0f3b2c' : '#1f7a55', wood: dark ? '#5a3e26' : '#9a6a3f', paper: dark ? '#2a2530' : '#ffffff',
    };
  }

  self.MGDraw = { R, themeColors, W, H, h: { rr, fillRR, circle, line, text, pc, psoft, wrap, button, hit, board, field, who, bigScore, letterKeys, KEYS, tankBody, cardBack } };
})();
