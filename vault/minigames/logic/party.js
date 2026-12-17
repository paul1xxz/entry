'use strict';
// Party-pack games in the spirit of the iMessage game collections: short, two-player, one screen.
// Original names, rules simplified for speed, no assets. Same contract as turn.js / realtime.js.
(function () {
  const node = typeof module !== 'undefined' && module.exports;
  const MG = node ? require('./realtime') : self.MG;
  const DATA = node ? require('./data') : self.MGDATA;
  const WORDS_RAW = node ? require('./words-en') : self.MGWORDS;
  const { rand, randInt, shuffle, clamp, other, clone } = MG;
  const { base, tickBase, scorePoint, axis, collide, angDiff } = MG.phys;
  const W = MG.W, H = MG.H, hyp = Math.hypot;
  const pick = (rnd, a) => a[Math.floor(rnd() * a.length)];
  const leader = (s) => (s[0] === s[1] ? 'draw' : s[0] > s[1] ? 0 : 1);
  /** Ping-pong charge 0..1..0 for "hold to charge" controls. */
  const charge = (t, period) => (t < 0 ? 0 : 1 - Math.abs(((t / period) % 2) - 1));
  MG.charge = charge;

  // ---------- dictionary (lazy) ----------
  let DICT = null, PREFIX = null;
  const dict = () => {
    if (!DICT) {
      DICT = new Set(WORDS_RAW.split(' '));
      PREFIX = new Set();
      for (const w of DICT) for (let k = 1; k < w.length; k++) PREFIX.add(w.slice(0, k));
    }
    return DICT;
  };
  MG.dict = dict;
  const WORD_PTS = { 3: 100, 4: 400, 5: 800, 6: 1400, 7: 1800, 8: 2200 };

  // ---------- Word hunt: 4x4 letters, trace words through neighbours, 60 s ----------
  const FREQ = 'EEEEEEEEEEEAAAAAAAAIIIIIIIOOOOOOONNNNNNRRRRRRTTTTTTLLLLLSSSSSSUUUUDDDDGGGBBCCMMPPFFHHVWWYYK';
  const nbrs = (i) => { const r = Math.floor(i / 4), c = i % 4, out = []; for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) { const rr = r + dr, cc = c + dc; if ((dr || dc) && rr >= 0 && rr < 4 && cc >= 0 && cc < 4) out.push(rr * 4 + cc); } return out; };
  const pathFor = (grid, word) => { // a path of tile indexes spelling word, or null
    const up = word.toUpperCase();
    const go = (i, k, used) => { if (grid[i] !== up[k]) return null; if (k === up.length - 1) return [i]; used.add(i); for (const j of nbrs(i)) if (!used.has(j)) { const r = go(j, k + 1, used); if (r) { used.delete(i); return [i, ...r]; } } used.delete(i); return null; };
    for (let i = 0; i < 16; i++) { const r = go(i, 0, new Set()); if (r) return r; }
    return null;
  };
  const solveGrid = (grid) => {
    dict();
    const found = new Set();
    const go = (i, s, used) => { s += grid[i].toLowerCase(); if (!PREFIX.has(s) && !DICT.has(s)) return; if (s.length >= 3 && DICT.has(s)) found.add(s); if (s.length >= 8) return; used.add(i); for (const j of nbrs(i)) if (!used.has(j)) go(j, s, used); used.delete(i); };
    for (let i = 0; i < 16; i++) go(i, '', new Set());
    return [...found];
  };
  MG.solveGrid = solveGrid; MG.pathFor = pathFor;
  MG.register({
    id: 'wordhunt', name: 'Word hunt', kind: 'turn', blurb: 'Trace words through touching letters. 60 seconds.', controls: 'Type a word + Enter, or click letters in order.',
    TIME: 60 * 60, WORD_PTS,
    init(seed) {
      const st = { seed, over: null, score: [0, 0], t: 0, found: [[], []], last: [null, null] };
      for (let tries = 0; tries < 30; tries++) {
        st.grid = [...Array(16)].map(() => FREQ[randInt(st, FREQ.length)]);
        if (solveGrid(st.grid).length >= 40) break;
      }
      return st;
    },
    move(st, p, m) {
      if (st.over || !m || typeof m.w !== 'string') return false;
      const w = m.w.toLowerCase();
      const fail = (why) => { st.last[p] = { w, ok: false, why, t: st.t }; return true; };
      if (!/^[a-z]{3,8}$/.test(w)) return fail('3 to 8 letters');
      if (st.found[p].includes(w)) return fail('already found');
      if (!pathFor(st.grid, w)) return fail('not on the board');
      if (!dict().has(w)) return fail('not a word');
      st.found[p].push(w);
      st.score[p] += WORD_PTS[w.length];
      st.last[p] = { w, ok: true, pts: WORD_PTS[w.length], t: st.t };
      return true;
    },
    step(st) { if (!st.over && ++st.t >= this.TIME) st.over = { winner: leader(st.score) }; },
    view(st, p) { const v = clone(st); if (!st.over) { v.found[other(p)] = st.found[other(p)].map(() => '•'); v.last[other(p)] = null; } return v; },
    bot(st, p, rnd, mem) {
      if (st.over) return null;
      if (!mem.list) { mem.list = shuffle({ seed: 99 + p }, solveGrid(st.grid)).sort((a, b) => a.length - b.length + (rnd() - 0.5) * 3); mem.next = 60; }
      if (st.t < mem.next) return null;
      mem.next = st.t + 90 + Math.floor(rnd() * 150);
      const w = mem.list.find((x) => !st.found[p].includes(x));
      return w ? { w } : null;
    },
  });

  // ---------- Anagrams: six letters, make words, 45 s ----------
  const AN_PTS = { 3: 100, 4: 400, 5: 1200, 6: 2000 };
  const canMake = (letters, w) => { const pool = letters.slice(); for (const ch of w.toUpperCase()) { const k = pool.indexOf(ch); if (k < 0) return false; pool.splice(k, 1); } return true; };
  MG.canMake = canMake;
  MG.register({
    id: 'anagrams', name: 'Anagrams', kind: 'turn', blurb: 'Six letters, as many words as you can. 45 seconds.', controls: 'Type a word + Enter, or click letters.',
    TIME: 45 * 60, AN_PTS,
    init(seed) {
      const st = { seed, over: null, score: [0, 0], t: 0, found: [[], []], last: [null, null] };
      const six = [...dict()].filter((w) => w.length === 6);
      for (let tries = 0; tries < 60; tries++) {
        const w = six[randInt(st, six.length)];
        const letters = shuffle(st, w.toUpperCase().split(''));
        st.letters = letters;
        if ([...DICT].filter((x) => x.length <= 6 && canMake(letters, x)).length >= 15) break;
      }
      return st;
    },
    move(st, p, m) {
      if (st.over || !m || typeof m.w !== 'string') return false;
      const w = m.w.toLowerCase();
      const fail = (why) => { st.last[p] = { w, ok: false, why, t: st.t }; return true; };
      if (!/^[a-z]{3,6}$/.test(w)) return fail('3 to 6 letters');
      if (st.found[p].includes(w)) return fail('already found');
      if (!canMake(st.letters, w)) return fail('not these letters');
      if (!dict().has(w)) return fail('not a word');
      st.found[p].push(w); st.score[p] += AN_PTS[w.length]; st.last[p] = { w, ok: true, pts: AN_PTS[w.length], t: st.t };
      return true;
    },
    step(st) { if (!st.over && ++st.t >= this.TIME) st.over = { winner: leader(st.score) }; },
    view(st, p) { const v = clone(st); if (!st.over) { v.found[other(p)] = st.found[other(p)].map(() => '•'); v.last[other(p)] = null; } return v; },
    bot(st, p, rnd, mem) {
      if (st.over) return null;
      if (!mem.list) { mem.list = [...dict()].filter((x) => x.length <= 6 && canMake(st.letters, x)).sort((a, b) => a.length - b.length + (rnd() - 0.5) * 3); mem.next = 80; }
      if (st.t < mem.next) return null;
      mem.next = st.t + 100 + Math.floor(rnd() * 160);
      const w = mem.list.find((x) => !st.found[p].includes(x));
      return w ? { w } : null;
    },
  });

  // ---------- Speed checkers: 6x6, two rows each, forced captures, 8 s a move ----------
  const CK = 6, CK_MOVE = 8 * 60;
  const ckMoves = (st, p) => {
    const b = st.board, out = [], jumps = [];
    const dirs = (pc) => (pc.k ? [-1, 1] : [p === 0 ? -1 : 1]);
    const list = st.chain != null ? [st.chain] : b.map((x, i) => (x && x.p === p ? i : -1)).filter((i) => i >= 0);
    for (const i of list) {
      const pc = b[i], r = Math.floor(i / CK), c = i % CK;
      for (const dr of dirs(pc)) for (const dc of [-1, 1]) {
        const r1 = r + dr, c1 = c + dc, r2 = r + 2 * dr, c2 = c + 2 * dc;
        if (r1 < 0 || r1 >= CK || c1 < 0 || c1 >= CK) continue;
        const mid = b[r1 * CK + c1];
        if (!mid && st.chain == null) out.push({ from: i, to: r1 * CK + c1 });
        else if (mid && mid.p !== p && r2 >= 0 && r2 < CK && c2 >= 0 && c2 < CK && !b[r2 * CK + c2]) jumps.push({ from: i, to: r2 * CK + c2, cap: r1 * CK + c1 });
      }
    }
    return jumps.length ? jumps : out;
  };
  MG.ckMoves = ckMoves;
  MG.register({
    id: 'checkers', name: 'Speed checkers', kind: 'turn', blurb: '6x6, captures are forced, 8 s a move.', controls: 'Click a piece, then where it goes.',
    N: CK, MOVE_TIME: CK_MOVE,
    init(seed) {
      const st = { seed, over: null, score: [0, 0], turn: seed & 1 ? 1 : 0, chain: null, clock: 0, t: 0, last: null };
      st.board = [...Array(CK * CK)].map((_, i) => { const r = Math.floor(i / CK), c = i % CK; if ((r + c) % 2 === 0) return null; return r < 2 ? { p: 1, k: false } : r >= CK - 2 ? { p: 0, k: false } : null; });
      return st;
    },
    move(st, p, m) {
      if (st.over || st.turn !== p || !m) return false;
      const mv = ckMoves(st, p).find((x) => x.from === m.from && x.to === m.to);
      if (!mv) return false;
      const b = st.board, pc = b[mv.from];
      b[mv.to] = pc; b[mv.from] = null;
      st.last = { from: mv.from, to: mv.to };
      const row = Math.floor(mv.to / CK);
      let crowned = false;
      if (!pc.k && ((p === 0 && row === 0) || (p === 1 && row === CK - 1))) { pc.k = true; crowned = true; }
      if (mv.cap != null) {
        b[mv.cap] = null; st.score[p]++;
        st.chain = crowned ? null : mv.to;
        if (st.chain != null && !ckMoves(st, p).some((x) => x.cap != null)) st.chain = null;
        if (st.chain != null) { st.clock = 0; return true; }
      }
      st.chain = null; st.turn = other(p); st.clock = 0;
      if (!ckMoves(st, st.turn).length) st.over = { winner: p };
      return true;
    },
    step(st) {
      if (st.over) return;
      st.t++;
      if (++st.clock >= CK_MOVE) { const ms = ckMoves(st, st.turn); const m = ms[randInt(st, ms.length)]; this.move(st, st.turn, m); }
      if (!st.over && st.t >= 90 * 60) { const n = (q) => st.board.filter((x) => x && x.p === q).reduce((a, x) => a + (x.k ? 1.5 : 1), 0); st.over = { winner: leader([n(0), n(1)]), time: true }; }
    },
    bot(st, p, rnd, mem) {
      if (st.over || st.turn !== p) return null;
      if (mem.wait == null || mem.key !== st.t - st.clock) { mem.key = st.t - st.clock; mem.wait = 40 + Math.floor(rnd() * 80); }
      if (st.clock < mem.wait) return null;
      const ms = ckMoves(st, p);
      const danger = (m) => { const t = clone(st); t.board[m.to] = t.board[m.from]; t.board[m.from] = null; if (m.cap != null) t.board[m.cap] = null; t.chain = null; return ckMoves(t, other(p)).some((x) => x.cap === m.to) ? 1 : 0; };
      ms.sort((a, b) => danger(a) - danger(b) + (rnd() - 0.5) * 0.8);
      return { from: ms[0].from, to: ms[0].to };
    },
  });

  // ---------- Paint cannons (artillery): hills, wind, angle and power. First to 2 hits ----------
  const COLS = 64, CW = W / COLS, G = 0.12;
  const groundAt = (st, x) => st.ground[clamp(Math.floor(x / CW), 0, COLS - 1)];
  const flight = (st, p, ang, pow, onStep) => { // deterministic flight; returns landing {x,y,hit}
    const c = st.can[p], dir = p ? -1 : 1;
    let x = c.x + dir * 12, y = c.y - 14, vx = Math.cos(ang) * pow * dir, vy = -Math.sin(ang) * pow;
    for (let n = 0; n < 800; n++) {
      vx += st.wind * 0.004; vy += G; x += vx; y += vy;
      if (onStep) onStep(x, y);
      const o = st.can[other(p)];
      if (hyp(x - o.x, y - (o.y - 8)) < 16) return { x, y, hit: other(p) };
      if (x < -40 || x > W + 40) return { x, y, hit: null, out: true };
      if (y >= groundAt(st, x)) return { x, y, hit: hyp(x - o.x, y - o.y) < 26 ? other(p) : hyp(x - c.x, y - c.y) < 20 ? p : null };
    }
    return { x, y, hit: null };
  };
  MG.register({
    id: 'artillery', name: 'Paint cannons', kind: 'realtime', blurb: 'Hills and wind. Angle, power, splat. First to 2.', controls: 'Angle W/S or ↑/↓ · hold Space/Enter for power',
    COLS,
    init(seed) {
      const st = base(seed, 2, 90); st.pause = 20;
      const a = rand(st) * 6, b = rand(st) * 6;
      st.ground = [...Array(COLS)].map((_, i) => Math.round(250 - 45 * Math.sin(i / 9 + a) - 25 * Math.sin(i / 4 + b) - (i > 20 && i < 44 ? 40 * Math.sin(((i - 20) / 24) * Math.PI) : 0)));
      st.can = [{ x: 60, ang: 0.8 }, { x: W - 60, ang: 0.8 }].map((c) => ({ ...c, y: groundAt(st, c.x) }));
      st.turn = seed & 1; st.power = -1; st.wait = 0; st.shot = null; st.splats = [];
      st.wind = Math.round((rand(st) - 0.5) * 10);
      return st;
    },
    step(st, inputs) {
      if (!tickBase(st, inputs)) return;
      if (st.shot) { // replay the deterministic flight a few points per tick
        st.shot.k += 3;
        if (st.shot.k >= st.shot.path.length) {
          const l = st.shot.land;
          st.splats.push({ x: l.x, y: l.y, p: st.shot.p });
          for (let i = 0; i < COLS; i++) { const dx = (i + 0.5) * CW - l.x; if (Math.abs(dx) < 24) st.ground[i] = Math.min(H - 10, st.ground[i] + Math.round(12 * Math.cos((dx / 24) * Math.PI / 2))); }
          st.can.forEach((c) => (c.y = groundAt(st, c.x)));
          if (l.hit != null) scorePoint(st, other(l.hit), 50);
          st.shot = null; st.turn = other(st.turn); st.wind = Math.round((rand(st) - 0.5) * 10); st.wait = 0;
        }
        return;
      }
      const p = st.turn, i = inputs[p], c = st.can[p];
      c.ang = clamp(c.ang + ((i.u ? 1 : 0) - (i.d ? 1 : 0)) * 0.012, 0.1, 1.45);
      st.wait++;
      if (i.a) st.power = st.power < 0 ? 0 : st.power + 1;
      if ((!i.a && st.power >= 0) || st.wait > 480) {
        const pow = 3 + charge(st.power < 0 ? 35 : st.power, 70) * 7;
        const path = [];
        const land = flight(st, p, c.ang, pow, (x, y) => path.push([Math.round(x), Math.round(y)]));
        st.shot = { p, path, land, k: 0 }; st.power = -1;
      }
      st.charge = charge(st.power, 70);
    },
    view(st) { const v = clone(st); if (v.shot) { v.shot = { p: st.shot.p, path: st.shot.path.slice(Math.max(0, st.shot.k - 30), st.shot.k + 1) }; } return v; },
    bot(st, p, rnd, mem) {
      if (st.turn !== p || st.shot || st.pause > 0) { mem.plan = null; return {}; }
      if (!mem.plan) {
        let best = null;
        for (let a = 0.3; a <= 1.4; a += 0.05) for (let k = 0.05; k <= 1; k += 0.05) {
          const l = flight(st, p, a, 3 + k * 7);
          const d = hyp(l.x - st.can[other(p)].x, l.y - st.can[other(p)].y) + (l.hit === p ? 500 : 0);
          if (!best || d < best.d) best = { d, a, k };
        }
        mem.plan = { ang: best.a + (rnd() - 0.5) * 0.06, k: clamp(best.k + (rnd() - 0.5) * 0.07, 0, 1) };
      }
      const c = st.can[p];
      if (Math.abs(c.ang - mem.plan.ang) > 0.012) return { u: c.ang < mem.plan.ang, d: c.ang > mem.plan.ang };
      return { a: !(st.power >= 0 && charge(st.power, 70) >= mem.plan.k && st.power < 70) };
    },
  });

  // ---------- Wild eights (crazy-eights style): match suit or number, 8s are wild ----------
  const SUITS = 4;
  const playable = (c, top, suit) => c.r === 8 || c.s === suit || c.r === top.r;
  MG.register({
    id: 'eights', name: 'Wild eights', kind: 'turn', blurb: 'Match colour or number, 8 is wild. Empty your hand.', controls: 'Click a card, or the deck to draw.',
    init(seed) {
      const st = { seed, over: null, score: [0, 0], t: 0, turn: seed & 1 ? 1 : 0, log: null };
      const deck = [];
      for (let s = 0; s < SUITS; s++) for (let r = 1; r <= 9; r++) deck.push({ s, r });
      shuffle(st, deck);
      st.hands = [deck.splice(0, 5), deck.splice(0, 5)];
      let k = deck.findIndex((c) => c.r !== 8);
      st.pile = deck.splice(k, 1); st.suit = st.pile[0].s; st.deck = deck;
      return st;
    },
    move(st, p, m) {
      if (st.over || st.turn !== p || !m) return false;
      const top = st.pile[st.pile.length - 1], hand = st.hands[p];
      if (m.draw) {
        if (hand.some((c) => playable(c, top, st.suit))) return false;
        if (!st.deck.length && st.pile.length > 1) { st.deck = shuffle(st, st.pile.splice(0, st.pile.length - 1)); }
        const c = st.deck.pop();
        if (c) hand.push(c);
        st.log = { p, drew: true };
        if (!c || !playable(c, top, st.suit)) st.turn = other(p);
        return true;
      }
      const c = hand[m.i];
      if (!c || !playable(c, top, st.suit)) return false;
      hand.splice(m.i, 1); st.pile.push(c);
      st.suit = c.r === 8 ? (m.suit >= 0 && m.suit < SUITS ? m.suit : c.s) : c.s;
      st.log = { p, card: c, suit: st.suit };
      st.score = [5 - st.hands[0].length, 5 - st.hands[1].length];
      if (!hand.length) st.over = { winner: p };
      else st.turn = other(p);
      return true;
    },
    step(st) { if (!st.over && ++st.t >= 90 * 60) st.over = { winner: leader([-st.hands[0].length, -st.hands[1].length]), time: true }; },
    view(st, p) { const v = clone(st); v.hands[other(p)] = st.hands[other(p)].map(() => null); v.deck = st.deck.length; return v; },
    bot(st, p, rnd, mem) {
      if (st.over || st.turn !== p) return null;
      if (mem.at !== st.pile.length + st.hands[p].length * 100 + st.deck) { mem.at = st.pile.length + st.hands[p].length * 100 + st.deck; mem.wait = st.t + 40 + Math.floor(rnd() * 60); }
      if (st.t < mem.wait) return null;
      const top = st.pile[st.pile.length - 1], hand = st.hands[p];
      const count = (s) => hand.filter((c) => c.s === s).length;
      const opts = hand.map((c, i) => ({ c, i })).filter((o) => playable(o.c, top, st.suit));
      if (!opts.length) return { draw: true };
      opts.sort((a, b) => (a.c.r === 8) - (b.c.r === 8) || count(b.c.s) - count(a.c.s));
      const o = opts[0];
      const best = [0, 1, 2, 3].sort((a, b) => count(b) - count(a))[0];
      return o.c.r === 8 ? { i: o.i, suit: best } : { i: o.i };
    },
  });

  // ---------- Who is it? (20 questions style): agents and maps, race to name it ----------
  const ROLE = { BRIMSTONE: 'C', PHOENIX: 'D', SAGE: 'S', SOVA: 'I', VIPER: 'C', CYPHER: 'S', REYNA: 'D', KILLJOY: 'S', BREACH: 'I', OMEN: 'C', JETT: 'D', RAZE: 'D', SKYE: 'I', YORU: 'D', ASTRA: 'C', KAYO: 'I', CHAMBER: 'S', NEON: 'D', FADE: 'I', HARBOR: 'C', GEKKO: 'I', DEADLOCK: 'S', ISO: 'D', CLOVE: 'C', VYSE: 'S', TEJO: 'I', WAYLAY: 'D' };
  const MAPS = ['BIND', 'HAVEN', 'SPLIT', 'ASCENT', 'ICEBOX', 'BREEZE', 'FRACTURE', 'PEARL', 'LOTUS', 'SUNSET', 'ABYSS', 'CORRODE'];
  const NAMES = [...Object.keys(ROLE), ...MAPS];
  const QUESTIONS = [
    { id: 'map', q: 'Is it a map?', f: (n) => MAPS.includes(n) },
    { id: 'D', q: 'Is it a Duelist?', f: (n) => ROLE[n] === 'D' },
    { id: 'C', q: 'Is it a Controller?', f: (n) => ROLE[n] === 'C' },
    { id: 'I', q: 'Is it an Initiator?', f: (n) => ROLE[n] === 'I' },
    { id: 'S', q: 'Is it a Sentinel?', f: (n) => ROLE[n] === 'S' },
    { id: 'am', q: 'Does it start with A to M?', f: (n) => n[0] <= 'M' },
    { id: 'short', q: '4 letters or fewer?', f: (n) => n.length <= 4 },
    { id: 'long', q: '7 letters or more?', f: (n) => n.length >= 7 },
    { id: 'e', q: 'Has the letter E?', f: (n) => n.includes('E') },
    { id: 'a', q: 'Has the letter A?', f: (n) => n.includes('A') },
    { id: 'r', q: 'Has the letter R?', f: (n) => n.includes('R') },
    { id: 'o', q: 'Has the letter O?', f: (n) => n.includes('O') },
    { id: 'vowel', q: 'Ends in a vowel?', f: (n) => 'AEIOU'.includes(n[n.length - 1]) },
    { id: 'double', q: 'Has a double letter?', f: (n) => /(.)\1/.test(n) },
  ];
  const fits = (asked, n) => asked.every((a) => QUESTIONS.find((q) => q.id === a.id).f(n) === a.yes);
  MG.register({
    id: 'guess', name: 'Who is it?', kind: 'turn', blurb: 'Same secret agent or map. Ask yes/no questions, name it first. First to 2.', controls: 'Click a question, then click a name to guess.',
    NAMES, QUESTIONS, ROLE, MAPS,
    init(seed) { const st = { seed, over: null, score: [0, 0], t: 0, round: 0, used: [] }; gsNew(st); return st; },
    move(st, p, m) {
      if (st.over || st.reveal >= 0 || !m) return false;
      const me = st.pl[p];
      if (st.t < me.lock) return false;
      if (m.ask) {
        const q = QUESTIONS.find((x) => x.id === m.ask);
        if (!q || me.asked.some((a) => a.id === q.id)) return false;
        me.asked.push({ id: q.id, yes: q.f(st.secret) });
        return true;
      }
      if (typeof m.guess === 'string' && NAMES.includes(m.guess)) {
        if (m.guess === st.secret) { st.score[p]++; st.reveal = 0; st.by = p; }
        else { me.wrong.push(m.guess); me.lock = st.t + 120; }
        return true;
      }
      return false;
    },
    step(st) {
      if (st.over) return;
      st.t++;
      if (st.reveal < 0 && st.t - st.start > 40 * 60) { st.reveal = 0; st.by = null; }
      if (st.reveal >= 0 && ++st.reveal > 110) {
        st.round++;
        if (st.score[0] >= 2 || st.score[1] >= 2 || st.round >= 3) st.over = { winner: leader(st.score) };
        else gsNew(st);
      }
    },
    view(st, p) {
      const v = clone(st);
      if (st.reveal < 0) delete v.secret;
      const o = other(p);
      v.pl[o] = { asked: st.pl[o].asked.map(() => ({})), wrong: st.pl[o].wrong.map(() => '?'), lock: st.pl[o].lock };
      v.left = NAMES.filter((n) => fits(st.pl[p].asked, n) && !st.pl[p].wrong.includes(n));
      return v;
    },
    bot(st, p, rnd, mem) {
      if (st.over || st.reveal >= 0 || st.t < st.pl[p].lock) return null;
      if (mem.next == null || mem.round !== st.round) { mem.round = st.round; mem.next = st.t + 60; }
      if (st.t < mem.next) return null;
      mem.next = st.t + 70 + Math.floor(rnd() * 90);
      const left = st.left;
      if (left.length <= 2 && (left.length === 1 || rnd() < 0.5)) return { guess: pick(rnd, left) };
      const asked = st.pl[p].asked.map((a) => a.id);
      const qs = QUESTIONS.filter((q) => !asked.includes(q.id)).map((q) => ({ q, s: Math.abs(left.filter(q.f).length - left.length / 2) + rnd() * 2 }));
      if (!qs.length) return { guess: pick(rnd, left) };
      qs.sort((a, b) => a.s - b.s);
      return { ask: qs[0].q.id };
    },
  });
  function gsNew(st) {
    let n;
    do n = NAMES[randInt(st, NAMES.length)]; while (st.used.includes(n));
    st.used.push(n); st.secret = n; st.reveal = -1; st.by = null; st.start = st.t;
    st.pl = [0, 1].map(() => ({ asked: [], wrong: [], lock: 0 }));
  }

  // ================= real-time party games =================
  // ---------- Pool race: 3 balls each + the black. Pot yours, then the black ----------
  const TB = { x0: 40, x1: 600, y0: 50, y1: 310 }, BR = 9, POCKETS = [[40, 50], [320, 44], [600, 50], [40, 310], [320, 316], [600, 310]], PKR = 17;
  const moving = (balls) => balls.some((b) => !b.in && hyp(b.vx, b.vy) > 0.02);
  MG.register({
    id: 'pool', name: 'Pool race', kind: 'realtime', blurb: 'Three balls each, then the black. Short rack.', controls: 'Aim A/D or ←/→ (W/S fine) · hold Space/Enter for power',
    TB, POCKETS, PKR, BR,
    init(seed) {
      const st = base(seed, 99, 90); st.pause = 20;
      const owners = shuffle(st, [0, 0, 0, 1, 1, 1]);
      const rack = [[0, 0], [1, -0.5], [1, 0.5], [2, -1], [2, 0], [2, 1], [3, -0.5]];
      st.balls = [{ id: 'cue', p: null, x: 170, y: 180, vx: 0, vy: 0, in: false }];
      rack.forEach(([col, row], k) => {
        const id = k === 4 ? 'eight' : 'b' + k;
        const p = k === 4 ? null : owners.pop();
        st.balls.push({ id, p, x: 430 + col * BR * 1.8, y: 180 + row * BR * 2.05, vx: 0, vy: 0, in: false });
      });
      st.turn = seed & 1; st.aim = Math.PI; st.aim = 0; st.power = -1; st.wait = 0; st.shooting = false; st.potted = []; st.msg = null;
      return st;
    },
    step(st, inputs) {
      if (!tickBase(st, inputs)) return;
      const balls = st.balls.filter((b) => !b.in);
      if (st.shooting) {
        for (let s = 0; s < 3; s++) {
          for (const b of balls) { b.x += b.vx / 3; b.y += b.vy / 3; }
          for (let i = 0; i < balls.length; i++) for (let j = i + 1; j < balls.length; j++) collide(balls[i], balls[j], BR, BR, 1, 1, 0.95);
          for (const b of balls) {
            if (b.in) continue;
            if (POCKETS.some(([px, py]) => hyp(b.x - px, b.y - py) < PKR)) { b.in = true; b.vx = b.vy = 0; st.potted.push(b.id); continue; }
            if (b.x < TB.x0 + BR) { b.x = TB.x0 + BR; b.vx = Math.abs(b.vx) * 0.8; }
            if (b.x > TB.x1 - BR) { b.x = TB.x1 - BR; b.vx = -Math.abs(b.vx) * 0.8; }
            if (b.y < TB.y0 + BR) { b.y = TB.y0 + BR; b.vy = Math.abs(b.vy) * 0.8; }
            if (b.y > TB.y1 - BR) { b.y = TB.y1 - BR; b.vy = -Math.abs(b.vy) * 0.8; }
          }
        }
        for (const b of balls) { b.vx *= 0.978; b.vy *= 0.978; if (hyp(b.vx, b.vy) < 0.05) b.vx = b.vy = 0; }
        if (!moving(st.balls)) poolSettle(st);
        return;
      }
      const p = st.turn, i = inputs[p];
      st.aim += ((i.r ? 1 : 0) - (i.l ? 1 : 0)) * 0.03 + ((i.d ? 1 : 0) - (i.u ? 1 : 0)) * 0.006;
      st.wait++;
      if (i.a) st.power = st.power < 0 ? 0 : st.power + 1;
      if ((!i.a && st.power >= 0) || st.wait > 600) {
        const v = 2 + charge(st.power < 0 ? 30 : st.power, 70) * 12;
        const cue = st.balls[0];
        cue.vx = Math.cos(st.aim) * v; cue.vy = Math.sin(st.aim) * v;
        st.shooting = true; st.power = -1; st.potted = []; st.msg = null;
      }
      st.charge = charge(st.power, 70);
    },
    bot(st, p, rnd, mem) {
      if (st.turn !== p || st.shooting || st.pause > 0) { mem.plan = null; return {}; }
      const cue = st.balls[0];
      if (!mem.plan) {
        const mine = st.balls.filter((b) => !b.in && b.p === p);
        const targets = mine.length ? mine : st.balls.filter((b) => b.id === 'eight' && !b.in);
        let best = null;
        for (const b of targets) for (const [px, py] of POCKETS) {
          const d = hyp(px - b.x, py - b.y), gx = b.x - ((px - b.x) / d) * BR * 2, gy = b.y - ((py - b.y) / d) * BR * 2;
          const a = Math.atan2(gy - cue.y, gx - cue.x), cut = Math.abs(angDiff(a, Math.atan2(py - b.y, px - b.x)));
          const s = cut * 3 + d / 300 + hyp(gx - cue.x, gy - cue.y) / 400;
          if (cut < 1.3 && (!best || s < best.s)) best = { s, a, d: d + hyp(gx - cue.x, gy - cue.y) };
        }
        if (!best) { const b = targets[0] || st.balls[1]; best = { a: Math.atan2(b.y - cue.y, b.x - cue.x), d: 300 }; }
        mem.plan = { aim: best.a + (rnd() - 0.5) * 0.05, k: clamp(best.d / 700 + 0.25 + (rnd() - 0.5) * 0.1, 0.2, 1) };
      }
      const d = angDiff(st.aim, mem.plan.aim);
      if (Math.abs(d) > 0.03) return { l: d < 0, r: d > 0 };
      if (Math.abs(d) > 0.004) return { u: d < 0, d: d > 0 };
      return { a: !(st.power >= 0 && charge(st.power, 70) >= mem.plan.k && st.power < 70) };
    },
  });
  function poolSettle(st) {
    st.shooting = false; st.wait = 0;
    const p = st.turn, cue = st.balls[0];
    const left = (q) => st.balls.filter((b) => b.p === q && !b.in).length;
    st.score = [3 - left(0), 3 - left(1)];
    if (st.potted.includes('eight')) {
      const ok = left(p) === 0 && !st.potted.includes('cue');
      st.over = { winner: ok ? p : other(p), eight: true }; st.msg = ok ? 'eight' : 'early eight';
      return;
    }
    if (st.potted.includes('cue')) { cue.in = false; cue.x = 170; cue.y = 180; cue.vx = cue.vy = 0; st.turn = other(p); st.msg = 'scratch'; return; }
    const own = st.potted.some((id) => st.balls.find((b) => b.id === id).p === p);
    if (!own) st.turn = other(p);
    st.msg = own ? 'again' : null;
  }

  // ---------- Cup race (cup pong style): own lane, six cups, first to sink all ----------
  const LANE = (p) => (p ? 330 : 10), LW = 300, CUPR = 15;
  const cupPos = (p) => { const cx = LANE(p) + LW / 2, out = []; [[0, 3], [1, 2], [2, 1]].forEach(([row, n]) => { for (let k = 0; k < n; k++) out.push({ x: cx + (k - (n - 1) / 2) * 32, y: 60 + row * 28 }); }); return out; };
  MG.register({
    id: 'cuppong', name: 'Cup race', kind: 'realtime', blurb: 'Own lane, six cups. First to sink them all.', controls: 'Aim A/D or ←/→ · hold Space/Enter for distance',
    cupPos, LANE, LW, CUPR,
    init(seed) {
      const st = base(seed, 6, 75); st.pause = 20;
      st.ln = [0, 1].map((p) => ({ cups: cupPos(p).map(() => true), aim: LANE(p) + LW / 2, power: -1, ball: null, throws: 0, last: null }));
      return st;
    },
    step(st, inputs) {
      if (!tickBase(st, inputs)) return;
      st.ln.forEach((l, p) => {
        const i = inputs[p];
        if (l.ball) {
          const b = l.ball;
          if (++b.t >= b.n) {
            const cups = cupPos(p), k = cups.findIndex((c, j) => l.cups[j] && hyp(c.x - b.tx, c.y - b.ty) < CUPR - 2);
            if (k >= 0) { l.cups[k] = false; l.last = { hit: true, x: b.tx, y: b.ty, at: st.time }; MG.point(st, p, 6); }
            else l.last = { hit: false, x: b.tx, y: b.ty, at: st.time };
            l.ball = null;
          }
          return;
        }
        l.aim = clamp(l.aim + ((i.r ? 1 : 0) - (i.l ? 1 : 0)) * 2.5, LANE(p) + 20, LANE(p) + LW - 20);
        if (i.a) l.power = l.power < 0 ? 0 : l.power + 1;
        else if (l.power >= 0) {
          const k = charge(l.power, 60), drift = (rand(st) - 0.5) * 6;
          l.ball = { t: 0, n: 36, sx: l.aim, sy: 320, tx: l.aim + drift, ty: 320 - (40 + k * 280) + (rand(st) - 0.5) * 6 };
          l.power = -1; l.throws++;
        }
        l.charge = charge(l.power, 60);
      });
    },
    bot(st, p, rnd, mem) {
      const l = st.ln[p];
      if (l.ball || st.pause > 0) { mem.plan = null; return {}; }
      if (!mem.plan) { const cups = cupPos(p).filter((c, j) => l.cups[j]); const c = pick(rnd, cups); mem.plan = { x: c.x + (rnd() - 0.5) * 12, k: clamp((320 - c.y - 40) / 280 + (rnd() - 0.5) * 0.06, 0, 1) }; }
      if (Math.abs(l.aim - mem.plan.x) > 2) return { l: l.aim > mem.plan.x, r: l.aim < mem.plan.x };
      return { a: !(l.power >= 0 && charge(l.power, 60) >= mem.plan.k && l.power < 60) };
    },
  });

  // ---------- Darts: nine darts each on your own board, the hand wobbles ----------
  const DB = { r: 120, ys: 175, xs: [160, 480] };
  const SECT = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
  const dartScore = (dx, dy) => { // dx, dy in board units where the double ring's outer edge is 170
    const d = hyp(dx, dy);
    if (d <= 6.35) return 50;
    if (d <= 15.9) return 25;
    if (d > 170) return 0;
    const ang = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360 + 9) % 360;
    const s = SECT[Math.floor(ang / 18)];
    if (d >= 99 && d <= 107) return s * 3;
    if (d >= 162) return s * 2;
    return s;
  };
  MG.dartScore = dartScore;
  const wob = (t, p, amp) => ({ x: Math.sin(t * 0.071 + p * 2) * amp + Math.sin(t * 0.17 + p) * amp * 0.4, y: Math.cos(t * 0.053 + p * 3) * amp + Math.sin(t * 0.13) * amp * 0.4 });
  MG.register({
    id: 'darts', name: 'Darts', kind: 'realtime', blurb: 'Nine darts each. The hand wobbles: time it.', controls: 'Aim WASD / arrows · Space / Enter throws',
    DB, SECT, wob,
    init(seed) { const st = base(seed, 999, 60); st.pause = 20; st.pl = [0, 1].map(() => ({ ax: 0, ay: -60, darts: [], cd: 0 })); return st; },
    step(st, inputs) {
      if (!tickBase(st, inputs)) return;
      st.pl.forEach((l, p) => {
        const a = axis(inputs[p]);
        l.ax = clamp(l.ax + a.x * 2.2, -150, 150); l.ay = clamp(l.ay + a.y * 2.2, -150, 150);
        if (l.cd > 0) l.cd--;
        if (st.press[p] && l.cd === 0 && l.darts.length < 9) {
          const w = wob(st.time, p, 16);
          const x = l.ax + w.x, y = l.ay + w.y;
          const pts = dartScore((x * 170) / DB.r, (y * 170) / DB.r);
          l.darts.push({ x, y, pts }); st.score[p] += pts; l.cd = 20;
        }
      });
      if (st.pl.every((l) => l.darts.length >= 9)) st.over = { winner: leader(st.score) };
    },
    bot(st, p, rnd, mem) {
      const l = st.pl[p];
      if (!mem.t) { mem.t = rnd() < 0.5 ? { x: 0, y: -103 * DB.r / 170 } : { x: 0, y: 0 }; }
      const i = MG.phys.toward({ x: l.ax, y: l.ay }, mem.t, 2);
      const w = wob(st.time, p, 16);
      i.a = hyp(l.ax - mem.t.x, l.ay - mem.t.y) < 4 && hyp(w.x, w.y) < 7 && l.cd === 0 && !st.pa[p];
      return i;
    },
  });

  // ---------- Archery: six arrows, wind changes every shot, hold to draw ----------
  const AR = { r: 110, y: 170, xs: [160, 480] };
  MG.register({
    id: 'archery', name: 'Archery', kind: 'realtime', blurb: 'Six arrows, mind the wind. Hold to draw, release to loose.', controls: 'Aim WASD / arrows · hold and release Space / Enter',
    AR,
    init(seed) { const st = base(seed, 999, 60); st.pause = 20; st.pl = [0, 1].map(() => ({ ax: 0, ay: 0, draw: -1, arrows: [], fly: null })); st.wind = [0, 1].map(() => Math.round((rand(st) - 0.5) * 16)); return st; },
    step(st, inputs) {
      if (!tickBase(st, inputs)) return;
      st.pl.forEach((l, p) => {
        const a = axis(inputs[p]);
        l.ax = clamp(l.ax + a.x * 1.8, -140, 140); l.ay = clamp(l.ay + a.y * 1.8, -140, 140);
        if (l.fly) {
          if (++l.fly.t >= 24) { const f = l.fly, d = hyp(f.x, f.y), ring = d > AR.r ? 0 : 10 - Math.floor((d / AR.r) * 10); l.arrows.push({ x: f.x, y: f.y, pts: ring }); st.score[p] += ring; l.fly = null; st.wind[p] = Math.round((rand(st) - 0.5) * 16); }
          return;
        }
        if (l.arrows.length >= 6) return;
        if (inputs[p].a) l.draw = l.draw < 0 ? 0 : l.draw + 1;
        else if (l.draw >= 0) {
          const amp = l.draw < 30 ? 22 - l.draw * 0.5 : 7 + Math.max(0, l.draw - 90) * 0.25; // steady after ~0.5 s, shaky after 1.5 s
          const w = wob(st.time, p, amp);
          l.fly = { t: 0, x: l.ax + w.x + st.wind[p] * 1.6, y: l.ay + w.y + 6 };
          l.draw = -1;
        }
      });
      if (st.pl.every((l) => l.arrows.length >= 6 && !l.fly)) st.over = { winner: leader(st.score) };
    },
    bot(st, p, rnd, mem) {
      const l = st.pl[p];
      const want = { x: -st.wind[p] * 1.6, y: -6 };
      const i = MG.phys.toward({ x: l.ax, y: l.ay }, want, 2);
      if (l.fly) return i;
      if (l.draw < 0) { i.a = hyp(l.ax - want.x, l.ay - want.y) < 5; return i; }
      if (!mem.rel || mem.rel < 0) mem.rel = 40 + Math.floor(rnd() * 40);
      i.a = l.draw < mem.rel;
      if (!i.a) mem.rel = -1;
      return i;
    },
  });

  // ---------- Hoops: 40 s shootout, time the power meter ----------
  const SPOTS = [{ x: 0, d: 0.45, pts: 2 }, { x: -70, d: 0.55, pts: 2 }, { x: 70, d: 0.55, pts: 2 }, { x: -110, d: 0.78, pts: 3 }, { x: 110, d: 0.78, pts: 3 }];
  MG.register({
    id: 'hoops', name: 'Hoops', kind: 'realtime', blurb: '40 seconds. Release the meter in the sweet spot.', controls: 'Hold and release Space / Enter',
    SPOTS,
    init(seed) { const st = base(seed, 999, 40); st.pause = 20; st.pl = [0, 1].map(() => ({ spot: 0, power: -1, ball: null, made: 0, shots: 0 })); return st; },
    step(st, inputs) {
      if (!tickBase(st, inputs)) return;
      st.pl.forEach((l, p) => {
        if (l.ball) {
          if (++l.ball.t >= 40) { if (l.ball.in) { st.score[p] += SPOTS[l.spot].pts; l.made++; } l.last = { in: l.ball.in, rim: l.ball.rim, at: st.time }; l.ball = null; l.spot = (l.spot + 1) % SPOTS.length; }
          return;
        }
        if (inputs[p].a) l.power = l.power < 0 ? 0 : l.power + 1;
        else if (l.power >= 0) {
          const k = charge(l.power, 55), err = Math.abs(k - SPOTS[l.spot].d);
          const swish = err < 0.05, rim = !swish && err < 0.11;
          l.ball = { t: 0, k, in: swish || (rim && rand(st) < 0.45), rim, short: k < SPOTS[l.spot].d };
          l.power = -1; l.shots++;
        }
        l.charge = charge(l.power, 55);
      });
    },
    bot(st, p, rnd, mem) {
      const l = st.pl[p];
      if (l.ball) { mem.k = null; return {}; }
      if (mem.k == null) mem.k = SPOTS[l.spot].d + (rnd() - 0.5) * 0.12;
      return { a: !(l.power >= 0 && charge(l.power, 55) >= mem.k && l.power < 55) };
    },
  });

  // ---------- Knock-off (knockout style): aim all three pucks, launch together ----------
  const KO = { x: W / 2, y: H / 2, r: 160 }, KR = 14, AIM_T = 8 * 60;
  MG.register({
    id: 'knockout', name: 'Knock-off', kind: 'realtime', blurb: 'Aim all three pucks, launch at once. Last on the ice wins.', controls: 'Rotate A/D or ←/→ · hold/release Space/Enter per puck',
    KO, KR,
    init(seed) {
      const st = base(seed, 99, 90); st.pause = 20;
      st.pk = [];
      [0, 1].forEach((p) => [-60, 0, 60].forEach((dy, k) => st.pk.push({ p, x: KO.x + (p ? 90 : -90) + (k === 1 ? (p ? 25 : -25) : 0), y: KO.y + dy, vx: 0, vy: 0, out: false, ang: p ? Math.PI : 0, pow: 0, locked: false })));
      st.phase = 'aim'; st.t = 0; st.sel = [0, 3]; st.power = [-1, -1]; st.rounds = 0;
      return st;
    },
    step(st, inputs) {
      if (!tickBase(st, inputs)) return;
      const live = st.pk.filter((k) => !k.out);
      if (st.phase === 'aim') {
        st.t++;
        [0, 1].forEach((p) => {
          const k = st.pk[st.sel[p]];
          if (!k || k.out || k.locked) return;
          const i = inputs[p];
          k.ang += ((i.r ? 1 : 0) - (i.l ? 1 : 0)) * 0.05;
          if (i.a) st.power[p] = st.power[p] < 0 ? 0 : st.power[p] + 1;
          else if (st.power[p] >= 0) { k.pow = charge(st.power[p], 60); k.locked = true; st.power[p] = -1; koNext(st, p); }
        });
        st.charge = st.power.map((x) => charge(x, 60));
        if (st.t >= AIM_T || live.every((k) => k.locked)) {
          for (const k of live) { k.vx = Math.cos(k.ang) * k.pow * 9; k.vy = Math.sin(k.ang) * k.pow * 9; }
          st.phase = 'go'; st.t = 0;
        }
        return;
      }
      for (let s = 0; s < 2; s++) {
        for (const k of live) { k.x += k.vx / 2; k.y += k.vy / 2; }
        for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) collide(live[i], live[j], KR, KR, 1, 1, 0.9);
      }
      for (const k of live) { k.vx *= 0.975; k.vy *= 0.975; if (hyp(k.x - KO.x, k.y - KO.y) > KO.r) { k.out = true; } }
      if (++st.t > 30 && live.every((k) => hyp(k.vx, k.vy) < 0.05)) {
        const n = [0, 1].map((p) => st.pk.filter((k) => k.p === p && !k.out).length);
        st.score = [3 - n[1], 3 - n[0]];
        st.rounds++;
        if (!n[0] || !n[1] || st.rounds >= 6) { st.over = { winner: n[0] === n[1] ? 'draw' : n[0] > n[1] ? 0 : 1 }; return; }
        for (const k of st.pk) { k.vx = k.vy = 0; k.locked = false; k.pow = 0; }
        st.phase = 'aim'; st.t = 0; st.sel = [-1, -1]; koNext(st, 0); koNext(st, 1);
      }
    },
    view(st, p) { const v = clone(st); if (st.phase === 'aim') v.pk.forEach((k) => { if (k.p !== p) { k.ang = null; k.pow = null; } }); return v; },
    bot(st, p, rnd, mem) {
      if (st.phase !== 'aim' || st.pause > 0) { mem.plan = null; return {}; }
      const k = st.pk[st.sel[p]];
      if (!k || k.out || k.locked) return {};
      if (!mem.plan || mem.plan.i !== st.sel[p]) {
        const foes = st.pk.filter((f) => f.p !== p && !f.out).sort((a, b) => hyp(a.x - k.x, a.y - k.y) - hyp(b.x - k.x, b.y - k.y));
        const f = foes[0] || { x: KO.x, y: KO.y };
        mem.plan = { i: st.sel[p], ang: Math.atan2(f.y - k.y, f.x - k.x) + (rnd() - 0.5) * 0.15, k: 0.55 + rnd() * 0.3 };
      }
      const d = angDiff(k.ang, mem.plan.ang);
      if (Math.abs(d) > 0.05) return { l: d < 0, r: d > 0 };
      return { a: !(st.power[p] >= 0 && charge(st.power[p], 60) >= mem.plan.k && st.power[p] < 60) };
    },
  });
  function koNext(st, p) {
    const idx = st.pk.map((k, i) => i).filter((i) => st.pk[i].p === p && !st.pk[i].out && !st.pk[i].locked);
    st.sel[p] = idx.length ? idx.find((i) => i > st.sel[p]) ?? idx[0] : -1;
  }

  if (node) module.exports = MG;
})();
