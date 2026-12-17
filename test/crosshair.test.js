'use strict';
// Checks for the Crosshair page's pure logic (src/ui/crosshair.js).
//   node test/crosshair.test.js
// The parser and serializer checks are carried over from the earlier Crosshair studio.
const assert = require('node:assert/strict');
const X = require('../src/ui/crosshair.js');

let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log('ok ' + name);
  } catch (e) {
    failed++;
    console.log('FAIL ' + name + '\n  ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n  ') : e));
  }
}

test('default code is "0" and parses to defaults', () => {
  assert.equal(X.toCode(X.defaults()), '0');
  const r = X.parseCode('0');
  assert.ok(r.ok);
  assert.deepEqual(r.crosshair, X.defaults());
});

test('parses the common cyan code', () => {
  const r = X.parseCode('0;P;c;5;h;0;0l;4;0o;2;0a;1;0f;0;1b;0');
  assert.ok(r.ok);
  const x = r.crosshair;
  assert.equal(x.color, 5);
  assert.equal(x.outlines, false);
  assert.equal(x.inner.length, 4);
  assert.equal(x.inner.offset, 2);
  assert.equal(x.inner.opacity, 1);
  assert.equal(x.inner.thickness, 2);
  assert.equal(x.outer.show, false);
  assert.deepEqual(x.inner.extra, [['f', '0']]);
  assert.deepEqual(r.unknown, ['0f']);
});

test('round-trips real-world codes unchanged', () => {
  const codes = [
    '0;P;c;5;h;0;0l;4;0o;2;0a;1;0f;0;1b;0',
    '0;P;c;5;h;0;f;0;0l;4;0o;2;0a;1;0f;0;1b;0',
    '0;P;c;5;h;0;f;0;0t;1;0l;5;0o;1;0a;1;0f;0;1t;3;1l;3;1o;2;1a;0.3;1m;0;1f;0',
    '0;P;c;7;o;1;f;0;s;0;0t;1;0l;4;0o;0;0a;1;0f;0;1b;0',
    '0;P;c;1;o;1;d;1;z;3;f;0;0t;1;0l;2;0a;1;0f;0;1b;0',
    '0;P;c;7;h;0;m;1;0l;5;0o;0;0a;1;0f;0;1b;0',
    '0;P;c;5;h;0;f;0;0l;4;0o;2;0a;1;0f;0;1b;0;S;c;1;o;1',
    '0;s;1;P;c;1;h;0;0l;3;0o;1;0a;1;0f;0;1b;0;A;c;7;0b;0;S;d;0',
    '0;P;c;8;u;FF4FA3FF;o;1;0t;1;0l;3;0o;2;0a;1;0f;0;1b;0',
    '0;P;0l;4;0v;8;0g;1;0o;2',
  ];
  for (const c of codes) {
    const r = X.parseCode(c);
    assert.ok(r.ok, c);
    assert.equal(X.toCode(r.crosshair), c);
  }
});

test('pro presets all parse with no warnings and survive a re-save', () => {
  assert.equal(X.PRESETS.length, 8);
  for (const e of X.PRESETS) {
    const r = X.parseCode(e.code);
    assert.ok(r.ok, e.name);
    assert.deepEqual(r.warnings, [], e.name);
    const again = X.parseCode(X.toCode(r.crosshair));
    assert.ok(again.ok, e.name);
    assert.equal(X.toCode(again.crosshair), X.toCode(r.crosshair), e.name);
  }
});

test('serializer writes only non-default values', () => {
  const x = X.defaults();
  x.color = 6;
  x.outlineOpacity = 1;
  x.dot = true;
  x.dotThickness = 4;
  x.inner.length = 3;
  x.outer.show = false;
  assert.equal(X.toCode(x), '0;P;c;6;o;1;d;1;z;4;0l;3;1b;0');
  x.outlines = false; // outline values are not written when outlines are off
  assert.equal(X.toCode(x), '0;P;c;6;h;0;d;1;z;4;0l;3;1b;0');
  x.dot = false; // nor dot values when the dot is off
  assert.equal(X.toCode(x), '0;P;c;6;h;0;0l;3;1b;0');
});

