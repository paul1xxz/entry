(function (root) {
  'use strict';
  const tr = (k, v, fb) => { const L = typeof window !== 'undefined' && window.ScoutI18n; return L ? L.t(k, v, fb) : fb == null ? k : v ? String(fb).replace(/\{(\w+)\}/g, (m, x) => (v[x] != null ? String(v[x]) : m)) : fb; };
  // =====================================================================================
  // ScoutDraw: the shared SVG drawing layer of the Strategy board and the Replay notes.
  //
  // Loaded in the window as a plain script (window.ScoutDraw) and in node as a module
  // (require('./ui/draw') gives the pure parts: sanitizeItems, simplify, history, ...).
  // It needs nothing from app.js. Its own small stylesheet (draw.css) is linked by
  // ScoutDraw.layer()/toolbar() the first time they run, so a page that uses it needs
  // no extra CSS.
  //
  // ---------- Coordinates ----------
  // Everything is stored in map space: u, v from 0 to 1, measured from the top-left of
  // the minimap picture (the same u, v as catalog.toMinimap in src/riot/catalog.js).
  // The SVG you draw into must use viewBox "0 0 1000 1000" (ScoutDraw.SIZE) covering
  // that square. "flip" turns the view by 180° (u → 1-u, v → 1-v) for display and input
  // only; stored items never change when you flip. "rot" does the same for any quarter
  // turn: 0 | 90 | 180 | 270 degrees clockwise (flip: true is rot: 180). Turn your own
  // map picture the same way, e.g. <image transform="rotate(90 500 500)">. Markers and
  // text stay upright; only their places turn.
  //
  // ---------- Items (plain JSON; one array per layer) ----------
  //   { id, type: 'pen',     color, width, pts: [u0, v0, u1, v1, ...] }
  //   { id, type: 'arrow',   color, width, a: [u, v], b: [u, v] }       (a → b, head at b)
  //   { id, type: 'area',    color, width, u, v, r }                    (circle; r in map units)
  //   { id, type: 'text',    color, u, v, text }
  //   { id, type: 'agent',   agentId, team: 'ally'|'enemy', u, v }
  //   { id, type: 'ability', agentId, slot: 'C'|'Q'|'E'|'X', team, u, v }
  // color is '#rrggbb'; width is 'thin' | 'thick'; team 'ally' = blue ring, 'enemy' = red.
  // Other types can be drawn through opts.renderItem (see layer()).
  //
  // ---------- Using it (window) ----------
  //   const svg = ScoutDraw.svgRoot();                 // <svg viewBox="0 0 1000 1000">
  //   host.append(svg);                                // put your map picture under it in svg
  //   const layer = ScoutDraw.layer(svg, {
  //     items: [],                                     // starting items
  //     tool: 'pen',                                   // move | pen | arrow | area | text | eraser | none
  //     color: '#ffd23f', width: 'thin', flip: false, editable: true,   // or rot: 90
  //     dragMarkers: true,                             // agents/abilities can be dragged with any drawing tool too
  //     lookup: (agentId) => ({ name, icon, color, abilities: [{ key, icon, name }] }) | null,
  //     onChange: (items, info) => {},                 // after each finished edit (a fresh copy)
  //     onSelect: (item|null, { again }) => {},        // Move tool: a click on an item (again = it was already selected)
  //   });
  //   const bar = ScoutDraw.toolbar(layer, { tools: ['move', 'pen', 'arrow', 'area', 'text', 'eraser'] });
  //   layer.set({ tool: 'arrow' }); bar.sync();
  //   layer.setItems(items); layer.items(); layer.add(item); layer.remove(id);
  //   layer.animateFrom(previousItems, 450);           // markers glide from where they were (one transition)
  //   const blob = await ScoutDraw.toPng(svg, { size: 1200, background: '#16141a' });
  //   ScoutDraw.download(blob, 'plan.png');
  //   const thumb = ScoutDraw.renderStatic(items, { lookup, flip });   // a small <svg> for cards (rot works too)
  //   ScoutDraw.toView(turns, u, v) → [x, y] and ScoutDraw.fromView(turns, x, y) → [u, v] (0..1; turns = rot / 90)
  //   const hist = ScoutDraw.history(); hist.reset(state); hist.push(state); hist.undo(); hist.redo();
  //
  // ---------- The map under it (the board and the replay player share these) ----------
  //   const floor = await ScoutDraw.floor(map);        // the minimap's floor as a grid (src/riot/paths.js), or null
  //   const box = ScoutDraw.frame(floor, turns, pts);  // the square of the view the map fills (its picture has wide margins)
  //   const cam = ScoutDraw.camera(svg, { onChange }); // wheel to zoom, drag the empty map to move about; cam.setBase(box)
  //   ScoutDraw.callouts(g, map, { turns, view, px });  // place names that keep clear of each other and inside the view
  //
  // Nothing here runs on a loop: the layer redraws only when its items or settings change,
  // and pointer work happens only while a button is held.
  // =====================================================================================

  const SIZE = 1000;
  const NS = 'http://www.w3.org/2000/svg';

  /** The five drawing colours (bright enough on the dark map). */
  const COLORS = Object.freeze([
    { get name() { return tr('xh.yellow', null, 'Yellow'); }, hex: '#ffd23f' },
    { get name() { return tr('xh.red', null, 'Red'); }, hex: '#ff4d5e' },
    { get name() { return tr('dr.blue', null, 'Blue'); }, hex: '#3fa9ff' },
    { get name() { return tr('xh.green', null, 'Green'); }, hex: '#3ddc84' },
    { get name() { return tr('xh.white', null, 'White'); }, hex: '#ffffff' },
  ]);
  /** Line widths in viewBox units (1000 = the map's width). */
  const WIDTHS = Object.freeze({ thin: 5, thick: 11 });
  /** Team ring colours: your team blue, the enemy red. */
  const TEAM = Object.freeze({ ally: '#3fa9ff', enemy: '#ff4d5e' });
  const TOOLS = Object.freeze(['move', 'pen', 'arrow', 'area', 'text', 'eraser']);
  const TOOL_NAMES = Object.freeze({ get move() { return tr('dr.move', null, 'Move'); }, get pen() { return tr('dr.pen', null, 'Pen'); }, get arrow() { return tr('bd.arrow', null, 'Arrow'); }, get area() { return tr('bd.area', null, 'Area'); }, get text() { return tr('bd.text', null, 'Text'); }, get eraser() { return tr('dr.eraser', null, 'Eraser'); } });
  const SLOT_KEYS = Object.freeze(['C', 'Q', 'E', 'X']);
  const MAX_ITEMS = 300;
  const MAX_PEN_POINTS = 600; // points (pairs) per stroke
  const AGENT_R = 25;
  const ABILITY_R = 16;
  const TEXT_SIZE = 28;

  // ---------------------------------------------------------------------------
  // pure helpers (node and window)
  // ---------------------------------------------------------------------------

  let idCounter = 0;
  /** A short id, unique enough inside one board or replay. */
  function uid() {
    idCounter = (idCounter + 1) % 1296;
    return Date.now().toString(36).slice(-6) + Math.floor(Math.random() * 46656).toString(36).padStart(3, '0') + idCounter.toString(36).padStart(2, '0');
  }

  const r4 = (n) => Math.round(n * 10000) / 10000;
  const num = (v, lo = -0.1, hi = 1.1) => (typeof v === 'number' && Number.isFinite(v) ? r4(Math.min(hi, Math.max(lo, v))) : null);
  const color = (v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : COLORS[0].hex);
  const width = (v) => (v === 'thick' ? 'thick' : 'thin');
  const uuid = (v) => (typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v.toLowerCase() : null);
  /** 'ally' | 'enemy' (also understands blue/red, mine/theirs, attack-side words from other code). */
  function team(v) {
    const s = typeof v === 'string' ? v.toLowerCase() : '';
    if (['enemy', 'red', 'theirs', 'them', 'opponent'].includes(s)) return 'enemy';
    return 'ally';
  }
  const cleanText = (v, max = 120) =>
    typeof v === 'string'
      ? v
          .replace(/[\u0000-\u001f\u007f]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, max)
      : '';

  /** Quarter turns clockwise (0..3) asked for by { rot: degrees } or { flip: true }. */
  function turns(o) {
    if (o && typeof o.rot === 'number' && Number.isFinite(o.rot)) return ((Math.round(o.rot / 90) % 4) + 4) % 4;
    return o && o.flip ? 2 : 0;
  }
  /** Map (u, v) → where it shows (x, y), both 0..1, after k quarter turns clockwise. */
  function toView(k, u, v) {
    if (k === 1) return [1 - v, u];
    if (k === 2) return [1 - u, 1 - v];
    if (k === 3) return [v, 1 - u];
    return [u, v];
  }
  /** The other way: a shown position (x, y) → map (u, v). */
  function fromView(k, x, y) {
    if (k === 1) return [y, 1 - x];
    if (k === 2) return [1 - x, 1 - y];
    if (k === 3) return [1 - y, x];
    return [x, y];
  }

  /** One item checked and cleaned; null if it can't be used. opts.keep(item) may accept other types. */
  function sanitizeItem(it, opts) {
    if (!it || typeof it !== 'object' || Array.isArray(it)) return null;
    const id = typeof it.id === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(it.id) ? it.id : uid();
    switch (it.type) {
      case 'pen': {
        if (!Array.isArray(it.pts)) return null;
        const pts = [];
        for (let i = 0; i + 1 < it.pts.length && pts.length < MAX_PEN_POINTS * 2; i += 2) {
          const u = num(it.pts[i]);
          const v = num(it.pts[i + 1]);
          if (u === null || v === null) continue;
          pts.push(u, v);
        }
        if (pts.length < 4) return null;
        return { id, type: 'pen', color: color(it.color), width: width(it.width), pts };
      }
      case 'arrow': {
        const a = Array.isArray(it.a) ? [num(it.a[0]), num(it.a[1])] : [null];
        const b = Array.isArray(it.b) ? [num(it.b[0]), num(it.b[1])] : [null];
        if (a.includes(null) || b.includes(null) || a.length < 2 || b.length < 2) return null;
        return { id, type: 'arrow', color: color(it.color), width: width(it.width), a, b };
      }
      case 'area': {
        const u = num(it.u);
        const v = num(it.v);
        const r = num(it.r, 0.004, 0.75);
        if (u === null || v === null || r === null) return null;
        return { id, type: 'area', color: color(it.color), width: width(it.width), u, v, r };
      }
      case 'text': {
        const u = num(it.u);
        const v = num(it.v);
        const text = cleanText(it.text);
        if (u === null || v === null || !text) return null;
        const out = { id, type: 'text', color: color(it.color), u, v, text };
        // An optional box (display fractions of the map, so it stays upright when the map turns).
        const w = num(it.w, 0.04, 0.9);
        const hh = num(it.h, 0.03, 0.9);
        if (w !== null && hh !== null) Object.assign(out, { w, h: hh });
        return out;
      }
      case 'agent': {
        const u = num(it.u);
        const v = num(it.v);
        const agentId = uuid(it.agentId);
        if (u === null || v === null || !agentId) return null;
        const out = { id, type: 'agent', agentId, team: team(it.team), u, v };
        if (it.dead === true) out.dead = true; // shown as an X (a player who died, from a replay)
        return out;
      }
      case 'ability': {
        const u = num(it.u);
        const v = num(it.v);
        const agentId = uuid(it.agentId);
        const slot = SLOT_KEYS.includes(it.slot) ? it.slot : null;
        if (u === null || v === null || !agentId || !slot) return null;
        const out = { id, type: 'ability', agentId, slot, team: team(it.team), u, v };
        // Direction of a wall, cone or line (degrees clockwise from north on the map).
        if (typeof it.ang === 'number' && Number.isFinite(it.ang)) out.ang = Math.round((((it.ang % 360) + 360) % 360) * 10) / 10;
        return out;
      }
      default: {
        if (opts && typeof opts.keep === 'function') {
          const kept = opts.keep(it);
          return kept && typeof kept === 'object' ? Object.assign({}, kept, { id }) : null;
        }
        return null;
      }
    }
  }

  /** A list of items checked and cleaned (unique ids, at most 300). */
  function sanitizeItems(items, opts) {
    if (!Array.isArray(items)) return [];
    const out = [];
    const seen = new Set();
    for (const it of items) {
      if (out.length >= MAX_ITEMS) break;
      const c = sanitizeItem(it, opts);
      if (!c) continue;
      if (seen.has(c.id)) c.id = uid();
      seen.add(c.id);
      out.push(c);
    }
    return out;
  }

  /** Fewer points for a freehand stroke (Ramer–Douglas–Peucker), flat [u, v, u, v, ...] in and out. */
  function simplify(pts, eps = 0.0015) {
    const n = Math.floor(pts.length / 2);
    if (n <= 2) return pts.slice(0, n * 2);
    const keep = new Uint8Array(n);
    keep[0] = keep[n - 1] = 1;
    const stack = [[0, n - 1]];
    while (stack.length) {
      const [s, e] = stack.pop();
      const ax = pts[s * 2];
      const ay = pts[s * 2 + 1];
      const bx = pts[e * 2];
      const by = pts[e * 2 + 1];
      const dx = bx - ax;
      const dy = by - ay;
      const len = Math.hypot(dx, dy);
      let best = -1;
      let at = -1;
      for (let i = s + 1; i < e; i++) {
        const px = pts[i * 2];
        const py = pts[i * 2 + 1];
        const d = len === 0 ? Math.hypot(px - ax, py - ay) : Math.abs(dy * px - dx * py + bx * ay - by * ax) / len;
        if (d > best) {
          best = d;
          at = i;
        }
      }
      if (best > eps && at > 0) {
        keep[at] = 1;
        stack.push([s, at], [at, e]);
      }
    }
    const out = [];
    for (let i = 0; i < n; i++) if (keep[i]) out.push(r4(pts[i * 2]), r4(pts[i * 2 + 1]));
    return out;
  }

  /** A copy of an item moved by (du, dv) in map space. */
  function translateItem(it, du, dv) {
    const c = JSON.parse(JSON.stringify(it));
    const mv = (u) => r4(Math.min(1.1, Math.max(-0.1, u)));
    if (Array.isArray(c.pts)) for (let i = 0; i + 1 < c.pts.length; i += 2) (c.pts[i] = mv(c.pts[i] + du)), (c.pts[i + 1] = mv(c.pts[i + 1] + dv));
    if (Array.isArray(c.a)) c.a = [mv(c.a[0] + du), mv(c.a[1] + dv)];
    if (Array.isArray(c.b)) c.b = [mv(c.b[0] + du), mv(c.b[1] + dv)];
    if (typeof c.u === 'number') c.u = mv(c.u + du);
    if (typeof c.v === 'number') c.v = mv(c.v + dv);
    return c;
  }

  /** Where an item sits (its anchor in map space), for animations and leader lines. */
  function anchorOf(it) {
    if (!it) return null;
    if (typeof it.u === 'number' && typeof it.v === 'number') return { u: it.u, v: it.v };
    if (Array.isArray(it.a)) return { u: it.a[0], v: it.a[1] };
    if (Array.isArray(it.pts) && it.pts.length >= 2) return { u: it.pts[0], v: it.pts[1] };
    return null;
  }

  /**
   * Undo/redo for any JSON state (whole boards, a note's drawing, ...).
   * reset(state) starts over; push(state) records a new state after an edit;
   * undo()/redo() return the state to show (a fresh copy) or null.
   */
  function history(limit = 100) {
    let past = [];
    let future = [];
    let now = null;
    return {
      reset(state) {
        past = [];
        future = [];
        now = JSON.stringify(state);
      },
      push(state) {
        const s = JSON.stringify(state);
        if (s === now) return false;
        if (now !== null) past.push(now);
        if (past.length > limit) past.shift();
        future = [];
        now = s;
        return true;
      },
      undo() {
        if (!past.length) return null;
        future.push(now);
        now = past.pop();
        return JSON.parse(now);
      },
      redo() {
        if (!future.length) return null;
        past.push(now);
        now = future.pop();
        return JSON.parse(now);
      },
      canUndo: () => past.length > 0,
      canRedo: () => future.length > 0,
    };
  }

  /** "Jett" → "JE", "KAY/O" → "KA", "Brimstone" → "BR". */
  function initials(name) {
    const s = cleanText(name, 40).replace(/[^A-Za-z0-9 ]/g, '');
    if (!s) return '?';
    const parts = s.split(' ').filter(Boolean);
    return (parts.length > 1 ? parts[0][0] + parts[1][0] : s.slice(0, 2)).toUpperCase();
  }

  // ---------- Ability shapes (sizes in metres; public wiki values, rounded) ----------
  // circle: radius, wall: length (a line from the cast point), cone: length and width in degrees ·
  // line: length and width (a strip from the cast point). Directional shapes can be turned.
  const ABILITY_SHAPES = Object.freeze({
    'sky smoke': { kind: 'circle', m: 4.1, smoke: true },
    'dark cover': { kind: 'circle', m: 4.1, smoke: true },
    nebula: { kind: 'circle', m: 4.75, smoke: true },
    'poison cloud': { kind: 'circle', m: 4.5, smoke: true },
    cove: { kind: 'circle', m: 4.5, smoke: true },
    ruse: { kind: 'circle', m: 4.1, smoke: true },
    cloudburst: { kind: 'circle', m: 3.35, smoke: true },
    'cyber cage': { kind: 'circle', m: 3.6, smoke: true },
    'gravity well': { kind: 'circle', m: 4.75 },
    'nova pulse': { kind: 'circle', m: 4.75 },
    'orbital strike': { kind: 'circle', m: 9.5 },
    lockdown: { kind: 'circle', m: 32.5 },
    incendiary: { kind: 'circle', m: 4.5 },
    'hot hands': { kind: 'circle', m: 4.5 },
    'frag/ment': { kind: 'circle', m: 4.5 },
    'paint shells': { kind: 'circle', m: 4.5 },
    nanoswarm: { kind: 'circle', m: 4.5 },
    'snake bite': { kind: 'circle', m: 4.5 },
    'mosh pit': { kind: 'circle', m: 5.5 },
    aftershock: { kind: 'circle', m: 3 },
    'slow orb': { kind: 'circle', m: 7 },
    'sonic sensor': { kind: 'circle', m: 6.5 },
    gravnet: { kind: 'circle', m: 6.5 },
    "viper's pit": { kind: 'circle', m: 15, smoke: true },
    'null/cmd': { kind: 'circle', m: 42.5 },
    'toxic screen': { kind: 'wall', m: 50 },
    'high tide': { kind: 'wall', m: 30 },
    blaze: { kind: 'wall', m: 18 },
    'fast lane': { kind: 'line', m: 50, w: 4 },
    'barrier orb': { kind: 'wall', m: 5.5, across: true },
    contingency: { kind: 'wall', m: 15, across: true },
    trapwire: { kind: 'wall', m: 8, across: true },
    paranoia: { kind: 'line', m: 40, w: 6 },
    'fault line': { kind: 'line', m: 18, w: 6 },
    "hunter's fury": { kind: 'line', m: 66, w: 2 },
    nightfall: { kind: 'line', m: 40, w: 20 },
    annihilation: { kind: 'line', m: 40, w: 3 },
    'rolling thunder': { kind: 'cone', m: 18, deg: 60 },
  });
  /** The shape for an ability name, or null. */
  function abilityShape(name) {
    return (typeof name === 'string' && ABILITY_SHAPES[name.trim().toLowerCase()]) || null;
  }
  const isTurnable = (sh) => !!sh && sh.kind !== 'circle';

  /** Text split into lines of at most `per` characters (words kept whole where they fit). */
  function wrapLines(text, per) {
    const out = [];
    for (const word of String(text).split(/\s+/)) {
      if (!word) continue;
      const last = out.length ? out[out.length - 1] : null;
      if (last !== null && (last + ' ' + word).length <= per) out[out.length - 1] = last + ' ' + word;
      else {
        for (let i = 0; i < word.length; i += per) out.push(word.slice(i, i + per));
      }
    }
    return out.length ? out : [''];
  }

  /**
   * Where to put names so they don't cover each other or leave the view. labels: [{ x, y, w, h, first }]
   * (centres; `first` ones choose first). view: { x, y, w } (a square). Returns [{ x, y }] in the same order.
   */
  function spreadLabels(labels, view, gap = 2) {
    const order = labels.map((_, i) => i).sort((a, b) => (labels[b].first ? 1 : 0) - (labels[a].first ? 1 : 0) || a - b);
    const placed = [];
    const out = new Array(labels.length);
    const over = (a, b) => Math.max(0, Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2) + gap) * Math.max(0, Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2) + gap);
    for (const i of order) {
      const l = labels[i];
      let best = null;
      for (const dy of [0, -0.6, 0.6, -1.1, 1.1, -1.7, 1.7, -2.3, 2.3]) {
        for (const dx of [0, -0.3, 0.3, -0.6, 0.6]) {
          const spot = {
            x: Math.min(view.x + view.w - l.w / 2 - gap, Math.max(view.x + l.w / 2 + gap, l.x + dx * l.w)),
            y: Math.min(view.y + view.w - l.h / 2 - gap, Math.max(view.y + l.h / 2 + gap, l.y + dy * l.h)),
            w: l.w,
            h: l.h,
          };
          const hit = placed.reduce((sum, p) => sum + over(spot, p), 0);
          const cost = hit * 1000 + Math.hypot(spot.x - l.x, spot.y - l.y);
          if (!best || cost < best.cost) best = { cost, spot };
        }
      }
      placed.push(best.spot);
      out[i] = { x: best.spot.x, y: best.spot.y };
    }
    return out;
  }

  /**
   * The square of the drawing (viewBox units) that a map really fills, after `k` quarter turns,
   * with a little air round it. pts: [[u, v], ...] that must stay in view too (things already drawn).
   */
  function frame(floor, k, pts) {
    const b = floor && floor.box;
    if (!b) return { x: 0, y: 0, w: SIZE };
    let [x0, y0] = toView(k, b.u0, b.v0);
    let [x1, y1] = toView(k, b.u1, b.v1);
    if (x0 > x1) [x0, x1] = [x1, x0];
    if (y0 > y1) [y0, y1] = [y1, y0];
    for (const [u, v] of pts || []) {
      const [x, y] = toView(k, u, v);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    const w = Math.max(x1 - x0, y1 - y0) + 0.05;
    const r = (n) => Math.round(n * SIZE * 10) / 10;
    return { x: r((x0 + x1 - w) / 2), y: r((y0 + y1 - w) / 2), w: r(w) };
  }

  const pure = { SIZE, COLORS, WIDTHS, TEAM, TOOLS, TOOL_NAMES, SLOT_KEYS, MAX_ITEMS, uid, sanitizeItem, sanitizeItems, simplify, translateItem, anchorOf, history, initials, team, turns, toView, fromView, ABILITY_SHAPES, abilityShape, isTurnable, wrapLines, spreadLabels, frame };

  if (typeof document === 'undefined') {
    if (typeof module === 'object' && module.exports) module.exports = pure;
    return;
  }

  // ---------------------------------------------------------------------------
  // window parts
  // ---------------------------------------------------------------------------

  /** An SVG element with attributes (no inline styles, so the page's CSP is happy). */
  function el(tag, attrs, ...kids) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v !== null && v !== undefined && v !== false) e.setAttribute(k, String(v));
    for (const k of kids) if (k) e.append(k);
    return e;
  }

  /** Link draw.css once (same folder as this script). */
  function ensureStyles() {
    if (document.querySelector('link[data-scout-draw]')) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'draw.css';
    link.setAttribute('data-scout-draw', '');
    document.head.append(link);
  }

  /** An empty drawing surface: <svg viewBox="0 0 1000 1000">. */
  function svgRoot(cls) {
    return el('svg', { viewBox: `0 0 ${SIZE} ${SIZE}`, class: cls || 'sd-svg', xmlns: NS, preserveAspectRatio: 'xMidYMid meet' });
  }

  // Shared defs: one round clip for icons, per svg.
  function ensureDefs(svg) {
    let clip = svg.querySelector('clipPath[data-sd-clip]');
    if (clip) return clip.id;
    const id = 'sdclip' + uid();
    let defs = svg.querySelector('defs');
    if (!defs) {
      defs = el('defs');
      svg.prepend(defs);
    }
    clip = el('clipPath', { id, clipPathUnits: 'objectBoundingBox', 'data-sd-clip': '' }, el('circle', { cx: 0.5, cy: 0.5, r: 0.5 }));
    defs.append(clip);
    return id;
  }

  const MEDIA_RE = /^https:\/\/media\.valorant-api\.com\/[^\s"'<>\\]+$/;

  /** A round picture that removes itself if it doesn't load (the initials under it show). */
  function roundImage(href, cx, cy, r, clipId) {
    if (!href || !MEDIA_RE.test(href)) return null;
    const img = el('image', { href, x: cx - r, y: cy - r, width: r * 2, height: r * 2, 'clip-path': `url(#${clipId})`, preserveAspectRatio: 'xMidYMid slice' });
    img.addEventListener('error', () => img.remove(), { once: true });
    return img;
  }

  function smoothPath(points) {
    // points: [[x, y], ...] in viewBox units; quadratic curves through the midpoints.
    if (points.length < 2) return '';
    if (points.length === 2) return `M${points[0][0]} ${points[0][1]}L${points[1][0]} ${points[1][1]}`;
    let d = `M${points[0][0]} ${points[0][1]}`;
    for (let i = 1; i < points.length - 1; i++) {
      const mx = (points[i][0] + points[i + 1][0]) / 2;
      const my = (points[i][1] + points[i + 1][1]) / 2;
      d += `Q${points[i][0]} ${points[i][1]} ${mx.toFixed(1)} ${my.toFixed(1)}`;
    }
    const last = points[points.length - 1];
    return d + `L${last[0]} ${last[1]}`;
  }

  /**
   * Draw one item as SVG (a <g data-sd-id>). ctx: { flip, lookup, clipId, editable, selected, renderItem }.
   * Every look is set with attributes, so the SVG also exports to PNG without CSS.
   */
  /** A point `m` metres from an item in its direction (map units → display via P). */
  function along(it, metres, mpu, P, sideMetres) {
    const a = (((it.ang || 0) % 360) * Math.PI) / 180;
    const du = Math.sin(a) * metres * mpu + Math.cos(a) * (sideMetres || 0) * mpu;
    const dv = -Math.cos(a) * metres * mpu + Math.sin(a) * (sideMetres || 0) * mpu;
    return P(it.u + du, it.v + dv);
  }
  function endPoint(sh, it, mpu, P) {
    const reach = sh.across ? Math.max(sh.m / 2 + 2, 4) : sh.m;
    return along(it, sh.kind === 'wall' && sh.across ? 3 : reach, mpu, P);
  }
  /** The SVG for an ability's area: circle, wall, cone or strip. */
  function shapeNode(sh, it, mpu, P, ring) {
    const fill = sh.smoke ? '#c9c4d6' : ring;
    const common = { fill, 'fill-opacity': sh.smoke ? 0.3 : 0.16, stroke: ring, 'stroke-width': 3, 'stroke-opacity': 0.85, 'pointer-events': 'none', class: 'sd-shape' };
    const [cx, cy] = P(it.u, it.v);
    if (sh.kind === 'circle') {
      const [ex] = P(it.u + sh.m * mpu, it.v);
      const [ex2, ey2] = P(it.u, it.v + sh.m * mpu);
      const r = Math.max(Math.abs(ex - cx), Math.hypot(ex2 - cx, ey2 - cy));
      return el('circle', Object.assign({ cx, cy, r: +r.toFixed(1) }, common));
    }
    if (sh.kind === 'wall') {
      const [ax, ay] = sh.across ? along(it, 0, mpu, P, -sh.m / 2) : [cx, cy];
      const [bx, by] = sh.across ? along(it, 0, mpu, P, sh.m / 2) : along(it, sh.m, mpu, P);
      return el('line', { x1: +ax.toFixed(1), y1: +ay.toFixed(1), x2: +bx.toFixed(1), y2: +by.toFixed(1), stroke: ring, 'stroke-width': 9, 'stroke-linecap': 'round', 'stroke-opacity': 0.8, 'pointer-events': 'none', class: 'sd-shape' });
    }
    if (sh.kind === 'line') {
      const pts = [along(it, 0, mpu, P, -sh.w / 2), along(it, sh.m, mpu, P, -sh.w / 2), along(it, sh.m, mpu, P, sh.w / 2), along(it, 0, mpu, P, sh.w / 2)];
      return el('polygon', Object.assign({ points: pts.map((p) => p.map((n) => n.toFixed(1)).join(',')).join(' ') }, common));
    }
    if (sh.kind === 'cone') {
      const half = Math.tan(((sh.deg / 2) * Math.PI) / 180) * sh.m;
      const [lx, ly] = along(it, sh.m, mpu, P, -half);
      const [rx, ry] = along(it, sh.m, mpu, P, half);
      return el('polygon', Object.assign({ points: `${cx},${cy} ${lx.toFixed(1)},${ly.toFixed(1)} ${rx.toFixed(1)},${ry.toFixed(1)}` }, common));
    }
    return null;
  }

  function drawItem(it, ctx) {
    const k = turns(ctx);
    const P = (u, v) => {
      const [x, y] = toView(k, u, v);
      return [+(x * SIZE).toFixed(1), +(y * SIZE).toFixed(1)];
    };
    const g = el('g', { 'data-sd-id': it.id, 'data-sd-type': it.type, class: 'sd-item' + (ctx.selected ? ' sd-selected' : '') });
    const w = WIDTHS[it.width] || WIDTHS.thin;
    const hit = (shape) => {
      if (!ctx.editable) return;
      const c = shape.cloneNode(false);
      c.setAttribute('stroke', 'transparent');
      c.setAttribute('fill', shape.getAttribute('fill') === 'none' ? 'none' : 'transparent');
      c.setAttribute('stroke-width', String(w + 22));
      c.setAttribute('data-sd-noexport', '');
      c.setAttribute('class', 'sd-hit');
      g.append(c);
    };
    switch (it.type) {
      case 'pen': {
        const pts = [];
        for (let i = 0; i + 1 < it.pts.length; i += 2) pts.push(P(it.pts[i], it.pts[i + 1]));
        const p = el('path', { d: smoothPath(pts), fill: 'none', stroke: it.color, 'stroke-width': w, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
        g.append(p);
        hit(p);
        break;
      }
      case 'arrow': {
        const [ax, ay] = P(it.a[0], it.a[1]);
        const [bx, by] = P(it.b[0], it.b[1]);
        const ang = Math.atan2(by - ay, bx - ax);
        const head = w * 2.6 + 12;
        // the line stops under the head so a thick line doesn't poke through its tip
        const ex = bx - Math.cos(ang) * head * 0.6;
        const ey = by - Math.sin(ang) * head * 0.6;
        const line = el('line', { x1: ax, y1: ay, x2: ex.toFixed(1), y2: ey.toFixed(1), stroke: it.color, 'stroke-width': w, 'stroke-linecap': 'round', fill: 'none' });
        const p1 = [bx - Math.cos(ang - 0.45) * head, by - Math.sin(ang - 0.45) * head];
        const p2 = [bx - Math.cos(ang + 0.45) * head, by - Math.sin(ang + 0.45) * head];
        const tip = el('polygon', { points: `${bx},${by} ${p1[0].toFixed(1)},${p1[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`, fill: it.color, stroke: it.color, 'stroke-width': 2, 'stroke-linejoin': 'round' });
        g.append(line, tip);
        hit(el('line', { x1: ax, y1: ay, x2: bx, y2: by, fill: 'none' }));
        break;
      }
      case 'area': {
        const [ox, oy] = P(it.u, it.v);
        const c = el('circle', { cx: ox, cy: oy, r: +(it.r * SIZE).toFixed(1), fill: it.color, 'fill-opacity': 0.16, stroke: it.color, 'stroke-width': w });
        g.append(c);
        hit(c);
        break;
      }
      case 'text': {
        const [tx, ty] = P(it.u, it.v);
        if (it.w && it.h) {
          const bw = it.w * SIZE;
          const bh = it.h * SIZE;
          const fs = 22;
          const per = Math.max(3, Math.floor((bw - 18) / (fs * 0.56)));
          const maxLines = Math.max(1, Math.floor((bh - 10) / (fs * 1.2)));
          let lines = wrapLines(it.text, per);
          if (lines.length > maxLines) lines = lines.slice(0, maxLines).map((l, i) => (i === maxLines - 1 ? l.slice(0, Math.max(1, per - 1)) + '…' : l));
          const box = el('rect', { x: +(tx - bw / 2).toFixed(1), y: +(ty - bh / 2).toFixed(1), width: +bw.toFixed(1), height: +bh.toFixed(1), rx: 8, fill: '#0b0a0d', 'fill-opacity': 0.55, stroke: it.color, 'stroke-width': 2, 'stroke-opacity': 0.8 });
          g.append(box);
          const t = el('text', { x: tx, y: +(ty - ((lines.length - 1) * fs * 1.2) / 2).toFixed(1), fill: it.color, 'font-size': fs, 'font-weight': 700, 'font-family': 'Inter, Segoe UI, system-ui, sans-serif', 'text-anchor': 'middle', 'dominant-baseline': 'central' });
          lines.forEach((l, i) => {
            const span = el('tspan', { x: tx, dy: i ? +(fs * 1.2).toFixed(1) : 0 });
            span.textContent = l;
            t.append(span);
          });
          g.append(t);
          hit(box);
          if (ctx.selected && ctx.editable) {
            g.append(el('rect', { x: +(tx - bw / 2 - 5).toFixed(1), y: +(ty - bh / 2 - 5).toFixed(1), width: +(bw + 10).toFixed(1), height: +(bh + 10).toFixed(1), rx: 10, fill: 'none', stroke: '#ffffff', 'stroke-width': 2, 'stroke-dasharray': '7 6', 'data-sd-noexport': '' }));
            g.append(el('rect', { x: +(tx + bw / 2 - 9).toFixed(1), y: +(ty + bh / 2 - 9).toFixed(1), width: 18, height: 18, rx: 4, fill: '#ffffff', stroke: '#0b0a0d', 'stroke-width': 2, class: 'sd-handle sd-handle-resize', 'data-sd-handle': 'resize', 'data-sd-noexport': '' }));
          }
          break;
        }
        const t = el('text', {
          x: tx,
          y: ty,
          fill: it.color,
          stroke: '#0b0a0d',
          'stroke-width': 6,
          'stroke-opacity': 0.7,
          'stroke-linejoin': 'round',
          'paint-order': 'stroke',
          'font-size': TEXT_SIZE,
          'font-weight': 700,
          'font-family': 'Inter, Segoe UI, system-ui, sans-serif',
          'text-anchor': 'middle',
          'dominant-baseline': 'central',
        });
        t.textContent = it.text;
        g.append(t);
        break;
      }
      case 'agent':
      case 'ability': {
        const info = (ctx.lookup && ctx.lookup(it.agentId)) || null;
        const [cx, cy] = P(it.u, it.v);
        const ring = TEAM[it.team] || TEAM.ally;
        const isAgent = it.type === 'agent';
        const r = isAgent ? AGENT_R : ABILITY_R;
        const ms = ctx.markerScale > 0 ? ctx.markerScale : 1; // markers stay a handy size when the map is zoomed in
        const inner = el('g', { class: 'sd-marker', transform: ms === 1 ? null : `translate(${(cx * (1 - ms)).toFixed(2)} ${(cy * (1 - ms)).toFixed(2)}) scale(${ms.toFixed(4)})` });
        if (!isAgent) {
          const abName = info && Array.isArray(info.abilities) ? (info.abilities.find((a) => a && a.key === it.slot) || {}).name : null;
          const sh = abilityShape(abName);
          const mpu = typeof ctx.mpu === 'number' && ctx.mpu > 0 ? ctx.mpu : 0.007; // map units per metre (about 1/140 of a map)
          if (sh) {
            const shape = shapeNode(sh, it, mpu, P, ring);
            if (shape) g.append(shape);
            if (ctx.selected && ctx.editable && isTurnable(sh)) {
              const [hx, hy] = endPoint(sh, it, mpu, P);
              g.append(el('line', { x1: cx, y1: cy, x2: hx, y2: hy, stroke: '#ffffff', 'stroke-width': 2, 'stroke-dasharray': '5 6', 'data-sd-noexport': '' }));
              g.append(el('circle', { cx: hx, cy: hy, r: 11, fill: '#ffffff', stroke: '#0b0a0d', 'stroke-width': 2, class: 'sd-handle sd-handle-rotate', 'data-sd-handle': 'rotate', 'data-sd-noexport': '' }));
            }
          }
        }
        if (ctx.selected) inner.append(el('circle', { cx, cy, r: r + 10, fill: 'none', stroke: '#ffffff', 'stroke-width': 3, 'stroke-dasharray': '7 6', 'data-sd-noexport': '' }));
        inner.append(el('circle', { cx, cy, r: r + 2, fill: isAgent ? (info && info.color) || '#2a2630' : '#141217', stroke: ring, 'stroke-width': isAgent ? 6 : 4 }));
        let label;
        let icon = null;
        if (isAgent) {
          label = initials(info ? info.name : '?');
          icon = info && info.icon;
        } else {
          label = it.slot;
          const ab = info && Array.isArray(info.abilities) ? info.abilities.find((a) => a && a.key === it.slot) : null;
          icon = ab && ab.icon;
        }
        const t = el('text', { x: cx, y: cy, fill: '#ffffff', 'font-size': isAgent ? 19 : 15, 'font-weight': 700, 'font-family': 'Inter, Segoe UI, system-ui, sans-serif', 'text-anchor': 'middle', 'dominant-baseline': 'central' });
        t.textContent = label;
        inner.append(t);
        if (icon) {
          if (isAgent) {
            const img = roundImage(icon, cx, cy, r - 1, ctx.clipId);
            if (img) inner.append(img);
          } else if (MEDIA_RE.test(icon)) {
            // ability icons are white line art: a dark disc behind, the picture on top
            const s = r * 1.25;
            const img = el('image', { href: icon, x: cx - s / 2, y: cy - s / 2, width: s, height: s, preserveAspectRatio: 'xMidYMid meet' });
            img.addEventListener('error', () => img.remove(), { once: true });
            img.addEventListener('load', () => t.remove(), { once: true });
            inner.append(img);
          }
        }
        if (isAgent && it.dead) {
          inner.setAttribute('opacity', '0.55');
          const d = r * 0.8;
          inner.append(el('path', { d: `M${cx - d} ${cy - d}L${cx + d} ${cy + d}M${cx + d} ${cy - d}L${cx - d} ${cy + d}`, stroke: '#ff4d5e', 'stroke-width': 7, 'stroke-linecap': 'round', fill: 'none' }));
        }
        const title = el('title');
        title.textContent = (isAgent && it.dead ? tr('dr.dead', null, 'Dead, ') : '') + (isAgent ? `${info ? info.name : tr('bd.agent', null, 'Agent')}, ${it.team === 'enemy' ? tr('dr.enemyLower', null, 'enemy') : tr('dr.yourTeam', null, 'your team')}` : `${info ? info.name + ', ' : ''}${(info && Array.isArray(info.abilities) && (info.abilities.find((a) => a && a.key === it.slot) || {}).name) || it.slot}`);
        inner.append(title);
        g.append(inner);
        break;
      }
      default: {
        const custom = ctx.renderItem ? ctx.renderItem(it, { P, X: (u) => P(u, 0)[0], Y: (v) => P(0, v)[1], el, flip: k === 2, rot: k * 90 }) : null;
        if (!custom) return null;
        g.append(custom);
      }
    }
    return g;
  }

  /** A finished, non-interactive <svg> of some items (storyboard cards, previews). */
  function renderStatic(items, opts = {}) {
    const svg = svgRoot(opts.className || 'sd-static');
    const clipId = ensureDefs(svg);
    const g = el('g', { class: 'sd-layer' });
    for (const it of sanitizeItems(items, opts)) {
      const node = drawItem(it, { rot: turns(opts) * 90, lookup: opts.lookup, clipId, editable: false, renderItem: opts.renderItem });
      if (node) g.append(node);
    }
    svg.append(g);
    return svg;
  }

  /**
   * An editable drawing layer inside `svg` (viewBox 0 0 1000 1000). See the header for opts.
   * The layer adds one <g class="sd-layer"> at the end of the svg and listens for pointer
   * events on the svg. With tool 'move' or 'none', clicks that miss the layer's items are
   * left alone, so the page can use them (the replay's dots, for example).
   */
  function layer(svg, opts = {}) {
    ensureStyles();
    const clipId = ensureDefs(svg);
    const g = el('g', { class: 'sd-layer' });
    const draft = el('g', { class: 'sd-draft', 'data-sd-noexport': '' });
    svg.append(g, draft);
    const host = svg.parentElement;
    if (host) host.classList.add('sd-host');

    const state = {
      items: sanitizeItems(opts.items || [], opts),
      tool: TOOLS.includes(opts.tool) || opts.tool === 'none' ? opts.tool : 'move',
      color: color(opts.color || COLORS[0].hex),
      width: width(opts.width),
      turns: turns(opts), // quarter turns clockwise (flip = 2)
      editable: opts.editable !== false,
      selected: null,
    };
    const dragMarkers = opts.dragMarkers !== false;
    let gesture = null;
    let textBox = null;

    const copy = () => JSON.parse(JSON.stringify(state.items));
    const find = (id) => state.items.find((x) => x.id === id) || null;
    const emit = (kind, ids) => {
      if (typeof opts.onChange === 'function') opts.onChange(copy(), { kind, ids: ids || [] });
    };

    function paintTool() {
      for (const t of [...TOOLS, 'none']) svg.classList.toggle('sd-tool-' + t, state.editable && state.tool === t);
      svg.classList.toggle('sd-editable', state.editable);
    }

    function render() {
      const mpu = typeof opts.scale === 'function' ? opts.scale() : opts.scale;
      const ctx = { rot: state.turns * 90, lookup: opts.lookup, clipId, editable: state.editable, renderItem: opts.renderItem, mpu, markerScale: typeof opts.markerScale === 'function' ? opts.markerScale() : 1 };
      const nodes = [];
      for (const it of state.items) {
        const n = drawItem(it, Object.assign({}, ctx, { selected: state.selected === it.id }));
        if (n) nodes.push(n);
      }
      g.replaceChildren(...nodes);
      paintTool();
    }

    /** Client (screen) position → map u, v (unflipped), or null. */
    function point(clientX, clientY) {
      const m = svg.getScreenCTM();
      if (!m) return null;
      const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
      const [u, v] = fromView(state.turns, p.x / SIZE, p.y / SIZE);
      return { u: r4(u), v: r4(v) };
    }
    const disp = (u, v) => {
      const [x, y] = toView(state.turns, u, v);
      return [+(x * SIZE).toFixed(1), +(y * SIZE).toFixed(1)];
    };
    /** Screen pixels per viewBox unit (for "did the pointer really move" checks). */
    const scale = () => {
      const m = svg.getScreenCTM();
      return m ? Math.hypot(m.a, m.b) || 1 : 1;
    };
    const clamp01 = (p) => ({ u: Math.min(1, Math.max(0, p.u)), v: Math.min(1, Math.max(0, p.v)) });

    function itemAt(e) {
      const t = e.target && e.target.closest ? e.target.closest('[data-sd-id]') : null;
      return t && g.contains(t) ? find(t.getAttribute('data-sd-id')) : null;
    }
    function itemsUnder(clientX, clientY) {
      const ids = new Set();
      for (const node of document.elementsFromPoint(clientX, clientY)) {
        const t = node.closest ? node.closest('[data-sd-id]') : null;
        if (t && g.contains(t)) ids.add(t.getAttribute('data-sd-id'));
      }
      return [...ids];
    }

    function select(id, again) {
      const prev = state.selected;
      state.selected = id && find(id) ? id : null;
      if (prev !== state.selected) render();
      if (typeof opts.onSelect === 'function') opts.onSelect(state.selected ? JSON.parse(JSON.stringify(find(state.selected))) : null, { again: !!again });
    }

    // ----- text box (an HTML input over the map, never a browser prompt) -----
    function closeText(commit) {
      if (!textBox) return;
      const { input, at, editId, box: tbox } = textBox;
      textBox = null;
      const text = cleanText(input.value);
      input.remove();
      if (!commit) return;
      if (editId) {
        const it = find(editId);
        if (!it) return;
        if (!text) {
          state.items = state.items.filter((x) => x.id !== editId);
          render();
          emit('remove', [editId]);
        } else if (text !== it.text) {
          it.text = text;
          render();
          emit('edit', [editId]);
        }
        return;
      }
      if (!text) return;
      const item = Object.assign({ id: uid(), type: 'text', color: state.color, u: at.u, v: at.v, text }, tbox ? { w: tbox.w, h: tbox.h } : {});
      state.items.push(item);
      render();
      emit('add', [item.id]);
    }
    function openText(at, clientX, clientY, existing, tbox) {
      closeText(true);
      const box = svg.parentElement;
      if (!box) return;
      const rect = box.getBoundingClientRect();
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'sd-textin';
      input.maxLength = 120;
      input.placeholder = tr('dr.typeThenEnter', null, 'Type, then Enter');
      input.setAttribute('aria-label', tr('dr.textOnTheMap', null, 'Text on the map'));
      input.value = existing ? existing.text : '';
      input.style.left = `${Math.round(clientX - rect.left + box.scrollLeft)}px`;
      input.style.top = `${Math.round(clientY - rect.top + box.scrollTop)}px`;
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          closeText(true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          closeText(false);
        }
      });
      input.addEventListener('blur', () => closeText(true));
      box.append(input);
      textBox = { input, at, editId: existing ? existing.id : null, box: tbox || null };
      // focus after the pointer events of this click have finished
      setTimeout(() => input.isConnected && input.focus(), 0);
    }

    // ----- pointer gestures -----
    function onDown(e) {
      if (!state.editable || e.button !== 0 || gesture) return;
      const p = point(e.clientX, e.clientY);
      if (!p) return;
      let tool = state.tool;
      if (tool === 'none') return;
      // Handles of the selected item: turn an ability, resize a text box.
      const handle = e.target && e.target.closest ? e.target.closest('[data-sd-handle]') : null;
      if (handle && state.selected && find(state.selected)) {
        e.preventDefault();
        e.stopPropagation();
        gesture = { kind: handle.getAttribute('data-sd-handle') === 'rotate' ? 'rotate' : 'resize', id: state.selected, changed: false };
        try {
          svg.setPointerCapture(e.pointerId);
        } catch {
          /* fine */
        }
        return;
      }
      // An agent or ability under the pointer is picked up whatever drawing tool is on
      // (nobody starts a line on a marker on purpose); the eraser still erases it.
      if (dragMarkers && tool !== 'move' && tool !== 'eraser') {
        const m = itemAt(e);
        if (m && (m.type === 'agent' || m.type === 'ability')) tool = 'move';
      }
      if (tool === 'move') {
        const it = itemAt(e);
        if (!it) {
          if (state.selected) select(null);
          return; // not ours: the page may use this click
        }
        e.preventDefault();
        e.stopPropagation();
        const node = g.querySelector(`[data-sd-id="${CSS.escape(it.id)}"]`);
        gesture = { kind: 'move', id: it.id, start: p, sx: e.clientX, sy: e.clientY, moved: false, node, wasSelected: state.selected === it.id };
      } else if (tool === 'eraser') {
        e.preventDefault();
        gesture = { kind: 'erase', removed: [] };
        eraseAt(e.clientX, e.clientY);
      } else if (tool === 'text') {
        e.preventDefault();
        const it = itemAt(e);
        if (it && it.type === 'text') {
          openText({ u: it.u, v: it.v }, e.clientX, e.clientY, it);
          return;
        }
        // Drag to size a text box; a plain click makes a box of the usual size.
        const q = clamp01(p);
        const [x, y] = disp(q.u, q.v);
        gesture = { kind: 'textbox', start: q, x0: x, y0: y, sx: e.clientX, sy: e.clientY, last: { x, y }, node: el('rect', { x, y, width: 0, height: 0, rx: 8, fill: state.color, 'fill-opacity': 0.12, stroke: state.color, 'stroke-width': 2, 'stroke-dasharray': '6 5' }) };
        draft.append(gesture.node);
      } else {
        e.preventDefault();
        const q = clamp01(p);
        gesture = { kind: tool, start: q, last: q, pts: [q.u, q.v], node: null };
        const [x, y] = disp(q.u, q.v);
        const w = WIDTHS[state.width];
        if (tool === 'pen') gesture.node = el('path', { d: `M${x} ${y}`, fill: 'none', stroke: state.color, 'stroke-width': w, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
        else if (tool === 'arrow') gesture.node = el('line', { x1: x, y1: y, x2: x, y2: y, stroke: state.color, 'stroke-width': w, 'stroke-linecap': 'round' });
        else if (tool === 'area') gesture.node = el('circle', { cx: x, cy: y, r: 0, fill: state.color, 'fill-opacity': 0.16, stroke: state.color, 'stroke-width': w });
        if (gesture.node) draft.append(gesture.node);
      }
      try {
        svg.setPointerCapture(e.pointerId);
      } catch {
        /* capture is a nicety */
      }
    }

    function eraseAt(x, y) {
      const ids = itemsUnder(x, y);
      if (!ids.length) return;
      state.items = state.items.filter((it) => !ids.includes(it.id));
      if (ids.includes(state.selected)) state.selected = null;
      gesture.removed.push(...ids);
      render();
    }

    function onMove(e) {
      if (!gesture) return;
      if (gesture.kind === 'erase') return eraseAt(e.clientX, e.clientY);
      const p = point(e.clientX, e.clientY);
      if (!p) return;
      if (gesture.kind === 'rotate' || gesture.kind === 'resize') {
        const it = find(gesture.id);
        if (!it) return;
        if (gesture.kind === 'rotate') {
          it.ang = Math.round((((Math.atan2(p.u - it.u, -(p.v - it.v)) * 180) / Math.PI + 360) % 360) * 10) / 10;
        } else {
          const [cx, cy] = disp(it.u, it.v);
          const [px, py] = disp(p.u, p.v);
          it.w = r4(Math.min(0.9, Math.max(0.04, (2 * Math.abs(px - cx)) / SIZE)));
          it.h = r4(Math.min(0.9, Math.max(0.03, (2 * Math.abs(py - cy)) / SIZE)));
        }
        gesture.changed = true;
        render();
        return;
      }
      if (gesture.kind === 'textbox') {
        const [x, y] = disp(p.u, p.v);
        gesture.last = { x, y };
        gesture.node.setAttribute('x', Math.min(x, gesture.x0).toFixed(1));
        gesture.node.setAttribute('y', Math.min(y, gesture.y0).toFixed(1));
        gesture.node.setAttribute('width', Math.abs(x - gesture.x0).toFixed(1));
        gesture.node.setAttribute('height', Math.abs(y - gesture.y0).toFixed(1));
        return;
      }
      if (gesture.kind === 'move') {
        if (!gesture.moved && Math.hypot(e.clientX - gesture.sx, e.clientY - gesture.sy) < 4) return;
        gesture.moved = true;
        const [x0, y0] = disp(gesture.start.u, gesture.start.v);
        const [x1, y1] = disp(p.u, p.v);
        if (gesture.node) gesture.node.setAttribute('transform', `translate(${(x1 - x0).toFixed(1)} ${(y1 - y0).toFixed(1)})`);
        gesture.last = p;
        return;
      }
      const q = clamp01(p);
      const [x, y] = disp(q.u, q.v);
      if (gesture.kind === 'pen') {
        const [lx, ly] = disp(gesture.last.u, gesture.last.v);
        if (Math.hypot(x - lx, y - ly) * scale() < 2) return;
        if (gesture.pts.length >= MAX_PEN_POINTS * 2) return;
        gesture.pts.push(q.u, q.v);
        gesture.node.setAttribute('d', gesture.node.getAttribute('d') + `L${x} ${y}`);
      } else if (gesture.kind === 'arrow') {
        gesture.node.setAttribute('x2', x);
        gesture.node.setAttribute('y2', y);
      } else if (gesture.kind === 'area') {
        const [cx, cy] = disp(gesture.start.u, gesture.start.v);
        gesture.node.setAttribute('r', Math.hypot(x - cx, y - cy).toFixed(1));
      }
      gesture.last = q;
    }

    function onUp(e) {
      if (!gesture) return;
      const gs = gesture;
      gesture = null;
      try {
        svg.releasePointerCapture(e.pointerId);
      } catch {
        /* fine */
      }
      draft.replaceChildren();
      if (gs.kind === 'erase') {
        if (gs.removed.length) emit('remove', gs.removed);
        return;
      }
      if (gs.kind === 'rotate' || gs.kind === 'resize') {
        if (gs.changed) emit('edit', [gs.id]);
        return;
      }
      if (gs.kind === 'textbox') {
        const { x0, y0, last } = gs;
        const bw = Math.abs(last.x - x0) / SIZE;
        const bh = Math.abs(last.y - y0) / SIZE;
        const big = bw > 0.04 && bh > 0.03;
        const c = big ? point(gs.sx + (e.clientX - gs.sx) / 2, gs.sy + (e.clientY - gs.sy) / 2) : gs.start;
        openText(clamp01(c || gs.start), e.clientX, e.clientY, null, big ? { w: r4(Math.min(0.9, bw)), h: r4(Math.min(0.9, bh)) } : { w: 0.2, h: 0.07 });
        return;
      }
      if (gs.kind === 'move') {
        const it = find(gs.id);
        if (!it) return;
        if (!gs.moved) {
          select(it.id, gs.wasSelected);
          return;
        }
        const du = gs.last.u - gs.start.u;
        const dv = gs.last.v - gs.start.v;
        const moved = translateItem(it, du, dv);
        state.items = state.items.map((x) => (x.id === it.id ? moved : x));
        state.selected = it.id;
        render();
        emit('move', [it.id]);
        if (typeof opts.onSelect === 'function') opts.onSelect(JSON.parse(JSON.stringify(moved)), { again: false, moved: true });
        return;
      }
      const a = gs.start;
      const b = gs.last;
      let item = null;
      if (gs.kind === 'pen') {
        const pts = simplify(gs.pts);
        if (pts.length >= 4) item = { id: uid(), type: 'pen', color: state.color, width: state.width, pts };
        else if (pts.length === 2) item = { id: uid(), type: 'pen', color: state.color, width: state.width, pts: [pts[0], pts[1], r4(pts[0] + 0.001), pts[1]] }; // a dot
      } else if (gs.kind === 'arrow') {
        if (Math.hypot(b.u - a.u, b.v - a.v) > 0.012) item = { id: uid(), type: 'arrow', color: state.color, width: state.width, a: [a.u, a.v], b: [b.u, b.v] };
      } else if (gs.kind === 'area') {
        const r = Math.hypot(b.u - a.u, b.v - a.v);
        item = { id: uid(), type: 'area', color: state.color, width: state.width, u: a.u, v: a.v, r: r4(Math.max(0.03, Math.min(0.6, r))) };
      }
      if (!item) return;
      if (state.items.length >= MAX_ITEMS) return;
      state.items.push(item);
      render();
      emit('add', [item.id]);
    }

    function onDbl(e) {
      if (!state.editable || state.tool !== 'move') return;
      const it = itemAt(e);
      if (it && it.type === 'text') {
        e.preventDefault();
        openText({ u: it.u, v: it.v }, e.clientX, e.clientY, it);
      }
    }
    function onCancel(e) {
      if (!gesture) return;
      if (gesture.kind === 'move' && gesture.node) gesture.node.removeAttribute('transform');
      gesture = { kind: gesture.kind === 'erase' ? 'erase' : 'cancel', removed: gesture.removed || [] };
      onUp(e);
    }

    svg.addEventListener('pointerdown', onDown);
    svg.addEventListener('pointermove', onMove);
    svg.addEventListener('pointerup', onUp);
    svg.addEventListener('pointercancel', onCancel);
    svg.addEventListener('lostpointercapture', (e) => gesture && gesture.kind !== 'move' && onUp(e));
    svg.addEventListener('dblclick', onDbl);

    render();

    const api = {
      svg,
      g,
      /** A copy of the items. */
      items: copy,
      /** Replace all items (cleaned). No onChange unless opts.emit. */
      setItems(items, o) {
        closeText(false);
        state.items = sanitizeItems(items, opts);
        if (state.selected && !find(state.selected)) state.selected = null;
        render();
        if (o && o.emit) emit('set', []);
      },
      /** Add one item (cleaned); returns its id or null. Calls onChange. */
      add(item, o) {
        const c = sanitizeItem(item, opts);
        if (!c || state.items.length >= MAX_ITEMS) return null;
        if (find(c.id)) c.id = uid();
        state.items.push(c);
        if (o && o.select) state.selected = c.id;
        render();
        emit('add', [c.id]);
        if (o && o.select && typeof opts.onSelect === 'function') opts.onSelect(JSON.parse(JSON.stringify(c)), { again: false });
        return c.id;
      },
      /** Change one item in place (fields merged, then cleaned). Calls onChange. */
      update(id, fields) {
        const it = find(id);
        if (!it) return false;
        const c = sanitizeItem(Object.assign({}, it, fields, { id }), opts);
        if (!c) return false;
        state.items = state.items.map((x) => (x.id === id ? c : x));
        render();
        emit('edit', [id]);
        return true;
      },
      remove(id) {
        if (!find(id)) return false;
        state.items = state.items.filter((x) => x.id !== id);
        if (state.selected === id) {
          state.selected = null;
          if (typeof opts.onSelect === 'function') opts.onSelect(null, { again: false });
        }
        render();
        emit('remove', [id]);
        return true;
      },
      /** Change tool, colour, width, flip or editable. */
      set(o) {
        if (!o) return;
        if (o.tool !== undefined && (TOOLS.includes(o.tool) || o.tool === 'none')) {
          if (o.tool !== state.tool) closeText(true);
          state.tool = o.tool;
        }
        if (o.color !== undefined) state.color = color(o.color);
        if (o.width !== undefined) state.width = width(o.width);
        if (o.editable !== undefined) {
          state.editable = !!o.editable;
          if (!state.editable) closeText(true);
        }
        const before = state.turns;
        if (o.rot !== undefined) state.turns = turns({ rot: o.rot });
        else if (o.flip !== undefined) state.turns = o.flip ? 2 : 0;
        if (before !== state.turns) closeText(true);
        if (before !== state.turns || o.editable !== undefined) render();
        else paintTool();
      },
      get: () => ({ tool: state.tool, color: state.color, width: state.width, flip: state.turns === 2, rot: state.turns * 90, editable: state.editable }),
      select: (id) => select(id, false),
      selected: () => (state.selected ? JSON.parse(JSON.stringify(find(state.selected))) : null),
      /** Map u, v under a screen point (unflipped), or null. */
      point,
      /** Screen-independent display position (viewBox units) of a map point, honouring flip. */
      toView: (u, v) => disp(u, v),
      /** The SVG node of an item. */
      node: (id) => g.querySelector(`[data-sd-id="${CSS.escape(id)}"]`),
      /** Redraw (after the lookup has new pictures, for example). */
      render,
      /**
       * One short transition from `prev` to the current items: markers and other items with the
       * same id glide from their old place; new items fade in. Resolves when done.
       * way(item, from, to) may return the map points to go along ([{ u, v }, ...]) instead of straight.
       */
      animateFrom(prev, ms = 450, way = null) {
        const before = new Map();
        for (const it of Array.isArray(prev) ? prev : []) {
          const a = anchorOf(it);
          if (it && it.id && a) before.set(it.id, a);
        }
        const anims = [];
        for (const it of state.items) {
          const node = api.node(it.id);
          if (!node || typeof node.animate !== 'function') continue;
          const a = before.get(it.id);
          const b = anchorOf(it);
          if (a && b) {
            const [x0, y0] = disp(a.u, a.v);
            const [x1, y1] = disp(b.u, b.v);
            if (Math.abs(x1 - x0) + Math.abs(y1 - y0) < 0.5) continue;
            const pts = (way && way(it, a, b)) || null;
            const stops = pts && pts.length > 2 ? pts.map((p) => disp(p.u, p.v)) : [[x0, y0], [x1, y1]];
            const at = [0];
            for (let i = 1; i < stops.length; i++) at.push(at[i - 1] + Math.hypot(stops[i][0] - stops[i - 1][0], stops[i][1] - stops[i - 1][1]));
            const len = at[at.length - 1] || 1;
            anims.push(node.animate(stops.map(([x, y], i) => ({ transform: `translate(${x - x1}px, ${y - y1}px)`, offset: at[i] / len })), { duration: ms, easing: 'cubic-bezier(.35,.4,.3,1)' }));
          } else if (!before.has(it.id)) {
            anims.push(node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: 'ease-out' }));
          }
        }
        return Promise.all(anims.map((x) => x.finished.catch(() => null)));
      },
      /** Stop listening and take the layer out of the svg. */
      destroy() {
        closeText(false);
        svg.removeEventListener('pointerdown', onDown);
        svg.removeEventListener('pointermove', onMove);
        svg.removeEventListener('pointerup', onUp);
        svg.removeEventListener('pointercancel', onCancel);
        svg.removeEventListener('dblclick', onDbl);
        g.remove();
        draft.remove();
      },
    };
    return api;
  }

  // ----- the tool row (shared look for the board and the replay notes) -----
  const ICON_PATHS = {
    move: 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3',
    pen: 'M4 20l1-5L16 4l4 4L9 19zM13.5 6.5l4 4',
    arrow: 'M5 19L19 5M10 5h9v9',
    area: 'M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16',
    text: 'M5 6V4h14v2M12 4v16M9 20h6',
    eraser: 'M8 20h12M4.5 15.5l9-9a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L12 18H7z M9 11l5 5',
    undo: 'M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3',
    redo: 'M15 14l5-5-5-5M20 9H9a5 5 0 0 0 0 10h3',
  };
  /** A 24px line icon as an <svg> (currentColor). Names: move pen arrow area text eraser undo redo. */
  function icon(name) {
    return el('svg', { viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'sd-icon' }, el('path', { d: ICON_PATHS[name] || '' }));
  }

  /**
   * The tool row for a layer: tools, five colours, two widths. Returns an element with
   * .sync() (call it after you change the layer's tool yourself). opts:
   *   tools: which tools (default all six), colors: true, widths: true,
   *   vertical: true (a column, as on the board) or false (a row),
   *   onChange(state): after the user picks something.
   */
  function toolbar(lay, opts = {}) {
    ensureStyles();
    const tools = (opts.tools || TOOLS).filter((t) => TOOLS.includes(t));
    const wrap = document.createElement('div');
    wrap.className = 'sd-bar' + (opts.vertical === false ? ' sd-bar-row' : '');
    wrap.setAttribute('role', 'toolbar');
    wrap.setAttribute('aria-label', tr('dr.drawingTools', null, 'Drawing tools'));
    const buttons = [];
    const mk = (cls, label, onClick, kid) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = cls;
      b.title = label;
      b.setAttribute('aria-label', label);
      b.addEventListener('click', () => {
        onClick();
        sync();
        if (typeof opts.onChange === 'function') opts.onChange(lay.get());
      });
      if (kid) b.append(kid);
      buttons.push(b);
      return b;
    };
    const group = (label, kids) => {
      const d = document.createElement('div');
      d.className = 'sd-group';
      d.setAttribute('role', 'group');
      d.setAttribute('aria-label', label);
      d.append(...kids);
      return d;
    };
    const toolBtns = tools.map((t) => {
      const b = mk('sd-btn sd-tool', TOOL_NAMES[t], () => lay.set({ tool: t }), icon(t));
      b.dataset.tool = t;
      return b;
    });
    wrap.append(group(tr('dr.tool', null, 'Tool'), toolBtns));
    let colorBtns = [];
    if (opts.colors !== false) {
      colorBtns = COLORS.map((c) => {
        const sw = document.createElement('span');
        sw.className = 'sd-swatch';
        sw.style.setProperty('--sd-c', c.hex);
        const b = mk('sd-btn sd-color', c.name, () => lay.set({ color: c.hex, tool: ['move', 'eraser', 'none'].includes(lay.get().tool) ? 'pen' : lay.get().tool }), sw);
        b.dataset.color = c.hex;
        return b;
      });
      wrap.append(group(tr('xh.colour', null, 'Colour'), colorBtns));
    }
    let widthBtns = [];
    if (opts.widths !== false) {
      widthBtns = ['thin', 'thick'].map((w) => {
        const line = document.createElement('span');
        line.className = 'sd-width sd-width-' + w;
        const b = mk('sd-btn sd-wbtn', w === 'thin' ? tr('dr.thinLines', null, 'Thin lines') : tr('dr.thickLines', null, 'Thick lines'), () => lay.set({ width: w }), line);
        b.dataset.width = w;
        return b;
      });
      wrap.append(group(tr('dr.lineWidth', null, 'Line width'), widthBtns));
    }
    function sync() {
      const s = lay.get();
      for (const b of toolBtns) b.setAttribute('aria-pressed', String(b.dataset.tool === s.tool));
      for (const b of colorBtns) b.setAttribute('aria-pressed', String(b.dataset.color === s.color));
      for (const b of widthBtns) b.setAttribute('aria-pressed', String(b.dataset.width === s.width));
      for (const b of buttons) b.disabled = !s.editable;
    }
    sync();
    wrap.sync = sync;
    return wrap;
  }

  // ----- PNG export -----
  const dataUrlCache = new Map();
  /** A picture as a data: URL (needed inside an exported SVG), or null if it can't be read. */
  function inlineImage(href) {
    if (href.startsWith('data:')) return Promise.resolve(href);
    if (!MEDIA_RE.test(href)) return Promise.resolve(null);
    if (!dataUrlCache.has(href)) {
      dataUrlCache.set(
        href,
        new Promise((resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.decoding = 'async';
          const done = (v) => {
            clearTimeout(timer);
            resolve(v);
          };
          const timer = setTimeout(() => done(null), 8000);
          img.onload = () => {
            try {
              const c = document.createElement('canvas');
              c.width = Math.min(1024, img.naturalWidth || 256);
              c.height = Math.min(1024, img.naturalHeight || 256);
              c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
              done(c.toDataURL('image/png'));
            } catch {
              done(null); // the server didn't allow reading it: export without it
            }
          };
          img.onerror = () => done(null);
          img.src = href;
        }).then((v) => {
          if (!v) dataUrlCache.delete(href);
          return v;
        })
      );
    }
    return dataUrlCache.get(href);
  }

  /**
   * The svg as a PNG Blob, size × size pixels. Pictures that can't be read are left out (their
   * initials or the grid under them show). opts: { size: 1200, background: '#16141a' }.
   * Resolves { blob, missing } (missing = pictures left out).
   */
  async function toPng(svg, opts = {}) {
    const size = Math.max(200, Math.min(4096, opts.size || 1200));
    const clone = svg.cloneNode(true);
    clone.setAttribute('xmlns', NS);
    clone.setAttribute('width', String(size));
    clone.setAttribute('height', String(size));
    clone.removeAttribute('class');
    for (const n of clone.querySelectorAll('[data-sd-noexport], .sd-hit')) n.remove();
    for (const n of clone.querySelectorAll('[data-noexport]')) n.remove();
    let missing = 0;
    await Promise.all(
      [...clone.querySelectorAll('image')].map(async (img) => {
        const href = img.getAttribute('href') || img.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '';
        const data = href ? await inlineImage(href) : null;
        if (data) img.setAttribute('href', data);
        else {
          missing += 1;
          img.remove();
        }
      })
    );
    const text = new XMLSerializer().serializeToString(clone);
    const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);
    const pic = await new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error(tr('bd.thePictureCouldNot', null, 'The picture could not be made.')));
      im.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = opts.background || '#16141a';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(pic, 0, 0, size, size);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error(tr('bd.thePictureCouldNot', null, 'The picture could not be made.'));
    return { blob, missing };
  }

  // ----- the map under the drawing: its floor, the part of the view it fills, zoom, place names -----
  let pathsLoad = null;
  /** src/riot/paths.js (window.ScoutPaths), loaded the first time it is needed. */
  function loadPaths() {
    if (root.ScoutPaths) return Promise.resolve(root.ScoutPaths);
    if (!pathsLoad) {
      pathsLoad = new Promise((resolve) => {
        const s = document.createElement('script');
        s.src = '../riot/paths.js';
        s.addEventListener('load', () => resolve(root.ScoutPaths || null), { once: true });
        s.addEventListener('error', () => ((pathsLoad = null), resolve(null)), { once: true });
        document.body.append(s);
      });
    }
    return pathsLoad;
  }
  const floors = new Map(); // picture address -> its floor
  const floorLoads = new Map();
  /** The floor of a catalogue map, read from its minimap picture; null when there is none to read. */
  function floor(map) {
    const href = map && typeof map.image === 'string' && MEDIA_RE.test(map.image) ? map.image : null;
    if (!href) return Promise.resolve(null);
    if (floors.has(href)) return Promise.resolve(floors.get(href));
    if (!floorLoads.has(href)) {
      const read = new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.decoding = 'async';
        img.onload = () => {
          try {
            const c = document.createElement('canvas');
            c.width = c.height = Math.min(1024, img.naturalWidth || 1024);
            const ctx = c.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(img, 0, 0, c.width, c.height);
            resolve({ data: ctx.getImageData(0, 0, c.width, c.height).data, size: c.width });
          } catch {
            resolve(null); // the picture may not be read: straight lines, whole picture
          }
        };
        img.onerror = () => resolve(null);
        img.src = href;
      });
      floorLoads.set(
        href,
        Promise.all([loadPaths(), read]).then(([paths, px]) => {
          const g = paths && px ? paths.makeGrid(px.data, px.size, px.size) : null;
          if (g) floors.set(href, g);
          floorLoads.delete(href);
          return g;
        })
      );
    }
    return floorLoads.get(href);
  }
  /** The floor if it has been read already, else null (never waits). */
  const floorNow = (map) => (map && floors.get(map.image)) || null;

  const MAX_ZOOM = 5;
  /**
   * Zoom and move about in an svg by changing its viewBox. Wheel zooms on the pointer; dragging
   * the empty map (or the middle button anywhere) moves it. opts: { onChange(view), canPan() }.
   * Put it on after the svg's own pointer listeners: a press they used is left alone.
   */
  function camera(svg, opts = {}) {
    let base = { x: 0, y: 0, w: SIZE };
    let z = 1;
    let x = 0;
    let y = 0;
    let drag = null;
    const view = () => ({ x, y, w: base.w / z, z });
    function apply(quiet) {
      const w = base.w / z;
      x = Math.min(base.x + base.w - w, Math.max(base.x, x));
      y = Math.min(base.y + base.w - w, Math.max(base.y, y));
      svg.setAttribute('viewBox', `${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${w.toFixed(2)}`);
      svg.classList.toggle('sd-zoomed', z > 1.001);
      if (!quiet && typeof opts.onChange === 'function') opts.onChange(view());
    }
    /** Zoom by a factor, keeping one place (fx, fy: 0..1 of the view) where it is. */
    function zoomBy(f, fx = 0.5, fy = 0.5) {
      const w0 = base.w / z;
      const next = Math.min(MAX_ZOOM, Math.max(1, z * f));
      if (Math.abs(next - z) < 0.001) return;
      z = next < 1.02 ? 1 : next;
      const w1 = base.w / z;
      x += (w0 - w1) * fx;
      y += (w0 - w1) * fy;
      apply();
    }
    const wheel = (e) => {
      if (e.ctrlKey && e.deltaY === 0) return;
      e.preventDefault();
      const r = svg.getBoundingClientRect();
      zoomBy(Math.exp(-Math.max(-240, Math.min(240, e.deltaMode ? e.deltaY * 32 : e.deltaY)) * 0.0022), (e.clientX - r.left) / Math.max(1, r.width), (e.clientY - r.top) / Math.max(1, r.height));
    };
    const down = (e) => {
      if (drag || z <= 1.001) return;
      if (e.button !== 1 && (e.button !== 0 || e.defaultPrevented || (typeof opts.canPan === 'function' && !opts.canPan(e)))) return;
      e.preventDefault();
      drag = { px: e.clientX, py: e.clientY, x, y, id: e.pointerId };
      svg.classList.add('sd-panning');
      try {
        svg.setPointerCapture(e.pointerId);
      } catch {
        /* fine */
      }
    };
    const move = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const k = base.w / z / Math.max(1, svg.getBoundingClientRect().width);
      x = drag.x - (e.clientX - drag.px) * k;
      y = drag.y - (e.clientY - drag.py) * k;
      apply();
    };
    const up = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      svg.classList.remove('sd-panning');
    };
    svg.addEventListener('wheel', wheel, { passive: false });
    svg.addEventListener('pointerdown', down);
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerup', up);
    svg.addEventListener('pointercancel', up);
    return {
      view,
      zoomBy,
      /** The square to show when not zoomed in. */
      setBase(b, keep) {
        base = { x: b.x, y: b.y, w: b.w };
        if (!keep) z = 1;
        x = keep ? x : base.x;
        y = keep ? y : base.y;
        apply();
      },
      reset() {
        z = 1;
        apply();
      },
      /** How big markers should be drawn, so zooming in spreads them out instead of blowing them up. */
      markerScale: () => Math.pow(z, -0.6),
      destroy() {
        svg.removeEventListener('wheel', wheel);
        svg.removeEventListener('pointerdown', down);
        svg.removeEventListener('pointermove', move);
        svg.removeEventListener('pointerup', up);
        svg.removeEventListener('pointercancel', up);
      },
    };
  }

  /** The + and − in a corner of the map, and the way back to the whole map once zoomed in. */
  function zoomButtons(cam) {
    ensureStyles();
    const mk = (cls, label, text, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sd-zoom-btn ' + cls;
      b.title = label;
      b.setAttribute('aria-label', label);
      b.textContent = text;
      b.addEventListener('click', fn);
      return b;
    };
    const wrap = document.createElement('div');
    wrap.className = 'sd-zoom';
    const all = mk('sd-zoom-all', tr('dr.wholeMap', null, 'Show the whole map'), '', () => cam.reset());
    const out = mk('', tr('dr.zoomOut', null, 'Zoom out'), '−', () => cam.zoomBy(1 / 1.5));
    const into = mk('', tr('dr.zoomIn', null, 'Zoom in (or use the mouse wheel)'), '+', () => cam.zoomBy(1.5));
    wrap.append(all, out, into);
    wrap.sync = () => {
      const { z } = cam.view();
      all.hidden = z <= 1.001;
      all.textContent = `${z.toFixed(1)}×`;
      out.disabled = z <= 1.001;
      into.disabled = z >= MAX_ZOOM - 0.001;
    };
    wrap.sync();
    return wrap;
  }

  const LABEL_FONT = '"Sofia Sans", "Segoe UI", system-ui, sans-serif';
  let measure = null;
  const textWidth = (text) => {
    if (!measure) {
      measure = document.createElement('canvas').getContext('2d');
      measure.font = `600 100px ${LABEL_FONT}`;
    }
    return measure.measureText(text).width / 100;
  };
  /**
   * The map's place names in `g`, always the same size on screen (about 12 px), clear of each other
   * and inside the view. opts: { turns, view: { x, y, w }, px: the svg's width on screen }.
   */
  function callouts(g, map, opts) {
    const view = opts.view;
    const size = (Math.min(13, Math.max(10, opts.px / 52)) * view.w) / Math.max(1, opts.px);
    const box = map && floorNow(map) ? floorNow(map).box : null;
    const list = [];
    for (const c of (map && map.callouts) || []) {
      // a few callouts sit well outside the map in the public data
      if (box && (c.u < box.u0 - 0.03 || c.u > box.u1 + 0.03 || c.v < box.v0 - 0.03 || c.v > box.v1 + 0.03)) continue;
      const [x, y] = toView(opts.turns || 0, c.u, c.v);
      const at = { x: x * SIZE, y: y * SIZE };
      if (at.x < view.x || at.x > view.x + view.w || at.y < view.y || at.y > view.y + view.w) continue;
      list.push({ text: c.name, x: at.x, y: at.y, w: textWidth(c.name) * size, h: size * 1.15, first: /\bsite$/i.test(c.name) });
    }
    const spots = spreadLabels(list, view, size * 0.12);
    g.replaceChildren(
      ...list.map((l, i) => {
        const t = el('text', { x: spots[i].x.toFixed(1), y: spots[i].y.toFixed(1), fill: '#ffffff', 'fill-opacity': l.first ? 0.95 : 0.7, stroke: '#0b0a0d', 'stroke-width': (size * 0.26).toFixed(2), 'stroke-opacity': 0.65, 'stroke-linejoin': 'round', 'paint-order': 'stroke', 'font-size': size.toFixed(2), 'font-weight': l.first ? 700 : 600, 'font-family': LABEL_FONT, 'text-anchor': 'middle', 'dominant-baseline': 'central' });
        t.textContent = l.text;
        return t;
      })
    );
  }

  /** Save a Blob as a file (the usual Save dialog). */
  function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = String(filename || 'scoutboard.png').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim() || 'scoutboard.png';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  root.ScoutDraw = Object.assign({}, pure, { el, svgRoot, layer, toolbar, renderStatic, drawItem, toPng, download, icon, ensureStyles, floor, floorNow, camera, zoomButtons, callouts });
})(typeof window !== 'undefined' ? window : globalThis);
