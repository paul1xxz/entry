'use strict';
// Update check (off unless switched on in Settings). One GET to GitHub's public
// releases API per app start, no sign-in, nothing downloaded or installed: when a
// newer release exists the window shows a small pill that opens the release page.

const TIMEOUT_MS = 8000;
const USER_AGENT = 'Scoutboard-update-check';

/** "owner/name" as GitHub allows them, or false. */
function validRepo(repo) {
  if (typeof repo !== 'string') return false;
  const m = repo.match(/^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})$/);
  if (!m) return false;
  return m[2] !== '.' && m[2] !== '..';
}

/** The update source from package.json `"scoutboard": { "updateRepo": "owner/name" }`, or ''. */
function repoFromPackage(pkg) {
  const sb = pkg && typeof pkg === 'object' ? pkg.scoutboard : null;
  const repo = sb && typeof sb === 'object' && typeof sb.updateRepo === 'string' ? sb.updateRepo.trim() : '';
  return validRepo(repo) ? repo : '';
}

/**
 * A semantic version ('1.2.3', 'v1.2.3', '1.2.3-beta.1+build') as
 * { major, minor, patch, pre: [] }, or null. A missing minor or patch counts as 0.
 */
function parseVersion(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/^v/i, '');
  const m = s.match(/^(\d{1,9})(?:\.(\d{1,9}))?(?:\.(\d{1,9}))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!m) return null;
  const pre = m[4] ? m[4].split('.').filter((x) => x !== '') : [];
  return { major: Number(m[1]), minor: Number(m[2] || 0), patch: Number(m[3] || 0), pre };
}

/** -1, 0 or 1 like semver precedence; null when either is not a version. */
function compareVersions(a, b) {
  const x = typeof a === 'string' ? parseVersion(a) : a;
  const y = typeof b === 'string' ? parseVersion(b) : b;
  if (!x || !y) return null;
  for (const k of ['major', 'minor', 'patch']) {
    if (x[k] !== y[k]) return x[k] > y[k] ? 1 : -1;
  }
  // A release is newer than any pre-release of the same number.
  if (!x.pre.length && !y.pre.length) return 0;
  if (!x.pre.length) return 1;
  if (!y.pre.length) return -1;
  const n = Math.max(x.pre.length, y.pre.length);
  for (let i = 0; i < n; i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    if (pn && qn) {
      if (Number(p) !== Number(q)) return Number(p) > Number(q) ? 1 : -1;
    } else if (pn !== qn) {
      return pn ? -1 : 1;
    } else if (p !== q) {
      return p > q ? 1 : -1;
    }
  }
  return 0;
}

/** True only for a page under https://github.com/{repo}/releases/ (nothing else is ever opened). */
function validReleaseUrl(url, repo) {
  if (typeof url !== 'string' || !validRepo(repo) || url.length > 500) return false;
  const prefix = `https://github.com/${repo}/releases/`;
  if (!url.startsWith(prefix)) return false;
  if (/\.\.|%2e|%2f|%5c|\\|\s/i.test(url.slice(prefix.length))) return false;
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.hostname !== 'github.com' || u.port || u.username || u.password) return false;
  // The parsed path must still be under the release pages.
  return u.pathname.startsWith(`/${repo}/releases/`);
}

/**
 * What to tell the window about a GitHub release, or null when it isn't newer
 * than `current` (or isn't a usable release).
 * @returns {{ version: string, url: string } | null}
 */
function pickUpdate(release, repo, current) {
  if (!release || typeof release !== 'object' || !validRepo(repo)) return null;
  if (release.draft === true || release.prerelease === true) return null;
  const tag = typeof release.tag_name === 'string' ? release.tag_name.trim() : '';
  const v = parseVersion(tag);
  if (!v) return null;
  const cmp = compareVersions(v, current);
  if (cmp === null || cmp <= 0) return null;
  const version = tag.replace(/^v/i, '');
  let url = typeof release.html_url === 'string' ? release.html_url : '';
  if (!validReleaseUrl(url, repo)) url = `https://github.com/${repo}/releases/tag/${encodeURIComponent(tag)}`;
  if (!validReleaseUrl(url, repo)) return null;
  return { version, url };
}

/**
 * One request to GitHub for the latest release. Never throws: any failure
 * (offline, rate limited, no releases, a bad answer) is simply "no update".
 * @param {{ repo: string, current: string, fetch?: Function, timeoutMs?: number }} opts
 */
async function checkForUpdate({ repo, current, fetch: fetchFn = globalThis.fetch, timeoutMs = TIMEOUT_MS } = {}) {
  if (!validRepo(repo) || !parseVersion(current) || typeof fetchFn !== 'function') return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchFn(`https://api.github.com/repos/${repo}/releases/latest`, {
      method: 'GET',
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/vnd.github+json' },
      signal: ctl.signal,
    });
    if (!res || !res.ok) return null;
    const text = await res.text();
    if (typeof text !== 'string' || text.length > 2000000) return null;
    return pickUpdate(JSON.parse(text), repo, current);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * At most one check per app start: `run()` asks GitHub the first time it is
 * called with a repo set; later calls give the same answer without asking again.
 */
class UpdateCheck {
  constructor({ repo, current, fetch: fetchFn, timeoutMs } = {}) {
    this.repo = validRepo(repo) ? repo : '';
    this.current = current;
    this.fetch = fetchFn;
    this.timeoutMs = timeoutMs;
    this.promise = null;
    this.result = null;
  }

  /** Whether an update source is set up at all. */
  get available() {
    return !!this.repo;
  }

  get started() {
    return this.promise !== null;
  }

  run() {
    if (!this.repo) return Promise.resolve(null);
    if (!this.promise) {
      const opts = { repo: this.repo, current: this.current };
      if (this.fetch) opts.fetch = this.fetch;
      if (this.timeoutMs) opts.timeoutMs = this.timeoutMs;
      this.promise = checkForUpdate(opts).then((r) => {
        this.result = r;
        return r;
      });
    }
    return this.promise;
  }

  /** Whether `url` may be opened: a release page of this repo. */
  allows(url) {
    return validReleaseUrl(url, this.repo);
  }
}

module.exports = {
  UpdateCheck,
  checkForUpdate,
  pickUpdate,
  parseVersion,
  compareVersions,
  validRepo,
  validReleaseUrl,
  repoFromPackage,
  TIMEOUT_MS,
  USER_AGENT,
};
