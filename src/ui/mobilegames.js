(function () {
  'use strict';
  // The phone-style games on Live match: how they look, move and are controlled.
  // Rules: mobile-core.js. Frame, frame loop and pictures: minigames.js and gamekit.js.

  const M = window.ScoutMobileCore;
  const G = window.ScoutMiniGames;
  const K = window.ScoutGameKit;
  if (!M || !G || !K) return;
  const { arcade, blit, seeded, tr } = G.kit;
  const TAU = Math.PI * 2;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const mix = (a, b, t) => a + (b - a) * t;
  const shade = (c, x, y, rx, ry, a) => {
    c.fillStyle = `rgba(14,14,34,${a})`;
    c.beginPath();
    c.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), 0, 0, TAU);
    c.fill();
  };

  // ---------- Drone dash ----------
  /** The drone. k: pixels a metre; still: its rotors stand. */
  function drone(c, io, x, y, k, a, still) {
    const body = io.art.get('drone', 0, 0, 420, 360, 2.4 * k * io.d, 2.057 * k * io.d);
    c.save();
    c.translate(x, y);
    c.rotate(a);
    if (body) c.drawImage(body, -1.2 * k, -1.03 * k, 2.4 * k, 2.057 * k);
    for (const side of [-1, 1]) {
      const w = still ? 0.42 : 0.42 * (0.72 + 0.28 * Math.abs(Math.sin(io.clock * 47 + side)));
      c.fillStyle = still ? 'rgba(30,34,52,0.85)' : 'rgba(235,240,255,0.5)';
      c.beginPath();
      c.ellipse(side * 0.86 * k, -0.27 * k, w * k, (still ? 0.018 : 0.035) * k, 0, 0, TAU);
      c.fill();
    }
    c.restore();
  }
  function flight(h) {
    const B = M.FLY;
    const flap = (s, io) => {
      if (M.flyUp(s)) io.play.flap();
    };
    return arcade(h, 'flight', {
      title: tr('lg.flight', null, 'Drone dash'),
      hint: tr('lg.flightHint', null, 'Click, Space or ↑ for lift. Fly through the gaps.'),
      make: () => M.flyNew(),
      view: (W, H) => ({ k: H / B.h, ox: W * 0.3, oy: 0 }),
      down: (p, s, io) => flap(s, io),
      key(name, s, repeat, io) {
        if (!repeat && (name === 'action' || name === 'up')) flap(s, io);
      },
      step(s, dt, io) {
        const was = s.y;
        M.flyStep(s, dt);
        for (const e of s.events) {
          const [x, y] = io.at(0, was);
          io.fx.word(x, y - io.k * 0.9, '+1', io.k * 0.62, '#fff');
          io.play.coin();
        }
        if (s.dead) {
          const [x, y] = io.at(0, s.y);
          io.fx.chips(x, y, ['#f4f6fb', '#2b3048', '#ff3d8b', '#4df0ff'], 14, io.k * 7, io.k * 0.2);
          io.fx.puff(x, y, 7, io.k * 0.3);
        }
        return s;
      },
      draw(c, s, v, W, H, io) {
        const { k } = v;
        const d = io.d;
        const X = (x) => v.ox + x * k;
        // the city goes by at a quarter of the speed; every other picture is mirrored so they join up
        const w = Math.round(((H * 2200) / 820) * d) / d;
        const a = io.art.get('city_soft', 0, 0, 2200, 820, w * d, H * d);
        c.fillStyle = '#7a5f9a';
        c.fillRect(0, 0, W, H);
        if (a) {
          const b = io.art.layer('back', w * d, H * d, (x, pw) => {
            x.translate(pw, 0);
            x.scale(-1, 1);
            x.drawImage(a, 0, 0);
          });
          const off = (s.dist * k * 0.25) % (w * 2);
          for (let i = 0, x = -off; x < W; i++, x += w) if (x + w > 0) blit(c, i % 2 ? b : a, x, 0, d);
        }
        // posts
        const pw = B.post * 2 * k;
        const th = pw * 2;
        const log = io.art.get('girder', 55, 0, 110, 220, pw * d, th * d);
        const cw = 1.5 * pw;
        const ch = (cw * 130) / 330;
        const cap = io.art.get('girdercap', 0, 0, 330, 130, cw * d, ch * d);
        const post = (x, y, up) => {
          c.save();
          c.translate(x, y);
          if (up) c.scale(1, -1);
          c.fillStyle = 'rgba(20,34,70,0.16)';
          c.fillRect(-pw / 2 + k * 0.16, 0, pw, H);
          for (let q = 0; q < (up ? y : H - y); q += th - 1) if (log) c.drawImage(log, -pw / 2, q, pw, th);
          if (cap) c.drawImage(cap, -cw / 2, -ch * 0.18, cw, ch);
          c.restore();
        };
        for (const p of s.posts) {
          const x = X(p.x);
          if (x < -pw * 1.5 || x > W + pw * 1.5) continue;
          post(x, (p.y - p.gap / 2) * k, true);
          post(x, (p.y + p.gap / 2) * k, false);
        }
        // the ground
        const gy = B.ground * k;
        c.fillStyle = '#2b2e40';
        c.fillRect(0, gy, W, H - gy);
        c.fillStyle = '#c9c4d6';
        c.fillRect(0, gy, W, k * 0.13);
        c.fillStyle = '#f1eefa';
        const run = (s.dist * k) % (k * 2.2);
        for (let x = -run; x < W; x += k * 2.2) c.fillRect(x, gy + k * 0.48, k * 1.1, k * 0.09);
        // the drone; when it's over it tumbles down
        let y = s.y * k;
        let turn = s.on ? clamp(s.vy * 0.035, -0.28, 0.4) : 0;
        if (io.over) {
          const t = io.over * 0.8;
          y = Math.min(gy - B.r * k * 0.8, y + (-5 * t + 22 * t * t) * k);
          turn += io.over * 5;
        }
        shade(c, v.ox, gy + k * 0.12, k * 0.45 * clamp(s.y / 9 + 0.3, 0.3, 1), k * 0.08, 0.22);
        drone(c, io, v.ox, y, k * 0.74, turn, s.dead);
        const S = Math.max(34, Math.min(70, H * 0.15));
        K.label(c, String(s.score), W / 2, S * 0.8, S, { align: 'center' });
      },
      why: () => tr('lg.crashed', null, 'Crashed'),
      demo() {
        const s = M.flyNew(seeded(5));
        s.on = true;
        s.dist = 63;
        s.score = 11;
        s.y = 4.9;
        s.vy = -3;
        s.posts = [[-4.1, 5.8], [1.8, 4.4], [7.7, 6.0], [13.6, 3.9], [19.5, 5.4]].map(([x, y]) => ({ x, y, gap: 3.4, done: x < 0 }));
        return s;
      },
    });
  }

  // ---------- Stack ----------
  const SLAB = 0.17; // a slab's height, in the base's widths
  const hue = (i) => (198 + i * 8.5) % 360;
  function stack(h) {
    function drop(s, io) {
      const r = M.stackDrop(s);
      if (!r) return;
      const top = s.slabs.length - 1;
      const S = io.view;
      const y = (r.kind === 'miss' ? top + 1 : top) * SLAB;
      if (r.off) s.falls.push(Object.assign({ y, i: r.kind === 'miss' ? top + 1 : top, vy: 0, t: 0, axis: r.axis, dir: r.dir }, r.off));
      if (r.kind === 'perfect') {
        const q = s.slabs[top];
        const p = S.at(q.x, y + SLAB, q.z);
        s.glow = { i: top, at: io.clock };
        io.fx.word(p.x, p.y - 26, s.run > 1 ? '×' + s.run : '+1', Math.min(46, 26 + s.run * 2), s.run > 1 ? '#ffd23f' : '#fff');
        io.play.hit(s.run - 1);
        io.fx.chips(p.x, p.y, ['#ffffff', `hsl(${hue(top)} 80% 62%)`], 8, 190, 9);
      } else if (r.kind === 'cut') {
        io.play.lock();
        io.shake.add(1.6);
      }
    }
    return arcade(h, 'tower', {
      title: tr('lg.tower', null, 'Tower'),
      hint: tr('lg.towerHint', null, 'Click or press Space to drop the slab. What hangs over is cut off.'),
      make: () => Object.assign(M.stackNew(), { falls: [], glow: null, lift: 0 }),
      view(W, H, s) {
        const S = Math.min(H * 0.5, W * 0.3);
        const up = s.lift || 0;
        return { ox: 0, oy: 0, k: 1, S, at: (x, y, z) => ({ x: W / 2 + (x - z) * 0.866 * S, y: H * 0.56 + (x + z) * 0.5 * S - (y - up) * S }) };
      },
      down: (p, s, io) => drop(s, io),
      key(name, s, repeat, io) {
        if (!repeat && (name === 'action' || name === 'down')) drop(s, io);
      },
      step(s, dt) {
        M.stackStep(s, dt);
        const want = Math.max(0, (s.slabs.length - 1) * SLAB);
        s.lift += (want - s.lift) * Math.min(1, dt * 6);
        for (const f of s.falls) {
          f.t += dt;
          f.vy -= 5.5 * dt;
          f.y += f.vy * dt;
          f[f.axis] += f.dir * 0.35 * dt;
        }
        s.falls = s.falls.filter((f) => f.t < 1.6);
        return s;
      },
      draw(c, s, v, W, H, io) {
        if (io.over)
          for (const f of s.falls) {
            // the last slab keeps falling while the game ends
            f.t += 1 / 60;
            f.vy -= 5.5 / 60;
            f.y += f.vy / 60;
          }
        const { at } = v;
        const d = io.d;
        // up out of the evening into the night
        const high = s.lift / SLAB;
        const pic = io.art.get('city_soft', 0, 0, 2200, 820, Math.max(W, (H * 2200) / 820) * d, H * 1.02 * d);
        const slide = Math.min(H * 1.05, high * H * 0.022);
        const night = clamp(high / 60, 0, 1);
        const g = c.createLinearGradient(0, 0, 0, Math.max(1, slide + 2));
        g.addColorStop(0, `rgb(${mix(72, 18, night)},${mix(50, 18, night)},${mix(75, 52, night)})`);
        g.addColorStop(1, 'rgb(90,63,94)');
        c.fillStyle = g;
        c.fillRect(0, 0, W, H);
        for (let i = 0; i < 46; i++) {
          const y = ((((i * 97) % 131) / 131) * H * 1.6 + slide * (0.4 + (i % 5) * 0.1)) % (H * 1.6) - H * 0.3;
          if (y > slide - 8) continue;
          c.fillStyle = `rgba(255,255,255,${0.25 + (i % 4) * 0.16})`;
          c.fillRect(((i * 61) % 157) / 157 * W, y, i % 7 ? 2 : 3, i % 7 ? 2 : 3);
        }
        if (pic && slide < H) blit(c, pic, (W - pic.width / d) / 2, slide, d);
        /** One slab: three faces, a light edge along the top. */
        const slab = (q, y, i, a) => {
          const [x0, x1, z0, z1] = [q.x - q.w / 2, q.x + q.w / 2, q.z - q.d / 2, q.z + q.d / 2];
          const face = (pts, col) => {
            c.fillStyle = col;
            c.beginPath();
            pts.forEach((p) => c.lineTo(p.x, p.y));
            c.closePath();
            c.fill();
            c.strokeStyle = col; // closes the hairline between faces
            c.lineWidth = 0.8;
            c.stroke();
          };
          const H1 = y + (i ? SLAB : SLAB);
          const low = i ? y : y - 9;
          c.globalAlpha = a == null ? 1 : a;
          const n = hue(i);
          face([at(x0, H1, z1), at(x1, H1, z1), at(x1, low, z1), at(x0, low, z1)], `hsl(${n} 62% 52%)`);
          face([at(x1, H1, z1), at(x1, H1, z0), at(x1, low, z0), at(x1, low, z1)], `hsl(${n + 8} 60% 41%)`);
          const top = [at(x0, H1, z0), at(x1, H1, z0), at(x1, H1, z1), at(x0, H1, z1)];
          face(top, `hsl(${n - 4} 82% 70%)`);
          c.strokeStyle = 'rgba(255,255,255,0.5)';
          c.lineWidth = 1.6;
          c.beginPath();
          c.moveTo(top[3].x, top[3].y);
          c.lineTo(top[2].x, top[2].y);
          c.lineTo(top[1].x, top[1].y);
          c.stroke();
          c.globalAlpha = 1;
          return top;
        };
        const behind = (f) => f.dir < 0;
        const fade = (f) => clamp(1.6 - f.t, 0, 1);
        for (const f of s.falls) if (behind(f)) slab(f, f.y, Math.max(1, f.i), fade(f));
        const from = Math.max(0, s.slabs.length - Math.ceil((H * 0.62) / (SLAB * v.S)) - 5);
        s.slabs.forEach((q, i) => {
          if (i < from) return;
          const top = slab(q, i * SLAB, i);
          if (s.glow && s.glow.i === i) {
            const t = (io.clock - s.glow.at) / 0.45;
            if (t >= 1) s.glow = null;
            else {
              // a frame of light running outwards
              const m = at(q.x, (i + 1) * SLAB, q.z);
              const z = 1 + t * 0.5;
              c.strokeStyle = `rgba(255,255,255,${1 - t})`;
              c.lineWidth = 5 * (1 - t) + 1;
              c.beginPath();
              top.forEach((p) => c.lineTo(m.x + (p.x - m.x) * z, m.y + (p.y - m.y) * z));
              c.closePath();
              c.stroke();
            }
          }
        });
        if (s.cur && !s.dead) {
          const y = s.slabs.length * SLAB;
          slab(s.cur, y, s.slabs.length);
        }
        for (const f of s.falls) if (!behind(f)) slab(f, f.y, Math.max(1, f.i), fade(f));
        const S = Math.max(38, Math.min(84, H * 0.17));
        K.label(c, String(s.score), W / 2, S * 0.78, S, { align: 'center' });
      },
      why: () => tr('lg.missed', null, 'Missed the tower'),
      demo() {
        const s = Object.assign(M.stackNew(), { falls: [], glow: null, lift: 0 });
        const off = [0, 0.09, 0, -0.07, 0.01, 0, 0.06, 0, 0, -0.05];
        for (const o of off) {
          s.cur.at = o;
          s.cur[s.cur.axis] = s.slabs[s.slabs.length - 1][s.cur.axis] + o;
          M.stackDrop(s);
        }
        s.cur.at = -0.62;
        s.cur[s.cur.axis] = s.slabs[s.slabs.length - 1][s.cur.axis] - 0.62;
        s.lift = (s.slabs.length - 1) * SLAB;
        return s;
      },
    });
  }

  for (const [id, make] of Object.entries({ flight, tower: stack })) G.add(id, make);
})();
