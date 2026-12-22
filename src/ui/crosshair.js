(function () {
  'use strict';
  const tr = (k, v, fb) => { const L = typeof window !== 'undefined' && window.ScoutI18n; return L ? L.t(k, v, fb) : fb == null ? k : v ? String(fb).replace(/\{(\w+)\}/g, (m, x) => (v[x] != null ? String(v[x]) : m)) : fb; };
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
    { get name() { return tr('xh.white', null, 'White'); }, hex: 'FFFFFF' },
    { get name() { return tr('xh.green', null, 'Green'); }, hex: '00FF00' },
    { get name() { return tr('xh.yellowGreen', null, 'Yellow green'); }, hex: '7FFF00' },
    { get name() { return tr('xh.greenYellow', null, 'Green yellow'); }, hex: 'DFFF00' },
    { get name() { return tr('xh.yellow', null, 'Yellow'); }, hex: 'FFFF00' },
    { get name() { return tr('xh.cyan', null, 'Cyan'); }, hex: '00FFFF' },
    { get name() { return tr('xh.pink', null, 'Pink'); }, hex: 'FF00FF' },
    { get name() { return tr('xh.red', null, 'Red'); }, hex: 'FF0000' },
  ];
  const CUSTOM = 8;

  /**
   * The colour swatches on the page: the game's eight (written as "c;0".."c;7"), then
   * pastels and deeper shades, which the game only knows as a custom colour ("c;8;u;RRGGBBAA").
   */
  const EXTRA_COLORS = [
    // pastels
    { get name() { return tr('xh.pastelPink', null, 'Pastel pink'); }, hex: 'FFB3D1', group: 'pastel' },
    { get name() { return tr('xh.peach', null, 'Peach'); }, hex: 'FFC9A3', group: 'pastel' },
    { get name() { return tr('xh.butter', null, 'Butter'); }, hex: 'FFF2A6', group: 'pastel' },
    { get name() { return tr('xh.mint', null, 'Mint'); }, hex: 'B4F7CB', group: 'pastel' },
    { get name() { return tr('xh.aqua', null, 'Aqua'); }, hex: 'A6F2EF', group: 'pastel' },
    { get name() { return tr('xh.babyBlue', null, 'Baby blue'); }, hex: 'A8D4FF', group: 'pastel' },
    { get name() { return tr('xh.lavender', null, 'Lavender'); }, hex: 'CDB9FF', group: 'pastel' },
    { get name() { return tr('xh.lilac', null, 'Lilac'); }, hex: 'F1B6F5', group: 'pastel' },
    // deeper shades
    { get name() { return tr('xh.orange', null, 'Orange'); }, hex: 'FF7A00', group: 'deep' },
    { get name() { return tr('xh.crimson', null, 'Crimson'); }, hex: 'B3122E', group: 'deep' },
    { get name() { return tr('xh.purple', null, 'Purple'); }, hex: '8E24AA', group: 'deep' },
    { get name() { return tr('xh.violet', null, 'Violet'); }, hex: '5B3DE8', group: 'deep' },
    { get name() { return tr('xh.royalBlue', null, 'Royal blue'); }, hex: '1F5FFF', group: 'deep' },
    { get name() { return tr('xh.teal', null, 'Teal'); }, hex: '00897B', group: 'deep' },
    { get name() { return tr('xh.forestGreen', null, 'Forest green'); }, hex: '1B8A3A', group: 'deep' },
    { get name() { return tr('xh.black', null, 'Black'); }, hex: '000000', group: 'deep' },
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
    if (typeof input !== 'string') return fail(tr('xh.pasteACrosshairCode', null, 'Paste a crosshair code first.'));
    const s = input.trim().replace(/^["'`]+|["'`]+$/g, '').replace(/\s+/g, '');
    if (!s) return fail(tr('xh.pasteACrosshairCode', null, 'Paste a crosshair code first.'));
    if (s.length > 2000) return fail(tr('xh.thatIsTooLong', null, 'That is too long to be a crosshair code.'));
    const tokens = s.split(';');
    while (tokens.length > 1 && tokens[tokens.length - 1] === '') tokens.pop();
    if (!/^\d+$/.test(tokens[0])) return fail(tr('xh.thatDoesntLookLike', null, 'That doesn\'t look like a VALORANT crosshair code. Codes start with 0;P;…'));
    const xh = defaults();
    const warnings = [];
    const unknown = [];
    xh.version = tokens[0];
    if (xh.version !== '0') warnings.push(tr('xh.thisCodeSaysIt', { version: xh.version }, 'This code says it is format {version}; Entry knows format 0, so some parts may look different.'));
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
      if (!/^[a-z0-9]{1,4}$/i.test(tok)) return fail(tr('xh.theCodeHasAn', { v: tok.slice(0, 20) }, 'The code has an unexpected part: "{v}".'));
      const val = tokens[i + 1];
      if (val === undefined || val === '') {
        warnings.push(tr('xh.hasNoValueAnd', { tok: tok }, '"{tok}" has no value and was skipped.'));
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
    const bad = () => warnings.push(tr('xh.hasAnOddValue', { key: key, v: val.slice(0, 12) }, '"{key}" has an odd value ({v}) and was skipped.'));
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

  /** Popular pro crosshairs. Codes are the players' published VALORANT profile codes, as listed on
   * prosettings.net/blog/best-valorant-crosshair-codes and dotesports.com (Sinatraa), checked Dec 2026.
   * Each parses with no warnings; a few carry keys the game ignores, so toCode may write them shorter. */
  const PRESETS = [
    { id: 'tenz', name: 'Tenz', get note() { return tr('xh.theCyanCross', null, 'The 1-4-2-2 cyan cross'); }, code: '0;P;c;5;h;0;0l;4;0o;2;0a;1;1b;0' },
    { id: 'sinatraa', name: 'Sinatraa', get note() { return tr('xh.cyanCrossWithFull', null, 'Cyan cross with full outlines and short outer lines'); }, code: '0;s;1;P;c;5;o;1;0t;1;0l;3;0a;1;0f;0;1t;0;1l;1;1o;1;1a;1;1m;0;1f;0' },
    { id: 'scream', name: 'ScreaM', get note() { return tr('xh.bigOutlinedCyanDot', null, 'Big outlined cyan dot'); }, code: '0;s;1;P;c;5;o;1;d;1;z;3;f;0;0t;6;0l;0;0a;1;0f;0;1b;0;S;c;6;s;0.949;o;1' },
    { id: 'aspas', name: 'aspas', get note() { return tr('xh.cyanCrossNoGap', null, 'Cyan cross, no gap, outlined'); }, code: '0;s;1;P;c;5;o;1;0l;4;0v;3;0g;1;0o;0;0a;1;0f;0;1b;0;S;c;0;s;1.2;o;1' },
    { id: 'demon1', name: 'Demon1', get note() { return tr('xh.plainWhiteDot', null, 'Plain white dot'); }, code: '0;s;1;P;o;1;d;1;m;1;0b;0;1b;0' },
    { id: 'chronicle', name: 'Chronicle', get note() { return tr('xh.smallOutlinedCross', null, 'Small outlined cross'); }, code: '0;P;c;7;o;1;f;0;0t;1;0l;3;0v;3;0g;1;0o;2;0a;1;0f;0;1b;0' },
    { id: 'jinggg', name: 'Jinggg', get note() { return tr('xh.cyanNoGapCross', null, 'Cyan no-gap cross'); }, code: '0;s;1;P;c;5;u;000000FF;h;0;0l;4;0v;4;0o;0;0a;1;0f;0;1b;0;S;c;5;t;000000FF;s;0;o;1' },
    { id: 'derke', name: 'Derke', get note() { return tr('xh.dotWithLongInner', null, 'Dot with long inner lines and dynamic outer lines'); }, code: '0;P;c;8;b;1;t;1;o;1;z;2;a;1;0t;2;0l;6;0v;6;0o;3;0a;0.8;0s;1;0e;1;1t;2;1l;2;1v;2;1o;10;1a;0.35;1s;1;1e;1;u;FFFFFF;d;1;h;1;0g;0;1g;0;0f;0;1f;1;0m;0;1m;1;0b;0;1b;0;m;0' },
  ];

  /** Saved list (pure): newest first, unique names (case-insensitive), at most 40. */
  function upsertSaved(list, name, code, now) {
    const clean = String(name || '').trim().slice(0, 40);
    if (!clean) return { ok: false, error: tr('xh.giveTheCrosshairA', null, 'Give the crosshair a name first.') };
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
  // Dec 2026). A picture that can't be loaded is left out; if none load, a plain neutral background.
  const MAP_BASE = 'https://media.valorant-api.com/maps/';
  const SCENES = [
    { id: 'ascent', name: 'Ascent', img: MAP_BASE + '7eaecc1b-4337-bbf6-6ab9-04b8f06b3319/splash.png' },
    { id: 'icebox', name: 'Icebox', img: MAP_BASE + 'e2ad5c54-4114-a870-9641-8ea21279579a/splash.png' },
    { id: 'lotus', name: 'Lotus', img: MAP_BASE + '2fe4ed3a-450a-948b-6d6b-e89a78e680a9/splash.png' },
    { id: 'bind', name: 'Bind', img: MAP_BASE + '2c9d57ec-4431-9c5e-2939-8f9ef6dd5cba/splash.png' },
    { id: 'haven', name: 'Haven', img: MAP_BASE + '2bee0dc9-4ffe-519b-1cbd-7fbe763a6047/splash.png' },
  ];
  /** Shown only when no map picture loads: no drawn art, just a flat neutral grey. */
  const PLAIN = { id: 'plain', get name() { return tr('xh.plainBackground', null, 'Plain background'); }, plain: true };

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
    PLAIN,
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
    const list = SCENES.filter((s) => !mapFailed.has(s.id));
    return list.length ? list : [PLAIN];
  }
  function currentScene() {
    const list = scenesShown();
    return list.find((s) => s.id === sceneId) || list[0];
  }

  // The strip's little pictures: the map's small banner (456 x 100), not the 1920 x 1080 picture.
  // Five of those behind 86-pixel tiles were about 15 MB to download and 70 MB in memory. One that
  // doesn't load takes its scene off the strip, once.
  function tileScene(s) {
    if (!s.img || mapFailed.has(s.id)) return sceneLayer(PLAIN);
    const img = document.createElement('img');
    img.className = 'xc-scene';
    img.alt = '';
    img.decoding = 'async';
    img.src = s.img.replace(/splash\.png$/, 'listviewicon.png');
    img.addEventListener('error', () => {
      if (mapFailed.has(s.id)) return;
      mapFailed.add(s.id);
      if (root && root.isConnected) drawScenes();
    });
    return img;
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
    const el = svg('svg', { class: 'xc-xh', width: size, height: size, viewBox: `0 0 ${size} ${size}`, 'shape-rendering': 'crispEdges', role: 'img', 'aria-label': label || tr('nav.crosshair', null, 'Crosshair') }, g);
    el.style.setProperty('--half', c + 'px');
    return el;
  }

  /** A small fitted picture of a crosshair for preset and saved rows (not true size). */
  function thumbSvg(x, label) {
    const e = Math.max(4, extent(x));
    const z = Math.max(1, Math.min(3, Math.floor(18 / e) || 1));
    return crosshairSvg(x, z, label);
  }

  // a scene layer: the map picture or a plain neutral background, filling a 1920 x 1080 frame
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
    // a plain neutral background (never generated pictures)
    const el = document.createElement('div');
    el.className = 'xc-scene xc-scene-plain';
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
        text: z === 1 ? tr('xh.realSize', null, 'Real size') : tr('xh.zoom', { z: z }, 'Zoom {z}×'),
        title: z === 1 ? tr('xh.howBigItLooks', null, 'How big it looks in the game on a 1080p screen') : tr('xh.timesBiggerToCheck', { z: z }, '{z} times bigger, to check the pixels'),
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
    $.strip = h('div', { class: 'xc-strip', role: 'group', 'aria-label': tr('xh.scenes', null, 'Scenes') });

    // presets
    $.presets = h(
      'div',
      { class: 'xc-presets', role: 'group', 'aria-label': tr('xh.proCrosshairs', null, 'Pro crosshairs') },
      PRESETS.map((p) => {
        const px = parseCode(p.code).crosshair;
        const b = h(
          'button',
          { class: 'xc-preset', type: 'button', 'data-preset': p.id, title: tr('xh.sCrosshair', { name: p.name, v: p.note ? ' — ' + p.note : '' }, '{name}’s crosshair{v}'), onclick: () => usePreset(p) },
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
      { class: 'seg xc-style', role: 'group', 'aria-label': tr('xh.style', null, 'Style') },
      [
        ['dot', tr('xh.dot', null, 'Dot')],
        ['cross', tr('xh.cross', null, 'Cross')],
        ['crossdot', tr('xh.crossWithDot', null, 'Cross with dot')],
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
          const title = c.group === 'game' ? c.name : tr('xh.customColour', { name: c.name, hex: c.hex }, '{name} (custom colour #{hex})');
          const b = h('button', { class: 'xc-swatch', type: 'button', title, 'aria-label': c.name, vars: { '--sw': '#' + c.hex }, onclick: () => change(setSwatch(xh, i)) });
          syncs.push(() => b.setAttribute('aria-pressed', String(swatchOf(xh) === i)));
          return b;
        })
      );
    const picker = h('input', { type: 'color', class: 'xc-picker', 'aria-label': tr('xh.pickYourOwnColour', null, 'Pick your own colour'), title: tr('xh.pickYourOwnColour', null, 'Pick your own colour') });
    picker.addEventListener('input', () => {
      const hex = normalHex(picker.value);
      if (!hex) return;
      const alpha = (normalHex(xh.custom) || 'FFFFFFFF').slice(6);
      change(Object.assign(clone(xh), { color: CUSTOM, custom: hex.slice(0, 6) + alpha }));
    });
    const customWrap = h('label', { class: 'xc-swatch xc-swatch-custom', title: tr('xh.pickYourOwnColour', null, 'Pick your own colour') }, picker);
    const hexIn = h('input', { type: 'text', class: 'xc-hex', maxlength: 9, spellcheck: 'false', 'aria-label': tr('xh.colourAsAHex', null, 'Colour as a hex code'), placeholder: '#FF4FA3' });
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

    const sizeCtl = simpleSlider(tr('xh.size', null, 'Size'), 'size', tr('xh.howLongEachLine', null, 'How long each line is'), SIMPLE.size);
    const thickCtl = simpleSlider(tr('xh.thickness', null, 'Thickness'), 'thickness', tr('xh.howWideTheLines', null, 'How wide the lines are'), SIMPLE.thickness);
    const gapCtl = simpleSlider(tr('xh.gap', null, 'Gap'), 'gap', tr('xh.spaceBetweenTheCentre', null, 'Space between the centre and the lines'), SIMPLE.gap);
    syncs.push(() => {
      const st = styleOf(xh);
      const dotOnly = st === 'dot';
      sizeCtl.label.title = dotOnly ? tr('xh.howBigTheDot', null, 'How big the dot is') : tr('xh.howLongEachLine', null, 'How long each line is');
      thickCtl.row.hidden = dotOnly;
      gapCtl.row.hidden = dotOnly;
    });
    const outlineSw = h('input', { type: 'checkbox', class: 'switch', id: 'xc-outline' });
    outlineSw.addEventListener('change', () => change(setSimple(xh, 'outline', outlineSw.checked)));
    const outlineState = h('span', { class: 'muted', text: tr('xh.on', null, 'On') });
    syncs.push(() => {
      outlineSw.checked = !!xh.outlines;
      outlineState.textContent = xh.outlines ? tr('xh.on', null, 'On') : tr('xh.off', null, 'Off');
    });
    const olThickCtl = simpleSlider(tr('xh.thickness', null, 'Thickness'), 'outlineThickness', tr('xh.howWideTheBlack', null, 'How wide the black edge is'), SIMPLE.outlineThickness, { sub: true, enabled: () => xh.outlines });
    const olOpacityCtl = simpleSlider(tr('xh.opacity', null, 'Opacity'), 'outlineOpacity', tr('xh.howDarkTheBlack', null, 'How dark the black edge is'), SIMPLE.outlineOpacity, { sub: true, enabled: () => xh.outlines, show: (v) => Math.round(v * 100) + '%' });

    $.simple = h(
      'div',
      { class: 'xc-simple' },
      ctlRow(tr('xh.style', null, 'Style'), null, styleSeg),
      ctlRow(
        tr('xh.colour', null, 'Colour'),
        null,
        h(
          'div',
          { class: 'xc-colours' },
          h('div', { class: 'xc-swatches' }, swatchRow('game', tr('xh.gameColours', null, 'Game colours')), swatchRow('pastel', tr('xh.pastels', null, 'Pastels')), swatchRow('deep', tr('xh.deeperShades', null, 'Deeper shades'))),
          h('div', { class: 'xc-custom' }, customWrap, hexIn)
        ),
        'xc-ctl-top'
      ),
      sizeCtl.row,
      thickCtl.row,
      gapCtl.row,
      ctlRow(tr('xh.outline', null, 'Outline'), tr('xh.aBlackEdgeThat', null, 'A black edge that helps on bright walls'), h('label', { class: 'xc-switch', for: 'xc-outline' }, outlineSw, outlineState)),
      olThickCtl.row,
      olOpacityCtl.row
    );

    // advanced
    $.advanced = h(
      'details',
      { class: 'xc-adv' },
      h('summary', null, h('span', { text: tr('xh.advanced', null, 'Advanced') }), h('span', { class: 'muted xc-adv-sub', text: tr('xh.centreDotAndLine', null, 'Centre dot and line settings from the game') })),
      h(
        'div',
        { class: 'xc-adv-cols' },
        h(
          'div',
          { class: 'xc-adv-col' },
          h('h4', { text: tr('xh.centreDot', null, 'Centre dot') }),
          advToggle(tr('xh.showDot', null, 'Show dot'), () => xh.dot, (x, v) => (x.dot = v)),
          advSlider(tr('xh.opacity', null, 'Opacity'), () => xh.dotOpacity, (x, v) => (x.dotOpacity = v), RANGES.dotOpacity, () => xh.dot),
          advSlider(tr('xh.size', null, 'Size'), () => xh.dotThickness, (x, v) => (x.dotThickness = v), RANGES.dotThickness, () => xh.dot)
        ),
        lineCol(tr('xh.innerLines', null, 'Inner lines'), 'inner'),
        lineCol(tr('xh.outerLines', null, 'Outer lines'), 'outer')
      ),
      h('p', { class: 'note', text: tr('xh.anythingElseInA', null, 'Anything else in a pasted code (fade, firing and movement error, ADS and sniper crosshairs) is kept exactly as it was and copied back with the rest. The preview shows the crosshair standing still.') })
    );

    // code
    $.codeOut = h('input', { class: 'xc-code-out', type: 'text', readonly: true, spellcheck: 'false', 'aria-label': tr('xh.yourCrosshairCode', null, 'Your crosshair code') });
    $.copyStatus = h('p', { class: 'xc-status', role: 'status', 'aria-live': 'polite' });
    const copyBtn = h('button', { class: 'btn xc-copy', type: 'button', text: tr('xh.copyCode', null, 'Copy code'), onclick: copyCode });
    $.pasteIn = h('input', { class: 'xc-paste-in', type: 'text', spellcheck: 'false', autocomplete: 'off', placeholder: tr('xh.pressCtrlVTo', null, 'Press Ctrl+V to paste a code'), 'aria-label': tr('xh.crosshairCodeToLoad', null, 'Crosshair code to load') });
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
    $.pasteBox = h('div', { class: 'xc-paste', hidden: true }, $.pasteIn, h('button', { class: 'btn btn-quiet', type: 'button', text: tr('xh.load', null, 'Load'), onclick: loadPasted }));
    const pasteBtn = h('button', {
      class: 'btn btn-quiet',
      type: 'button',
      text: tr('xh.pasteACode', null, 'Paste a code'),
      onclick: () => {
        $.pasteBox.hidden = false;
        $.pasteIn.focus();
      },
    });

    // saved
    $.nameIn = h('input', { class: 'xc-name', type: 'text', maxlength: 40, placeholder: tr('xh.nameItEG', null, 'Name it, e.g. Main'), 'aria-label': tr('xh.nameForThisCrosshair', null, 'Name for this crosshair') });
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
      h('div', { class: 'section-head xc-head' }, h('h2', { text: tr('nav.crosshair', null, 'Crosshair') }), h('div', { class: 'seg xc-zoom', role: 'group', 'aria-label': tr('xh.previewSize', null, 'Preview size') }, $.zoomBtns)),
      h(
        'div',
        { class: 'xc-body' },
        h(
          'div',
          { class: 'xc-left' },
          h('div', { class: 'xc-preview' }, $.stage, $.strip),
          h(
            'section',
            { class: 'xc-code', 'aria-label': tr('xh.crosshairCode', null, 'Crosshair code') },
            h('div', { class: 'xc-code-row' }, $.codeOut, copyBtn, pasteBtn),
            h('p', { class: 'xc-how' }, h('strong', { text: tr('xh.inValorant', null, 'In VALORANT: ') }), tr('xh.settingsCrosshairImportProfile', null, 'Settings → Crosshair → Import profile code, paste, then Import.')),
            $.copyStatus,
            $.pasteBox,
            $.pasteStatus
          )
        ),
        h(
          'div',
          { class: 'xc-right' },
          h('section', { class: 'xc-section' }, h('div', { class: 'xc-sub-head' }, h('h3', { text: tr('xh.proCrosshairs', null, 'Pro crosshairs') })), $.presets),
          h('section', { class: 'xc-section' }, h('div', { class: 'xc-sub-head' }, h('h3', { text: tr('xh.adjust', null, 'Adjust') })), $.simple, $.advanced),
          h(
            'section',
            { class: 'xc-section' },
            h('div', { class: 'xc-sub-head' }, h('h3', { text: tr('xh.savedCrosshairs', null, 'Saved crosshairs') })),
            h('div', { class: 'xc-save-row' }, $.nameIn, h('button', { class: 'btn btn-quiet', type: 'button', text: tr('xh.saveThisOne', null, 'Save this one'), onclick: saveCurrent })),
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
        advToggle(tr('xh.show', null, 'Show'), () => L().show, (x, v) => (x[key].show = v)),
        advSlider(tr('xh.opacity', null, 'Opacity'), () => L().opacity, (x, v) => (x[key].opacity = v), RANGES.opacity, on),
        advSlider(tr('xh.length', null, 'Length'), () => L().length, (x, v) => (x[key].length = v), RANGES.length, on),
        advToggle(tr('xh.ownVerticalLength', null, 'Own vertical length'), () => L().splitVertical, (x, v) => {
          x[key].splitVertical = v;
          if (v) x[key].vertical = x[key].length;
        }),
        advSlider(tr('xh.vertical', null, 'Vertical'), () => L().vertical, (x, v) => (x[key].vertical = v), RANGES.vertical, () => on() && L().splitVertical),
        advSlider(tr('xh.thickness', null, 'Thickness'), () => L().thickness, (x, v) => (x[key].thickness = v), RANGES.thickness, on),
        advSlider(tr('xh.gap', null, 'Gap'), () => L().offset, (x, v) => (x[key].offset = v), RANGES.offset, on)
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
    $.stageXh.replaceChildren(crosshairSvg(xh, zoom, tr('xh.crosshairOver', { name: scene.name }, 'Crosshair over {name}')));
    $.stageLabel.textContent = `${scene.name}, ${zoom === 1 ? tr('xh.realSize2', null, 'real size') : zoom + tr('xh.zoom2', null, '× zoom')}`;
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
            title: tr('xh.showTheCrosshairOver', { name: s.name }, 'Show the crosshair over {name}'),
            onclick: () => {
              sceneId = s.id;
              persistSoon();
              $.strip.querySelectorAll('.xc-tile').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.scene === s.id)));
              drawStage();
            },
          },
          h('span', { class: 'xc-tile-scene' }, tileScene(s)),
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
    $.strip.querySelectorAll('.xc-tile-xh').forEach((el) => el.replaceChildren(crosshairSvg(xh, 1, tr('nav.crosshair', null, 'Crosshair'))));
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
    flash($.copyStatus, ok ? tr('xh.copiedNowPasteIt', null, 'Copied. Now paste it in VALORANT.') : tr('xh.couldntCopyByItself', null, 'Couldn\'t copy by itself. The code is selected: press Ctrl+C.'), ok ? 'good' : 'bad');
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
    const notes = [tr('xh.loaded', null, 'Loaded.')];
    if (r.unknown.length || r.crosshair.tail.length || r.crosshair.head.length) notes.push(tr('xh.settingsThisPageDoesnt', null, 'Settings this page doesn’t show are kept and copied back as they were.'));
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
    flash($.saveStatus, r.replaced ? tr('xh.updated', { name: r.list[0].name }, 'Updated “{name}”.') : tr('xh.saved', { name: r.list[0].name }, 'Saved “{name}”.'), 'good');
    $.nameIn.value = '';
    drawSaved();
  }

  function drawSaved() {
    const { h } = UI();
    if (!state.saved.length) {
      $.saved.replaceChildren(h('p', { class: 'muted xc-none', text: tr('xh.nothingSavedYetName', null, 'Nothing saved yet. Name the crosshair and press Save; it stays on this PC.') }));
      return;
    }
    $.saved.replaceChildren(
      ...state.saved.map((item) => {
        const r = parseCode(item.code);
        const codeEl = h('input', { type: 'text', class: 'xc-row-code', readonly: true, value: item.code, tabindex: '-1', 'aria-label': tr('xh.code', { name: item.name }, '{name} code') });
        let armed = false;
        const del = h('button', { class: 'btn btn-quiet xc-small xc-del', type: 'button', text: tr('bd.delete', null, 'Delete'), 'aria-label': tr('xh.delete', { name: item.name }, 'Delete {name}') });
        del.addEventListener('click', () => {
          if (!armed) {
            armed = true;
            del.textContent = tr('xh.sure', null, 'Sure?');
            del.classList.add('xc-armed');
            return;
          }
          state.saved = state.saved.filter((x) => x.name !== item.name);
          persist();
          flash($.saveStatus, tr('xh.deleted', { name: item.name }, 'Deleted “{name}”.'), 'good');
          drawSaved();
        });
        del.addEventListener('blur', () => {
          armed = false;
          del.textContent = tr('bd.delete', null, 'Delete');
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
              text: tr('xh.use', null, 'Use'),
              'aria-label': tr('xh.use2', { name: item.name }, 'Use {name}'),
              onclick: () => {
                if (!r.ok) return flash($.saveStatus, tr('xh.couldNotBeRead', { name: item.name }, '“{name}” could not be read.'), 'bad');
                change(r.crosshair);
                flash($.saveStatus, tr('xh.nowShowing', { name: item.name }, 'Now showing “{name}”.'), 'good');
              },
            }),
            h('button', {
              class: 'btn btn-quiet xc-small',
              type: 'button',
              text: tr('ar.copy', null, 'Copy'),
              'aria-label': tr('xh.copyTheCodeFor', { name: item.name }, 'Copy the code for {name}'),
              onclick: async () => {
                const ok = await copyText(item.code, codeEl);
                flash($.saveStatus, ok ? tr('xh.copied', { name: item.name }, 'Copied “{name}”.') : tr('xh.couldntCopyByItself2', null, 'Couldn\'t copy by itself. Select the code and press Ctrl+C.'), ok ? 'good' : 'bad');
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
    }
    paintZoom();
    paintAll();
    return root;
  }

  // A new language: the page is built again (app.js draws it a tick later).
  window.addEventListener('scout:lang', () => {
    root = null;
  });
  window.ScoutCrosshair = { view, Logic };
})();
