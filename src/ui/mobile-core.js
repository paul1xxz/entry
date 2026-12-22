(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.ScoutMobileCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Rules of the phone-style games on Live match (src/ui/mobilegames.js draws them).
  // Pure: no DOM, no timers. `rand` is Math.random unless a test passes its own.
  // Checked by test/mobilegames.test.js.
  //
  //   flight    One button: fly through the gaps.
  //   stack     Drop each slab on the last; whatever hangs over is cut off.

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  // ---------- flight ----------
  // Ten units high; the drone stays at x = 0 and the posts come from the right.
  const FLY = { h: 10, ground: 9.1, gravity: 27, flap: -8.1, r: 0.42, post: 0.72, apart: 5.9 };
  const flyGap = (n) => Math.max(2.65, 3.6 - n * 0.022);
  const flySpeed = (n) => Math.min(6.4, 4.3 + n * 0.035);
  function flyNew(rand) {
    const s = { t: 0, y: 4.6, vy: 0, on: false, posts: [], score: 0, dead: false, dist: 0, n: 0, events: [] };
    for (let i = 0; i < 5; i++) flyPost(s, 8 + i * FLY.apart, rand || Math.random);
    return s;
  }
  function flyPost(s, x, rand) {
    const gap = flyGap(s.n);
    const last = s.posts.length ? s.posts[s.posts.length - 1].y : 4.6;
    const y = clamp(last + (rand() - 0.5) * 5, 1.1 + gap / 2, FLY.ground - 0.9 - gap / 2);
    s.posts.push({ x, y, gap, done: false });
    s.n++;
  }
  function flyUp(s) {
    if (s.dead) return false;
    s.on = true;
    s.vy = FLY.flap;
    return true;
  }
  function flyStep(s, dt, rand) {
    s.events = [];
    if (s.dead) return s;
    s.t += dt;
    if (!s.on) {
      s.y = 4.6 + Math.sin(s.t * 4) * 0.18;
      return s;
    }
    const move = flySpeed(s.score) * dt;
    s.dist += move;
    s.vy = Math.min(13, s.vy + FLY.gravity * dt);
    s.y += s.vy * dt;
    if (s.y < FLY.r) {
      s.y = FLY.r;
      s.vy = 0;
    }
    for (const p of s.posts) {
      p.x -= move;
      if (!p.done && p.x < 0) {
        p.done = true;
        s.score++;
        s.events.push({ type: 'pass', y: p.y });
      }
      // the drone is a circle, the post a rectangle on each side of the gap
      const nx = clamp(0, p.x - FLY.post, p.x + FLY.post);
      for (const [a, b] of [
        [-5, p.y - p.gap / 2],
        [p.y + p.gap / 2, FLY.h],
      ]) {
        const ny = clamp(s.y, a, b);
        if (nx * nx + (s.y - ny) * (s.y - ny) < FLY.r * FLY.r) s.dead = true;
      }
    }
    if (s.y + FLY.r > FLY.ground) {
      s.y = FLY.ground - FLY.r;
      s.dead = true;
    }
    if (s.posts[0].x < -9) {
      s.posts.shift();
      flyPost(s, s.posts[s.posts.length - 1].x + FLY.apart, rand || Math.random);
    }
    return s;
  }

  // ---------- stack ----------
  // Slabs lie on a 1 × 1 base; they slide along x and z in turn.
  const STK = { near: 0.032, reach: 1.35, grow: 0.06, speed: 1.15 };
  function stackNew() {
    const s = { slabs: [{ x: 0, z: 0, w: 1, d: 1 }], score: 0, run: 0, cur: null, dead: false, t: 0 };
    stackNext(s);
    return s;
  }
  function stackNext(s) {
    const last = s.slabs[s.slabs.length - 1];
    const axis = s.slabs.length % 2 ? 'x' : 'z';
    s.cur = { axis, x: last.x, z: last.z, w: last.w, d: last.d, at: -STK.reach, dir: 1 };
    s.cur[axis] = last[axis] + s.cur.at;
  }
  const stackSpeed = (n) => STK.speed + Math.min(1.25, n * 0.028);
  function stackStep(s, dt) {
    s.t += dt;
    const c = s.cur;
    if (s.dead || !c) return s;
    c.at += c.dir * stackSpeed(s.score) * dt;
    if (Math.abs(c.at) >= STK.reach) {
      c.at = clamp(c.at, -STK.reach, STK.reach);
      c.dir = -c.dir;
    }
    c[c.axis] = s.slabs[s.slabs.length - 1][c.axis] + c.at;
    return s;
  }
  /** Lets go. Returns { kind: 'perfect' | 'cut' | 'miss', off } (off: the piece cut off, or the whole slab). */
  function stackDrop(s) {
    const c = s.cur;
    if (s.dead || !c) return null;
    const last = s.slabs[s.slabs.length - 1];
    const side = c.axis === 'x' ? 'w' : 'd';
    const gap = c.at;
    if (Math.abs(gap) >= last[side]) {
      s.dead = true;
      s.cur = null;
      return { kind: 'miss', off: { x: c.x, z: c.z, w: c.w, d: c.d }, axis: c.axis, dir: Math.sign(gap) };
    }
    const slab = { x: c.x, z: c.z, w: c.w, d: c.d };
    s.score++;
    if (Math.abs(gap) <= STK.near) {
      slab[c.axis] = last[c.axis];
      s.run++;
      // a run of perfect ones gives a little back
      if (s.run >= 4) {
        slab[side] = Math.min(1, slab[side] + STK.grow);
      }
      s.slabs.push(slab);
      stackNext(s);
      return { kind: 'perfect', run: s.run };
    }
    s.run = 0;
    slab[side] = last[side] - Math.abs(gap);
    slab[c.axis] = last[c.axis] + gap / 2;
    const off = Object.assign({}, slab, { [side]: Math.abs(gap) });
    off[c.axis] = last[c.axis] + Math.sign(gap) * (last[side] / 2 + Math.abs(gap) / 2);
    s.slabs.push(slab);
    stackNext(s);
    return { kind: 'cut', off, axis: c.axis, dir: Math.sign(gap) };
  }

  return {
    FLY, flyNew, flyUp, flyStep, flyGap,
    STK, stackNew, stackStep, stackDrop,
  };
});
