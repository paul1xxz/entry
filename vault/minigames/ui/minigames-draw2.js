'use strict';
// Canvas drawing for the party-pack games (logic/party.js). Same contract as minigames-draw.js;
// word games also get `ui`, a small local object for the word being typed or traced.
(function () {
  const MG = self.MG, D = self.MGDraw, R = D.R, W = D.W, H = D.H, TAU = Math.PI * 2;
  const { rr, fillRR, circle, line, text, pc, psoft, wrap, button, hit, board, field, who, bigScore } = D.h;

  // ---- shared: word entry (Word hunt, Anagrams) ----
  function wordKey(v, me, k, ui, letters) {
    ui.buf = ui.buf || '';
    if (k === 'Enter') { const w = ui.buf; ui.buf = ''; ui.path = []; return w.length ? { w } : null; }
    if (k === 'Backspace') { ui.buf = ui.buf.slice(0, -1); if (ui.path) ui.path.pop(); return null; }
    if (k === 'Escape') { ui.buf = ''; ui.path = []; return null; }
    if (/^[a-z]$/i.test(k) && ui.buf.length < 8) { ui.buf += k.toUpperCase(); ui.path = []; }
    return null;
  }
  function wordSide(c, C, v, me, ui, x0, total) {
    const mine = v.found[me], them = v.found[1 - me];
    fillRR(c, x0, 20, 220, 44, 22, C.surface2);
    text(c, ui.buf || 'type or click…', x0 + 110, 43, { size: ui.buf ? 20 : 13, weight: ui.buf ? 750 : 500, color: ui.buf ? C.text : C.faint });
    const last = v.last[me];
    if (last && v.t - last.t < 90) text(c, last.ok ? `${last.w.toUpperCase()} +${last.pts}` : `${last.w.toUpperCase()}: ${last.why}`, x0 + 110, 80, { size: 13, color: last.ok ? C.goodink : C.badink });
    [me, 1 - me].forEach((p, k) => {
      const y = 108 + k * 26;
      text(c, `${who(p, me)}`, x0, y, { size: 13, color: pc(C, p), align: 'left', weight: 700 });
      text(c, `${v.score[p]} pts · ${v.found[p].length} words`, x0 + 220, y, { size: 13, color: C.text, align: 'right' });
    });
    const words = mine.slice(-24).reverse();
    words.forEach((w, k) => text(c, w.toUpperCase(), x0 + (k % 3) * 74, 172 + Math.floor(k / 3) * 20, { size: 12, color: C.text2, align: 'left', weight: 500 }));
    if (v.over) text(c, `Them: ${them.slice(0, 6).join(', ').toUpperCase()}${them.length > 6 ? '…' : ''}`, x0, 340, { size: 11, color: C.muted, align: 'left', weight: 500 });
    const left = Math.max(0, (total - v.t) / 60);
    fillRR(c, x0, 340 - (v.over ? 20 : 0) - 6, 220, 6, 3, C.surface2);
    fillRR(c, x0, 340 - (v.over ? 20 : 0) - 6, Math.max(6, (220 * left * 60) / total), 6, 3, left < 10 ? C.bad : C.violet);
  }

  // ---- Word hunt ----
  const WH = { x: 40, y: 30, s: 74 };
  const whTile = (i) => ({ x: WH.x + (i % 4) * WH.s, y: WH.y + Math.floor(i / 4) * WH.s, w: WH.s - 8, h: WH.s - 8, r: 12 });
  R.wordhunt = {
    draw(c, v, me, C, ui) {
      board(c, C, WH.x - 12, WH.y - 12, WH.s * 4 + 16, WH.s * 4 + 16);
      const path = ui.path && ui.path.length ? ui.path : ui.buf ? MG.pathFor(v.grid, ui.buf) || [] : [];
      for (let k = 1; k < path.length; k++) { const a = whTile(path[k - 1]), b = whTile(path[k]); line(c, a.x + a.w / 2, a.y + a.h / 2, b.x + b.w / 2, b.y + b.h / 2, C.p0soft2, 10); }
      v.grid.forEach((ch, i) => {
        const t = whTile(i), on = path.includes(i);
        fillRR(c, t.x, t.y, t.w, t.h, 12, on ? pc(C, me) : C.paper);
        rr(c, t.x, t.y, t.w, t.h, 12); c.strokeStyle = on ? pc(C, me) : C.line; c.lineWidth = 2; c.stroke();
        text(c, ch, t.x + t.w / 2, t.y + t.h / 2 + 1, { size: 30, weight: 800, color: on ? '#fff' : C.text });
      });
      wordSide(c, C, v, me, ui, 380, MG.games.wordhunt.TIME);
    },
    click(v, me, x, y, ui) {
      const i = v.grid.findIndex((_, k) => hit(whTile(k), x, y));
      if (i < 0) { if (x > 380 && y < 70 && ui.buf) { const w = ui.buf; ui.buf = ''; ui.path = []; return { w }; } return null; }
      ui.path = ui.path || [];
      const lastI = ui.path[ui.path.length - 1];
      if (lastI === i) { const w = ui.buf; ui.buf = ''; ui.path = []; return w ? { w } : null; } // click the last tile again to send
      const touching = lastI == null || (Math.abs((lastI % 4) - (i % 4)) <= 1 && Math.abs(Math.floor(lastI / 4) - Math.floor(i / 4)) <= 1);
      if (ui.path.includes(i) || !touching) { ui.path = [i]; ui.buf = v.grid[i]; return null; }
      ui.path.push(i); ui.buf = (ui.buf || '') + v.grid[i];
      return null;
    },
    key: (v, me, k, ui) => wordKey(v, me, k, ui),
  };

  // ---- Anagrams ----
  const anTile = (k) => ({ x: 40 + k * 52, y: 150, w: 46, h: 56, r: 10 });
  R.anagrams = {
    draw(c, v, me, C, ui) {
      text(c, 'Make words from these six letters', 40, 40, { size: 13, color: C.muted, align: 'left', weight: 500 });
      const used = [];
      const pool = v.letters.slice();
      for (const ch of ui.buf || '') { const k = pool.findIndex((x, j) => x === ch && !used.includes(j)); if (k >= 0) used.push(k); }
      v.letters.forEach((ch, k) => {
        const t = anTile(k), on = used.includes(k);
        fillRR(c, t.x, t.y + (on ? -10 : 0), t.w, t.h, 10, on ? pc(C, me) : C.paper);
        rr(c, t.x, t.y + (on ? -10 : 0), t.w, t.h, 10); c.strokeStyle = on ? pc(C, me) : C.wood; c.lineWidth = 3; c.stroke();
        text(c, ch, t.x + t.w / 2, t.y + t.h / 2 + (on ? -10 : 0), { size: 28, weight: 800, color: on ? '#fff' : C.text });
      });
      fillRR(c, 36, 226, 320, 8, 4, C.wood);
      text(c, 'Enter sends · Backspace undoes', 40, 262, { size: 12, color: C.muted, align: 'left', weight: 500 });
      wordSide(c, C, v, me, ui, 380, MG.games.anagrams.TIME);
    },
    click(v, me, x, y, ui) {
      const k = v.letters.findIndex((_, j) => hit({ ...anTile(j), y: anTile(j).y - 12, h: 70 }, x, y));
      if (k >= 0) { ui.buf = (ui.buf || '') + v.letters[k]; if (!MG.canMake(v.letters, ui.buf)) ui.buf = ui.buf.slice(0, -1); return null; }
      if (x > 380 && y < 70 && ui.buf) { const w = ui.buf; ui.buf = ''; return { w }; }
      return null;
    },
    key: (v, me, k, ui) => { const m = wordKey(v, me, k, ui); if (ui.buf && !MG.canMake(v.letters, ui.buf)) ui.buf = ui.buf.slice(0, -1); return m; },
  };

  // ---- Speed checkers ----
  const CKB = { x: 182, y: 12, s: 56 };
  R.checkers = {
    draw(c, v, me, C, ui) {
      const N = 6;
      const moves = v.turn === me && !v.over ? MG.ckMoves(v, me) : [];
      for (let i = 0; i < N * N; i++) {
        const r = Math.floor(i / N), k = i % N, x = CKB.x + k * CKB.s, y = CKB.y + r * CKB.s;
        c.fillStyle = (r + k) % 2 ? C.wood : C.paper; c.fillRect(x, y, CKB.s, CKB.s);
        if (v.last && (v.last.from === i || v.last.to === i)) { c.fillStyle = 'rgba(242,162,12,0.35)'; c.fillRect(x, y, CKB.s, CKB.s); }
        if (ui.sel === i) { c.fillStyle = 'rgba(255,255,255,0.3)'; c.fillRect(x, y, CKB.s, CKB.s); }
        if (ui.sel != null && moves.some((m) => m.from === ui.sel && m.to === i)) circle(c, x + CKB.s / 2, y + CKB.s / 2, 8, pc(C, me));
        const pcx = v.board[i];
        if (pcx) {
          circle(c, x + CKB.s / 2, y + CKB.s / 2 + 3, 21, 'rgba(0,0,0,0.25)');
          circle(c, x + CKB.s / 2, y + CKB.s / 2, 21, pc(C, pcx.p));
          circle(c, x + CKB.s / 2, y + CKB.s / 2, 14, null, 'rgba(255,255,255,0.45)', 2);
          if (pcx.k) text(c, '♛', x + CKB.s / 2, y + CKB.s / 2 + 1, { size: 18, color: '#fff' });
        }
      }
      rr(c, CKB.x, CKB.y, CKB.s * 6, CKB.s * 6, 4); c.strokeStyle = C.wood; c.lineWidth = 4; c.stroke();
      [0, 1].forEach((p) => {
        const x = p === 0 ? 90 : W - 90, on = v.turn === p && !v.over;
        if (on) fillRR(c, x - 70, 130, 140, 90, 14, psoft(C, p));
        text(c, who(p, me), x, 150, { size: 13, color: on ? C.text : C.muted });
        text(c, `${v.score[p]} taken`, x, 174, { size: 15, weight: 750, color: pc(C, p) });
        if (on) { const left = Math.max(0, 1 - v.clock / MG.games.checkers.MOVE_TIME); fillRR(c, x - 50, 196, 100, 6, 3, C.bg); fillRR(c, x - 50, 196, Math.max(6, 100 * left), 6, 3, left < 0.3 ? C.bad : pc(C, p)); }
      });
    },
    click(v, me, x, y, ui) {
      const k = Math.floor((x - CKB.x) / CKB.s), r = Math.floor((y - CKB.y) / CKB.s);
      if (k < 0 || k >= 6 || r < 0 || r >= 6) { ui.sel = null; return null; }
      const i = r * 6 + k;
      if (ui.sel != null && MG.ckMoves(v, me).some((m) => m.from === ui.sel && m.to === i)) { const from = ui.sel; ui.sel = v.chain != null ? i : null; return { from, to: i }; }
      ui.sel = v.board[i] && v.board[i].p === me ? i : null;
      return null;
    },
  };

  // ---- Paint cannons ----
  R.artillery = {
    draw(c, v, me, C) {
      const cw = W / MG.games.artillery.COLS;
      field(c, C, C.sky);
      c.beginPath(); c.moveTo(4, H - 4);
      v.ground.forEach((g, i) => { c.lineTo(i * cw, g); c.lineTo((i + 1) * cw, g); });
      c.lineTo(W - 4, H - 4); c.closePath(); c.fillStyle = C.hill; c.fill();
      v.splats.forEach((s) => { c.globalAlpha = 0.8; circle(c, s.x, s.y, 10, pc(C, s.p)); circle(c, s.x + 9, s.y - 4, 4, pc(C, s.p)); circle(c, s.x - 8, s.y - 6, 3, pc(C, s.p)); c.globalAlpha = 1; });
      v.can.forEach((cn, p) => {
        const dir = p ? -1 : 1;
        line(c, cn.x, cn.y - 12, cn.x + Math.cos(cn.ang) * 24 * dir, cn.y - 12 - Math.sin(cn.ang) * 24, C.text, 7);
        fillRR(c, cn.x - 16, cn.y - 16, 32, 16, 8, pc(C, p));
        circle(c, cn.x - 9, cn.y - 1, 5, C.text); circle(c, cn.x + 9, cn.y - 1, 5, C.text);
      });
      if (v.shot && v.shot.path.length) { v.shot.path.forEach(([x, y], k) => circle(c, x, y, 1 + (k / v.shot.path.length) * 4, pc(C, v.shot.p))); }
      // wind
      fillRR(c, 260, 14, 120, 26, 13, C.surface);
      text(c, `Wind ${v.wind > 0 ? '→' : v.wind < 0 ? '←' : '·'} ${Math.abs(v.wind)}`, 320, 28, { size: 13, color: C.text });
      if (!v.shot && !v.over) {
        const x = v.turn ? W - 170 : 30;
        fillRR(c, x, 18, 140, 8, 4, C.surface); fillRR(c, x, 18, Math.max(8, 140 * (v.charge || 0)), 8, 4, pc(C, v.turn));
        text(c, v.turn === me ? 'Your shot' : 'Their shot', x, 40, { size: 12, color: C.text, align: 'left' });
      }
      [0, 1].forEach((p) => { for (let k = 0; k < 2; k++) circle(c, (p ? W - 30 : 30) + (p ? -k : k) * 16, 62, 5, k < 2 - v.score[1 - p] ? pc(C, p) : C.line); });
    },
  };

  // ---- Wild eights ----
  const SUIT_COL = (C) => [C.p0, C.p1, C.violet, C.amber];
  function suitMark(c, C, s, x, y, r, col) {
    c.save(); c.translate(x, y); c.fillStyle = col || SUIT_COL(C)[s]; c.beginPath();
    if (s === 0) c.arc(0, 0, r, 0, TAU);
    else if (s === 1) c.rect(-r, -r, r * 2, r * 2);
    else if (s === 2) { c.moveTo(0, -r * 1.2); c.lineTo(r * 1.1, r); c.lineTo(-r * 1.1, r); c.closePath(); }
    else { c.moveTo(0, -r * 1.3); c.lineTo(r, 0); c.lineTo(0, r * 1.3); c.lineTo(-r, 0); c.closePath(); }
    c.fill(); c.restore();
  }
  function card(c, C, x, y, cd, faceUp) {
    fillRR(c, x, y, 52, 74, 8, faceUp ? C.paper : C.violet);
    rr(c, x, y, 52, 74, 8); c.strokeStyle = C.line; c.lineWidth = 1.5; c.stroke();
    if (!faceUp) { rr(c, x + 6, y + 6, 40, 62, 5); c.strokeStyle = 'rgba(255,255,255,0.4)'; c.lineWidth = 2; c.stroke(); return; }
    const col = cd.r === 8 ? C.text : SUIT_COL(C)[cd.s];
    text(c, String(cd.r), x + 12, y + 14, { size: 15, weight: 800, color: col });
    if (cd.r === 8) [0, 1, 2, 3].forEach((s, k) => suitMark(c, C, s, x + 18 + (k % 2) * 16, y + 34 + Math.floor(k / 2) * 18, 6));
    else suitMark(c, C, cd.s, x + 26, y + 44, 12);
  }
  const handPos = (n, k, y) => ({ x: 320 - (n * 58) / 2 + k * 58, y, w: 52, h: 74 });
  const DECK = { x: 250, y: 140, w: 52, h: 74 };
  const SUIT_BTN = [0, 1, 2, 3].map((s) => ({ s, x: 420 + s * 40, y: 160, w: 34, h: 34, r: 17 }));
  R.eights = {
    draw(c, v, me, C, ui) {
      const mine = v.hands[me], them = v.hands[1 - me];
      them.forEach((_, k) => card(c, C, handPos(them.length, k, 14).x, 14, null, false));
      text(c, `Them · ${them.length} cards`, 40, 30, { size: 12, color: pc(C, 1 - me), align: 'left', weight: 700 });
      card(c, C, DECK.x, DECK.y, null, false); text(c, `${v.deck}`, DECK.x + 26, DECK.y + 88, { size: 11, color: C.muted });
      const top = v.pile[v.pile.length - 1];
      card(c, C, 330, 140, top, true);
      text(c, 'Now:', 400, 130, { size: 11, color: C.muted, align: 'left' });
      suitMark(c, C, v.suit, 440, 130, 7);
      const my = v.turn === me && !v.over;
      text(c, my ? (ui.wild != null ? 'Pick a colour for your 8' : 'Your turn') : v.over ? '' : 'Their turn', 470, 218, { size: 13, color: my ? pc(C, me) : C.muted });
      if (my && ui.wild != null) SUIT_BTN.forEach((b) => { button(c, C, b, { fill: C.surface2 }); suitMark(c, C, b.s, b.x + 17, b.y + 17, 8); });
      mine.forEach((cd, k) => {
        const p = handPos(mine.length, k, 264), ok = my && (cd.r === 8 || cd.s === v.suit || cd.r === top.r);
        card(c, C, p.x, p.y - (ok ? 8 : 0) - (ui.wild === k ? 10 : 0), cd, true);
        if (ok) { rr(c, p.x, p.y - 8, 52, 74, 8); c.strokeStyle = pc(C, me); c.lineWidth = 2.5; c.stroke(); }
      });
      text(c, `You · ${mine.length} cards`, 40, 346, { size: 12, color: pc(C, me), align: 'left', weight: 700 });
      if (my && !mine.some((cd) => cd.r === 8 || cd.s === v.suit || cd.r === top.r)) text(c, 'No match: click the deck', DECK.x + 26, DECK.y - 12, { size: 12, color: C.text });
    },
    click(v, me, x, y, ui) {
      const mine = v.hands[me];
      if (ui.wild != null) { const b = SUIT_BTN.find((b) => hit(b, x, y)); const i = ui.wild; ui.wild = null; return b ? { i, suit: b.s } : null; }
      if (hit(DECK, x, y)) return { draw: true };
      const k = mine.findIndex((_, j) => hit({ ...handPos(mine.length, j, 256), h: 82 }, x, y));
      if (k < 0) return null;
      if (mine[k].r === 8) { ui.wild = k; return null; }
      return { i: k };
    },
  };

  // ---- Who is it? ----
  const QB = (k) => ({ x: 14 + (k % 2) * 152, y: 40 + Math.floor(k / 2) * 34, w: 146, h: 28, r: 14 });
  const NB = (k) => ({ x: 326 + (k % 4) * 76, y: 40 + Math.floor(k / 4) * 30, w: 72, h: 24, r: 12 });
  R.guess = {
    draw(c, v, me, C) {
      const g = MG.games.guess, mine = v.pl[me];
      text(c, `Round ${v.round + 1} · first to 2 · ask, then name it`, 14, 18, { size: 12, color: C.muted, align: 'left', weight: 500 });
      g.QUESTIONS.forEach((q, k) => {
        const a = mine.asked.find((x) => x.id === q.id), b = QB(k);
        button(c, C, { ...b, label: '' }, { fill: a ? (a.yes ? C.goodsoft : C.badsoft) : C.surface2 });
        text(c, q.q, b.x + 10, b.y + 14, { size: 10.5, color: a ? (a.yes ? C.goodink : C.badink) : C.text, align: 'left', weight: 600 });
        if (a) text(c, a.yes ? 'YES' : 'NO', b.x + b.w - 10, b.y + 14, { size: 10, weight: 800, color: a.yes ? C.goodink : C.badink, align: 'right' });
      });
      g.NAMES.forEach((n, k) => {
        const b = NB(k), alive = v.left.includes(n), wrong = mine.wrong.includes(n), secret = v.secret === n;
        button(c, C, { ...b, label: '' }, { fill: secret ? pc(C, v.by == null ? me : v.by) : alive ? C.surface2 : C.bg, stroke: alive && !secret ? C.line : null, lw: 1 });
        text(c, n === 'KAYO' ? 'KAY/O' : n, b.x + b.w / 2, b.y + 12, { size: 10, weight: 700, color: secret ? '#fff' : wrong ? C.badink : alive ? (g.MAPS.includes(n) ? C.violetink : C.text) : C.faint });
      });
      const o = v.pl[1 - me];
      text(c, `Them: ${o.asked.length} questions, ${o.wrong.length} wrong guesses`, 14, 340, { size: 12, color: pc(C, 1 - me), align: 'left', weight: 600 });
      if (v.t < mine.lock) text(c, 'Wrong guess: wait…', 470, 340, { size: 12, color: C.badink });
      if (v.reveal >= 0) text(c, v.by == null ? `Time! It was ${v.secret}` : `${v.by === me ? 'You' : 'They'} got it: ${v.secret}`, 470, 340, { size: 13, color: v.by == null ? C.text : pc(C, v.by) });
    },
    click(v, me, x, y) {
      const g = MG.games.guess;
      const q = g.QUESTIONS.findIndex((_, k) => hit(QB(k), x, y));
      if (q >= 0) return { ask: g.QUESTIONS[q].id };
      const n = g.NAMES.findIndex((_, k) => hit(NB(k), x, y));
      return n >= 0 ? { guess: g.NAMES[n] } : null;
    },
  };

  // ---- Pool race ----
  R.pool = {
    draw(c, v, me, C) {
      const g = MG.games.pool, T = g.TB;
      field(c, C, C.surface2);
      fillRR(c, T.x0 - 22, T.y0 - 22, T.x1 - T.x0 + 44, T.y1 - T.y0 + 44, 18, C.wood);
      fillRR(c, T.x0, T.y0, T.x1 - T.x0, T.y1 - T.y0, 6, C.felt);
      line(c, 170, T.y0 + 4, 170, T.y1 - 4, 'rgba(255,255,255,0.25)', 2);
      g.POCKETS.forEach(([x, y]) => circle(c, x, y, g.PKR - 2, C.hole));
      v.balls.forEach((b) => {
        if (b.in) return;
        circle(c, b.x + 1.5, b.y + 2, g.BR, 'rgba(0,0,0,0.3)');
        const col = b.id === 'cue' ? '#fbfbfb' : b.id === 'eight' ? '#141216' : pc(C, b.p);
        circle(c, b.x, b.y, g.BR, col);
        if (b.id === 'eight') text(c, '8', b.x, b.y + 0.5, { size: 9, weight: 800, color: '#fff' });
        else circle(c, b.x - 3, b.y - 3, 2.5, 'rgba(255,255,255,0.6)');
      });
      if (!v.shooting && !v.over) {
        const cue = v.balls[0], a = v.aim, ch = v.charge || 0;
        c.setLineDash([5, 6]); line(c, cue.x, cue.y, cue.x + Math.cos(a) * 220, cue.y + Math.sin(a) * 220, 'rgba(255,255,255,0.55)', 1.5); c.setLineDash([]);
        const back = 14 + ch * 40;
        line(c, cue.x - Math.cos(a) * back, cue.y - Math.sin(a) * back, cue.x - Math.cos(a) * (back + 170), cue.y - Math.sin(a) * (back + 170), C.cue, 6);
        line(c, cue.x - Math.cos(a) * back, cue.y - Math.sin(a) * back, cue.x - Math.cos(a) * (back + 10), cue.y - Math.sin(a) * (back + 10), pc(C, v.turn), 6);
      }
      [0, 1].forEach((p) => {
        const left = v.balls.filter((b) => b.p === p && !b.in).length;
        text(c, `${who(p, me)}${v.turn === p && !v.over ? ' ·  to shoot' : ''}`, p ? W - 20 : 20, 14, { size: 12, color: pc(C, p), align: p ? 'right' : 'left', weight: 700 });
        for (let k = 0; k < 3; k++) circle(c, (p ? W - 26 : 26) + (p ? -k : k) * 16, 340, 6, k < 3 - left ? C.line : pc(C, p));
      });
      if (v.msg) text(c, { scratch: 'Scratch! Turn passes', again: 'Potted: go again', eight: 'Black potted!', 'early eight': 'Black too early!' }[v.msg] || '', 320, 340, { size: 13, color: C.text });
    },
  };

  // ---- Cup race ----
  R.cuppong = {
    draw(c, v, me, C) {
      const g = MG.games.cuppong;
      field(c, C, C.surface2);
      [0, 1].forEach((p) => {
        const L = g.LANE(p), l = v.ln[p];
        fillRR(c, L, 14, g.LW, 330, 14, C.table);
        line(c, L + g.LW / 2, 150, L + g.LW / 2, 340, 'rgba(255,255,255,0.35)', 2);
        g.cupPos(p).forEach((cp, k) => {
          if (!l.cups[k]) { circle(c, cp.x, cp.y, g.CUPR - 3, null, 'rgba(255,255,255,0.25)', 1.5); return; }
          circle(c, cp.x, cp.y, g.CUPR, C.cup); circle(c, cp.x, cp.y, g.CUPR - 4, C.cupin); circle(c, cp.x, cp.y, g.CUPR, null, '#fff', 2);
        });
        if (l.last && v.time - l.last.at < 30) text(c, l.last.hit ? 'Splash!' : 'Miss', l.last.x, l.last.y - 24, { size: 13, weight: 800, color: '#fff' });
        if (l.ball) {
          const b = l.ball, t = b.t / b.n, x = b.sx + (b.tx - b.sx) * t, y = b.sy + (b.ty - b.sy) * t, z = Math.sin(t * Math.PI) * 60;
          circle(c, x, y, 5, 'rgba(0,0,0,0.3)'); circle(c, x, y - z, 7 + z / 20, '#fff', C.ballline, 1.5);
        } else {
          const k = l.charge || 0, ty = 320 - (40 + k * 280);
          c.setLineDash([3, 5]); line(c, l.aim, 320, l.aim, ty, '#fff', 2); c.setLineDash([]);
          circle(c, l.aim, ty, 6, null, pc(C, p), 2.5);
          circle(c, l.aim, 322, 7, '#fff', pc(C, p), 3);
        }
        text(c, `${who(p, me)} · ${v.score[p]}/6`, L + 14, 330, { size: 13, weight: 750, color: '#fff', align: 'left' });
      });
    },
  };

  // ---- Darts ----
  function dartboard(c, C, cx, cy, r) {
    const g = MG.games.darts, sc = r / 170;
    circle(c, cx, cy, r + 18, C.boardrim);
    for (let k = 0; k < 20; k++) {
      const a0 = ((k * 18 - 9 - 90) * Math.PI) / 180, a1 = a0 + Math.PI / 10, dark = k % 2 === 0;
      const ring = (r0, r1, col) => { c.beginPath(); c.arc(cx, cy, r1 * sc, a0, a1); c.arc(cx, cy, r0 * sc, a1, a0, true); c.closePath(); c.fillStyle = col; c.fill(); };
      ring(15.9, 170, dark ? '#1d1a22' : '#f4ecd8');
      ring(99, 107, dark ? '#e83e8c' : '#19b4d6');
      ring(162, 170, dark ? '#e83e8c' : '#19b4d6');
      const am = (a0 + a1) / 2;
      text(c, String(g.SECT[k]), cx + Math.cos(am) * (r + 9), cy + Math.sin(am) * (r + 9), { size: 9, weight: 700, color: '#fff' });
    }
    circle(c, cx, cy, 15.9 * sc, '#19b4d6'); circle(c, cx, cy, 6.35 * sc, '#e83e8c');
  }
  R.darts = {
    draw(c, v, me, C) {
      const g = MG.games.darts;
      field(c, C, C.surface2);
      [0, 1].forEach((p) => {
        const cx = g.DB.xs[p], cy = g.DB.ys, l = v.pl[p];
        dartboard(c, C, cx, cy, g.DB.r);
        l.darts.forEach((d) => { circle(c, cx + d.x, cy + d.y, 4, pc(C, p), '#fff', 1.5); });
        const w = g.wob(v.time, p, 16);
        const hx = cx + l.ax + w.x, hy = cy + l.ay + w.y;
        if (l.darts.length < 9) { circle(c, hx, hy, 9, null, pc(C, p), 2.5); line(c, hx - 14, hy, hx + 14, hy, pc(C, p), 1.5); line(c, hx, hy - 14, hx, hy + 14, pc(C, p), 1.5); }
        const last = l.darts[l.darts.length - 1];
        text(c, `${who(p, me)} ${v.score[p]}`, cx, 22, { size: 15, weight: 800, color: pc(C, p) });
        text(c, `${l.darts.length}/9 darts${last ? ' · last ' + last.pts : ''}`, cx, 340, { size: 12, color: C.muted, weight: 500 });
      });
    },
  };

  // ---- Archery ----
  R.archery = {
    draw(c, v, me, C) {
      const g = MG.games.archery, A = g.AR;
      field(c, C, C.sky);
      fillRR(c, 4, 280, W - 8, 76, 0, C.hill);
      [0, 1].forEach((p) => {
        const cx = A.xs[p], cy = A.y, l = v.pl[p];
        line(c, cx - 60, cy + A.r - 10, cx - 80, 300, C.wood, 6); line(c, cx + 60, cy + A.r - 10, cx + 80, 300, C.wood, 6);
        const cols = ['#ffffff', '#ffffff', '#1d1a22', '#1d1a22', '#19b4d6', '#19b4d6', '#ff1744', '#ff1744', '#f5b52a', '#f5b52a'];
        for (let k = 0; k < 10; k++) circle(c, cx, cy, A.r * (1 - k / 10), cols[k], k < 2 ? '#d6d0dc' : null, 1);
        l.arrows.forEach((a) => { circle(c, cx + a.x, cy + a.y, 3.5, pc(C, p), '#fff', 1.5); });
        if (l.fly) { const t = l.fly.t / 24; circle(c, cx + l.fly.x, cy + l.fly.y, 3 + (1 - t) * 14, null, pc(C, p), 2); }
        const amp = l.draw < 0 ? 22 : l.draw < 30 ? 22 - l.draw * 0.5 : 7 + Math.max(0, l.draw - 90) * 0.25;
        if (l.arrows.length < 6 && !l.fly) { const w = g ? MG.games.darts.wob(v.time, p, amp) : { x: 0, y: 0 }; const hx = cx + l.ax + w.x, hy = cy + l.ay + w.y; circle(c, hx, hy, 10, null, pc(C, p), 2.5); circle(c, hx, hy, 2, pc(C, p)); }
        const wind = v.wind[p];
        text(c, `Wind ${wind > 0 ? '→' : wind < 0 ? '←' : '·'} ${Math.abs(wind)}`, cx, 300, { size: 12, color: '#fff', weight: 700 });
        text(c, `${who(p, me)} ${v.score[p]} · ${l.arrows.length}/6`, cx, 334, { size: 14, weight: 800, color: '#fff' });
        if (l.draw >= 0) { fillRR(c, cx - 50, 312, 100, 6, 3, 'rgba(255,255,255,0.3)'); fillRR(c, cx - 50, 312, Math.min(100, l.draw * 1.1), 6, 3, l.draw > 90 ? C.bad : pc(C, p)); }
      });
    },
  };

  // ---- Hoops ----
  R.hoops = {
    draw(c, v, me, C) {
      const g = MG.games.hoops;
      field(c, C, C.surface2);
      [0, 1].forEach((p) => {
        const L = p ? 330 : 10, cx = L + 150, l = v.pl[p];
        fillRR(c, L, 14, 300, 330, 14, C.court);
        c.beginPath(); c.arc(cx, 70, 130, 0.15, Math.PI - 0.15); c.strokeStyle = 'rgba(255,255,255,0.6)'; c.lineWidth = 2; c.stroke();
        rr(c, cx - 40, 30, 80, 100, 2); c.stroke();
        fillRR(c, cx - 34, 26, 68, 8, 2, '#ffffff');
        circle(c, cx, 52, 15, null, C.rim, 4);
        for (let k = -2; k <= 2; k++) line(c, cx + k * 6, 56, cx + k * 4, 76, 'rgba(255,255,255,0.7)', 1.2);
        const spot = g.SPOTS[l.spot], px = cx + spot.x, py = 70 + (spot.d * 260 > 230 ? 230 : spot.d * 260);
        circle(c, px, py + 14, 10, 'rgba(0,0,0,0.25)');
        if (l.ball) {
          const t = l.ball.t / 40, tx = cx + (l.ball.in ? 0 : l.ball.short ? 0 : 6), ty = l.ball.in ? 52 : l.ball.short ? 76 : 40;
          const x = px + (tx - px) * t, y = py + (ty - py) * t - Math.sin(t * Math.PI) * 70;
          basketball(c, C, x, y);
        } else {
          basketball(c, C, px, py);
          fillRR(c, L + 270, 120, 12, 200, 6, 'rgba(255,255,255,0.25)');
          const z0 = 320 - spot.d * 200;
          fillRR(c, L + 268, z0 - 11, 16, 22, 4, C.goodsoft);
          fillRR(c, L + 270, 320 - (l.charge || 0) * 200, 12, Math.max(6, (l.charge || 0) * 200), 6, pc(C, p));
        }
        if (l.last && v.time - l.last.at < 40) text(c, l.last.in ? (l.last.rim ? 'Rattled in!' : 'Swish!') : l.last.rim ? 'Off the rim' : 'Miss', cx, 150, { size: 16, weight: 850, color: '#fff' });
        text(c, `${who(p, me)} ${v.score[p]}`, L + 16, 330, { size: 15, weight: 800, color: '#fff', align: 'left' });
      });
    },
  };
  function basketball(c, C, x, y) { circle(c, x, y, 11, '#f08a24'); c.beginPath(); c.arc(x, y, 11, 0, TAU); c.moveTo(x - 11, y); c.lineTo(x + 11, y); c.moveTo(x, y - 11); c.lineTo(x, y + 11); c.strokeStyle = '#5a2c0a'; c.lineWidth = 1.2; c.stroke(); }

  // ---- Knock-off ----
  R.knockout = {
    draw(c, v, me, C) {
      const g = MG.games.knockout, K = g.KO;
      field(c, C, C.water);
      circle(c, K.x, K.y, K.r + 6, 'rgba(255,255,255,0.35)');
      circle(c, K.x, K.y, K.r, C.ice);
      circle(c, K.x, K.y, K.r * 0.55, null, C.p1soft2, 2);
      v.pk.forEach((k, i) => {
        if (k.out) return;
        if (v.phase === 'aim' && k.ang != null) {
          const len = 26 + (k.locked ? k.pow : (v.sel[k.p] === i && v.charge ? v.charge[k.p] : 0)) * 80;
          line(c, k.x, k.y, k.x + Math.cos(k.ang) * len, k.y + Math.sin(k.ang) * len, k.locked ? pc(C, k.p) : C.muted, k.locked ? 3 : 2);
        }
        circle(c, k.x, k.y + 2, g.KR, 'rgba(0,0,0,0.25)');
        circle(c, k.x, k.y, g.KR, pc(C, k.p));
        circle(c, k.x, k.y, g.KR - 5, null, 'rgba(255,255,255,0.5)', 2);
        if (v.phase === 'aim' && v.sel[k.p] === i && k.p === me) circle(c, k.x, k.y, g.KR + 5, null, C.text, 2);
      });
      [0, 1].forEach((p) => text(c, `${who(p, me)}: ${v.pk.filter((k) => k.p === p && !k.out).length} left`, p ? W - 20 : 20, 20, { size: 13, weight: 750, color: pc(C, p), align: p ? 'right' : 'left' }));
      if (v.phase === 'aim') text(c, `Aim · ${Math.max(0, Math.ceil((8 * 60 - v.t) / 60))}s`, 320, 348, { size: 13, color: C.text });
    },
  };

  // extra theme colours for these games
  const base = D.themeColors;
  D.themeColors = (el) => {
    const C = base(el);
    return Object.assign(C, {
      sky: C.dark ? '#16202c' : '#dff1fb', hill: C.dark ? '#244a32' : '#7cc48f', cue: C.dark ? '#c9a77a' : '#d9b98c',
      cup: '#ff1744', cupin: '#a80016', court: C.dark ? '#6b4426' : '#c98a4f', rim: '#ff6a00', boardrim: '#1d1a22',
      water: C.dark ? '#0e2a3a' : '#bfe6f5', violetink: C.dark ? '#c9b8ff' : '#5b3fc0',
    });
  };
})();
