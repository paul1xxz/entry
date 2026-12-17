'use strict';
// Checks for src/riot/session-info.js with made-up settings files. Run: node test/session-info.test.js
// Every token, cookie and id below is invented; none is real.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readSessionInfo, parseSessionText, scanLines, isEmptyValue, numberValue } = require('../src/riot/session-info');

let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log('ok - ' + name);
  } catch (e) {
    failed++;
    console.log('not ok - ' + name);
    console.log(e && e.stack ? e.stack : e);
  }
}

const CREATED = 1_765_000_000_000; // ms
const WINDOW_S = 39_169_575; // about 453 days
const SECRET_REFRESH = 'FAKE-REFRESH-zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz';
const SECRET_SSID = 'FAKE-SSID-yyyyyyyyyyyyyyyyyyyyyyyyyyyyyy';
const SECRET_TDID = 'FAKE-TDID-xxxxxxxxxxxxxxxx';

// Riot Client 137+ layout, four-space indent and CRLF like the real file.
function pslFile({ token = SECRET_REFRESH, created = String(CREATED), windowS = String(WINDOW_S), crlf = true } = {}) {
  const lines = [
    'psl:',
    '    authorization:',
    '        riot-client:',
    '            claims: {}',
    '            id_token: FAKE-ID-TOKEN-aaaaaaaa',
    '            is_dpop_bound: false',
    created == null ? null : `            last_token_creation_time: ${created}`,
    windowS == null ? null : `            max_duration_between_restores: ${windowS}`,
    '            original_token_creation_time: 1760000000000',
    token == null ? null : `            refresh_token: ${token}`,
    '            refresh_token_write_count: 3',
    '            scopes:',
    '            - "openid"',
    '            - "link"',
    'riot-login:',
    '    persist: null',
    'rso-authenticator:',
    '    tdid:',
    '        domain: "example.invalid"',
    '        expiryTime: 1790000000',
    '        name: "tdid"',
    `        value: "${SECRET_TDID}"`,
  ].filter((l) => l != null);
  return lines.join(crlf ? '\r\n' : '\n') + (crlf ? '\r\n' : '\n');
}

// Older layout: browser-style cookies under riot-login.persist.session.
function legacyFile({ ssid = SECRET_SSID, withSsid = true } = {}) {
  const cookie = (name, value) => [
    '            -   domain: "auth.example.invalid"',
    '                hostOnly: true',
    '                httpOnly: true',
    `                name: "${name}"`,
    '                path: "/"',
    '                persistent: true',
    '                secureOnly: true',
    `                value: ${value}`,
  ];
  return [
    'riot-login:',
    '    persist:',
    '        region: "NA"',
    '        session:',
    '            cookies:',
    ...cookie('tdid', `"${SECRET_TDID}"`),
    ...(withSsid ? cookie('ssid', ssid) : []),
    ...cookie('clid', '"ue1"'),
    'rso-authenticator:',
    '    tdid: {}',
  ].join('\n');
}

test('helpers: empty values and numbers', () => {
  for (const v of ['', ' ', "''", '""', '~', 'null', 'NULL', '{}', '[]', '"" # note']) assert.equal(isEmptyValue(v), true, JSON.stringify(v));
  for (const v of ['abc', '"abc"', "'x'", '0']) assert.equal(isEmptyValue(v), false, v);
  assert.equal(numberValue('123'), 123);
  assert.equal(numberValue('"456"'), 456);
  assert.equal(numberValue("'789' "), 789);
  assert.equal(numberValue('12 # comment'), 12);
  assert.equal(numberValue('-5'), null);
  assert.equal(numberValue('1e9'), null);
  assert.equal(numberValue('abc'), null);
  assert.equal(numberValue(''), null);
});

test('PSL file with a saved sign-in: on, expires at creation + window', () => {
  const r = parseSessionText(pslFile(), CREATED + 1000);
  assert.deepEqual(r, { staySignedIn: true, expiresAt: CREATED + WINDOW_S * 1000, expired: false, source: 'riot-client' });
});

test('PSL file with LF line endings and two-space indent', () => {
  const twoSpace = pslFile({ crlf: false }).replace(/ {4}/g, '  ');
  const r = parseSessionText(twoSpace, CREATED);
  assert.equal(r.staySignedIn, true);
  assert.equal(r.expiresAt, CREATED + WINDOW_S * 1000);
});

test('PSL creation time in seconds and quoted numbers', () => {
  const r = parseSessionText(pslFile({ created: `"${CREATED / 1000}"`, windowS: `'${WINDOW_S}'` }), CREATED);
  assert.equal(r.expiresAt, CREATED + WINDOW_S * 1000);
});

test('PSL past its window: still on, marked expired', () => {
  const r = parseSessionText(pslFile(), CREATED + WINDOW_S * 1000 + 1);
  assert.equal(r.staySignedIn, true);
  assert.equal(r.expired, true);
});

test('PSL with a token but no window or no creation time: on, expiry unknown', () => {
  assert.deepEqual(parseSessionText(pslFile({ windowS: null })), { staySignedIn: true, expiresAt: null, expired: null, source: 'riot-client' });
  assert.equal(parseSessionText(pslFile({ created: null })).expiresAt, null);
  assert.equal(parseSessionText(pslFile({ created: 'garbage' })).expiresAt, null);
});

test('PSL with an empty or missing refresh token: off', () => {
  for (const token of ["''", '""', 'null', '~', '', null]) {
    const r = parseSessionText(pslFile({ token }));
    assert.deepEqual([r.staySignedIn, r.expiresAt], [false, null], String(token));
  }
});