test('custom colour is written with c;8 and u RRGGBBAA', () => {
  const x = X.defaults();
  x.color = X.CUSTOM;
  x.custom = X.normalHex('#12abef');
  assert.equal(X.toCode(x), '0;P;c;8;u;12ABEFFF');
  assert.deepEqual(X.drawColor(x), { hex: '12ABEF', alpha: 1 });
  x.custom = '12ABEF80';
  assert.ok(Math.abs(X.drawColor(x).alpha - 128 / 255) < 1e-9);
  assert.deepEqual(X.drawColor(X.defaults()), { hex: 'FFFFFF', alpha: 1 });
});

test('normalHex accepts 3, 6 and 8 digits, rejects junk', () => {
  assert.equal(X.normalHex('#fff'), 'FFFFFFFF');
  assert.equal(X.normalHex('00ff00'), '00FF00FF');
  assert.equal(X.normalHex('00ff0080'), '00FF0080');
  assert.equal(X.normalHex('zzzzzz'), null);
  assert.equal(X.normalHex(''), null);
  assert.equal(X.normalHex(null), null);
});

test('decimals are written shortest, at most 3 places', () => {
  const x = X.defaults();
  x.inner.opacity = 0.333333;
  x.outer.opacity = 0.5;
  assert.equal(X.toCode(x), '0;P;0a;0.333;1a;0.5');
});

test('rejects things that are not codes', () => {
  for (const bad of ['', '   ', 'hello', 'P;c;5', '<script>;1', null, undefined, 42]) {
    const r = X.parseCode(bad);
    assert.equal(r.ok, false, String(bad));
    assert.ok(r.error.length > 0);
  }
  const r = X.parseCode('0;P;c;5;<img>;1');
  assert.equal(r.ok, false);
});

test('tolerates whitespace, quotes and trailing semicolons', () => {
  const r = X.parseCode('  "0;P;c;5;\n h;0;0l;4;" ');
  assert.ok(r.ok);
  assert.equal(X.toCode(r.crosshair), '0;P;c;5;h;0;0l;4');
});

test('bad values are skipped with a warning, the rest still loads', () => {
  const r = X.parseCode('0;P;c;12;h;maybe;0l;abc;0o;5;0a;7;u;nothex');
  assert.ok(r.ok);
  assert.equal(r.crosshair.color, 0);
  assert.equal(r.crosshair.outlines, true);
  assert.equal(r.crosshair.inner.length, 6);
  assert.equal(r.crosshair.inner.offset, 5);
  assert.equal(r.crosshair.inner.opacity, 1); // clamped to 0..1
  assert.equal(r.warnings.length, 4);
});

test('a key with no value at the end is skipped with a warning', () => {
  const r = X.parseCode('0;P;c;5;0l');
  assert.ok(r.ok);
  assert.equal(r.crosshair.color, 5);
  assert.equal(r.warnings.length, 1);
});

test('unknown version is accepted with a warning', () => {
  const r = X.parseCode('1;P;c;5');
  assert.ok(r.ok);
  assert.equal(r.warnings.length, 1);
  assert.equal(X.toCode(r.crosshair), '1;P;c;5');
});

test('editing keeps ADS / sniper sections and unknown keys', () => {
  const r = X.parseCode('0;s;1;P;c;1;f;0;0f;0;A;c;7;S;d;0');
  const x = r.crosshair;
  x.color = 4;
  x.inner.length = 2;
  assert.equal(X.toCode(x), '0;s;1;P;c;4;f;0;0l;2;0f;0;A;c;7;S;d;0');
});

