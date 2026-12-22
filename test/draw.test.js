'use strict';
// node test/draw.test.js — Strategy board items added in 0.7.0 (src/ui/draw.js, pure parts)
const assert = require('node:assert/strict');
const D = require('../src/ui/draw');

const AG = '5f8d3a7f-467b-97f3-062c-13acf203c006';
// text boxes keep their size; bad sizes are dropped, the text stays
assert.deepEqual(Object.keys(D.sanitizeItem({ type: 'text', u: 0.5, v: 0.5, text: 'Hold A', w: 0.2, h: 0.08 })).sort(), ['color', 'h', 'id', 'text', 'type', 'u', 'v', 'w']);
assert.equal(D.sanitizeItem({ type: 'text', u: 0.5, v: 0.5, text: 'x', w: 5, h: 0.1 }).w, 0.9, 'too wide is cut to the map');
// abilities keep a direction (0–360), agents keep "dead"
assert.equal(D.sanitizeItem({ type: 'ability', agentId: AG, slot: 'X', u: 0.4, v: 0.4, ang: -90 }).ang, 270);
assert.equal(D.sanitizeItem({ type: 'ability', agentId: AG, slot: 'X', u: 0.4, v: 0.4, ang: 'up' }).ang, undefined);
assert.equal(D.sanitizeItem({ type: 'agent', agentId: AG, u: 0.4, v: 0.4, dead: true }).dead, true);
assert.equal(D.sanitizeItem({ type: 'agent', agentId: AG, u: 0.4, v: 0.4, dead: 'yes' }).dead, undefined);
// shapes: smokes are circles of about 4 m, walls and cones can be turned
assert.equal(D.abilityShape('Sky Smoke').kind, 'circle');
assert.ok(D.abilityShape('Dark Cover').m > 3.5 && D.abilityShape('Dark Cover').m < 5);
assert.ok(D.abilityShape('Lockdown').m > D.abilityShape('Orbital Strike').m);
assert.deepEqual([D.abilityShape('Rolling Thunder').kind, D.isTurnable(D.abilityShape('Rolling Thunder'))], ['cone', true]);
assert.equal(D.isTurnable(D.abilityShape('Toxic Screen')), true);
assert.equal(D.isTurnable(D.abilityShape('Nebula')), false);
assert.equal(D.abilityShape('Tailwind'), null);
assert.deepEqual(D.wrapLines('Rotate B after first pick', 10), ['Rotate B', 'after', 'first pick']);
assert.deepEqual(D.wrapLines('abcdefghijkl', 5), ['abcde', 'fghij', 'kl']);
// place names: kept inside the view and off each other, the important ones where they belong
{
  const view = { x: 0, y: 0, w: 100 };
  const labels = [{ x: 50, y: 50, w: 30, h: 6 }, { x: 52, y: 51, w: 30, h: 6, first: true }, { x: 1, y: 99, w: 30, h: 6 }];
  const out = D.spreadLabels(labels, view, 1);
  assert.deepEqual(out[1], { x: 52, y: 51 }, 'a site keeps its place');
  assert.ok(Math.abs(out[0].y - out[1].y) >= 6 || Math.abs(out[0].x - out[1].x) >= 30, 'the other one moves off it');
  out.forEach((p, i) => assert.ok(p.x - labels[i].w / 2 >= 0 && p.x + labels[i].w / 2 <= 100 && p.y - 3 >= 0 && p.y + 3 <= 100));
}
// the part of the view the map fills, turned with it, and never cutting off what was drawn
{
  const floor = { box: { u0: 0.1, v0: 0.2, u1: 0.9, v1: 0.7 } };
  assert.deepEqual(D.frame(null, 0), { x: 0, y: 0, w: 1000 });
  const f = D.frame(floor, 0);
  assert.ok(f.x <= 100 && f.x + f.w >= 900 && f.y <= 200 && f.y + f.w >= 700 && f.w < 900);
  const g = D.frame(floor, 1); // a quarter turn: x is 1 - v, y is u
  assert.ok(g.y <= 100 && g.y + g.w >= 900 && g.x <= 300 && g.x + g.w >= 800);
  const wide = D.frame(floor, 0, [[0.02, 0.5]]);
  assert.ok(wide.x <= 20);
}
console.log('draw tests passed');
