'use strict';
// Duo minigames: shared pieces for the pure game modules (no DOM, no timers, no network).
// Every game is a plain object registered here:
//   { id, name, kind: 'turn' | 'realtime', blurb, controls,
//     init(seed) -> state            JSON-only state (it is sent over the relay as is)
//     move(state, p, m) -> true|false  apply player p's move (turn games; also realtime extras)
//     step(state, inputs)            one fixed 1/60 s tick; inputs = [in0, in1], each {u,d,l,r,a}
//     view(state, p) -> state        what player p may see (hides the other side's secrets)
//     bot(view, p, rnd) -> move | input
//   }
// state.over is null while playing, then { winner: 0 | 1 | 'draw' }.
// Randomness only comes from state.seed (mulberry32), so the same seed and the same inputs
// always give the same game: the host is the authority and the guest only renders.
(function () {
  const MG = { games: {}, order: [], TICK: 1 / 60 };
  MG.register = (g) => {
    if (MG.games[g.id]) throw new Error('duplicate game ' + g.id);
    MG.games[g.id] = g;
    MG.order.push(g.id);
    return g;
  };
  /** Next random number in [0,1) from a state object that has a numeric `seed`. */
  MG.rand = (st) => {
    st.seed = (st.seed + 0x6d2b79f5) | 0;
    let t = st.seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  MG.randInt = (st, n) => Math.floor(MG.rand(st) * n);
  MG.shuffle = (st, arr) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = MG.randInt(st, i + 1);
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  };
  /** A stand-alone rng for bots (they never touch the game's seed). */
  MG.rng = (seed) => {
    const st = { seed: seed | 0 };
    return () => MG.rand(st);
  };
  MG.clone = (o) => JSON.parse(JSON.stringify(o));
  MG.clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  MG.NOINPUT = Object.freeze({ u: false, d: false, l: false, r: false, a: false });
  MG.input = (o) => Object.assign({ u: false, d: false, l: false, r: false, a: false }, o || {});
  /** Point to a player in a first-to-N match; sets state.over when reached. */
  MG.point = (st, p, target) => {
    st.score[p]++;
    if (st.score[p] >= target) st.over = { winner: p };
  };
  MG.other = (p) => 1 - p;
  /** Runs a game with two bots to the end (or a tick cap); used by tests and screenshots. */
  MG.simulate = (id, seed, maxSteps, botSeed) => {
    const g = MG.games[id];
    const st = g.init(seed);
    const rnd = [MG.rng(botSeed || 7), MG.rng((botSeed || 7) + 1)];
    const mem = [{}, {}];
    for (let n = 0; n < maxSteps && !st.over; n++) {
      if (g.kind === 'realtime') {
        g.step(st, [0, 1].map((p) => MG.input(g.bot(g.view ? g.view(st, p) : st, p, rnd[p], mem[p]))));
      } else {
        if (g.step) g.step(st, [MG.NOINPUT, MG.NOINPUT]);
        for (const p of [0, 1]) {
          const m = g.bot(g.view ? g.view(st, p) : st, p, rnd[p], mem[p]);
          if (m != null) g.move(st, p, m);
        }
      }
    }
    return st;
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = MG;
  else self.MG = MG;
})();