test('shapes: default crosshair has 8 line rects with outlines, no dot', () => {
  const s = X.shapes(X.defaults());
  assert.equal(s.length, 8);
  assert.ok(s.every((r) => r.outline && r.outline.width === 1 && r.outline.opacity === 0.5));
  // first four are outer lines (offset 10, length 2), right arm first
  assert.deepEqual({ x: s[0].x, y: s[0].y, w: s[0].w, h: s[0].h }, { x: 10, y: -1, w: 2, h: 2 });
  // inner right arm: offset 3, length 6
  assert.deepEqual({ x: s[4].x, y: s[4].y, w: s[4].w, h: s[4].h }, { x: 3, y: -1, w: 6, h: 2 });
  // inner top arm
  assert.deepEqual({ x: s[6].x, y: s[6].y, w: s[6].w, h: s[6].h }, { x: -1, y: -9, w: 2, h: 6 });
  assert.equal(X.extent(X.defaults()), 13);
});

test('shapes: hidden lines, dot only, separate vertical length', () => {
  const r = X.parseCode('0;P;h;0;d;1;z;3;0b;0;1b;0');
  const s = X.shapes(r.crosshair);
  assert.equal(s.length, 1);
  assert.deepEqual({ x: s[0].x, w: s[0].w, outline: s[0].outline }, { x: -1.5, w: 3, outline: null });
  const v = X.parseCode('0;P;0l;4;0v;8;0g;1;1b;0').crosshair;
  const vs = X.shapes(v);
  assert.equal(vs[0].w, 4); // right arm uses length
  assert.equal(vs[2].h, 8); // top arm uses vertical length
  assert.equal(X.shapes(X.parseCode('0;P;0l;0;1t;0').crosshair).length, 0);
});

test('upsertSaved: names required, replaces case-insensitively, newest first, capped', () => {
  assert.equal(X.upsertSaved([], '  ', '0', 1).ok, false);
  let r = X.upsertSaved([], 'Main', '0', 1);
  assert.ok(r.ok);
  assert.equal(r.replaced, false);
  r = X.upsertSaved(r.list, 'Other', '0;P;c;5', 2);
  r = X.upsertSaved(r.list, 'main', '0;P;c;1', 3);
  assert.equal(r.replaced, true);
  assert.deepEqual(r.list.map((x) => x.name), ['main', 'Other']);
  let list = [];
  for (let i = 0; i < 45; i++) list = X.upsertSaved(list, 'n' + i, '0', i).list;
  assert.equal(list.length, 40);
  assert.equal(list[0].name, 'n44');
  assert.ok(X.upsertSaved(null, 'x', '0', 1).ok);
});


test('pixelRects: whole pixels, a 1-thick line is one pixel and a 2-thick line two', () => {
  const thin = X.parseCode('0;P;h;0;0t;1;0l;4;0o;2;1b;0').crosshair;
  const r = X.pixelRects(thin, 1);
  assert.equal(r.length, 4);
  for (const s of r) for (const k of ['x', 'y', 'w', 'h']) assert.ok(Number.isInteger(s[k]), k);
  assert.deepEqual({ x: r[0].x, y: r[0].y, w: r[0].w, h: r[0].h }, { x: 2, y: 0, w: 4, h: 1 }); // right arm
  assert.equal(r[2].w, 1); // top arm one pixel wide
  const def = X.pixelRects(X.defaults(), 1);
  assert.deepEqual({ x: def[4].x, y: def[4].y, w: def[4].w, h: def[4].h }, { x: 3, y: -1, w: 6, h: 2 });
  // left and right arms are mirror images around the centre pixel
  const left = def[5];
  assert.equal(left.x + left.w, -3);
  // zoom scales everything, outlines included
  const z3 = X.pixelRects(X.defaults(), 3);
  assert.deepEqual({ x: z3[4].x, w: z3[4].w, h: z3[4].h }, { x: 9, w: 18, h: 6 });
  assert.equal(z3[4].outline.width, 3);
  // a dot of size 3 stays 3 pixels
  const dot = X.pixelRects(X.parseCode('0;P;d;1;z;3;0b;0;1b;0').crosshair, 1);
  assert.equal(dot.length, 1);
  assert.equal(dot[0].w, 3);
  assert.equal(dot[0].h, 3);
});

