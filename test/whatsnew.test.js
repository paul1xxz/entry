'use strict';
// node test/whatsnew.test.js — the "What's new" card (src/whatsnew.js)
const assert = require('node:assert/strict');
const { WHATSNEW, whatsNewFor } = require('../src/whatsnew');
const pkg = require('../package.json');

assert.ok(WHATSNEW.some((e) => e.version === pkg.version), 'the current version has a list');
const card = whatsNewFor(pkg.version, null);
assert.ok(card && card.items.length > 0);
assert.equal(whatsNewFor(pkg.version, '0.6.0').version, pkg.version);
assert.equal(whatsNewFor(pkg.version, pkg.version), null, 'dismissed: not shown again');
assert.equal(whatsNewFor('9.9.9', null), null, 'no list, no card');
assert.equal(whatsNewFor('', null), null);
for (const e of WHATSNEW) for (const t of e.items) assert.ok(typeof t === 'string' && t.length < 300);
console.log('whatsnew tests passed');
