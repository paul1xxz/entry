'use strict';
// Turn-based and "simultaneous pick" games. Pure: state in, state out (mutated in place).
(function () {
  const MG = typeof module !== 'undefined' && module.exports ? require('./core') : self.MG;
  const DATA = typeof module !== 'undefined' && module.exports ? require('./data') : self.MGDATA;
  const { rand, randInt, shuffle, clone, other } = MG;
  const pick = (rnd, arr) => arr[Math.floor(rnd() * arr.length)];

  // ---------- Tic-tac-toe ----------
  const LINES3 = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
  const tttWinner = (b) => {
    for (const l of LINES3) if (b[l[0]] != null && b[l[0]] === b[l[1]] && b[l[1]] === b[l[2]]) return { p: b[l[0]], line: l };
    return null;
  };
  MG.register({
    id: 'ttt', name: 'Tic-tac-toe', kind: 'turn', blurb: 'Three in a row.', controls: 'Click a square.',
    init: (seed) => ({ seed, board: Array(9).fill(null), turn: seed & 1 ? 1 : 0, line: null, over: null, score: [0, 0] }),
    move(st, p, m) {
      if (st.over || st.turn !== p || !m || !(m.i >= 0 && m.i < 9) || st.board[m.i] != null) return false;
      st.board[m.i] = p;
      const w = tttWinner(st.board);
      if (w) { st.line = w.line; st.score[p] = 1; st.over = { winner: p }; }
      else if (st.board.every((c) => c != null)) st.over = { winner: 'draw' };
      else st.turn = other(p);
      return true;
    },
    bot(st, p, rnd) {
      if (st.over || st.turn !== p) return null;
      const free = st.board.map((c, i) => (c == null ? i : -1)).filter((i) => i >= 0);
      for (const who of [p, other(p)]) for (const i of free) {
        const b = st.board.slice(); b[i] = who;
        if (tttWinner(b)) return { i };
      }
      if (rnd() < 0.25) return { i: pick(rnd, free) }; // a beatable bot
      if (st.board[4] == null) return { i: 4 };
      const corners = free.filter((i) => [0, 2, 6, 8].includes(i));
      return { i: pick(rnd, corners.length ? corners : free) };
    },
  });

  // ---------- Connect Four ----------
  const C4W = 7, C4H = 6;
  const c4Win = (b) => {
    const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
    for (let r = 0; r < C4H; r++) for (let c = 0; c < C4W; c++) {
      const v = b[r * C4W + c];
      if (v == null) continue;
      for (const [dc, dr] of dirs) {
        const cells = [];
        for (let k = 0; k < 4; k++) {
          const rr = r + dr * k, cc = c + dc * k;
          if (rr < 0 || rr >= C4H || cc < 0 || cc >= C4W || b[rr * C4W + cc] !== v) break;
          cells.push(rr * C4W + cc);
        }
        if (cells.length === 4) return { p: v, line: cells };
      }
    }
    return null;
  };
  const c4Drop = (b, c, p) => {
    for (let r = C4H - 1; r >= 0; r--) if (b[r * C4W + c] == null) { b[r * C4W + c] = p; return r * C4W + c; }
    return -1;
  };
  MG.register({
    id: 'c4', name: 'Connect Four', kind: 'turn', blurb: 'Drop discs, four in a line.', controls: 'Click a column.',
    W: C4W, H: C4H,
    init: (seed) => ({ seed, board: Array(C4W * C4H).fill(null), turn: seed & 1 ? 1 : 0, line: null, last: -1, over: null, score: [0, 0] }),
    move(st, p, m) {
      if (st.over || st.turn !== p || !m || !(m.c >= 0 && m.c < C4W)) return false;
      const at = c4Drop(st.board, m.c, p);
      if (at < 0) return false;
      st.last = at;
      const w = c4Win(st.board);
      if (w) { st.line = w.line; st.score[p] = 1; st.over = { winner: p }; }
      else if (st.board.every((c) => c != null)) st.over = { winner: 'draw' };
      else st.turn = other(p);
      return true;
    },
    bot(st, p, rnd) {
      if (st.over || st.turn !== p) return null;
      const cols = [...Array(C4W).keys()].filter((c) => st.board[c] == null);
      for (const who of [p, other(p)]) for (const c of cols) {
        const b = st.board.slice(); c4Drop(b, c, who);
        if (c4Win(b)) return { c };
      }
      // avoid handing the other side a win on top of our disc
      const safe = cols.filter((c) => {
        const b = st.board.slice(); c4Drop(b, c, p);
        if (b[c] != null) return true;
        const b2 = b.slice(); c4Drop(b2, c, other(p));
        return !c4Win(b2);
      });
      const pool = safe.length ? safe : cols;
      pool.sort((a, b) => Math.abs(a - 3) - Math.abs(b - 3) + (rnd() - 0.5) * 3);
      return { c: pool[0] };
    },
  });

  // ---------- Rock-paper-scissors, best of 5 ----------
  const BEATS = { r: 's', p: 'r', s: 'p' };
  MG.register({
    id: 'rps', name: 'Rock paper scissors', kind: 'turn', blurb: 'Best of five, picks are hidden.', controls: 'Click a hand (or keys 1 2 3).',
    init: (seed) => ({ seed, picks: [null, null], rounds: [], score: [0, 0], over: null }),
    move(st, p, m) {
      if (st.over || !m || !BEATS[m.pick] || st.picks[p]) return false;
      st.picks[p] = m.pick;
      if (st.picks[0] && st.picks[1]) {
        const [a, b] = st.picks;
        const w = a === b ? 'draw' : BEATS[a] === b ? 0 : 1;
        st.rounds.push({ picks: [a, b], winner: w });
        st.picks = [null, null];
        if (w !== 'draw') MG.point(st, w, 3);
        if (!st.over && st.rounds.length >= 9) st.over = { winner: st.score[0] === st.score[1] ? 'draw' : st.score[0] > st.score[1] ? 0 : 1 };
      }
      return true;
    },
    view(st, p) {
      const v = clone(st);
      v.picks = st.picks.map((x, i) => (i === p ? x : x ? 'hidden' : null));
      return v;
    },
    bot(st, p, rnd) { return st.over || st.picks[p] ? null : { pick: pick(rnd, ['r', 'p', 's']) }; },
  });

  // ---------- Dots and boxes (3x3 boxes) ----------
  const DB = 3;
  const dbBoxSides = (st, r, c) => (st.h[r][c] != null) + (st.h[r + 1][c] != null) + (st.v[r][c] != null) + (st.v[r][c + 1] != null);
  MG.register({
    id: 'dots', name: 'Dots and boxes', kind: 'turn', blurb: 'Close a box, go again.', controls: 'Click between two dots.',
    N: DB,
    init: (seed) => ({
      seed, turn: seed & 1 ? 1 : 0, over: null, score: [0, 0], last: null,
      h: Array.from({ length: DB + 1 }, () => Array(DB).fill(null)),
      v: Array.from({ length: DB }, () => Array(DB + 1).fill(null)),
      boxes: Array(DB * DB).fill(null),
    }),
    move(st, p, m) {
      if (st.over || st.turn !== p || !m) return false;
      const grid = m.k === 'h' ? st.h : m.k === 'v' ? st.v : null;
      if (!grid || !grid[m.r] || grid[m.r][m.c] === undefined || grid[m.r][m.c] != null) return false;
      grid[m.r][m.c] = p;
      st.last = { k: m.k, r: m.r, c: m.c };
      let closed = 0;
      for (let r = 0; r < DB; r++) for (let c = 0; c < DB; c++) {
        if (st.boxes[r * DB + c] == null && dbBoxSides(st, r, c) === 4) { st.boxes[r * DB + c] = p; st.score[p]++; closed++; }
      }
      if (st.boxes.every((b) => b != null)) st.over = { winner: st.score[0] === st.score[1] ? 'draw' : st.score[0] > st.score[1] ? 0 : 1 };
      else if (!closed) st.turn = other(p);
      return true;
    },
    bot(st, p, rnd) {
      if (st.over || st.turn !== p) return null;
      const moves = [];
      st.h.forEach((row, r) => row.forEach((x, c) => x == null && moves.push({ k: 'h', r, c })));
      st.v.forEach((row, r) => row.forEach((x, c) => x == null && moves.push({ k: 'v', r, c })));
      const score = (m) => {
        const t = clone({ h: st.h, v: st.v });
        (m.k === 'h' ? t.h : t.v)[m.r][m.c] = p;
        let best = 0;
        for (let r = 0; r < DB; r++) for (let c = 0; c < DB; c++) {
          const before = dbBoxSides(st, r, c), after = dbBoxSides(t, r, c);
          if (after === before) continue;
          if (after === 4) best += 10; else if (after === 3) best -= 5;
        }
        return best + rnd();
      };
      moves.sort((a, b) => score(b) - score(a));
      return moves[0];
    },
  });

  // ---------- Memory race (each player clears an identical 4x4 board) ----------
  const FACES = 8;
  MG.register({
    id: 'memory', name: 'Memory race', kind: 'turn', blurb: 'Same cards, own board. First to clear wins.', controls: 'Click cards.',
    init(seed) {
      const st = { seed, over: null, score: [0, 0] };
      st.layout = shuffle(st, [...Array(FACES).keys(), ...Array(FACES).keys()]);
      st.pl = [0, 1].map(() => ({ matched: Array(16).fill(false), open: [], moves: 0 }));
      return st;
    },
    move(st, p, m) {
      if (st.over || !m || !(m.i >= 0 && m.i < 16)) return false;
      const me = st.pl[p];
      if (me.open.length === 2) me.open = [];
      if (me.matched[m.i] || me.open.includes(m.i)) return false;
      me.open.push(m.i);
      if (me.open.length === 2) {
        me.moves++;
        const [a, b] = me.open;
        if (st.layout[a] === st.layout[b]) {
          me.matched[a] = me.matched[b] = true;
          me.open = [];
          st.score[p]++;
          if (st.score[p] === FACES) st.over = { winner: p };
        }
      }
      return true;
    },
    view(st, p) {
      const v = clone(st);
      v.faces = st.layout.map((f, i) => (st.pl[p].matched[i] || st.pl[p].open.includes(i) ? f : null));
      v.oppFaces = st.layout.map((f, i) => (st.over ? f : null));
      delete v.layout;
      return v;
    },
    bot(st, p, rnd, mem) {
      if (st.over) return null;
      mem.seen = mem.seen || {};
      st.faces.forEach((f, i) => { if (f != null && rnd() < 0.8) mem.seen[i] = f; });
      const me = st.pl[p];
      const open = me.open.length === 2 ? [] : me.open;
      const hidden = [...Array(16).keys()].filter((i) => !me.matched[i] && !open.includes(i));
      if (open.length === 1) {
        const f = st.faces[open[0]];
        const known = hidden.find((i) => mem.seen[i] === f);
        if (known != null) return { i: known };
        const unknown = hidden.filter((i) => mem.seen[i] == null);
        return { i: pick(rnd, unknown.length ? unknown : hidden) };
      }
      for (const i of hidden) for (const j of hidden) if (i < j && mem.seen[i] != null && mem.seen[i] === mem.seen[j]) return { i };
      const unknown = hidden.filter((i) => mem.seen[i] == null);
      return { i: pick(rnd, unknown.length ? unknown : hidden) };
    },
  });

  // ---------- Mini Battleship 5x5 ----------
  const BS = 5, SHIPS = [3, 2, 2];
  const placeShips = (st) => {
    const grid = Array(BS * BS).fill(-1);
    SHIPS.forEach((len, id) => {
      for (;;) {
        const horiz = rand(st) < 0.5;
        const r = randInt(st, horiz ? BS : BS - len + 1), c = randInt(st, horiz ? BS - len + 1 : BS);
        const cells = [...Array(len).keys()].map((k) => (horiz ? r * BS + c + k : (r + k) * BS + c));
        if (cells.every((i) => grid[i] === -1)) { cells.forEach((i) => (grid[i] = id)); break; }
      }
    });
    return grid;
  };
  const bsSunk = (grid, shots) => SHIPS.map((_, id) => grid.every((s, i) => s !== id || shots[i] === 2));
  MG.register({
    id: 'battleship', name: 'Mini Battleship', kind: 'turn', blurb: '5x5, three ships each.', controls: 'Click the enemy grid.',
    N: BS, SHIPS,
    init(seed) {
      const st = { seed, turn: seed & 1 ? 1 : 0, over: null, score: [0, 0], last: null };
      st.ships = [placeShips(st), placeShips(st)];
      st.shots = [Array(BS * BS).fill(0), Array(BS * BS).fill(0)]; // shots[p] = what p fired at the other grid: 0 none, 1 miss, 2 hit
      st.sunk = [SHIPS.map(() => false), SHIPS.map(() => false)]; // sunk[p] = ships of the OTHER player p has sunk
      return st;
    },
    move(st, p, m) {
      if (st.over || st.turn !== p || !m || !(m.i >= 0 && m.i < BS * BS) || st.shots[p][m.i]) return false;
      const target = st.ships[other(p)];
      st.shots[p][m.i] = target[m.i] >= 0 ? 2 : 1;
      st.last = { p, i: m.i };
      st.sunk[p] = bsSunk(target, st.shots[p]);
      st.score[p] = st.sunk[p].filter(Boolean).length;
      if (st.sunk[p].every(Boolean)) st.over = { winner: p };
      else st.turn = other(p);
      return true;
    },
    view(st, p) {
      const v = clone(st);
      const o = other(p);
      // the enemy's ships: only the sunk ones (or all once the game is over)
      v.ships[o] = st.ships[o].map((s) => (s >= 0 && (st.over || st.sunk[p][s]) ? s : -1));
      return v;
    },
    bot(st, p, rnd) {
      if (st.over || st.turn !== p) return null;
      const shots = st.shots[p], enemy = st.ships[other(p)];
      const free = [...Array(BS * BS).keys()].filter((i) => !shots[i]);
      const live = [...Array(BS * BS).keys()].filter((i) => shots[i] === 2 && enemy[i] < 0); // hits on unsunk ships
      const nb = (i) => [i - BS, i + BS, i % BS ? i - 1 : -1, i % BS < BS - 1 ? i + 1 : -1].filter((j) => j >= 0 && j < BS * BS && !shots[j]);
      const targets = [...new Set(live.flatMap(nb))];
      if (targets.length) return { i: pick(rnd, targets) };
      const parity = free.filter((i) => (Math.floor(i / BS) + (i % BS)) % 2 === 0);
      return { i: pick(rnd, parity.length ? parity : free) };
    },
  });

  // ---------- VALORANT trivia race ----------
  const Q_TIME = 12 * 60, REVEAL = 100, NQ = 7;
  MG.register({
    id: 'trivia', name: 'VALORANT trivia', kind: 'turn', blurb: 'Same question, first right answer scores.', controls: 'Click an answer (or keys 1-4).',
    Q_TIME,
    init(seed) {
      const st = { seed, over: null, score: [0, 0], n: 0 };
      st.qs = shuffle(st, [...DATA.TRIVIA.keys()]).slice(0, NQ);
      st.cur = null;
      newQ(st);
      return st;
    },
    move(st, p, m) {
      const c = st.cur;
      if (st.over || !c || c.reveal >= 0 || c.locked[p] || !m || !(m.a >= 0 && m.a < 4)) return false;
      const q = DATA.TRIVIA[c.qi];
      c.chosen[p] = m.a;
      if (c.order[m.a] === q.c) { c.by = p; c.reveal = 0; st.score[p]++; }
      else { c.locked[p] = true; if (c.locked[0] && c.locked[1]) c.reveal = 0; }
      return true;
    },
    step(st) {
      const c = st.cur;
      if (st.over || !c) return;
      if (c.reveal >= 0) {
        if (++c.reveal >= REVEAL) {
          if (st.score[0] >= 4 || st.score[1] >= 4 || st.n >= NQ) st.over = { winner: st.score[0] === st.score[1] ? 'draw' : st.score[0] > st.score[1] ? 0 : 1 };
          else newQ(st);
        }
      } else if (++c.t >= Q_TIME) c.reveal = 0;
    },
    view(st) {
      const v = clone(st);
      const q = DATA.TRIVIA[st.cur.qi];
      v.cur.q = q.q;
      v.cur.answers = st.cur.order.map((k) => q.a[k]);
      v.cur.right = st.cur.reveal >= 0 ? st.cur.order.indexOf(q.c) : null;
      return v;
    },
    bot(st, p, rnd, mem) {
      const c = st.cur;
      if (st.over || !c || c.reveal >= 0 || c.locked[p]) return null;
      if (mem.n !== st.n) { mem.n = st.n; mem.at = 150 + Math.floor(rnd() * 360); mem.knows = rnd() < 0.7; }
      if (c.t < mem.at) return null;
      const q = DATA.TRIVIA[c.qi];
      return { a: mem.knows ? c.order.indexOf(q.c) : Math.floor(rnd() * 4) };
    },
  });
  function newQ(st) {
    const qi = st.qs[st.n++];
    st.cur = { qi, order: shuffle(st, [0, 1, 2, 3]), t: 0, locked: [false, false], chosen: [null, null], by: null, reveal: -1 };
  }

  // ---------- Hangman race (agents and maps) ----------
  const MISSES = 6;
  const hmNew = (st) => {
    let w;
    do w = DATA.WORDS[randInt(st, DATA.WORDS.length)]; while (st.used.includes(w));
    st.used.push(w);
    st.word = w;
    st.pl = [0, 1].map(() => ({ guessed: [], misses: 0, done: false }));
    st.reveal = -1;
  };
  const hmSolved = (word, guessed) => [...word].every((ch) => guessed.includes(ch));
  MG.register({
    id: 'hangman', name: 'VALORANT hangman', kind: 'turn', blurb: 'Agents and maps. Same word, first to solve. First to 2.', controls: 'Type letters or click them.',
    MISSES,
    init(seed) { const st = { seed, over: null, score: [0, 0], used: [], round: 0 }; hmNew(st); return st; },
    move(st, p, m) {
      if (st.over || st.reveal >= 0 || !m || typeof m.l !== 'string' || !/^[A-Z]$/.test(m.l)) return false;
      const me = st.pl[p];
      if (me.done || me.guessed.includes(m.l)) return false;
      me.guessed.push(m.l);
      if (!st.word.includes(m.l)) { me.misses++; if (me.misses >= MISSES) me.done = 'out'; }
      else if (hmSolved(st.word, me.guessed)) { me.done = 'solved'; st.score[p]++; st.reveal = 0; st.solver = p; return true; }
      if (st.pl[0].done && st.pl[1].done) { st.reveal = 0; st.solver = null; }
      return true;
    },
    step(st) {
      if (st.over || st.reveal < 0) return;
      if (++st.reveal >= 110) {
        st.round++;
        if (st.score[0] >= 2 || st.score[1] >= 2 || st.round >= 4) st.over = { winner: st.score[0] === st.score[1] ? 'draw' : st.score[0] > st.score[1] ? 0 : 1 };
        else hmNew(st);
      }
    },
    view(st, p) {
      const v = clone(st);
      const show = (q) => [...st.word].map((ch) => (st.reveal >= 0 || st.pl[q].guessed.includes(ch) ? ch : null));
      v.mask = show(p);
      v.oppFound = show(other(p)).filter(Boolean).length;
      v.len = st.word.length;
      delete v.word;
      if (st.reveal >= 0) v.word = st.word;
      v.pl[other(p)] = { misses: st.pl[other(p)].misses, done: st.pl[other(p)].done, guessed: [] };
      return v;
    },
    bot(st, p, rnd) {
      const me = st.pl[p];
      if (st.over || st.reveal >= 0 || me.done) return null;
      const re = new RegExp('^' + st.mask.map((ch) => ch || `[^${me.guessed.join('') || '#'}]`).join('') + '$');
      const fits = DATA.WORDS.filter((w) => w.length === st.len && re.test(w));
      const counts = {};
      for (const w of fits) for (const ch of new Set(w)) if (!me.guessed.includes(ch)) counts[ch] = (counts[ch] || 0) + 1;
      let letters = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
      if (!letters.length || rnd() < 0.25) letters = [...'EAIORSNTLKBCDGHMPUVYJFWXZQ'].filter((ch) => !me.guessed.includes(ch)).sort(() => rnd() - 0.5);
      return letters.length ? { l: letters[0] } : null;
    },
  });

  // ---------- Nim (own pick): rows 1-3-5-7, whoever takes the last stick loses ----------
  MG.register({
    id: 'nim', name: 'Last stick', kind: 'turn', blurb: 'Nim: take any from one row. Last stick loses.', controls: 'Click a stick: it and the ones right of it go.',
    init: (seed) => ({ seed, rows: [1, 3, 5, 7], turn: seed & 1 ? 1 : 0, over: null, score: [0, 0], last: null }),
    move(st, p, m) {
      if (st.over || st.turn !== p || !m || !(st.rows[m.row] >= m.n) || !(m.n >= 1)) return false;
      st.rows[m.row] -= m.n;
      st.last = { p, row: m.row, n: m.n };
      if (st.rows.every((n) => n === 0)) { st.over = { winner: other(p) }; st.score[other(p)] = 1; }
      else st.turn = other(p);
      return true;
    },
    bot(st, p, rnd) {
      if (st.over || st.turn !== p) return null;
      const rows = st.rows;
      const moves = [];
      rows.forEach((n, row) => { for (let k = 1; k <= n; k++) moves.push({ row, n: k }); });
      if (rnd() < 0.3) return pick(rnd, moves);
      // misère Nim: play normal Nim until every row would be 0 or 1
      for (const m of moves) {
        const r = rows.slice(); r[m.row] -= m.n;
        const big = r.filter((n) => n > 1).length, ones = r.filter((n) => n === 1).length;
        const good = big === 0 ? ones % 2 === 1 : r.reduce((a, b) => a ^ b, 0) === 0;
        if (good) return m;
      }
      return pick(rnd, moves);
    },
  });

  // ---------- Pig (own pick): roll or bank, a 1 loses the turn's points. First to 30 ----------
  const PIG = 30;
  MG.register({
    id: 'pig', name: 'Pig dice', kind: 'turn', blurb: 'Roll or bank. A 1 wipes the turn. First to 30.', controls: 'Roll / Bank buttons (R, B).',
    TARGET: PIG,
    init: (seed) => ({ seed, totals: [0, 0], score: [0, 0], run: 0, turn: seed & 1 ? 1 : 0, roll: null, log: [], over: null }),
    move(st, p, m) {
      if (st.over || st.turn !== p || !m) return false;
      if (m.act === 'roll') {
        const d = 1 + randInt(st, 6);
        st.roll = { p, d };
        if (d === 1) { st.log.push({ p, lost: st.run }); st.run = 0; st.turn = other(p); }
        else st.run += d;
        if (st.totals[p] + st.run >= PIG) { st.totals[p] += st.run; st.run = 0; st.score = st.totals.slice(); st.over = { winner: p }; }
        return true;
      }
      if (m.act === 'bank') {
        if (!st.run) return false;
        st.totals[p] += st.run;
        st.log.push({ p, bank: st.run });
        st.run = 0;
        st.roll = null;
        st.score = st.totals.slice();
        st.turn = other(p);
        return true;
      }
      return false;
    },
    bot(st, p, rnd) {
      if (st.over || st.turn !== p) return null;
      const limit = 10 + Math.floor(rnd() * 6);
      return st.run >= limit || st.totals[p] + st.run >= PIG ? { act: 'bank' } : { act: 'roll' };
    },
  });

  if (typeof module !== 'undefined' && module.exports) module.exports = MG;
})();