test('only psl.authorization.riot-client counts', () => {
  const elsewhere = `other:\n  riot-client:\n    refresh_token: ${SECRET_REFRESH}\n    last_token_creation_time: ${CREATED}\n    max_duration_between_restores: ${WINDOW_S}\n`;
  assert.equal(parseSessionText(elsewhere).staySignedIn, null);
  const sibling = `psl:\n  authorization:\n    riot-client:\n      refresh_token: ''\n    league:\n      refresh_token: ${SECRET_REFRESH}\n      last_token_creation_time: ${CREATED}\n      max_duration_between_restores: ${WINDOW_S}\n`;
  assert.deepEqual([parseSessionText(sibling).staySignedIn, parseSessionText(sibling).expiresAt], [false, null]);
});

test('legacy cookie file with an ssid cookie: on, no expiry in the file', () => {
  assert.deepEqual(parseSessionText(legacyFile()), { staySignedIn: true, expiresAt: null, expired: null, source: 'riot-client-legacy' });
});

test('legacy cookie file without ssid, or with an empty one: off', () => {
  assert.equal(parseSessionText(legacyFile({ withSsid: false })).staySignedIn, false);
  assert.equal(parseSessionText(legacyFile({ ssid: '""' })).staySignedIn, false);
  assert.equal(parseSessionText(legacyFile({ ssid: 'null' })).staySignedIn, false);
});

test('legacy cookies with "- name:" first and keys in another order', () => {
  const body = ['riot-login:', '  persist:', '    session:', '      cookies:', '      - name: ssid', `        value: ${SECRET_SSID}`, '      - name: clid', '        value: x'].join('\n');
  assert.equal(parseSessionText(body).staySignedIn, true);
  const valueFirst = ['riot-login:', '  persist:', '    session:', '      cookies:', `      - value: ${SECRET_SSID}`, '        name: "ssid"'].join('\n');
  assert.equal(parseSessionText(valueFirst).staySignedIn, true);
  // name and value in different entries never combine
  const split = ['riot-login:', '  persist:', '    session:', '      cookies:', '      - name: ssid', "        value: ''", '      - name: clid', `        value: ${SECRET_SSID}`].join('\n');
  assert.equal(parseSessionText(split).staySignedIn, false);
});

test('an ssid outside riot-login.persist does not count', () => {
  const body = ['rso-authenticator:', '  cookies:', '  - name: ssid', `    value: ${SECRET_SSID}`].join('\n');
  assert.equal(parseSessionText(body).staySignedIn, false); // known file, no saved sign-in
});

test('unknown or empty content: unknown, never a guess', () => {
  for (const body of ['', 'hello: world\n', '\u0000\u0001', 'not yaml at all', null]) {
    const r = parseSessionText(body);
    assert.deepEqual([r.staySignedIn, r.expiresAt], [null, null], JSON.stringify(body));
  }
});

test('scanLines keeps only flags and numbers, never a value', () => {
  const scan = scanLines(pslFile().split('\n'));
  const text = JSON.stringify(scan);
  assert.ok(!text.includes('FAKE'), text);
  assert.deepEqual(Object.keys(scan).sort(), ['known', 'legacyPersistNull', 'legacySsid', 'psl']);
  const legacy = JSON.stringify(scanLines(legacyFile().split('\n')));
  assert.ok(!legacy.includes('FAKE'), legacy);
});

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-session-'));
try {
  test('readSessionInfo reads a file and returns only flags', () => {
    const file = path.join(dir, 'RiotGamesPrivateSettings.yaml');
    fs.writeFileSync(file, pslFile());
    const r = readSessionInfo({ file, now: CREATED });
    assert.deepEqual(r, { staySignedIn: true, expiresAt: CREATED + WINDOW_S * 1000, expired: false, source: 'riot-client' });
    assert.ok(!JSON.stringify(r).includes('FAKE'));
  });

  test('readSessionInfo handles a file larger than one read, split mid-line', () => {
    const file = path.join(dir, 'big.yaml');
    const filler = Array.from({ length: 2000 }, (_, i) => `    key${i}: "ünïcode-filler-${'é'.repeat(i % 7)}"`).join('\n');
    fs.writeFileSync(file, 'rso-authenticator:\n' + filler + '\n' + pslFile({ crlf: false }));
    assert.ok(fs.statSync(file).size > 32 * 1024);
    const r = readSessionInfo({ file, now: CREATED });
    assert.equal(r.staySignedIn, true);
    assert.equal(r.expiresAt, CREATED + WINDOW_S * 1000);
  });

  test('readSessionInfo with a missing file, a folder or a huge file: unknown', () => {
    assert.deepEqual(readSessionInfo({ file: path.join(dir, 'nope.yaml') }), { staySignedIn: null, expiresAt: null, expired: null, source: 'no-file' });
    assert.equal(readSessionInfo({ file: dir }).staySignedIn, null);
    const huge = path.join(dir, 'huge.yaml');
    fs.writeFileSync(huge, Buffer.alloc(3 * 1024 * 1024, 0x61));
    assert.equal(readSessionInfo({ file: huge }).staySignedIn, null);
  });

  test('readSessionInfo with the legacy layout', () => {
    const file = path.join(dir, 'legacy.yaml');
    fs.writeFileSync(file, legacyFile());
    assert.equal(readSessionInfo({ file }).staySignedIn, true);
  });
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

if (failed) {
  console.log(`${failed} failed`);
  process.exit(1);
}
console.log('all session-info checks passed');