test('styleOf reads Dot / Cross / Cross with dot', () => {
  assert.equal(X.styleOf(X.defaults()), 'cross');
  assert.equal(X.styleOf(X.parseCode('0;P;d;1;0b;0;1b;0').crosshair), 'dot');
  assert.equal(X.styleOf(X.parseCode('0;P;d;1').crosshair), 'crossdot');
  assert.equal(X.styleOf(X.parseCode('0;P;0b;0;1b;0').crosshair), 'none');
  // only outer lines still counts as a cross
  assert.equal(X.styleOf(X.parseCode('0;P;0b;0').crosshair), 'cross');
  // zero-length lines don't count
  assert.equal(X.styleOf(X.parseCode('0;P;d;1;0l;0;1b;0').crosshair), 'dot');
});

test('setStyle changes the real fields and never touches the input', () => {
  const start = X.parseCode('0;P;c;5;h;0;0l;3;0o;2;0a;1;1b;0').crosshair;
  const before = X.toCode(start);
  const dot = X.setStyle(start, 'dot');
  assert.equal(X.toCode(start), before);
  assert.equal(X.styleOf(dot), 'dot');
  assert.equal(X.toCode(dot), '0;P;c;5;h;0;d;1;0b;0;1b;0');
  // back to a cross: the old line sizes come back
  const cross = X.setStyle(dot, 'cross');
  assert.equal(X.toCode(cross), before);
  const both = X.setStyle(dot, 'crossdot');
  assert.equal(X.styleOf(both), 'crossdot');
  // from nothing at all, a cross gets a usable line
  const none = X.parseCode('0;P;0l;0;0b;0;1b;0').crosshair;
  const fromNone = X.setStyle(none, 'cross');
  assert.equal(X.styleOf(fromNone), 'cross');
  assert.ok(fromNone.inner.length > 0);
  // the ADS / sniper parts and unknown keys survive
  const keep = X.parseCode('0;s;1;P;c;1;f;0;0f;0;A;c;7;S;d;0').crosshair;
  assert.equal(X.toCode(X.setStyle(keep, 'dot')), '0;s;1;P;c;1;d;1;f;0;0b;0;0f;0;1b;0;A;c;7;S;d;0');
});

test('simple controls map onto the code fields', () => {
  let x = X.defaults();
  assert.deepEqual(X.simpleValues(x), { style: 'cross', size: 6, thickness: 2, gap: 3, outline: true, outlineThickness: 1, outlineOpacity: 0.5 });
  x = X.setSimple(x, 'size', 4);
  x = X.setSimple(x, 'thickness', 1);
  x = X.setSimple(x, 'gap', 2);
  x = X.setSimple(x, 'outline', false);
  assert.equal(X.toCode(x), '0;P;h;0;0t;1;0l;4;0o;2');
  // for a dot, Size is the dot's size (kept to the game's 1-6)
  let d = X.setStyle(X.defaults(), 'dot');
  d = X.setSimple(d, 'size', 4);
  assert.equal(d.dotThickness, 4);
  assert.equal(X.simpleValues(d).size, 4);
  assert.equal(X.setSimple(d, 'size', 50).dotThickness, 6);
  // a separate vertical length follows Size so the cross stays even
  const split = X.parseCode('0;P;0l;4;0v;8;0g;1').crosshair;
  assert.equal(X.setSimple(split, 'size', 5).inner.vertical, 5);
  // junk changes nothing
  assert.equal(X.toCode(X.setSimple(X.defaults(), 'gap', 'wide')), '0');
  assert.equal(X.toCode(X.setSimple(X.defaults(), 'gap', -2)), '0');
});

test('applyPreset keeps the ADS and sniper parts of what you had', () => {
  const had = X.parseCode('0;s;1;P;c;1;A;c;7;S;d;0').crosshair;
  const p = X.applyPreset(had, X.PRESETS.find((p) => p.id === 'tenz').code);
  assert.equal(X.toCode(p), '0;s;1;P;c;5;h;0;0l;4;0o;2;0a;1;1b;0;A;c;7;S;d;0');
  assert.equal(X.applyPreset(null, '0').color, 0);
  assert.equal(X.applyPreset(had, 'nonsense'), null);
});

