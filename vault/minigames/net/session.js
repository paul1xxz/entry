'use strict';
// A duo minigame session over any transport. The host (player 0) owns the game state: it applies
// both players' moves, steps real-time games at 60 Hz and sends the guest a view of the state.
// The guest (player 1) only sends moves and inputs and draws what it receives.
// Messages: start {game, seed} · pick {game} · move {m} · input {i} · state {v, seq} ·
//           rematch · pause {on, why} · leave
(function () {
  const MG = typeof module !== 'undefined' && module.exports ? require('../logic/index') : self.MG;
  const TYPES = new Set(['start', 'pick', 'move', 'input', 'state', 'rematch', 'pause', 'leave']);
  const SEND_EVERY = 2; // real-time snapshots at 30 Hz

  function createSession({ transport, role, onUpdate, onEvent }) {
    const me = role === 'host' ? 0 : 1;
    const s = { me, role, game: null, state: null, view: null, paused: null, inputs: [MG.input(), MG.input()], seq: 0, lastSeq: -1, ticks: 0 };
    const emit = (e) => onEvent && onEvent(e);
    const update = () => onUpdate && onUpdate(s.view, s);
    const g = () => MG.games[s.game];
    const viewFor = (p) => (g().view ? g().view(s.state, p) : MG.clone(s.state));

    const publish = () => { // host only
      s.view = viewFor(0);
      transport.send({ t: 'state', v: viewFor(1), seq: ++s.seq, game: s.game });
      update();
    };

    transport.onMessage((msg) => {
      if (!msg || !TYPES.has(msg.t)) return;
      if (me === 0) {
        if (msg.t === 'pick' && MG.games[msg.game]) s.start(msg.game);
        else if (msg.t === 'rematch' && s.game) s.start(s.game);
        else if (msg.t === 'move' && s.state && !s.paused) { if (g().move && g().move(s.state, 1, msg.m)) publish(); }
        else if (msg.t === 'input') s.inputs[1] = MG.input(sanitize(msg.i));
      } else {
        if (msg.t === 'start' || msg.t === 'state') {
          if (typeof msg.seq === 'number' && msg.seq <= s.lastSeq && msg.t === 'state') return; // late packet
          if (typeof msg.seq === 'number') s.lastSeq = msg.seq;
          if (msg.t === 'start') { s.lastSeq = -1; emit({ type: 'start', game: msg.game }); }
          s.game = msg.game; s.view = msg.v; update();
        }
      }
      if (msg.t === 'pause') { s.paused = msg.on ? msg.why || 'paused' : null; emit({ type: 'pause', on: !!msg.on, why: msg.why }); update(); }
      if (msg.t === 'leave') emit({ type: 'leave' });
    });
    transport.onStatus((st) => emit({ type: 'status', ...st }));

    /** Host: begin a game (new seed). Guest: ask the host to begin it. */
    s.start = (id, seed) => {
      if (!MG.games[id]) throw new Error('unknown game ' + id);
      if (me === 1) return transport.send({ t: 'pick', game: id });
      s.game = id;
      s.state = MG.games[id].init(seed == null ? (Math.random() * 2 ** 31) | 0 : seed);
      s.inputs = [MG.input(), MG.input()];
      s.ticks = 0; s.seq = 0;
      s.view = viewFor(0);
      transport.send({ t: 'start', game: id, v: viewFor(1), seq: 0 });
      emit({ type: 'start', game: id });
      update();
      return true;
    };
    s.rematch = () => (me === 0 ? s.start(s.game) : transport.send({ t: 'rematch' }));
    /** A move by this side's player (turn games, trivia answers, letters...). */
    s.move = (m) => {
      if (!s.game || s.paused) return false;
      if (me === 1) return transport.send({ t: 'move', m });
      const ok = g().move && g().move(s.state, 0, m);
      if (ok) publish();
      return ok;
    };
    /** Held keys of this side's player for real-time games. */
    s.setInput = (i) => {
      const n = MG.input(sanitize(i));
      if (me === 0) { s.inputs[0] = n; return; }
      const prev = s.inputs[1];
      s.inputs[1] = n;
      if (!['u', 'd', 'l', 'r', 'a'].every((k) => prev[k] === n[k])) transport.send({ t: 'input', i: n });
    };
    /** Host: one fixed tick. Call at 60 Hz (the UI does it from requestAnimationFrame). */
    s.tick = () => {
      if (me !== 0 || !s.state || s.paused || s.state.over) return;
      const game = g();
      if (!game.step) return;
      const wasOver = !!s.state.over;
      game.step(s.state, s.inputs);
      s.ticks++;
      if (s.ticks % (game.kind === 'realtime' ? SEND_EVERY : 15) === 0 || (!wasOver && s.state.over)) publish();
      else { s.view = viewFor(0); update(); }
      if (!wasOver && s.state.over) emit({ type: 'over', over: s.state.over });
    };
    /** Either side: pause (e.g. the round starts) or resume; both screens show it. */
    s.pause = (on, why) => { s.paused = on ? why || 'paused' : null; transport.send({ t: 'pause', on: !!on, why }); emit({ type: 'pause', on: !!on, why }); update(); };
    s.leave = () => { transport.send({ t: 'leave' }); transport.close(); };
    return s;
  }
  function sanitize(i) {
    const o = {};
    if (i && typeof i === 'object') for (const k of ['u', 'd', 'l', 'r', 'a']) o[k] = i[k] === true;
    return o;
  }

  const api = { createSession };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else self.MGNet = Object.assign(self.MGNet || {}, api);
})();
