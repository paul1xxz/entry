'use strict';
// node test/grades.test.js — stat colours on the Matches page (src/ui/grades.js)
const assert = require('node:assert/strict');
const { GRADES, grade, gradeClass } = require('../src/ui/grades');

assert.deepEqual(Object.keys(GRADES), ['kd', 'acs', 'adr', 'hs', 'kast']);
for (const [kind, t] of Object.entries(GRADES)) {
  assert.ok(t.good > t.poor, kind);
  assert.equal(grade(kind, t.good), 'good', kind + ' at the good line');
  assert.equal(grade(kind, t.poor), 'avg', kind + ' at the poor line is still average');
  assert.equal(grade(kind, t.poor - 0.001), 'poor', kind);
}
assert.equal(grade('kd', 1.5), 'good');
assert.equal(grade('kd', 1.0), 'avg');
assert.equal(grade('kd', 0.6), 'poor');
assert.equal(grade('acs', 300), 'good');
assert.equal(grade('adr', 100), 'poor');
assert.equal(grade('hs', 0.31), 'good');
for (const bad of [null, undefined, NaN, Infinity, '1.5']) assert.equal(grade('kd', bad), 'avg');
assert.equal(grade('nope', 5), 'avg');
assert.equal(gradeClass('kd', 2), 'grade-good');
console.log('grades tests passed');