test('presets are named pro crosshairs, incl. Tenz 1-4-2-2 and Sinatraa with outlines', () => {
  const by = (n) => X.parseCode(X.PRESETS.find((p) => p.name === n).code).crosshair;
  const t = by('Tenz');
  assert.equal(X.styleOf(t), 'cross');
  assert.equal(X.toCode(t), '0;P;c;5;h;0;0l;4;0o;2;0a;1;1b;0'); // cyan, no outline, inner 1 opacity, 4 long, 2 thick, 2 gap
  const s = by('Sinatraa');
  assert.equal(X.toCode(s).includes(';o;1;'), true); // full-opacity outlines
  assert.equal(X.styleOf(by('Demon1')), 'dot');
  assert.equal(new Set(X.PRESETS.map((p) => p.id)).size, X.PRESETS.length);
  for (const p of X.PRESETS) assert.ok(!/^(Dot|Classic|Small cross|Thin plus)$/.test(p.name));
});

test('stored page state is cleaned', () => {
  assert.deepEqual(X.parseStore(null), { current: null, saved: [], zoom: 1, scene: null });
  assert.deepEqual(X.parseStore('{oops'), { current: null, saved: [], zoom: 1, scene: null });
  const s = X.parseStore(JSON.stringify({ current: '0;P;c;5', zoom: 3, scene: 'icebox', saved: [{ name: ' Main ', code: '0', at: 5 }, { name: '', code: '0' }, { name: 'x' }, 7] }));
  assert.equal(s.current, '0;P;c;5');
  assert.equal(s.zoom, 3);
  assert.equal(s.scene, 'icebox');
  assert.deepEqual(s.saved, [{ name: 'Main', code: '0', at: 5 }]);
  const bad = X.parseStore(JSON.stringify({ current: 'hello', zoom: 7, scene: '../x' }));
  assert.equal(bad.current, null);
  assert.equal(bad.zoom, 1);
  assert.equal(bad.scene, null);
});

test('scenes are real map pictures only, with a plain fallback', () => {
  assert.ok(X.SCENES.length >= 3 && X.SCENES.length <= 5);
  for (const m of X.SCENES) assert.match(m.img, /^https:\/\/media\.valorant-api\.com\/maps\/[0-9a-f-]{36}\/splash\.png$/);
  assert.ok(!X.SCENES.some((s) => /sky|corridor|door/i.test(s.id + s.name) || s.draw));
  assert.equal(X.PLAIN.plain, true);
  assert.ok(!X.PLAIN.img);
});

test('outline thickness and opacity are simple controls that write the t and o keys', () => {
  let x = X.setSimple(X.defaults(), 'outlineThickness', 3);
  assert.equal(X.toCode(x), '0;P;t;3');
  x = X.setSimple(x, 'outlineOpacity', 1);
  assert.equal(X.toCode(x), '0;P;t;3;o;1');
  assert.equal(X.simpleValues(x).outlineThickness, 3);
  assert.equal(X.simpleValues(x).outlineOpacity, 1);
  // kept inside the game's ranges
  assert.equal(X.setSimple(X.defaults(), 'outlineThickness', 40).outlineThickness, 6);
  assert.equal(X.setSimple(X.defaults(), 'outlineThickness', 0).outlineThickness, 1);
  assert.equal(X.setSimple(X.defaults(), 'outlineOpacity', 3).outlineOpacity, 1);
  assert.equal(X.setSimple(X.defaults(), 'outlineOpacity', 0.35).outlineOpacity, 0.35);
  // junk changes nothing; with the outline off the values are kept but not written
  assert.equal(X.toCode(X.setSimple(X.defaults(), 'outlineOpacity', 'dark')), '0');
  assert.equal(X.toCode(X.setSimple(X.defaults(), 'outlineThickness', true)), '0');
  const off = X.setSimple(x, 'outline', false);
  assert.equal(X.toCode(off), '0;P;h;0');
  assert.equal(X.toCode(X.setSimple(off, 'outline', true)), '0;P;t;3;o;1');
  // the draw list follows
  assert.ok(X.shapes(x).every((r) => r.outline.width === 3 && r.outline.opacity === 1));
});

