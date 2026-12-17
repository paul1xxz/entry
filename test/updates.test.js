'use strict';
// Standalone checks for the update check (src/updates.js).
//   node test/updates.test.js
const assert = require('node:assert/strict');
const {
  UpdateCheck,
  checkForUpdate,
  pickUpdate,
  parseVersion,
  compareVersions,
  validRepo,
  validReleaseUrl,
  repoFromPackage,
} = require('../src/updates');

const ok = (name) => console.log('ok', name);
const REPO = 'someone/scoutboard';

(async () => {
  // ---- repos ----
  for (const good of ['someone/scoutboard', 'a/b', 'my-org/my.repo_1', 'A1/x']) assert.equal(validRepo(good), true, good);
  for (const bad of ['', 'someone', 'someone/', '/x', 'a/b/c', '-a/b', 'a/..', 'a/.', 'a b/c', 'a/b?x', null, 5, 'https://github.com/a/b']) {
    assert.equal(validRepo(bad), false, String(bad));
  }
  assert.equal(repoFromPackage({ scoutboard: { updateRepo: ' someone/scoutboard ' } }), 'someone/scoutboard');
  assert.equal(repoFromPackage({ scoutboard: { updateRepo: '' } }), '');
  assert.equal(repoFromPackage({ scoutboard: { updateRepo: '../etc' } }), '');
  assert.equal(repoFromPackage({}), '');
  assert.equal(repoFromPackage(null), '');
  assert.equal(repoFromPackage(require('../package.json')), 'Paul1xxz/scoutboard', 'the public repo is the update source');
  ok('update source: only owner/name, empty by default');

  // ---- versions ----
  assert.deepEqual(parseVersion('v1.2.3'), { major: 1, minor: 2, patch: 3, pre: [] });
  assert.deepEqual(parseVersion('0.6'), { major: 0, minor: 6, patch: 0, pre: [] });
  assert.deepEqual(parseVersion('1.0.0-beta.2+abc'), { major: 1, minor: 0, patch: 0, pre: ['beta', '2'] });
  for (const bad of ['', 'latest', 'v', '1.2.3.4', 'x1.2', null, 1]) assert.equal(parseVersion(bad), null, String(bad));
  assert.equal(compareVersions('0.6.0', '0.5.0'), 1);
  assert.equal(compareVersions('v0.5.0', '0.5.0'), 0);
  assert.equal(compareVersions('0.5.0', '0.10.0'), -1);
  assert.equal(compareVersions('1.0.0', '1.0.0-rc.1'), 1);
  assert.equal(compareVersions('1.0.0-rc.1', '1.0.0'), -1);
  assert.equal(compareVersions('1.0.0-beta.2', '1.0.0-beta.11'), -1);
  assert.equal(compareVersions('1.0.0-alpha', '1.0.0-alpha.1'), -1);
  assert.equal(compareVersions('1.0.0-alpha.beta', '1.0.0-alpha.1'), 1);
  assert.equal(compareVersions('1.0.0-rc.1', '1.0.0-beta'), 1);
  assert.equal(compareVersions('nope', '1.0.0'), null);
  ok('versions compare as semver, leading v ignored');

  // ---- release URLs ----
  assert.equal(validReleaseUrl('https://github.com/someone/scoutboard/releases/tag/v0.6.0', REPO), true);
  assert.equal(validReleaseUrl('https://github.com/someone/scoutboard/releases/latest', REPO), true);
  for (const bad of [
    'http://github.com/someone/scoutboard/releases/tag/v0.6.0',
    'https://github.com/someone/scoutboard-evil/releases/tag/v1',
    'https://github.com/someone/scoutboard/releases/../../other/repo',
    'https://github.com/someone/scoutboard/releases/%2e%2e/%2e%2e/x',
    'https://github.com/someone/scoutboard/issues/1',
    'https://github.com.evil.com/someone/scoutboard/releases/tag/v1',
    'https://github.com/someone/scoutboard/releases/tag/v1 x',
    'javascript:alert(1)',
    'file:///C:/Windows',
    '',
    null,
  ]) {
    assert.equal(validReleaseUrl(bad, REPO), false, String(bad));
  }
  assert.equal(validReleaseUrl('https://github.com/someone/scoutboard/releases/tag/v1', ''), false);
  ok('only release pages of the set repo are ever opened');

  // ---- picking an update ----
  const rel = (tag, extra = {}) => Object.assign({ tag_name: tag, html_url: `https://github.com/${REPO}/releases/tag/${tag}` }, extra);
  assert.deepEqual(pickUpdate(rel('v0.6.0'), REPO, '0.5.0'), { version: '0.6.0', url: `https://github.com/${REPO}/releases/tag/v0.6.0` });
  assert.equal(pickUpdate(rel('v0.5.0'), REPO, '0.5.0'), null);
  assert.equal(pickUpdate(rel('v0.4.9'), REPO, '0.5.0'), null);
  assert.equal(pickUpdate(rel('v0.6.0', { draft: true }), REPO, '0.5.0'), null);
  assert.equal(pickUpdate(rel('v0.6.0', { prerelease: true }), REPO, '0.5.0'), null);
  assert.equal(pickUpdate(rel('nightly'), REPO, '0.5.0'), null);
  assert.equal(pickUpdate(null, REPO, '0.5.0'), null);
  assert.equal(pickUpdate(rel('v0.6.0'), 'bad', '0.5.0'), null);
  // A html_url elsewhere is replaced by the repo's own tag page.
  assert.deepEqual(pickUpdate(rel('v0.6.0', { html_url: 'https://evil.example/x' }), REPO, '0.5.0'), {
    version: '0.6.0',
    url: `https://github.com/${REPO}/releases/tag/v0.6.0`,
  });
  ok('an update only for a newer, published release, with a safe URL');

  // ---- the request ----
  const calls = [];
  const fakeFetch = (body, status = 200) => async (url, init) => {
    calls.push({ url, init });
    return { ok: status >= 200 && status < 300, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) };
  };
  let r = await checkForUpdate({ repo: REPO, current: '0.5.0', fetch: fakeFetch(rel('v0.6.0')) });
  assert.deepEqual(r, { version: '0.6.0', url: `https://github.com/${REPO}/releases/tag/v0.6.0` });
  assert.equal(calls[0].url, `https://api.github.com/repos/${REPO}/releases/latest`);
  assert.equal(calls[0].init.method, 'GET');
  assert.ok(calls[0].init.headers['User-Agent']);
  assert.equal(calls[0].init.headers.Authorization, undefined);
  assert.ok(calls[0].init.signal);
  assert.equal(await checkForUpdate({ repo: REPO, current: '0.5.0', fetch: fakeFetch({ message: 'Not Found' }, 404) }), null);
  assert.equal(await checkForUpdate({ repo: REPO, current: '0.5.0', fetch: fakeFetch('<html>') }), null);
  assert.equal(
    await checkForUpdate({
      repo: REPO,
      current: '0.5.0',
      fetch: async () => {
        throw new Error('offline');
      },
    }),
    null
  );
  assert.equal(await checkForUpdate({ repo: '', current: '0.5.0', fetch: fakeFetch(rel('v9.0.0')) }), null);
  ok('one GET without auth; failures are just "no update"');

  // Times out after the given time.
  const t0 = Date.now();
  r = await checkForUpdate({
    repo: REPO,
    current: '0.5.0',
    timeoutMs: 50,
    fetch: (_url, init) =>
      new Promise((_res, rej) => {
        init.signal.addEventListener('abort', () => rej(new Error('aborted')));
      }),
  });
  assert.equal(r, null);
  assert.ok(Date.now() - t0 < 2000);
  ok('the request gives up after its timeout');

  // ---- once per app start ----
  let n = 0;
  const check = new UpdateCheck({
    repo: REPO,
    current: '0.5.0',
    fetch: async () => {
      n++;
      return { ok: true, text: async () => JSON.stringify(rel('v0.7.0')) };
    },
  });
  assert.equal(check.available, true);
  assert.equal(check.started, false);
  const [a, b] = await Promise.all([check.run(), check.run()]);
  await check.run();
  assert.equal(n, 1);
  assert.deepEqual(a, b);
  assert.equal(check.result.version, '0.7.0');
  assert.equal(check.allows(a.url), true);
  assert.equal(check.allows('https://github.com/other/x/releases/tag/v1'), false);
  const none = new UpdateCheck({ repo: '', current: '0.5.0', fetch: async () => assert.fail('no request without a repo') });
  assert.equal(none.available, false);
  assert.equal(await none.run(), null);
  assert.equal(none.allows(`https://github.com/${REPO}/releases/tag/v1`), false);
  ok('at most one request per app start, none without a repo');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
