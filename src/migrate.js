'use strict';
// Scoutboard is now called Entry, so Electron keeps its files in %AppData%\Entry
// instead of %AppData%\Scoutboard. On the first start of Entry, everything from the
// old folder is copied over once: settings, saved accounts (their passwords stay
// encrypted with Windows' DPAPI for the same Windows user, so they still open), dodge
// log, boards, replays, Reaction test results and the rest of the window's storage.
// The old folder is left as it was. Caches are not copied; they fill again by themselves.
const fs = require('node:fs');
const path = require('node:path');

const MARKER = 'migrated-from-scoutboard.json';
// Chromium caches and lock files: not worth copying, and the locks must never be.
const SKIP = new Set(['Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'ShaderCache', 'GrShaderCache', 'Crashpad', 'blob_storage', 'SingletonLock', 'SingletonSocket', 'SingletonCookie', 'lockfile', 'LOCK']);

const exists = (p, f) => {
  try {
    return (f || fs).existsSync(p);
  } catch {
    return false;
  }
};

/**
 * Copy the old app folder into the new one, once.
 * @param {{ from: string, to: string, fs?: typeof fs, now?: () => number }} o
 * @returns {{ migrated: boolean, reason: string }}
 */
function migrateUserData(o) {
  const f = (o && o.fs) || fs;
  const from = o && o.from;
  const to = o && o.to;
  if (typeof from !== 'string' || typeof to !== 'string' || !from || !to) return { migrated: false, reason: 'bad-input' };
  if (path.resolve(from) === path.resolve(to)) return { migrated: false, reason: 'same' };
  if (!exists(from, f)) return { migrated: false, reason: 'no-old-data' };
  // Already copied, or Entry has been used already: never copy over its own files.
  if (exists(path.join(to, MARKER), f) || exists(path.join(to, 'settings.json'), f)) return { migrated: false, reason: 'already' };
  try {
    f.mkdirSync(to, { recursive: true });
    f.cpSync(from, to, {
      recursive: true,
      force: false, // anything Electron already made in the new folder stays
      errorOnExist: false,
      filter: (src) => !SKIP.has(path.basename(src)),
    });
    f.writeFileSync(path.join(to, MARKER), JSON.stringify({ from: path.basename(from), at: (o.now || Date.now)() }) + '\n');
    return { migrated: true, reason: 'copied' };
  } catch (err) {
    return { migrated: false, reason: 'error', message: err && err.message ? String(err.message) : 'copy failed' };
  }
}

module.exports = { migrateUserData, MARKER, SKIP };