test('swatches: the game\'s eight, then pastels and deeper shades as custom colours', () => {
  const S = X.SWATCHES;
  assert.ok(S.length >= 16 && S.length <= 28);
  assert.equal(new Set(S.map((s) => s.hex)).size, S.length);
  assert.equal(new Set(S.map((s) => s.name)).size, S.length);
  for (const s of S) assert.match(s.hex, /^[0-9A-F]{6}$/);
  const game = S.filter((s) => s.group === 'game');
  assert.deepEqual(game.map((s) => s.index), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(game.map((s) => s.hex), X.COLORS.map((c) => c.hex));
  assert.ok(S.filter((s) => s.group === 'pastel').length >= 4);
  assert.ok(S.filter((s) => s.group === 'deep').length >= 4);
  for (const s of S) if (s.group !== 'game') assert.equal(s.index, X.CUSTOM);
  // pastels are light, deeper shades are not (rough brightness)
  const lum = (hex) => (0.299 * parseInt(hex.slice(0, 2), 16) + 0.587 * parseInt(hex.slice(2, 4), 16) + 0.114 * parseInt(hex.slice(4), 16)) / 255;
  for (const s of S) {
    if (s.group === 'pastel') assert.ok(lum(s.hex) > 0.75, s.name);
    if (s.group === 'deep') assert.ok(lum(s.hex) < 0.62, s.name);
  }
});

test('setSwatch / swatchOf: game colours use c, the others the custom colour', () => {
  const S = X.SWATCHES;
  const cyan = S.findIndex((s) => s.name === 'Cyan');
  const mint = S.findIndex((s) => s.name === 'Mint');
  const start = X.defaults();
  assert.equal(X.swatchOf(start), 0);
  let x = X.setSwatch(start, cyan);
  assert.equal(X.toCode(start), '0'); // the input is never changed
  assert.equal(X.toCode(x), '0;P;c;5');
  assert.equal(X.swatchOf(x), cyan);
  x = X.setSwatch(x, mint);
  assert.equal(X.toCode(x), '0;P;c;8;u;' + S[mint].hex + 'FF');
  assert.equal(X.swatchOf(x), mint);
  assert.deepEqual(X.drawColor(x), { hex: S[mint].hex, alpha: 1 });
  // every swatch round-trips through the code
  for (let i = 0; i < S.length; i++) {
    const c = X.toCode(X.setSwatch(X.defaults(), i));
    const r = X.parseCode(c);
    assert.ok(r.ok && r.warnings.length === 0, S[i].name);
    assert.equal(X.swatchOf(r.crosshair), i, S[i].name);
    assert.equal(X.toCode(r.crosshair), c);
  }
  // a custom colour that is no swatch, and one that only matches a game colour's hex
  assert.equal(X.swatchOf(X.parseCode('0;P;c;8;u;123456FF').crosshair), -1);
  assert.equal(X.swatchOf(X.parseCode('0;P;c;8;u;00FFFFFF').crosshair), -1);
  // a see-through custom colour keeps its transparency when another custom swatch is picked
  const faint = X.parseCode('0;P;c;8;u;12345680').crosshair;
  assert.equal(X.setSwatch(faint, mint).custom, S[mint].hex + '80');
  // going back to a game colour leaves the custom colour stored for later
  assert.equal(X.setSwatch(faint, cyan).custom, '12345680');
  // an index that doesn't exist changes nothing
  assert.equal(X.toCode(X.setSwatch(faint, 999)), X.toCode(faint));
});

if (failed) {
  console.log(`${failed} failed`);
  process.exit(1);
}
console.log('crosshair tests passed');
