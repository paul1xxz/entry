'use strict';
// Duo minigames page (vault): picker, play screen, local test modes and the relay mode.
// window.ScoutMinigames.mount(rootEl, { relayUrl, getDuo }) — see README.md for wiring.
(function () {
  const MG = self.MG, NET = self.MGNet, D = self.MGDraw;
  // The app is going to be renamed; keep the product name in one place.
  const APP_NAME = self.MG_APP_NAME || 'Entry';
  const GROUPS = [
    ['Quick turns', ['ttt', 'c4', 'rps', 'dots', 'nim', 'pig', 'checkers', 'eights', 'battleship']],
    ['Words and quiz', ['trivia', 'hangman', 'wordhunt', 'anagrams', 'guess', 'memory']],
    ['Arcade', ['reaction', 'pong', 'airhockey', 'foosball', 'tabletennis', 'cycles', 'tanks', 'sumo', 'targets']],
    ['Aim and shoot', ['pool', 'cuppong', 'darts', 'archery', 'hoops', 'knockout', 'curling', 'golf', 'artillery']],
  ];
  const SIMUL = new Set(['rps', 'memory', 'trivia', 'hangman', 'wordhunt', 'anagrams', 'guess']); // both play at once
  const KEYMAP = {
    p1: { KeyW: 'u', KeyS: 'd', KeyA: 'l', KeyD: 'r', Space: 'a' },
    p2: { ArrowUp: 'u', ArrowDown: 'd', ArrowLeft: 'l', ArrowRight: 'r', Enter: 'a', NumpadEnter: 'a' },
  };
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };

  const S = { root: null, mode: 'bot', game: null, host: null, guest: null, sess: null, me: 0, ui: {}, keys: { p1: {}, p2: {} }, raf: 0, last: 0, acc: 0, botRnd: MG.rng(42), botMem: {}, botNext: 0, opts: {}, C: null, duo: null, frozen: false };

  function mount(root, opts = {}) {
    S.root = root; S.opts = opts;
    root.classList.add('mg');
    root.innerHTML = '';
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    if (opts.getDuo) Promise.resolve(opts.getDuo()).then((d) => { S.duo = d; if (!S.game) renderPicker(); }).catch(() => {});
    renderPicker();
  }

  // ---------------- picker ----------------
  function renderPicker() {
    stopLoop();
    S.game = null;
    const r = S.root;
    r.innerHTML = '';
    const head = el('div', 'section-head mg-head');
    head.append(el('h2', null, 'Duo minigames'));
    const seg = el('div', 'seg mg-mode');
    [['bot', 'vs Bot'], ['hotseat', 'Same keyboard'], ['duo', 'Duo (relay)']].forEach(([m, label]) => {
      const b = el('button', 'seg-btn' + (S.mode === m ? ' on' : ''), label);
      b.type = 'button'; b.dataset.mode = m;
      b.onclick = () => { S.mode = m; renderPicker(); };
      seg.append(b);
    });
    head.append(seg);
    r.append(head);
    r.append(el('p', 'muted mg-sub', `Quick 1v1s for buy phase and deaths. Every game ends in about a minute. Moves go through the ${APP_NAME} relay, never through Riot chat.`));
    const banner = el('div', 'mg-banner');
    const relay = S.opts.relayUrl || (S.duo && S.duo.relay);
    if (S.duo && S.duo.duo && relay) { banner.append(el('strong', null, `Play vs ${S.duo.partner}?`), el('span', 'muted', ' Pick a game; they get the invite.')); }
    else if (S.mode === 'duo') banner.append(el('strong', null, 'Relay not set up yet. '), el('span', 'muted', 'Deploy the free relay (see the README), then games go to your duo. Until then use vs Bot or Same keyboard.'));
    else if (S.mode === 'hotseat') banner.append(el('strong', null, 'Same keyboard: '), el('span', 'muted', 'left player WASD + Space, right player arrows + Enter. Turn games: take turns with the mouse.'));
    else banner.append(el('strong', null, 'Local test: '), el('span', 'muted', 'you play against a bot over the local transport (same messages as the relay).'));
    r.append(banner);
    for (const [title, ids] of GROUPS) {
      r.append(el('h3', 'mg-group', title));
      const grid = el('div', 'mg-grid');
      for (const id of ids) {
        const g = MG.games[id];
        const card = el('button', 'mg-card');
        card.type = 'button'; card.dataset.game = id;
        const cv = el('canvas', 'mg-thumb');
        card.append(cv);
        const meta = el('div', 'mg-meta');
        meta.append(el('div', 'mg-name', g.name), el('div', 'mg-blurb', g.blurb));
        const tag = el('div', 'mg-tags');
        tag.append(el('span', 'mg-tag ' + (g.kind === 'realtime' ? 'rt' : 'tb'), g.kind === 'realtime' ? 'Real-time' : SIMUL.has(id) ? 'Race' : 'Turns'));
        meta.append(tag);
        card.append(meta);
        card.onclick = () => start(id);
        grid.append(card);
        drawThumb(cv, id);
      }
      r.append(grid);
    }
  }
  function drawThumb(cv, id) {
    const g = MG.games[id];
    const dpr = window.devicePixelRatio || 1;
    cv.width = 192 * dpr; cv.height = 108 * dpr;
    const c = cv.getContext('2d');
    c.scale((192 / D.W) * dpr, (108 / D.H) * dpr);
    const st = g.init(1234);
    try { D.R[id].draw(c, g.view ? g.view(st, 0) : st, 0, colors(), {}); } catch (e) { console.error(id, e); }
  }
  const colors = () => (S.C = S.C || D.themeColors(S.root));

  // ---------------- play ----------------
  async function start(id, seed) {
    stopLoop();
    S.game = id; S.ui = {}; S.botMem = {}; S.botNext = 0; S.frozen = false;
    const r = S.root;
    r.innerHTML = '';
    const g = MG.games[id];
    const top = el('div', 'mg-top');
    const back = el('button', 'btn-quiet mg-back', '← Games'); back.type = 'button'; back.onclick = () => { leave(); renderPicker(); };
    top.append(back, el('h2', 'mg-title', g.name));
    const score = el('div', 'mg-score');
    score.innerHTML = '<span class="mg-chip p0"><b class="mg-s0">0</b> <span class="mg-n0"></span></span><span class="mg-clock"></span><span class="mg-chip p1"><span class="mg-n1"></span> <b class="mg-s1">0</b></span>';
    top.append(score);
    r.append(top);
    const stage = el('div', 'mg-stage');
    const cv = el('canvas', 'mg-canvas');
    cv.tabIndex = 0;
    stage.append(cv);
    const over = el('div', 'mg-over'); over.hidden = true;
    stage.append(over);
    r.append(stage);
    r.append(el('p', 'muted mg-controls', controlsText(id)));
    cv.addEventListener('mousedown', onClick);
    S.cv = cv; S.over = over;
    sizeCanvas();
    // sessions over the local transport (the relay one is used in duo mode)
    if (S.mode === 'duo' && (S.opts.relayUrl || (S.duo && S.duo.relay)) && S.duo && S.duo.room) {
      const t = NET.relayTransport(S.opts.relayUrl || S.duo.relay);
      try {
        const { role } = await t.connect(S.duo.room);
        S.sess = NET.createSession({ transport: t, role, onUpdate: () => {}, onEvent });
        S.me = S.sess.me; S.host = role === 'host' ? S.sess : null; S.guest = null;
        if (role === 'host') S.sess.start(id, seed); else S.sess.start(id);
      } catch (e) { showMsg('Could not reach the relay', String(e.message || e)); return; }
    } else {
      const [ta, tb] = NET.localPair();
      S.host = NET.createSession({ transport: ta, role: 'host', onEvent });
      S.guest = NET.createSession({ transport: tb, role: 'guest' });
      await ta.connect('local'); await tb.connect('local');
      S.sess = S.host; S.me = 0;
      S.host.start(id, seed);
    }
    startLoop();
  }
  function controlsText(id) {
    const g = MG.games[id];
    if (S.mode === 'hotseat' && g.kind === 'realtime') return g.controls;
    if (g.kind === 'realtime') return g.controls.replace(/ · P2[^·]*$/, '').replace('P1 ', '') + '  (arrows work too)';
    return g.controls;
  }
  function leave() { stopLoop(); if (S.sess && S.mode === 'duo') S.sess.leave(); S.host = S.guest = S.sess = null; }
  function onEvent(e) {
    if (e.type === 'leave') showMsg('Your duo left', '');
  }
  function sizeCanvas() {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.min(S.root.clientWidth || 960, 1000);
    S.cv.style.width = w + 'px'; S.cv.style.height = Math.round((w * D.H) / D.W) + 'px';
    S.cv.width = Math.round(w * dpr); S.cv.height = Math.round(((w * D.H) / D.W) * dpr);
    S.scale = (w * dpr) / D.W;
  }

  // ---------------- loop ----------------
  function startLoop() { S.last = performance.now(); S.acc = 0; const f = (t) => { frame(t); S.raf = requestAnimationFrame(f); }; S.raf = requestAnimationFrame(f); }
  function stopLoop() { if (S.raf) cancelAnimationFrame(S.raf); S.raf = 0; }
  function frame(now) {
    if (S.frozen) return render();
    S.acc += Math.min(0.1, (now - S.last) / 1000); S.last = now;
    while (S.acc >= MG.TICK) { S.acc -= MG.TICK; tick(); }
    render();
  }
  function tick() {
    const g = MG.games[S.game];
    pushInputs(g);
    if (S.host) S.host.tick();
    driveBot(g);
  }
  function pushInputs(g) {
    if (g.kind !== 'realtime' || !S.sess) return;
    const k1 = S.keys.p1, k2 = S.keys.p2;
    if (S.mode === 'hotseat' && S.guest) { S.sess.setInput(k1); S.guest.setInput(k2); }
    else { const m = {}; for (const x of ['u', 'd', 'l', 'r', 'a']) m[x] = !!(k1[x] || k2[x]); S.sess.setInput(m); }
  }
  function driveBot(g) {
    if (!S.guest || !S.guest.view || S.guest.view.over) return;
    const botPlays = S.mode === 'bot' || (S.mode === 'hotseat' && g.kind !== 'realtime' && SIMUL.has(S.game));
    if (!botPlays || S.guest.game !== S.game) return;
    if (g.kind === 'realtime') { S.guest.setInput(g.bot(S.guest.view, 1, S.botRnd, S.botMem)); return; }
    if (performance.now() < S.botNext) return;
    S.botNext = performance.now() + 120;
    const m = g.bot(S.guest.view, 1, S.botRnd, S.botMem);
    if (m != null) { S.guest.move(m); S.botNext = performance.now() + 450 + S.botRnd() * 500; }
  }

  // ---------------- drawing ----------------
  function render() {
    const s = S.sess, v = s && s.view;
    if (!v || !S.cv) return;
    const c = S.cv.getContext('2d');
    const C = colors();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, S.cv.width, S.cv.height);
    c.setTransform(S.scale, 0, 0, S.scale, 0, 0);
    try { D.R[S.game].draw(c, v, S.me, C, S.ui); } catch (e) { console.error(e); }
    const names = nameOf();
    const q = (sel) => S.root.querySelector(sel);
    q('.mg-s0').textContent = fmtScore(v.score[0]); q('.mg-s1').textContent = fmtScore(v.score[1]);
    q('.mg-n0').textContent = names[0]; q('.mg-n1').textContent = names[1];
    const g = MG.games[S.game];
    const left = g.kind === 'realtime' && v.limit ? Math.max(0, Math.ceil((v.limit - v.time) / 60)) : g.TIME ? Math.max(0, Math.ceil((g.TIME - v.t) / 60)) : null;
    q('.mg-clock').textContent = left != null ? `${left}s` : v.over ? '' : v.turn != null ? (v.turn === S.me ? 'Your turn' : S.mode === 'hotseat' ? 'Right player' : 'Their turn') : '';
    if (s.paused) showMsg('Paused', s.paused);
    else if (v.over) showOver(v.over);
    else S.over.hidden = true;
  }
  const fmtScore = (n) => (n >= 1000 ? n.toLocaleString('en-US') : String(n));
  function nameOf() {
    const them = S.mode === 'bot' ? 'Bot' : S.mode === 'hotseat' ? 'Right' : (S.duo && S.duo.partner) || 'Duo';
    const you = S.mode === 'hotseat' ? 'Left' : 'You';
    return S.me === 0 ? [you, them] : [them, you];
  }
  function showOver(o) {
    if (!S.over.hidden && S.over.dataset.kind === 'over') return;
    S.over.innerHTML = ''; S.over.dataset.kind = 'over';
    const names = nameOf();
    const txt = o.winner === 'draw' ? 'Draw' : o.winner === S.me && S.mode !== 'hotseat' ? 'You win' : `${names[o.winner]} ${S.mode === 'hotseat' || o.winner === S.me ? 'wins' : 'wins'}`;
    const box = el('div', 'mg-over-box');
    box.append(el('div', 'mg-over-title ' + (o.winner === 'draw' ? '' : o.winner === 0 ? 'p0' : 'p1'), txt));
    if (o.time) box.append(el('div', 'muted', 'Time is up'));
    const row = el('div', 'mg-over-row');
    const again = el('button', 'btn', 'Rematch'); again.type = 'button'; again.onclick = () => { S.over.hidden = true; S.ui = {}; S.botMem = {}; if (S.mode === 'duo') S.sess.rematch(); else start(S.game); };
    const pick = el('button', 'btn-quiet', 'Other game'); pick.type = 'button'; pick.onclick = () => { leave(); renderPicker(); };
    row.append(again, pick); box.append(row);
    S.over.append(box); S.over.hidden = false;
  }
  function showMsg(title, sub) {
    if (!S.over) return;
    S.over.innerHTML = ''; S.over.dataset.kind = 'msg';
    const box = el('div', 'mg-over-box');
    box.append(el('div', 'mg-over-title', title));
    if (sub) box.append(el('div', 'muted', sub));
    S.over.append(box); S.over.hidden = false;
  }

  // ---------------- input ----------------
  function onKey(e) {
    if (!S.game || !S.sess) return;
    const g = MG.games[S.game], down = e.type === 'keydown';
    const R = D.R[S.game];
    if (g.kind !== 'realtime') {
      if (!down) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const m = R.key && R.key(S.sess.view, S.me, k, S.ui);
      if (m) sendMove(m);
      if (R.key && (e.key.length === 1 || ['Enter', 'Backspace', 'Escape'].includes(e.key))) e.preventDefault();
      return;
    }
    for (const side of ['p1', 'p2']) { const a = KEYMAP[side][e.code]; if (a) { S.keys[side][a] = down; e.preventDefault(); } }
  }
  function onClick(e) {
    if (!S.sess || !S.sess.view) return;
    const g = MG.games[S.game], R = D.R[S.game];
    if (g.kind === 'realtime' || !R.click) return;
    const rect = S.cv.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * D.W, y = ((e.clientY - rect.top) / rect.height) * D.H;
    const v = S.sess.view;
    const hot2 = S.mode === 'hotseat' && !SIMUL.has(S.game) && v.turn === 1;
    const m = R.click(v, hot2 ? 1 : S.me, x, y, S.ui);
    if (m) sendMove(m, hot2);
  }
  function sendMove(m, asP2) { if (asP2 && S.guest) S.guest.move(m); else S.sess.move(m); }

  /** Pause or resume (the app calls this when a round starts / when you are back in buy phase). */
  function pause(on, why) { if (S.sess) S.sess.pause(on, why); }

  // ---------------- test hooks (screenshots) ----------------
  /** Plays `steps` ticks of game `id` with bots on both sides, then freezes the screen on it. */
  async function _sim(id, steps, seed = 7) {
    await start(id, seed);
    stopLoop();
    const g = MG.games[id];
    const st = g.init(seed);
    const rnd = [MG.rng(seed + 1), MG.rng(seed + 2)], mem = [{}, {}];
    for (let n = 0; n < steps && !st.over; n++) {
      if (g.kind === 'realtime') g.step(st, [0, 1].map((p) => MG.input(g.bot(g.view ? g.view(st, p) : st, p, rnd[p], mem[p]))));
      else {
        if (g.step) g.step(st, [MG.NOINPUT, MG.NOINPUT]);
        if (n % (g.step ? 25 : 1) === 0) for (const p of [0, 1]) { const m = g.bot(g.view ? g.view(st, p) : st, p, rnd[p], mem[p]); if (m != null) g.move(st, p, m); }
      }
    }
    S.host.state = st; S.host.view = g.view ? g.view(st, 0) : MG.clone(st);
    S.frozen = true; S.over.hidden = true;
    render();
    return { over: st.over, score: st.score };
  }
  function _theme() { S.C = null; if (S.game) render(); else renderPicker(); }
  function _type(s) { S.ui.buf = s; render(); }

  self.ScoutMinigames = { mount, pause, start, _sim, _theme, _type, _state: S, APP_NAME };
})();
