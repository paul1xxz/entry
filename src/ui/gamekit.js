(function () {
  'use strict';
  // What the Live match games share: their pictures, bits that fly about, sounds and the
  // lettering drawn on the stage. The pictures (src/ui/games) were made for Entry.
  //
  // Entry draws its window on the CPU so VALORANT keeps the graphics card. So pictures are
  // scaled once for the stage's size and then only copied, and nothing here blurs or blends
  // more than it has to.

  const TAU = Math.PI * 2;
  const DIR = 'games/'; // next to index.html
  const SOUND_KEY = 'scoutboard.liveGames.sound'; // '0' = off
  const INK = '#1f2a4a';
  const reduced = () => {
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  };

  // ---------- pictures ----------
  const pics = new Map(); // name -> { img, ok }
  const waiting = new Set();
  function pic(name) {
    let p = pics.get(name);
    if (!p) {
      p = { img: new Image(), ok: false };
      pics.set(name, p);
      p.img.addEventListener('load', () => {
        p.ok = true;
        for (const fn of [...waiting]) fn();
      });
      p.img.src = DIR + name + '.webp';
    }
    return p.ok ? p.img : null;
  }
  /** Calls fn whenever another picture has arrived (to draw the still picture again). */
  const onPicture = (fn) => waiting.add(fn);

  /** Pictures cut and scaled for one stage; call `size` before drawing, then `get`. */
  function scaler() {
    const kept = new Map();
    let mark = '';
    return {
      /** Forget everything when the stage changed size. */
      size(key) {
        if (key !== mark) {
          mark = key;
          kept.clear();
        }
      },
      /** Part (sx, sy, sw, sh) of a picture as a canvas w × h device pixels, or null while it loads. */
      get(name, sx, sy, sw, sh, w, h) {
        const W = Math.max(1, Math.round(w));
        const H = Math.max(1, Math.round(h));
        const key = `${name}|${sx}|${sy}|${W}|${H}`;
        const hit = kept.get(key);
        if (hit) return hit;
        const img = pic(name);
        if (!img) return null;
        const c = document.createElement('canvas');
        c.width = W;
        c.height = H;
        const x = c.getContext('2d');
        x.imageSmoothingQuality = 'high';
        x.drawImage(img, sx, sy, sw || img.naturalWidth, sh || img.naturalHeight, 0, 0, W, H);
        kept.set(key, c);
        return c;
      },
      /** Something drawn once and copied from then on. */
      layer(key, w, h, paint) {
        const hit = kept.get(key);
        if (hit) return hit;
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(w));
        c.height = Math.max(1, Math.round(h));
        if (paint(c.getContext('2d'), c.width, c.height) === false) return null; // not ready yet
        kept.set(key, c);
        return c;
      },
    };
  }
  /** Fills w × h with a picture, cropping what doesn't fit. ay: which part to keep, 0 top … 1 bottom. */
  function cover(x, name, w, h, ay) {
    const img = pic(name);
    if (!img) return false;
    const k = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, (w - img.naturalWidth * k) / 2, (h - img.naturalHeight * k) * (ay == null ? 0.5 : ay), img.naturalWidth * k, img.naturalHeight * k);
    return true;
  }

  // ---------- easing ----------
  const clamp01 = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);
  const outCubic = (t) => 1 - Math.pow(1 - clamp01(t), 3);
  /** Overshoots a little, then settles. */
  function outBack(t) {
    const p = clamp01(t) - 1;
    return Math.max(0, 1 + 2.7 * p * p * p + 1.7 * p * p); // never a hair under nothing: a negative radius stops the drawing
  }

  // ---------- bits: chips, puffs, rings and words ----------
  function bits() {
    let list = [];
    const add = (b) => {
      list.push(b);
      if (list.length > 220) list.splice(0, list.length - 220);
    };
    return {
      clear() {
        list = [];
      },
      /** Chunky chips flying out of (x, y), in pixels. */
      chips(x, y, cols, n, speed, size) {
        if (reduced()) return;
        for (let i = 0; i < n; i++) {
          const a = Math.random() * TAU;
          const v = speed * (0.35 + Math.random() * 0.75);
          add({ k: 'chip', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - speed * 0.45, g: speed * 3.4, r: Math.random() * TAU, vr: (Math.random() - 0.5) * 16, s: size * (0.5 + Math.random() * 0.7), c: cols[i % cols.length], t: 0, life: 0.55 + Math.random() * 0.3 });
        }
      },
      puff(x, y, n, size, col) {
        if (reduced()) return;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * TAU + Math.random();
          add({ k: 'puff', x, y, vx: Math.cos(a) * size * 2.2, vy: Math.sin(a) * size * 1.6 - size, g: 0, s: size * (0.55 + Math.random() * 0.5), c: col || '#ffffff', t: 0, life: 0.38 + Math.random() * 0.12 });
        }
      },
      ring(x, y, size, col) {
        if (!reduced()) add({ k: 'ring', x, y, vx: 0, vy: 0, g: 0, s: size, c: col, t: 0, life: 0.28 });
      },
      word(x, y, text, size, col) {
        add({ k: 'word', x, y, vx: 0, vy: -size * 1.5, g: 0, s: size, c: col || '#fff', text, t: 0, life: 0.75 });
      },
      step(dt) {
        for (const b of list) {
          b.t += dt;
          b.vy += b.g * dt;
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          if (b.vr) b.r += b.vr * dt;
          if (b.k === 'puff') {
            b.vx *= 1 - 4 * dt;
            b.vy *= 1 - 4 * dt;
          }
          if (b.k === 'word') b.vy *= 1 - 3.2 * dt;
        }
        list = list.filter((b) => b.t < b.life);
      },
      draw(c, dx, dy) {
        c.save();
        c.translate(dx || 0, dy || 0);
        for (const b of list) {
          const p = b.t / b.life;
          if (b.k === 'chip') {
            const s = b.s * (p < 0.7 ? 1 : (1 - p) / 0.3);
            c.save();
            c.translate(b.x, b.y);
            c.rotate(b.r);
            c.fillStyle = b.c;
            c.beginPath();
            if (c.roundRect) c.roundRect(-s / 2, -s / 2, s, s * 0.8, s * 0.22);
            else c.rect(-s / 2, -s / 2, s, s * 0.8);
            c.fill();
            c.restore();
          } else if (b.k === 'puff') {
            c.globalAlpha = 0.9 * (1 - p);
            c.fillStyle = b.c;
            c.beginPath();
            c.arc(b.x, b.y, b.s * (0.6 + p * 0.8), 0, TAU);
            c.fill();
            c.globalAlpha = 1;
          } else if (b.k === 'ring') {
            c.globalAlpha = 1 - p;
            c.strokeStyle = b.c;
            c.lineWidth = Math.max(1.5, b.s * 0.22 * (1 - p));
            c.beginPath();
            c.arc(b.x, b.y, b.s * (0.7 + outCubic(p) * 0.9), 0, TAU);
            c.stroke();
            c.globalAlpha = 1;
          } else {
            c.globalAlpha = p < 0.65 ? 1 : (1 - p) / 0.35;
            label(c, b.text, b.x, b.y, b.s * outBack(Math.min(1, b.t / 0.16)), { align: 'center', color: b.c });
            c.globalAlpha = 1;
          }
        }
        c.restore();
      },
    };
  }

  // ---------- lettering ----------
  const face = (size) => `800 ${size}px 'Sofia Sans Condensed', 'Sofia Sans', 'Segoe UI', system-ui, sans-serif`;
  /** Bold letters with a dark edge, readable on anything. y is the middle of the line. */
  function label(c, text, x, y, size, opts) {
    const o = opts || {};
    if (size < 1) return;
    c.font = face(size);
    c.textAlign = o.align || 'left';
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    if ('letterSpacing' in c) c.letterSpacing = o.edge === false ? '0px' : (size * 0.035).toFixed(2) + 'px'; // room for the edge
    if (o.edge !== false) {
      c.strokeStyle = o.ink || INK;
      c.lineWidth = Math.max(3, size * 0.2);
      c.strokeText(text, x, y + size * 0.04);
    }
    c.fillStyle = o.color || '#fff';
    c.fillText(text, x, y);
  }
  /** A dark rounded plate for numbers to sit on. */
  function plate(c, x, y, w, h, r) {
    c.fillStyle = 'rgba(24,33,62,0.82)';
    c.beginPath();
    if (c.roundRect) c.roundRect(x, y, w, h, r == null ? h / 2 : r);
    else c.rect(x, y, w, h);
    c.fill();
  }
  function heart(c, x, y, s, on) {
    c.beginPath();
    c.moveTo(x, y + s * 0.42);
    c.bezierCurveTo(x - s * 0.72, y - s * 0.06, x - s * 0.42, y - s * 0.56, x, y - s * 0.2);
    c.bezierCurveTo(x + s * 0.42, y - s * 0.56, x + s * 0.72, y - s * 0.06, x, y + s * 0.42);
    c.fillStyle = on ? '#ff5a5f' : 'rgba(255,255,255,0.16)';
    c.fill();
    if (on) {
      c.fillStyle = 'rgba(255,255,255,0.75)';
      c.beginPath();
      c.arc(x - s * 0.24, y - s * 0.17, s * 0.08, 0, TAU);
      c.fill();
    }
  }
  /** Shakes the picture for a moment: add(strength), then step(dt) → { x, y }. */
  function shaker() {
    let v = 0;
    let t = 0;
    return {
      add(n) {
        if (!reduced()) v = Math.min(9, Math.max(v, n));
      },
      clear() {
        v = 0;
      },
      step(dt) {
        t += dt;
        v = v < 0.2 ? 0 : v * Math.pow(0.002, dt);
        return v ? { x: Math.sin(t * 91) * v, y: Math.cos(t * 77) * v } : { x: 0, y: 0 };
      },
    };
  }

  // ---------- sounds: short, quiet and made on the spot ----------
  let ac = null;
  let out = null;
  let noise = null;
  let on = true;
  try {
    on = localStorage.getItem(SOUND_KEY) !== '0';
  } catch {
    /* on */
  }
  function audio() {
    if (!on) return null;
    try {
      if (!ac) {
        ac = new AudioContext();
        out = ac.createGain();
        out.gain.value = 0.16;
        out.connect(ac.destination);
        noise = ac.createBuffer(1, ac.sampleRate * 0.4, ac.sampleRate);
        const d = noise.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      if (ac.state === 'suspended') ac.resume();
      return ac;
    } catch {
      return null;
    }
  }
  function tone(type, from, to, len, vol, at) {
    const a = audio();
    if (!a) return;
    const t = a.currentTime + (at || 0);
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = type;
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + len);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + len + 0.02);
  }
  function hiss(freq, q, len, vol, at) {
    const a = audio();
    if (!a) return;
    const t = a.currentTime + (at || 0);
    const s = a.createBufferSource();
    const f = a.createBiquadFilter();
    const g = a.createGain();
    s.buffer = noise;
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = q;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    s.connect(f).connect(g).connect(out);
    s.start(t, Math.random() * 0.1, len + 0.02);
  }
  const NOTES = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
  const note = (n, base) => base * Math.pow(2, NOTES[Math.min(NOTES.length - 1, Math.max(0, n))] / 12);
  const play = {
    /** n: how many in a row, so a streak climbs. */
    hit(n) {
      tone('triangle', note(n, 520), note(n, 520) * 1.35, 0.13, 0.9);
      hiss(2600, 0.8, 0.06, 0.5);
    },
    clank: () => (tone('square', 340, 260, 0.07, 0.22), hiss(3400, 3, 0.07, 0.4)),
    eat: (n) => (tone('sine', 300, 620, 0.09, 0.9), tone('triangle', note(n % 8, 620), note(n % 8, 620) * 1.2, 0.12, 0.6, 0.06)),
    paddle: () => tone('triangle', 240, 330, 0.08, 0.8),
    brick(n) {
      tone('triangle', note(n, 440), note(n, 440) * 1.2, 0.11, 0.8);
      hiss(1800, 1, 0.07, 0.5);
    },
    lost: () => (tone('triangle', 420, 130, 0.38, 0.9), tone('sine', 210, 70, 0.4, 0.6)),
    turn: () => tone('sine', 520, 600, 0.04, 0.35),
    coin: () => (tone('triangle', 988, 990, 0.06, 0.45), tone('triangle', 1319, 1321, 0.13, 0.45, 0.05)),
    flap: () => (tone('sine', 330, 470, 0.07, 0.5), hiss(1200, 0.8, 0.05, 0.3)),
    lock: () => (tone('sine', 190, 110, 0.08, 0.9), hiss(900, 1, 0.05, 0.4)),
    slam: () => (tone('sine', 170, 55, 0.15, 1.2), hiss(600, 0.8, 0.1, 0.8)),
    lines(n) {
      for (let i = 0; i <= n; i++) tone('triangle', note(i * 2, 440), note(i * 2, 440) * 1.02, 0.18, 0.7, i * 0.06);
    },
    over: () => [0, 1, 2].forEach((i) => tone('triangle', [392, 330, 262][i], [392, 330, 262][i] * 0.98, 0.22, 0.7, i * 0.13)),
    best: () => [0, 2, 4, 5].forEach((n, i) => tone('triangle', note(n, 523), note(n, 523) * 1.01, 0.2, 0.7, i * 0.09)),
  };
  function setSound(v) {
    on = !!v;
    try {
      localStorage.setItem(SOUND_KEY, on ? '1' : '0');
    } catch {
      /* kept until the window closes */
    }
  }

  window.ScoutGameKit = { pic, onPicture, scaler, cover, outBack, outCubic, clamp01, bits, label, plate, heart, shaker, play, setSound, soundOn: () => on, reduced, INK };
})();
