(function () {
  'use strict';
  // The "Crosshair" page: pick a starting point, change a few simple things, see it
  // at real size over real scenes, and copy the VALORANT profile code.
  // app.js routes the 'crosshair' view here (window.ScoutCrosshair.view).
  //
  // The code format ("0;P;c;5;h;0;0l;4;...") is community-documented, not published
  // by Riot. Key names and defaults match two independent open-source implementations
  // (genesy/crosshair-codes and ruwiss/valorant-tracker), checked Dec 2026. The parser
  // and serializer are the tested ones from the earlier Crosshair studio.
  //
  // Nothing runs on a loop: the preview is redrawn only when something changes.

  // =====================================================================
  // pure logic (also loaded by test/crosshair.test.js under node)
  // =====================================================================

  /** Preset colours, in the game's index order (key "c"). Index 8 = custom (key "u"). */
  const COLORS = [
    { name: 'White', hex: 'FFFFFF' },
    { name: 'Green', hex: '00FF00' },
    { name: 'Yellow green', hex: '7FFF00' },
    { name: 'Green yellow', hex: 'DFFF00' },
    { name: 'Yellow', hex: 'FFFF00' },
    { name: 'Cyan', hex: '00FFFF' },
    { name: 'Pink', hex: 'FF00FF' },
    { name: 'Red', hex: 'FF0000' },
  ];
  const CUSTOM = 8;

  /**
   * The colour swatches on the page: the game's eight (written as "c;0".."c;7"), then
   * pastels and deeper shades, which the game only knows as a custom colour ("c;8;u;RRGGBBAA").
   */
  const EXTRA_COLORS = [
    // pastels
    { name: 'Pastel pink', hex: 'FFB3D1', group: 'pastel' },
    { name: 'Peach', hex: 'FFC9A3', group: 'pastel' },
    { name: 'Butter', hex: 'FFF2A6', group: 'pastel' },
    { name: 'Mint', hex: 'B4F7CB', group: 'pastel' },
    { name: 'Aqua', hex: 'A6F2EF', group: 'pastel' },
    { name: 'Baby blue', hex: 'A8D4FF', group: 'pastel' },
    { name: 'Lavender', hex: 'CDB9FF', group: 'pastel' },
    { name: 'Lilac', hex: 'F1B6F5', group: 'pastel' },
    // deeper shades
    { name: 'Orange', hex: 'FF7A00', group: 'deep' },
    { name: 'Crimson', hex: 'B3122E', group: 'deep' },
    { name: 'Purple', hex: '8E24AA', group: 'deep' },
    { name: 'Violet', hex: '5B3DE8', group: 'deep' },
    { name: 'Royal blue', hex: '1F5FFF', group: 'deep' },
    { name: 'Teal', hex: '00897B', group: 'deep' },
    { name: 'Forest green', hex: '1B8A3A', group: 'deep' },
    { name: 'Black', hex: '000000', group: 'deep' },
  ];
  const SWATCHES = [
    ...COLORS.map((c, i) => ({ name: c.name, hex: c.hex, group: 'game', index: i })),
    ...EXTRA_COLORS.map((c) => ({ ...c, index: CUSTOM })),
  ];

  const LINE_DEFAULTS = {
    inner: { show: true, opacity: 0.8, length: 6, vertical: 6, splitVertical: false, thickness: 2, offset: 3 },
    outer: { show: true, opacity: 0.35, length: 2, vertical: 2, splitVertical: false, thickness: 2, offset: 10 },
  };
  const PRIMARY_DEFAULTS = { color: 0, custom: 'FFFFFFFF', outlines: true, outlineThickness: 1, outlineOpacity: 0.5, dot: false, dotThickness: 2, dotOpacity: 1 };

  /** Slider ranges (approximate in-game ranges; imported values outside them are kept). */
  const RANGES = {
    outlineThickness: [1, 6, 1],
    outlineOpacity: [0, 1, 0.01],
    dotThickness: [1, 6, 1],
    dotOpacity: [0, 1, 0.01],
    opacity: [0, 1, 0.01],
    length: [0, 20, 1],
    vertical: [0, 20, 1],
    thickness: [0, 10, 1],
    offset: [0, 40, 1],
  };
  /** The simple controls and their ranges. */
  const SIMPLE = {
    size: [1, 20, 1], // line length (or dot size for a dot)
    dotSize: [1, 6, 1],
    thickness: [1, 6, 1],
    gap: [0, 20, 1],
    outlineThickness: [1, 6, 1],
    outlineOpacity: [0, 1, 0.05],
  };

  function defaults() {
    return {
      version: '0',
      ...PRIMARY_DEFAULTS,
      inner: { ...LINE_DEFAULTS.inner, extra: [] },
      outer: { ...LINE_DEFAULTS.outer, extra: [] },
      extra: [], // unknown primary keys, kept as [key, value] in their order
      head: [], // general keys before the P section, kept as they are
      tail: [], // other sections (ADS "A", sniper "S", ...), kept as raw tokens
    };
  }

  function clone(xh) {
    return {
      ...xh,
      inner: { ...xh.inner, extra: xh.inner.extra.map((p) => p.slice()) },
      outer: { ...xh.outer, extra: xh.outer.extra.map((p) => p.slice()) },
      extra: xh.extra.map((p) => p.slice()),
      head: xh.head.map((p) => p.slice()),
      tail: xh.tail.slice(),
    };
  }

  /** Shortest decimal, at most 3 places: 0.5 -> "0.5", 1 -> "1", 0.333333 -> "0.333". */
  function fmt(n) {
    return String(Math.round(n * 1000) / 1000);
  }

  function normalHex(s) {
    if (typeof s !== 'string') return null;
    const m = s.trim().replace(/^#/, '').toUpperCase();
    if (/^[0-9A-F]{6}$/.test(m)) return m + 'FF';
    if (/^[0-9A-F]{8}$/.test(m)) return m;
    if (/^[0-9A-F]{3}$/.test(m)) return m.split('').map((c) => c + c).join('') + 'FF';
    return null;
  }

  const fail = (error) => ({ ok: false, error });

  /**
   * Parse a VALORANT crosshair profile code.
   * Returns { ok: true, crosshair, warnings: string[], unknown: string[] } or { ok: false, error }.
   * Unknown keys and other sections are kept so the copied code gives them back unchanged.
   */
  function parseCode(input) {
    if (typeof input !== 'string') return fail('Paste a crosshair code first.');
    const s = input.trim().replace(/^["'`]+|["'`]+$/g, '').replace(/\s+/g, '');
    if (!s) return fail('Paste a crosshair code first.');
    if (s.length > 2000) return fail('That is too long to be a crosshair code.');
    const tokens = s.split(';');
    while (tokens.length > 1 && tokens[tokens.length - 1] === '') tokens.pop();
    if (!/^\d+$/.test(tokens[0])) return fail("That doesn't look like a VALORANT crosshair code. Codes start with 0;P;…");
    const xh = defaults();
    const warnings = [];
    const unknown = [];
    xh.version = tokens[0];
    if (xh.version !== '0') warnings.push(`This code says it is format ${xh.version}; Scoutboard knows format 0, so some parts may look different.`);
    let section = null; // null = general keys before any section
    let i = 1;
    while (i < tokens.length) {
      const tok = tokens[i];
      if (/^[A-Z]$/.test(tok)) {
        section = tok;
        if (tok !== 'P') xh.tail.push(tok);
        i++;
        continue;
      }
      if (!/^[a-z0-9]{1,4}$/i.test(tok)) return fail(`The code has an unexpected part: "${tok.slice(0, 20)}".`);
      const val = tokens[i + 1];
      if (val === undefined || val === '') {
        warnings.push(`"${tok}" has no value and was skipped.`);
        i += 2;
        continue;
      }
      i += 2;
      if (section === null) xh.head.push([tok, val]);
      else if (section !== 'P') xh.tail.push(tok, val);
      else applyPrimary(xh, tok, val, warnings, unknown);
    }
    return { ok: true, crosshair: xh, warnings, unknown };
  }

  function readBool(val) {
    if (val === '1') return true;
    if (val === '0') return false;
    return null;
  }

  function readNum(val, max) {
    if (!/^-?\d*\.?\d+$/.test(val)) return null;
    const n = Number(val);
    if (!Number.isFinite(n)) return null;
    return Math.min(max, Math.max(0, n));
  }

  function applyPrimary(xh, key, val, warnings, unknown) {
    const bad = () => warnings.push(`"${key}" has an odd value (${val.slice(0, 12)}) and was skipped.`);
    if (key.length === 2 && (key[0] === '0' || key[0] === '1')) {
      const line = key[0] === '0' ? xh.inner : xh.outer;
      const k = key[1];
      const num = (max) => {
        const n = readNum(val, max);
        if (n === null) bad();
        return n;
      };
      const bool = () => {
        const b = readBool(val);
        if (b === null) bad();
        return b;
      };
      let v;
      switch (k) {
        case 'b': if ((v = bool()) !== null) line.show = v; return;
        case 'g': if ((v = bool()) !== null) line.splitVertical = v; return;
        case 'a': if ((v = num(1)) !== null) line.opacity = v; return;
        case 'l': if ((v = num(100)) !== null) line.length = v; return;
        case 'v': if ((v = num(100)) !== null) line.vertical = v; return;
        case 't': if ((v = num(100)) !== null) line.thickness = v; return;
        case 'o': if ((v = num(100)) !== null) line.offset = v; return;
        default:
          line.extra.push([k, val]);
          unknown.push(key);
          return;
      }
    }
    let v;
    switch (key) {
      case 'c': {
        if (/^\d$/.test(val) && Number(val) <= CUSTOM) xh.color = Number(val);
        else bad();
        return;
      }
      case 'u': {
        const hex = normalHex(val);
        if (hex) xh.custom = hex;
        else bad();
        return;
      }
      case 'h': if ((v = readBool(val)) !== null) xh.outlines = v; else bad(); return;
      case 'd': if ((v = readBool(val)) !== null) xh.dot = v; else bad(); return;
      case 't': if ((v = readNum(val, 100)) !== null) xh.outlineThickness = v; else bad(); return;
      case 'o': if ((v = readNum(val, 1)) !== null) xh.outlineOpacity = v; else bad(); return;
      case 'z': if ((v = readNum(val, 100)) !== null) xh.dotThickness = v; else bad(); return;
      case 'a': if ((v = readNum(val, 1)) !== null) xh.dotOpacity = v; else bad(); return;
      default:
        xh.extra.push([key, val]);
        unknown.push(key);
    }
  }

  /** Build the profile code. Like the game, only values that differ from the defaults are written. */
  function toCode(xh) {
    const out = [];
    const push = (k, v) => out.push(k, typeof v === 'number' ? fmt(v) : String(v));
    if (xh.color !== 0) {
      push('c', xh.color);
      if (xh.color === CUSTOM) push('u', normalHex(xh.custom) || 'FFFFFFFF');
    }
    if (!xh.outlines) push('h', 0);
    else {
      if (xh.outlineThickness !== PRIMARY_DEFAULTS.outlineThickness) push('t', xh.outlineThickness);
      if (xh.outlineOpacity !== PRIMARY_DEFAULTS.outlineOpacity) push('o', xh.outlineOpacity);
    }
    if (xh.dot) {
      push('d', 1);
      if (xh.dotThickness !== PRIMARY_DEFAULTS.dotThickness) push('z', xh.dotThickness);
      if (xh.dotOpacity !== PRIMARY_DEFAULTS.dotOpacity) push('a', xh.dotOpacity);
    }
    for (const [k, v] of xh.extra) out.push(k, v);
    const lines = (p, L, D) => {
      if (!L.show) push(p + 'b', 0);
      else {
        if (L.thickness !== D.thickness) push(p + 't', L.thickness);
        if (L.length !== D.length) push(p + 'l', L.length);
        if (L.splitVertical) {
          push(p + 'v', L.vertical);
          push(p + 'g', 1);
        }
        if (L.offset !== D.offset) push(p + 'o', L.offset);
        if (L.opacity !== D.opacity) push(p + 'a', L.opacity);
      }
      for (const [k, v] of L.extra) out.push(p + k, v);
    };
    lines('0', xh.inner, LINE_DEFAULTS.inner);
    lines('1', xh.outer, LINE_DEFAULTS.outer);
    const tokens = [xh.version || '0'];
    for (const [k, v] of xh.head) tokens.push(k, v);
    if (out.length) tokens.push('P', ...out);
    tokens.push(...xh.tail);
    return tokens.join(';');
  }

  /** The colour to draw with: { hex: 'RRGGBB', alpha: 0..1 }. */
  function drawColor(xh) {
    if (xh.color === CUSTOM) {
      const hex = normalHex(xh.custom) || 'FFFFFFFF';
      return { hex: hex.slice(0, 6), alpha: parseInt(hex.slice(6), 16) / 255 };
    }
    const c = COLORS[xh.color] || COLORS[0];
    return { hex: c.hex, alpha: 1 };
  }

  /**
   * Rectangles to draw, centred on (0, 0), in crosshair units (one pixel at 1080p).
   * Each: { x, y, w, h, opacity, outline: { width, opacity } | null }. Order: outer, inner, dot.
   */
  function shapes(xh) {
    const list = [];
    const outline = xh.outlines && xh.outlineThickness > 0 ? { width: xh.outlineThickness, opacity: xh.outlineOpacity } : null;
    const arms = (L) => {
      if (!L.show || L.length <= 0 || L.thickness <= 0) return;
      const t = L.thickness;
      const lh = L.length;
      const lv = L.splitVertical ? L.vertical : L.length;
      const g = L.offset;
      const add = (x, y, w, h) => {
        if (w > 0 && h > 0) list.push({ x, y, w, h, opacity: L.opacity, outline });
      };
      add(g, -t / 2, lh, t); // right
      add(-g - lh, -t / 2, lh, t); // left
      add(-t / 2, -g - lv, t, lv); // top
      add(-t / 2, g, t, lv); // bottom
    };
    arms(xh.outer);
    arms(xh.inner);
    if (xh.dot && xh.dotThickness > 0) {
      const z = xh.dotThickness;
      list.push({ x: -z / 2, y: -z / 2, w: z, h: z, opacity: xh.dotOpacity, outline });
    }
    return list;
  }

  /** How far the crosshair reaches from the centre, outlines included. */
  function extent(xh) {
    let r = 0;
    for (const s of shapes(xh)) {
      const o = s.outline ? s.outline.width : 0;
      r = Math.max(r, Math.abs(s.x) + o, Math.abs(s.x + s.w) + o, Math.abs(s.y) + o, Math.abs(s.y + s.h) + o);
    }
    return r;
  }

  /**
   * The shapes in whole screen pixels at a zoom, centred on pixel (0, 0): every edge is
   * rounded the same way, so a 1-thick line is exactly one pixel wide and a 2-thick
   * line two, like the game draws them. Shapes that round away to nothing are dropped.
   */
  function pixelRects(xh, zoom) {
    const z = zoom > 0 ? zoom : 1;
    const snap = (v) => Math.floor(v * z + 0.5);
    const out = [];
    for (const s of shapes(xh)) {
      const x0 = snap(s.x);
      const y0 = snap(s.y);
      const x1 = Math.max(snap(s.x + s.w), x0 + 1);
      const y1 = Math.max(snap(s.y + s.h), y0 + 1);
      const o = s.outline ? Math.max(1, Math.round(s.outline.width * z)) : 0;
      out.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, opacity: s.opacity, outline: s.outline ? { width: o, opacity: s.outline.opacity } : null });
    }
    return out;
  }

  // ---------- the simple controls ----------
  const hasLines = (L) => L.show && L.length > 0 && L.thickness > 0;

  /** 'dot' | 'cross' | 'crossdot' | 'none', from what the crosshair shows. */
  function styleOf(xh) {
    const lines = hasLines(xh.inner) || hasLines(xh.outer);
    const dot = xh.dot && xh.dotThickness > 0;
    if (lines && dot) return 'crossdot';
    if (lines) return 'cross';
    if (dot) return 'dot';
    return 'none';
  }

  /** A copy with the style changed. Lines come back with sensible sizes if they were off. */
  function setStyle(xh, style) {
    const x = clone(xh);
    const wantLines = style === 'cross' || style === 'crossdot';
    const wantDot = style === 'dot' || style === 'crossdot';
    if (wantLines && !hasLines(x.inner) && !hasLines(x.outer)) {
      x.inner.show = true;
      if (x.inner.length <= 0) x.inner.length = 4;
      if (x.inner.thickness <= 0) x.inner.thickness = 2;
      if (x.inner.opacity <= 0) x.inner.opacity = 1;
    }
    if (!wantLines) {
      x.inner.show = false;
      x.outer.show = false;
    }
    x.dot = wantDot;
    if (wantDot && x.dotThickness <= 0) x.dotThickness = 2;
    if (wantDot && x.dotOpacity <= 0) x.dotOpacity = 1;
    return x;
  }

  /** What the simple controls show for a crosshair. */
  function simpleValues(xh) {
    const style = styleOf(xh);
    return {
      style,
      size: style === 'dot' ? xh.dotThickness : xh.inner.length,
      thickness: xh.inner.thickness,
      gap: xh.inner.offset,
      outline: !!xh.outlines,
      outlineThickness: xh.outlineThickness,
      outlineOpacity: xh.outlineOpacity,
    };
  }

  /** A copy with one simple control changed. Size means the dot's size when the style is Dot. */
  function setSimple(xh, field, value) {
    const x = clone(xh);
    const n = Number(value);
    const style = styleOf(x);
    if (field === 'outline') x.outlines = !!value;
    else if (typeof value === 'boolean' || value === null || value === '' || !Number.isFinite(n) || n < 0) return x;
    else if (field === 'outlineThickness') x.outlineThickness = Math.min(SIMPLE.outlineThickness[1], Math.max(SIMPLE.outlineThickness[0], Math.round(n)));
    else if (field === 'outlineOpacity') x.outlineOpacity = Math.min(1, Math.round(n * 1000) / 1000);
    else if (field === 'size') {
      if (style === 'dot') x.dotThickness = Math.min(SIMPLE.dotSize[1], Math.max(SIMPLE.dotSize[0], n));
      else {
        x.inner.length = n;
        if (x.inner.splitVertical) x.inner.vertical = n;
      }
    } else if (field === 'thickness') x.inner.thickness = n;
    else if (field === 'gap') x.inner.offset = n;
    return x;
  }

  /** Which swatch the crosshair's colour is (index into SWATCHES), or -1 for any other custom colour. */
  function swatchOf(xh) {
    if (xh.color !== CUSTOM) return SWATCHES.findIndex((s) => s.group === 'game' && s.index === xh.color);
    const hex = (normalHex(xh.custom) || 'FFFFFFFF').slice(0, 6);
    return SWATCHES.findIndex((s) => s.group !== 'game' && s.hex === hex);
  }

  /** A copy coloured with swatch i. A custom swatch keeps the custom colour's transparency. */
  function setSwatch(xh, i) {
    const s = SWATCHES[i];
    if (!s) return clone(xh);
    const x = clone(xh);
    if (s.index !== CUSTOM) x.color = s.index;
    else {
      x.color = CUSTOM;
      x.custom = s.hex + (normalHex(xh.custom) || 'FFFFFFFF').slice(6);
    }
    return x;
  }

  /** Start from a preset: its primary crosshair, with this one's ADS and sniper parts kept. */
  function applyPreset(current, code) {
    const r = parseCode(code);
    if (!r.ok) return null;
    const x = r.crosshair;
    if (current) {
      if (!x.head.length) x.head = current.head.map((p) => p.slice());
      if (!x.tail.length) x.tail = current.tail.slice();
    }
    return x;
  }

  /** Starting points. Codes are written the way toCode writes them, so they round-trip. */
  const PRESETS = [
    { id: 'dot', name: 'Dot', code: '0;P;c;5;h;0;d;1;z;3;0b;0;1b;0' },
    { id: 'small', name: 'Small cross', code: '0;P;c;5;h;0;0l;3;0o;2;0a;1;1b;0' },
    { id: 'classic', name: 'Classic', code: '0' },
    { id: 'crossdot', name: 'Cross + dot', code: '0;P;c;1;h;0;d;1;0l;4;0o;2;0a;1;1b;0' },
    { id: 'thin', name: 'Thin plus', code: '0;P;c;4;o;1;0t;1;0l;4;0o;1;0a;1;1b;0' },
    { id: 'big', name: 'Big and clear', code: '0;P;c;1;o;1;0t;3;0l;7;0o;4;0a;1;1b;0' },
    { id: 'protight', name: 'Pro-style tight', code: '0;P;c;5;h;0;f;0;0l;4;0o;2;0a;1;0f;0;1b;0' },
    { id: 'pronogap', name: 'Pro-style no gap', code: '0;P;c;7;o;1;f;0;0t;1;0l;3;0o;0;0a;1;0f;0;1b;0' },
  ];

  /** Saved list (pure): newest first, unique names (case-insensitive), at most 40. */
  function upsertSaved(list, name, code, now) {
    const clean = String(name || '').trim().slice(0, 40);
    if (!clean) return { ok: false, error: 'Give the crosshair a name first.' };
    const rest = (Array.isArray(list) ? list : []).filter((x) => x && x.name && x.name.toLowerCase() !== clean.toLowerCase());
    const replaced = rest.length !== (Array.isArray(list) ? list.length : 0);
    return { ok: true, replaced, list: [{ name: clean, code, at: now }, ...rest].slice(0, 40) };
  }

  /** What localStorage held, cleaned: { current, saved: [{ name, code, at }], zoom, scene }. */
  const ZOOMS = [1, 3];
  function parseStore(raw) {
    const out = { current: null, saved: [], zoom: 1, scene: null };
    let d = null;
    try {
      d = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return out;
    }
    if (!d || typeof d !== 'object') return out;
    if (typeof d.current === 'string' && d.current.length <= 2000 && parseCode(d.current).ok) out.current = d.current;
    if (Array.isArray(d.saved)) {
      out.saved = d.saved
        .filter((x) => x && typeof x.name === 'string' && x.name.trim() && typeof x.code === 'string' && x.code.length <= 2000)
        .map((x) => ({ name: x.name.trim().slice(0, 40), code: x.code, at: typeof x.at === 'number' ? x.at : 0 }))
        .slice(0, 40);
    }
    if (ZOOMS.includes(d.zoom)) out.zoom = d.zoom;
    if (typeof d.scene === 'string' && /^[a-z]{1,20}$/.test(d.scene)) out.scene = d.scene;
    return out;
  }

  // Real map pictures from valorant-api.com (URLs checked against https://valorant-api.com/v1/maps,
  // Dec 2026). If one can't be loaded, it is left out and the drawn scenes are used.
  const MAP_BASE = 'https://media.valorant-api.com/maps/';
  const SCENES = [
    { id: 'ascent', name: 'Ascent', img: MAP_BASE + '7eaecc1b-4337-bbf6-6ab9-04b8f06b3319/splash.png' },
    { id: 'icebox', name: 'Icebox', img: MAP_BASE + 'e2ad5c54-4114-a870-9641-8ea21279579a/splash.png' },
    { id: 'lotus', name: 'Lotus', img: MAP_BASE + '2fe4ed3a-450a-948b-6d6b-e89a78e680a9/splash.png' },
    { id: 'sky', name: 'Bright sky', draw: 'sky' },
    { id: 'corridor', name: 'Dark corridor', draw: 'corridor' },
  ];

  const Logic = {
    COLORS,
    CUSTOM,
    SWATCHES,
    LINE_DEFAULTS,
    PRIMARY_DEFAULTS,
    RANGES,
    SIMPLE,
    PRESETS,
    SCENES,
    ZOOMS,
    defaults,
    clone,
    fmt,
    normalHex,
    parseCode,
    toCode,
    drawColor,
    shapes,
    extent,
    pixelRects,
    styleOf,
    setStyle,
    simpleValues,
    setSimple,
    swatchOf,
    setSwatch,
    applyPreset,
    upsertSaved,
    parseStore,
  };
  if (typeof module === 'object' && module && module.exports) module.exports = Logic;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  // =====================================================================
  // the page
  // =====================================================================
  const UI = () => window.ScoutUI;
  const STORE_KEY = 'scoutboard.crosshair';
  const SVGNS = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs, ...kids) {
    const el = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, String(v));
    for (const kid of kids) if (kid) el.append(kid);
    return el;
  }

  let state = load();
  let xh = (state.current && parseCode(state.current).ok && parseCode(state.current).crosshair) || defaults();
  let zoom = state.zoom;
  let sceneId = state.scene;
  const mapFailed = new Set(); // map pictures that didn't load: left out from then on
  const mapLoaded = new Set();
  let root = null;
  const $ = {};
  const syncs = [];
  let saveTimer = 0;
  let uid = 0;

  function load() {
    try {
      return parseStore(window.localStorage.getItem(STORE_KEY));
    } catch {
      return parseStore(null);
    }
  }
  function persist() {
    try {
      window.localStorage.setItem(STORE_KEY, JSON.stringify({ current: toCode(xh), saved: state.saved, zoom, scene: sceneId }));
    } catch {
      /* storage blocked: nothing kept */
    }
  }
  function persistSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = 0;
      persist();
    }, 300);
  }

  function scenesShown() {
    return SCENES.filter((s) => !(s.img && mapFailed.has(s.id)));
  }
  function currentScene() {
    const list = scenesShown();
    return list.find((s) => s.id === sceneId) || list[0];
  }

  // Ask once per map picture whether it loads; a failure re-draws the strip once.
  function probeMaps() {
    for (const s of SCENES) {
      if (!s.img || mapFailed.has(s.id) || mapLoaded.has(s.id) || s.probing) continue;
      s.probing = true;
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        s.probing = false;
        mapLoaded.add(s.id);
      };
      img.onerror = () => {
        s.probing = false;
        mapFailed.add(s.id);
        if (root && root.isConnected) drawScenes();
      };
      img.src = s.img;
    }
  }

  // ---------- drawn scenes (a 1920 x 1080 frame, the aim point at 960, 540) ----------
  function drawnScene(kind) {
    const id = 'xs' + ++uid;
    const ref = (n) => `url(#${id}${n})`;
    const box = svg('svg', { viewBox: '0 0 1920 1080', preserveAspectRatio: 'xMidYMid slice', 'aria-hidden': 'true' });
    const defs = svg('defs');
    box.append(defs);
    const grad = (n, x2, y2, stops) => {
      const g = svg('linearGradient', { id: id + n, x1: 0, y1: 0, x2, y2 });
      for (const [o, c, a] of stops) g.append(svg('stop', { offset: o, 'stop-color': c, 'stop-opacity': a == null ? 1 : a }));
      defs.append(g);
    };
    const radial = (n, stops) => {
      const g = svg('radialGradient', { id: id + n, cx: '50%', cy: '50%', r: '50%' });
      for (const [o, c, a] of stops) g.append(svg('stop', { offset: o, 'stop-color': c, 'stop-opacity': a == null ? 1 : a }));
      defs.append(g);
    };
    const add = (tag, attrs) => box.append(svg(tag, attrs));
    // an enemy in the distance with the game's red highlight
    const enemy = (cx, headY, scale, fill) => {
      const s = scale;
      const g = svg('g', { fill: fill || '#17151a', stroke: '#ff4655', 'stroke-width': Math.max(1.5, 2 * s), 'stroke-linejoin': 'round' });
      g.append(svg('path', { d: `M${cx - 20 * s} ${headY + 74 * s} L${cx - 24 * s} ${headY + 22 * s} Q${cx} ${headY + 12 * s} ${cx + 24 * s} ${headY + 22 * s} L${cx + 20 * s} ${headY + 74 * s} L${cx + 14 * s} ${headY + 140 * s} L${cx + 4 * s} ${headY + 140 * s} L${cx} ${headY + 84 * s} L${cx - 4 * s} ${headY + 140 * s} L${cx - 14 * s} ${headY + 140 * s} Z` }));
      g.append(svg('circle', { cx, cy: headY, r: 10 * s }));
      // a rifle held across the body
      g.append(svg('path', { d: `M${cx - 30 * s} ${headY + 44 * s} L${cx + 34 * s} ${headY + 36 * s} L${cx + 34 * s} ${headY + 42 * s} L${cx - 30 * s} ${headY + 50 * s} Z` }));
      box.append(g);
    };

    if (kind === 'sky') {
      // bright sky over a rooftop: the hardest background for white and yellow
      grad('sky', 0, 1, [['0', '#7cb3e3'], ['0.62', '#e6f2fa']]);
      radial('sun', [['0', '#ffffff', 0.95], ['0.35', '#fffbe8', 0.55], ['1', '#fffbe8', 0]]);
      grad('house', 0, 1, [['0', '#efe5d2'], ['1', '#d9c9ad']]);
      add('rect', { x: 0, y: 0, width: 1920, height: 1080, fill: ref('sky') });
      add('circle', { cx: 1250, cy: 300, r: 420, fill: ref('sun') });
      const clouds = svg('g', { fill: '#ffffff', 'fill-opacity': 0.85 });
      for (const [cx, cy, rx, ry] of [[420, 260, 190, 42], [560, 236, 120, 40], [1520, 420, 230, 36], [1640, 396, 130, 34], [860, 430, 150, 26], [1020, 470, 130, 20]]) clouds.append(svg('ellipse', { cx, cy, rx, ry }));
      box.append(clouds);
      // far rooftops on the horizon
      add('path', { d: 'M0 640 L180 640 L180 600 L320 600 L320 620 L520 620 L520 590 L700 590 L700 640 L1920 640 L1920 1080 L0 1080 Z', fill: '#b9c7d2' });
      // the near building, its parapet right under the aim point
      add('rect', { x: 0, y: 612, width: 1920, height: 468, fill: ref('house') });
      add('rect', { x: 0, y: 604, width: 1920, height: 16, fill: '#c8b493' });
      const win = svg('g', { fill: '#5b6e80', 'fill-opacity': 0.75 });
      for (let x = 120; x < 1920; x += 260) {
        win.append(svg('rect', { x, y: 700, width: 90, height: 130, rx: 45 }));
        win.append(svg('rect', { x, y: 900, width: 90, height: 130, rx: 45 }));
      }
      box.append(win);
      enemy(960, 548, 0.62, '#2a2a30');
      // the enemy stands behind a crate on the roof
      add('rect', { x: 900, y: 600, width: 120, height: 40, fill: '#a58f6d' });
    } else {
      // a dark corridor with a lit opening at the end
      grad('ceil', 0, 1, [['0', '#15171c'], ['1', '#23262d']]);
      grad('floor', 0, 1, [['0', '#2b2e35'], ['1', '#3a3d45']]);
      grad('left', 1, 0, [['0', '#1a1c21'], ['1', '#2a2d34']]);
      grad('right', 1, 0, [['0', '#2a2d34'], ['1', '#191b20']]);
      radial('glow', [['0', '#a9c2dd', 0.55], ['1', '#a9c2dd', 0]]);
      add('polygon', { points: '0,0 1920,0 1090,450 830,450', fill: ref('ceil') });
      add('polygon', { points: '0,1080 1920,1080 1090,640 830,640', fill: ref('floor') });
      add('polygon', { points: '0,0 830,450 830,640 0,1080', fill: ref('left') });
      add('polygon', { points: '1920,0 1090,450 1090,640 1920,1080', fill: ref('right') });
      // the lit room at the end
      add('rect', { x: 830, y: 450, width: 260, height: 190, fill: '#6f8399' });
      add('rect', { x: 830, y: 590, width: 260, height: 50, fill: '#56677a' });
      add('ellipse', { cx: 960, cy: 545, rx: 420, ry: 260, fill: ref('glow') });
      // panel seams and ceiling lights running to the end
      const seams = svg('g', { stroke: '#000', 'stroke-opacity': 0.35, 'stroke-width': 3 });
      for (const t of [0.18, 0.36, 0.54, 0.72]) {
        const xl = 830 * t;
        seams.append(svg('line', { x1: xl, y1: 450 * t, x2: xl, y2: 1080 - 440 * t }));
        const xr = 1920 - 830 * t;
        seams.append(svg('line', { x1: xr, y1: 450 * t, x2: xr, y2: 1080 - 440 * t }));
      }
      box.append(seams);
      const lights = svg('g', { stroke: '#cfe0f2', 'stroke-opacity': 0.5, 'stroke-width': 6, 'stroke-linecap': 'round' });
      lights.append(svg('line', { x1: 760, y1: 0, x2: 930, y2: 450 }));
      lights.append(svg('line', { x1: 1160, y1: 0, x2: 990, y2: 450 }));
      box.append(lights);
      enemy(960, 546, 0.72, '#101114');
    }
    return box;
  }

  // ---------- the crosshair ----------
  /** The crosshair as an SVG drawn in whole pixels, centred in a square of even size. */
  function crosshairSvg(x, z, label) {
    const col = drawColor(x);
    const rects = pixelRects(x, z);
    let r = 8;
    for (const s of rects) {
      const o = s.outline ? s.outline.width : 0;
      r = Math.max(r, Math.abs(s.x) + o, Math.abs(s.x + s.w) + o, Math.abs(s.y) + o, Math.abs(s.y + s.h) + o);
    }
    const size = 2 * (Math.ceil(r) + 2);
    const c = size / 2;
    const g = svg('g', { transform: `translate(${c} ${c})` });
    for (const s of rects) {
      if (s.outline) {
        const o = s.outline.width;
        // a ring around the line (even-odd), so the outline never darkens the line itself
        const d = `M${s.x - o} ${s.y - o}h${s.w + 2 * o}v${s.h + 2 * o}h${-(s.w + 2 * o)}z M${s.x} ${s.y}h${s.w}v${s.h}h${-s.w}z`;
        g.append(svg('path', { d, fill: '#000000', 'fill-rule': 'evenodd', 'fill-opacity': fmt(s.outline.opacity) }));
      }
      g.append(svg('rect', { x: s.x, y: s.y, width: s.w, height: s.h, fill: '#' + col.hex, 'fill-opacity': fmt(s.opacity * col.alpha) }));
    }
    const el = svg('svg', { class: 'xc-xh', width: size, height: size, viewBox: `0 0 ${size} ${size}`, 'shape-rendering': 'crispEdges', role: 'img', 'aria-label': label || 'Crosshair' }, g);
    el.style.setProperty('--half', c + 'px');
    return el;
  }

  /** A small fitted picture of a crosshair for preset and saved rows (not true size). */
  function thumbSvg(x, label) {
    const e = Math.max(4, extent(x));
    const z = Math.max(1, Math.min(3, Math.floor(18 / e) || 1));
    return crosshairSvg(x, z, label);
  }

  // a scene layer: the map picture or a drawn scene, filling a 1920 x 1080 frame
  function sceneLayer(scene) {
    if (scene.img && !mapFailed.has(scene.id)) {
      const img = document.createElement('img');
      img.className = 'xc-scene';
      img.alt = '';
      img.decoding = 'async';
      img.src = scene.img;
      img.addEventListener('error', () => {
        mapFailed.add(scene.id);
        if (root && root.isConnected) drawScenes();
      });
      return img;
    }
    const el = drawnScene(scene.draw || 'sky');
    el.classList.add('xc-scene');
    return el;
  }

  // keep the centre on a whole pixel so 1-pixel lines stay sharp
  const sizer = typeof ResizeObserver === 'function'
    ? new ResizeObserver((entries) => {
        for (const e of entries) {
          const el = e.target;
          el.style.setProperty('--cx', Math.floor(el.clientWidth / 2) + 'px');
          el.style.setProperty('--cy', Math.floor(el.clientHeight / 2) + 'px');
        }
      })
    : null;
  function centre(el) {
    if (sizer) sizer.observe(el);
  }

  // ---------- building the page ----------
  function build() {
    const { h } = UI();
    syncs.length = 0;

    // zoom toggle
    $.zoomBtns = ZOOMS.map((z) =>
      h('button', {
        class: 'seg-btn',
        type: 'button',
        text: z === 1 ? 'Real size' : `Zoom ${z}×`,
        title: z === 1 ? 'How big it looks in the game on a 1080p screen' : `${z} times bigger, to check the pixels`,
        onclick: () => {
          zoom = z;
          persistSoon();
          drawStage();
          paintZoom();
        },
      })
    );

    // the big stage
    $.stage = h('div', { class: 'xc-stage' });
    $.stageScene = h('div', { class: 'xc-stage-scene' });
    $.stageXh = h('div', { class: 'xc-stage-xh' });
    $.stageLabel = h('span', { class: 'xc-stage-label' });
    $.stage.append($.stageScene, $.stageXh, $.stageLabel);
    centre($.stage);
    $.strip = h('div', { class: 'xc-strip', role: 'group', 'aria-label': 'Scenes' });

    // presets
    $.presets = h(
      'div',
      { class: 'xc-presets', role: 'group', 'aria-label': 'Start from' },
      PRESETS.map((p) => {
        const px = parseCode(p.code).crosshair;
        const b = h(
          'button',
          { class: 'xc-preset', type: 'button', 'data-preset': p.id, title: `Start from “${p.name}”`, onclick: () => usePreset(p) },
          h('span', { class: 'xc-thumb' }, thumbSvg(px, p.name)),
          h('span', { class: 'xc-preset-name', text: p.name })
        );
        syncs.push(() => b.setAttribute('aria-pressed', String(toCode(xh) === p.code)));
        return b;
      })
    );

    // simple controls
    const styleSeg = h(
      'div',
      { class: 'seg xc-style', role: 'group', 'aria-label': 'Style' },
      [
        ['dot', 'Dot'],
        ['cross', 'Cross'],
        ['crossdot', 'Cross with dot'],
      ].map(([v, label]) => {
        const b = h('button', { class: 'seg-btn', type: 'button', text: label, onclick: () => change(setStyle(xh, v)) });
        syncs.push(() => {
          const on = styleOf(xh) === v;
          b.classList.toggle('on', on);
          b.setAttribute('aria-pressed', String(on));
        });
        return b;
      })
    );

    const swatchRow = (group, label) =>
      h(
        'div',
        { class: 'xc-swatch-row', role: 'group', 'aria-label': label },
        SWATCHES.map((c, i) => {
          if (c.group !== group) return null;
          const title = c.group === 'game' ? c.name : `${c.name} (custom colour #${c.hex})`;
          const b = h('button', { class: 'xc-swatch', type: 'button', title, 'aria-label': c.name, vars: { '--sw': '#' + c.hex }, onclick: () => change(setSwatch(xh, i)) });
          syncs.push(() => b.setAttribute('aria-pressed', String(swatchOf(xh) === i)));
          return b;
        })
      );
    const picker = h('input', { type: 'color', class: 'xc-picker', 'aria-label': 'Pick your own colour', title: 'Pick your own colour' });
    picker.addEventListener('input', () => {
      const hex = normalHex(picker.value);
      if (!hex) return;
      const alpha = (normalHex(xh.custom) || 'FFFFFFFF').slice(6);
      change(Object.assign(clone(xh), { color: CUSTOM, custom: hex.slice(0, 6) + alpha }));
    });
    const customWrap = h('label', { class: 'xc-swatch xc-swatch-custom', title: 'Pick your own colour' }, picker);
    const hexIn = h('input', { type: 'text', class: 'xc-hex', maxlength: 9, spellcheck: 'false', 'aria-label': 'Colour as a hex code', placeholder: '#FF4FA3' });
    hexIn.addEventListener('input', () => {
      const hex = normalHex(hexIn.value);
      if (!hex || hexIn.value.replace('#', '').length < 6) {
        hexIn.setAttribute('aria-invalid', 'true');
        return;
      }
      hexIn.removeAttribute('aria-invalid');
      change(Object.assign(clone(xh), { color: CUSTOM, custom: hex }), { keepFocus: true });
    });
    hexIn.addEventListener('change', () => {
      hexIn.removeAttribute('aria-invalid');
      syncAll();
    });
    syncs.push(() => {
      customWrap.setAttribute('aria-pressed', String(xh.color === CUSTOM && swatchOf(xh) < 0));
      const shown = drawColor(xh).hex;
      customWrap.style.setProperty('--sw', '#' + (normalHex(xh.custom) || 'FFFFFFFF').slice(0, 6));
      if (document.activeElement !== hexIn) hexIn.value = '#' + shown;
      if (document.activeElement !== picker) picker.value = '#' + shown.toLowerCase();
    });

    const sizeCtl = simpleSlider('Size', 'size', 'How long each line is', SIMPLE.size);
    const thickCtl = simpleSlider('Thickness', 'thickness', 'How wide the lines are', SIMPLE.thickness);
    const gapCtl = simpleSlider('Gap', 'gap', 'Space between the centre and the lines', SIMPLE.gap);
    syncs.push(() => {
      const st = styleOf(xh);
      const dotOnly = st === 'dot';
      sizeCtl.label.title = dotOnly ? 'How big the dot is' : 'How long each line is';
      thickCtl.row.hidden = dotOnly;
      gapCtl.row.hidden = dotOnly;
    });
    const outlineSw = h('input', { type: 'checkbox', class: 'switch', id: 'xc-outline' });
    outlineSw.addEventListener('change', () => change(setSimple(xh, 'outline', outlineSw.checked)));
    const outlineState = h('span', { class: 'muted', text: 'On' });
    syncs.push(() => {
      outlineSw.checked = !!xh.outlines;
      outlineState.textContent = xh.outlines ? 'On' : 'Off';
    });
    const olThickCtl = simpleSlider('Thickness', 'outlineThickness', 'How wide the black edge is', SIMPLE.outlineThickness, { sub: true, enabled: () => xh.outlines });
    const olOpacityCtl = simpleSlider('Opacity', 'outlineOpacity', 'How dark the black edge is', SIMPLE.outlineOpacity, { sub: true, enabled: () => xh.outlines, show: (v) => Math.round(v * 100) + '%' });

    $.simple = h(
      'div',
      { class: 'xc-simple' },
      ctlRow('Style', null, styleSeg),
      ctlRow(
        'Colour',
        null,
        h(
          'div',
          { class: 'xc-colours' },
          h('div', { class: 'xc-swatches' }, swatchRow('game', 'Game colours'), swatchRow('pastel', 'Pastels'), swatchRow('deep', 'Deeper shades')),
          h('div', { class: 'xc-custom' }, customWrap, hexIn)
        ),
        'xc-ctl-top'
      ),
      sizeCtl.row,
      thickCtl.row,
      gapCtl.row,
      ctlRow('Outline', 'A black edge that helps on bright walls', h('label', { class: 'xc-switch', for: 'xc-outline' }, outlineSw, outlineState)),
      olThickCtl.row,
      olOpacityCtl.row
    );

    // advanced
    $.advanced = h(
      'details',
      { class: 'xc-adv' },
      h('summary', null, h('span', { text: 'Advanced' }), h('span', { class: 'muted xc-adv-sub', text: 'Centre dot and line settings from the game' })),
      h(
        'div',
        { class: 'xc-adv-cols' },
        h(
          'div',
          { class: 'xc-adv-col' },
          h('h4', { text: 'Centre dot' }),
          advToggle('Show dot', () => xh.dot, (x, v) => (x.dot = v)),
          advSlider('Opacity', () => xh.dotOpacity, (x, v) => (x.dotOpacity = v), RANGES.dotOpacity, () => xh.dot),
          advSlider('Size', () => xh.dotThickness, (x, v) => (x.dotThickness = v), RANGES.dotThickness, () => xh.dot)
        ),
        lineCol('Inner lines', 'inner'),
        lineCol('Outer lines', 'outer')
      ),
      h('p', { class: 'note', text: 'Anything else in a pasted code (fade, firing and movement error, ADS and sniper crosshairs) is kept exactly as it was and copied back with the rest. The preview shows the crosshair standing still.' })
    );

    // code
    $.codeOut = h('input', { class: 'xc-code-out', type: 'text', readonly: true, spellcheck: 'false', 'aria-label': 'Your crosshair code' });
    $.copyStatus = h('p', { class: 'xc-status', role: 'status', 'aria-live': 'polite' });
    const copyBtn = h('button', { class: 'btn xc-copy', type: 'button', text: 'Copy code', onclick: copyCode });
    $.pasteIn = h('input', { class: 'xc-paste-in', type: 'text', spellcheck: 'false', autocomplete: 'off', placeholder: 'Press Ctrl+V to paste a code', 'aria-label': 'Crosshair code to load' });
    $.pasteIn.addEventListener('paste', () => setTimeout(() => loadPasted(), 0));
    $.pasteIn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        loadPasted();
      } else if (e.key === 'Escape') {
        $.pasteBox.hidden = true;
      }
    });
    $.pasteIn.addEventListener('input', () => $.pasteIn.removeAttribute('aria-invalid'));
    $.pasteStatus = h('p', { class: 'xc-status', role: 'status', 'aria-live': 'polite' });
    $.pasteBox = h('div', { class: 'xc-paste', hidden: true }, $.pasteIn, h('button', { class: 'btn btn-quiet', type: 'button', text: 'Load', onclick: loadPasted }));
    const pasteBtn = h('button', {
      class: 'btn btn-quiet',
      type: 'button',
      text: 'Paste a code',
      onclick: () => {
        $.pasteBox.hidden = false;
        $.pasteIn.focus();
      },
    });

    // saved
    $.nameIn = h('input', { class: 'xc-name', type: 'text', maxlength: 40, placeholder: 'Name it, e.g. Main', 'aria-label': 'Name for this crosshair' });
    $.nameIn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveCurrent();
      }
    });
    $.saveStatus = h('p', { class: 'xc-status', role: 'status', 'aria-live': 'polite' });
    $.saved = h('div', { class: 'xc-saved' });

    // Two columns: the preview and the code stay in view (sticky) while the controls scroll.
    root = h(
      'div',
      { class: 'xc-root' },
      h('div', { class: 'section-head xc-head' }, h('h2', { text: 'Crosshair' }), h('div', { class: 'seg xc-zoom', role: 'group', 'aria-label': 'Preview size' }, $.zoomBtns)),
      h(
        'div',
        { class: 'xc-body' },
        h(
          'div',
          { class: 'xc-left' },
          h('div', { class: 'xc-preview' }, $.stage, $.strip),
          h(
            'section',
            { class: 'xc-code', 'aria-label': 'Crosshair code' },
            h('div', { class: 'xc-code-row' }, $.codeOut, copyBtn, pasteBtn),
            h('p', { class: 'xc-how' }, h('strong', { text: 'In VALORANT: ' }), 'Settings → Crosshair → Import profile code, paste, then Import.'),
            $.copyStatus,
            $.pasteBox,
            $.pasteStatus
          )
        ),
        h(
          'div',
          { class: 'xc-right' },
          h('section', { class: 'xc-section' }, h('div', { class: 'xc-sub-head' }, h('h3', { text: 'Start from' })), $.presets),
          h('section', { class: 'xc-section' }, h('div', { class: 'xc-sub-head' }, h('h3', { text: 'Adjust' })), $.simple, $.advanced),
          h(
            'section',
            { class: 'xc-section' },
            h('div', { class: 'xc-sub-head' }, h('h3', { text: 'Saved crosshairs' })),
            h('div', { class: 'xc-save-row' }, $.nameIn, h('button', { class: 'btn btn-quiet', type: 'button', text: 'Save this one', onclick: saveCurrent })),
            $.saveStatus,
            $.saved
          )
        )
      )
    );

    function ctlRow(label, hint, control, cls) {
      return h(
        'div',
        { class: 'xc-ctl' + (cls ? ' ' + cls : '') },
        h('div', { class: 'xc-ctl-label', title: hint || '' }, h('strong', { text: label })),
        h('div', { class: 'xc-ctl-body' }, control)
      );
    }

    function simpleSlider(label, field, hint, rangeDef, opts) {
      const o = opts || {};
      const id = 'xc-s-' + field;
      const range = h('input', { type: 'range', id, min: rangeDef[0], max: rangeDef[1], step: rangeDef[2] || 1 });
      const out = h('output', { class: 'xc-val', for: id });
      const labelEl = h('label', { for: id, title: hint }, h('strong', { text: label }));
      range.addEventListener('input', () => change(setSimple(xh, field, Number(range.value)), { keepFocus: true }));
      const row = h('div', { class: 'xc-ctl' + (o.sub ? ' xc-ctl-sub' : '') }, h('div', { class: 'xc-ctl-label' }, labelEl), h('div', { class: 'xc-ctl-body xc-slider' }, range, out));
      syncs.push(() => {
        const v = simpleValues(xh)[field];
        if (field === 'size') {
          // Size is the dot's size for a dot and the line length otherwise: set the range first
          const r = styleOf(xh) === 'dot' ? SIMPLE.dotSize : SIMPLE.size;
          range.min = String(r[0]);
          range.max = String(r[1]);
        }
        if (document.activeElement !== range) range.value = String(v);
        out.textContent = o.show ? o.show(v) : fmt(v);
        const on = o.enabled ? !!o.enabled() : true;
        range.disabled = !on;
        row.classList.toggle('xc-off', !on);
      });
      return { row, range, label: labelEl };
    }

    function advToggle(label, get, set) {
      const id = 'xc-a' + ++uid;
      const input = h('input', { type: 'checkbox', class: 'switch', id });
      input.addEventListener('change', () => {
        const x = clone(xh);
        set(x, input.checked);
        change(x);
      });
      syncs.push(() => (input.checked = !!get()));
      return h('label', { class: 'xc-adv-row xc-adv-toggle', for: id }, h('span', { text: label }), input);
    }

    function advSlider(label, get, set, rangeDef, enabled) {
      const [min, max, step] = rangeDef;
      const id = 'xc-a' + ++uid;
      const range = h('input', { type: 'range', id, min, max, step });
      const out = h('output', { class: 'xc-val', for: id });
      range.addEventListener('input', () => {
        const x = clone(xh);
        set(x, Number(range.value));
        change(x, { keepFocus: true });
      });
      const row = h('div', { class: 'xc-adv-row' }, h('label', { for: id, text: label }), range, out);
      syncs.push(() => {
        const v = get();
        if (document.activeElement !== range) range.value = String(v);
        out.textContent = fmt(v);
        const on = enabled ? enabled() : true;
        range.disabled = !on;
        row.classList.toggle('xc-off', !on);
      });
      return row;
    }

    function lineCol(title, key) {
      const L = () => xh[key];
      const on = () => L().show;
      return h(
        'div',
        { class: 'xc-adv-col' },
        h('h4', { text: title }),
        advToggle('Show', () => L().show, (x, v) => (x[key].show = v)),
        advSlider('Opacity', () => L().opacity, (x, v) => (x[key].opacity = v), RANGES.opacity, on),
        advSlider('Length', () => L().length, (x, v) => (x[key].length = v), RANGES.length, on),
        advToggle('Own vertical length', () => L().splitVertical, (x, v) => {
          x[key].splitVertical = v;
          if (v) x[key].vertical = x[key].length;
        }),
        advSlider('Vertical', () => L().vertical, (x, v) => (x[key].vertical = v), RANGES.vertical, () => on() && L().splitVertical),
        advSlider('Thickness', () => L().thickness, (x, v) => (x[key].thickness = v), RANGES.thickness, on),
        advSlider('Gap', () => L().offset, (x, v) => (x[key].offset = v), RANGES.offset, on)
      );
    }
  }

  // ---------- changes ----------
  function change(next) {
    if (!next) return;
    xh = next;
    paintAll();
    persistSoon();
  }

  function usePreset(p) {
    const x = applyPreset(xh, p.code);
    if (!x) return;
    change(x);
    flash($.copyStatus, '');
  }

  function syncAll() {
    for (const s of syncs) s();
  }

  function paintAll() {
    if (!root) return;
    syncAll();
    $.codeOut.value = toCode(xh);
    drawStage();
    drawStripCrosshairs();
  }

  function paintZoom() {
    $.zoomBtns.forEach((b, i) => {
      const on = ZOOMS[i] === zoom;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }

  function drawStage() {
    if (!root) return;
    const scene = currentScene();
    $.stage.style.setProperty('--z', String(zoom));
    if ($.stageScene.dataset.scene !== scene.id + ':' + (mapFailed.has(scene.id) ? 'x' : '')) {
      $.stageScene.replaceChildren(sceneLayer(scene));
      $.stageScene.dataset.scene = scene.id + ':' + (mapFailed.has(scene.id) ? 'x' : '');
    }
    $.stageXh.replaceChildren(crosshairSvg(xh, zoom, `Crosshair over ${scene.name}`));
    $.stageLabel.textContent = `${scene.name} · ${zoom === 1 ? 'real size' : zoom + '× zoom'}`;
  }

  /** The strip of scenes: rebuilt only when the list of scenes changes. */
  function drawScenes() {
    const { h } = UI();
    const list = scenesShown().slice(0, 5);
    if (!list.find((s) => s.id === (currentScene() || {}).id)) sceneId = list[0].id;
    $.strip.replaceChildren(
      ...list.map((s) => {
        const t = h(
          'button',
          {
            class: 'xc-tile',
            type: 'button',
            'data-scene': s.id,
            'aria-pressed': String(s.id === currentScene().id),
            title: `Show the crosshair over ${s.name}`,
            onclick: () => {
              sceneId = s.id;
              persistSoon();
              $.strip.querySelectorAll('.xc-tile').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.scene === s.id)));
              drawStage();
            },
          },
          h('span', { class: 'xc-tile-scene' }, sceneLayer(s)),
          h('span', { class: 'xc-tile-xh' }),
          h('span', { class: 'xc-tile-name', text: s.name })
        );
        centre(t);
        return t;
      })
    );
    drawStripCrosshairs();
    drawStage();
  }
  function drawStripCrosshairs() {
    $.strip.querySelectorAll('.xc-tile-xh').forEach((el) => el.replaceChildren(crosshairSvg(xh, 1, 'Crosshair')));
  }

  // ---------- code in and out ----------
  async function copyText(text, input) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      /* try the older way */
    }
    try {
      if (input) {
        input.focus();
        input.select();
        if (document.execCommand && document.execCommand('copy')) return true;
      }
    } catch {
      /* give up below */
    }
    return false;
  }

  const flashTimers = new Map();
  function flash(el, text, tone, ms) {
    el.textContent = text;
    el.className = 'xc-status' + (tone ? ' xc-' + tone : '');
    clearTimeout(flashTimers.get(el));
    if (text && ms !== 0) {
      flashTimers.set(
        el,
        setTimeout(() => {
          flashTimers.delete(el);
          if (el.textContent === text) el.textContent = '';
        }, ms || 5000)
      );
    }
  }

  async function copyCode() {
    const ok = await copyText($.codeOut.value, $.codeOut);
    flash($.copyStatus, ok ? 'Copied. Now paste it in VALORANT.' : "Couldn't copy by itself. The code is selected: press Ctrl+C.", ok ? 'good' : 'bad');
    if (!ok) {
      $.codeOut.focus();
      $.codeOut.select();
    }
  }

  function loadPasted() {
    const r = parseCode($.pasteIn.value);
    if (!r.ok) {
      $.pasteIn.setAttribute('aria-invalid', 'true');
      flash($.pasteStatus, r.error, 'bad', 0);
      return;
    }
    $.pasteIn.removeAttribute('aria-invalid');
    $.pasteIn.value = '';
    $.pasteBox.hidden = true;
    change(r.crosshair);
    const notes = ['Loaded.'];
    if (r.unknown.length || r.crosshair.tail.length || r.crosshair.head.length) notes.push('Settings this page doesn’t show are kept and copied back as they were.');
    notes.push(...r.warnings);
    flash($.pasteStatus, notes.join(' '), r.warnings.length ? 'warn' : 'good', r.warnings.length ? 0 : 5000);
  }

  // ---------- saved ----------
  function saveCurrent() {
    const r = upsertSaved(state.saved, $.nameIn.value, toCode(xh), Date.now());
    if (!r.ok) {
      flash($.saveStatus, r.error, 'bad');
      $.nameIn.focus();
      return;
    }
    state.saved = r.list;
    persist();
    flash($.saveStatus, r.replaced ? `Updated “${r.list[0].name}”.` : `Saved “${r.list[0].name}”.`, 'good');
    $.nameIn.value = '';
    drawSaved();
  }

  function drawSaved() {
    const { h } = UI();
    if (!state.saved.length) {
      $.saved.replaceChildren(h('p', { class: 'muted xc-none', text: 'Nothing saved yet. Name the crosshair and press Save; it stays on this PC.' }));
      return;
    }
    $.saved.replaceChildren(
      ...state.saved.map((item) => {
        const r = parseCode(item.code);
        const codeEl = h('input', { type: 'text', class: 'xc-row-code', readonly: true, value: item.code, tabindex: '-1', 'aria-label': `${item.name} code` });
        let armed = false;
        const del = h('button', { class: 'btn btn-quiet xc-small xc-del', type: 'button', text: 'Delete', 'aria-label': `Delete ${item.name}` });
        del.addEventListener('click', () => {
          if (!armed) {
            armed = true;
            del.textContent = 'Sure?';
            del.classList.add('xc-armed');
            return;
          }
          state.saved = state.saved.filter((x) => x.name !== item.name);
          persist();
          flash($.saveStatus, `Deleted “${item.name}”.`, 'good');
          drawSaved();
        });
        del.addEventListener('blur', () => {
          armed = false;
          del.textContent = 'Delete';
          del.classList.remove('xc-armed');
        });
        return h(
          'div',
          { class: 'xc-item' },
          h('span', { class: 'xc-thumb' }, r.ok ? thumbSvg(r.crosshair, item.name) : null),
          h('div', { class: 'xc-item-main' }, h('strong', { text: item.name }), codeEl),
          h(
            'div',
            { class: 'xc-item-actions' },
            h('button', {
              class: 'btn btn-quiet xc-small',
              type: 'button',
              text: 'Use',
              'aria-label': `Use ${item.name}`,
              onclick: () => {
                if (!r.ok) return flash($.saveStatus, `“${item.name}” could not be read.`, 'bad');
                change(r.crosshair);
                flash($.saveStatus, `Now showing “${item.name}”.`, 'good');
              },
            }),
            h('button', {
              class: 'btn btn-quiet xc-small',
              type: 'button',
              text: 'Copy',
              'aria-label': `Copy the code for ${item.name}`,
              onclick: async () => {
                const ok = await copyText(item.code, codeEl);
                flash($.saveStatus, ok ? `Copied “${item.name}”.` : "Couldn't copy by itself. Select the code and press Ctrl+C.", ok ? 'good' : 'bad');
              },
            }),
            del
          )
        );
      })
    );
  }

  function view() {
    if (!UI()) return null;
    if (!root) {
      build();
      drawScenes();
      drawSaved();
      probeMaps();
    }
    paintZoom();
    paintAll();
    return root;
  }

  window.ScoutCrosshair = { view, Logic };
})();
