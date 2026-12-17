'use strict';
// node test/feedback.test.js — the Feedback tab's GitHub link (src/feedback.js)
const assert = require('node:assert/strict');
const { feedbackUrl, REPO, MAX_BODY } = require('../src/feedback');

const r = feedbackUrl({ text: 'Store pictures are cut off\nOn the Classic skins.', version: '0.7.0' });
assert.equal(r.ok, true);
const u = new URL(r.url);
assert.equal(u.origin + u.pathname, `https://github.com/${REPO}/issues/new`);
assert.equal(u.searchParams.get('title'), 'Feedback: Store pictures are cut off');
assert.equal(u.searchParams.get('body'), 'Store pictures are cut off\nOn the Classic skins.\n\n---\nScoutboard 0.7.0');
assert.deepEqual(feedbackUrl({ text: '   ' }), { ok: false, code: 'EMPTY', message: 'Write something first.' });
assert.equal(new URL(feedbackUrl({ text: 'x', version: 'evil<script>' }).url).searchParams.get('body'), 'x');
const long = feedbackUrl({ text: 'a'.repeat(MAX_BODY * 2) });
assert.equal(new URL(long.url).searchParams.get('body').length, MAX_BODY);
assert.equal(new URL(feedbackUrl({ text: 'hi\u0000\u0007 there' }).url).searchParams.get('body'), 'hi there');
assert.equal(feedbackUrl({ text: 'x', title: 'My title' }).title, 'My title');
console.log('feedback tests passed');
