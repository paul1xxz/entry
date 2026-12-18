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

// Words that stay as they are in every language: brands, Riot's own short terms and units.
const KEEP = /VALORANT|Neon Rush|Riot Games|Riot ID|Riot|Entry|Discord|KovaaK’s|KovaaK's|Aim Lab|Steam|tracker\.gg|Windows|Spotify|YouTube|Twitch|\bRR\b|\bACS\b|\bADR\b|\bVP\b|\bKC\b|\bMVP\b|\bHUD\b|\bFOV\b|\bADS\b|\bPNG\b|\bID\b|\bK\/D\b|\bK\.O\.|Ctrl\+\w|\bEsc\b|\bms\b|\bmin\b|\bh\b|\bs\b|\.scoutboard|\.scoutreplay/g;
const NON_LATIN = ['ja', 'ko', 'ru', 'th', 'zh-TW', 'zh-CN', 'ar'];
/** What is left of a text once placeholders, brands, Riot terms, units, digits and punctuation are taken out. */
const wordsLeft = (s) => String(s).replace(/\{\w+\}/g, ' ').replace(KEEP, ' ').replace(/[^\p{L}]+/gu, ' ').trim();

test('translations are really translated: no language keeps English text', () => {
  const en = I.STRINGS.en;
  const keys = Object.keys(en);
  for (const c of I.CODES.filter((x) => x !== 'en')) {
    const same = keys.filter((k) => I.STRINGS[c][k] === en[k] && wordsLeft(en[k]));
    // Scripts other than Latin: nothing may be left in English but brands, Riot terms and units.
    if (NON_LATIN.includes(c)) assert.deepEqual(same, [], c + ' has English text: ' + same.join(', '));
    // Latin scripts share some words with English (Tag, Session, Agent, Spray, Skin, Level, Solo):
    // allowed for a word or two, never for a sentence, and never for more than 6% of the keys.
    const sentences = same.filter((k) => wordsLeft(en[k]).split(/\s+/).length > 2);
    assert.deepEqual(sentences, [], c + ' keeps English sentences: ' + sentences.join(', '));
    assert.ok(same.length <= Math.floor(keys.length * 0.06), `${c}: ${same.length} untranslated (${same.slice(0, 12).join(', ')})`);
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

test('every data-i18n key in index.html and every tr()/t() key in every UI script exists', () => {
  const ui = path.join(__dirname, '..', 'src', 'ui');
  const html = fs.readFileSync(path.join(ui, 'index.html'), 'utf8');
  const keys = new Set();
  for (const m of html.matchAll(/data-i18n(?:-label|-title)?="([^"]+)"/g)) keys.add(m[1]);
  // 1.3.3: every page script, not only a few (all pages and components are translated)
  const files = fs.readdirSync(ui).filter((f) => f.endsWith('.js') && f !== 'i18n.js');
  assert.ok(files.length >= 18);
  for (const f of files) {
    const src = fs.readFileSync(path.join(ui, f), 'utf8');
    for (const m of src.matchAll(/\b(?:tr|t|trParts|ScoutI18n\.t)\(\s*'([a-zA-Z]+\.[A-Za-z0-9.-]+)'/g)) keys.add(m[1]);
  }
  assert.ok(keys.size > 1100, 'every page is translated (' + keys.size + ' keys used)');
  for (const k of keys) assert.ok(k in I.STRINGS.en, 'missing key ' + k);
});

test('the T table: one row per key, every row has all 17 languages', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'i18n.js'), 'utf8');
  const rows = src.split('\n').filter((l) => /^    "[a-zA-Z]+\.[A-Za-z0-9.-]+": \[/.test(l));
  assert.equal(rows.length, Object.keys(I.STRINGS.en).length, 'one line per key');
  const seen = new Set();
  for (const line of rows) {
    const key = line.match(/^    "([^"]+)"/)[1];
    assert.ok(!seen.has(key), 'key listed twice: ' + key);
    seen.add(key);
    const row = JSON.parse(line.slice(line.indexOf('['), line.lastIndexOf(']') + 1));
    assert.equal(row.length, I.CODES.length, key + ' has a text for every language');
  }
});

test('game words the main process sends in English are shown in the chosen language', () => {
  for (const w of ['Competitive', 'Unrated', 'Swiftplay', 'Spike Rush', 'Deathmatch', 'Team Deathmatch', 'Premier', 'Escalation', 'Replication', 'Custom game', 'Elimination', 'Spike defused', 'Spike detonated', 'Time ran out', 'You attack first', 'You defend first']) {
    assert.equal(I.known(w), w, 'English stays English: ' + w);
  }
  I.setLang('ja');
  assert.equal(I.known('Competitive'), 'コンペティティブ');
  assert.equal(I.known('Some new mode'), 'Some new mode', 'unknown words pass through');
  I.setLang('en');
});

test('Settings no longer says some pages are still in English', () => {
  const old = /Some pages|Algunas páginas|Algumas páginas|Certaines pages|Einige Seiten|一部のページ|일부 페이지|Bazı sayfalar|Некоторые страницы|Niektóre strony|Alcune pagine|Một số trang|บางหน้า|Beberapa halaman|部分頁面|部分页面|بعض الصفحات/;
  for (const c of I.CODES) assert.ok(!old.test(I.STRINGS[c]['set.languageNote']), c);
});

if (failed) {
  console.error('\ni18n tests FAILED');
  process.exitCode = 1;
} else {
  console.log('\ni18n tests passed');
}
