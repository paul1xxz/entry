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
console.log('draw tests passed');
