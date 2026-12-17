'use strict';
// Standalone checks for the UI languages (src/ui/i18n.js).
//   node test/i18n.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const I = require('../src/ui/i18n');

let failed = false;
const test = (name, fn) => {
  try {
    fn();
    console.log('ok', name);
  } catch (err) {
    failed = true;
    console.error('FAILED', name);
    console.error(err);
  }
};
const vars = (s) => (String(s).match(/\{\w+\}/g) || []).sort().join(',');

test('seventeen languages, including the nine added in 1.1.0', () => {
  assert.deepEqual(I.CODES, ['en', 'es', 'pt-BR', 'fr', 'de', 'ja', 'ko', 'tr', 'ru', 'pl', 'it', 'vi', 'th', 'id', 'zh-TW', 'zh-CN', 'ar']);
  for (const c of I.CODES) assert.ok(I.NAMES[c], c + ' has a name');
  assert.equal(new Set(Object.values(I.NAMES)).size, I.CODES.length, 'every name is different');
});

test('Arabic is right to left; every other language left to right', () => {
  assert.deepEqual(I.RTL, ['ar']);
  assert.equal(I.dirOf('ar'), 'rtl');
  for (const c of I.CODES.filter((x) => x !== 'ar')) assert.equal(I.dirOf(c), 'ltr', c);
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'i18n.js'), 'utf8');
  assert.ok(/documentElement\.dir = dirOf\(lang\)/.test(src), 'the page direction follows the language');
});

test('translations are really translated: no new language is just the English text', () => {
  const en = I.STRINGS.en;
  for (const c of ['ru', 'pl', 'it', 'vi', 'th', 'id', 'zh-TW', 'zh-CN', 'ar']) {
    const same = Object.keys(en).filter((k) => I.STRINGS[c][k] === en[k] && !/VALORANT|Neon Rush|\{/.test(en[k]));
    assert.ok(same.length <= 8, `${c}: ${same.length} untranslated (${same.slice(0, 8).join(', ')})`);
  }
  assert.notEqual(I.STRINGS['zh-TW']['nav.settings'], I.STRINGS['zh-CN']['nav.settings'], 'Traditional and Simplified differ');
});

test('every language has every key, none empty, with the same {placeholders} as English', () => {
  const keys = Object.keys(I.STRINGS.en);
  assert.ok(keys.length > 80);
  for (const c of I.CODES) {
    const d = I.STRINGS[c];
    assert.deepEqual(Object.keys(d).sort(), keys.slice().sort(), c + ' has exactly the English keys');
    for (const k of keys) {
      assert.equal(typeof d[k], 'string', `${c} ${k} is text`);
      assert.ok(d[k].trim().length > 0, `${c} ${k} is not empty`);
      assert.equal(vars(d[k]), vars(I.STRINGS.en[k]), `${c} ${k} keeps the placeholders`);
    }
  }
});

test('the Windows language picks the translation, else English', () => {
  assert.equal(I.pick(['de-DE', 'en-US']), 'de');
  assert.equal(I.pick(['pt-PT']), 'pt-BR');
  assert.equal(I.pick(['pt_BR']), 'pt-BR');
  assert.equal(I.pick(['ja']), 'ja');
  assert.equal(I.pick(['ko-KR']), 'ko');
  assert.equal(I.pick(['tr-TR']), 'tr');
  assert.equal(I.pick(['es-MX']), 'es');
  assert.equal(I.pick(['fr-CA']), 'fr');
  assert.equal(I.pick(['ru-RU', 'zh-CN']), 'ru');
  assert.equal(I.pick(['pl-PL']), 'pl');
  assert.equal(I.pick(['it-IT']), 'it');
  assert.equal(I.pick(['vi-VN']), 'vi');
  assert.equal(I.pick(['th-TH']), 'th');
  assert.equal(I.pick(['id-ID']), 'id');
  assert.equal(I.pick(['in-ID']), 'id');
  assert.equal(I.pick(['zh-TW']), 'zh-TW');
  assert.equal(I.pick(['zh-HK']), 'zh-TW');
  assert.equal(I.pick(['zh-Hant-TW']), 'zh-TW');
  assert.equal(I.pick(['zh-CN']), 'zh-CN');
  assert.equal(I.pick(['zh-Hans-SG']), 'zh-CN');
  assert.equal(I.pick(['ar-EG']), 'ar');
  assert.equal(I.pick(['sv-SE', 'nl-NL']), 'en');
  assert.equal(I.pick([]), 'en');
  assert.equal(I.pick(undefined), 'en');
  assert.equal(I.resolve('auto', ['ko-KR']), 'ko');
  assert.equal(I.resolve('fr', ['ko-KR']), 'fr');
  assert.equal(I.resolve('xx', ['de']), 'de');
});

test('t(): English by default, fills {vars}, falls back to the given text, then the key', () => {
  assert.equal(I.t('nav.store'), 'Store');
  assert.equal(I.t('top.level', { n: 42 }), 'Level 42');
  assert.equal(I.t('nope.key', null, 'Fallback'), 'Fallback');
  assert.equal(I.t('nope.key'), 'nope.key');
  assert.equal(I.format('{a} and {b}', { a: 1 }), '1 and {b}');
});

test('every data-i18n key in index.html and every tr()/t() key in the UI exists', () => {
  const ui = path.join(__dirname, '..', 'src', 'ui');
  const html = fs.readFileSync(path.join(ui, 'index.html'), 'utf8');
  const keys = new Set();
  for (const m of html.matchAll(/data-i18n(?:-label|-title)?="([^"]+)"/g)) keys.add(m[1]);
  for (const f of ['app.js', 'friends.js', 'dodgelog.js', 'matches.js', 'minigames.js']) {
    const src = fs.readFileSync(path.join(ui, f), 'utf8');
    for (const m of src.matchAll(/\b(?:tr|ScoutI18n\.t)\('([a-z]+\.[A-Za-z.]+)'/g)) keys.add(m[1]);
  }
  assert.ok(keys.size > 40);
  for (const k of keys) assert.ok(k in I.STRINGS.en, 'missing key ' + k);
});

if (failed) {
  console.error('\ni18n tests FAILED');
  process.exitCode = 1;
} else {
  console.log('\ni18n tests passed');
}
