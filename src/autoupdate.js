'use strict';
// Which way this copy of Entry gets updates, and the state of an automatic update.
// Pure logic (no Electron here), so it can be tested on its own:
//   - 'auto'  the installed app (Entry-Setup.exe): electron-updater downloads new versions
//             from GitHub releases in the background and installs them on restart or quit.
//   - 'note'  the portable Entry.exe and development runs: one look at GitHub's releases,
//             then a note with a Download link to the release page. Nothing is downloaded.
//   - 'off'   the update setting is off.
// The update source is fixed by the build (publish: github Paul1xxz/entry); nothing the
// window sends can choose a URL, and electron-updater checks the sha512 from latest.yml.

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

/** 'installed', 'portable' or 'development': what kind of copy this is. */
function copyKind({ packaged, portableDir, platform } = {}) {
  if (!packaged) return 'development';
  if (typeof portableDir === 'string' && portableDir.trim()) return 'portable';
  if (platform && platform !== 'win32') return 'portable';
  return 'installed';
}

/**
 * Which updater path to take: 'auto' (electron-updater), 'note' (GitHub check + note) or 'off'.
 * Fixture (test) runs never use electron-updater.
 */
function updaterMode({ enabled, packaged, portableDir, platform, fixtures } = {}) {
  if (enabled === false) return 'off';
  if (fixtures) return 'note';
  return copyKind({ packaged, portableDir, platform }) === 'installed' ? 'auto' : 'note';
}

const PHASES = ['idle', 'checking', 'downloading', 'ready', 'error'];

const cleanVersion = (v) => {
  const s = typeof v === 'string' ? v.trim().replace(/^v/i, '') : '';
  return /^[0-9A-Za-z.+-]{1,40}$/.test(s) ? s : '';
};

/** The state of an automatic update, fed by electron-updater's events. */
class AutoUpdateState {
  constructor() {
    this.phase = 'idle';
    this.version = '';
    this.percent = 0;
  }

  checking() {
    if (this.phase !== 'downloading' && this.phase !== 'ready') this.phase = 'checking';
  }

  available(info) {
    if (this.phase === 'ready') return;
    const v = cleanVersion(info && info.version);
    if (!v) return;
    this.phase = 'downloading';
    this.version = v;
    this.percent = 0;
  }

  notAvailable() {
    if (this.phase === 'checking' || this.phase === 'error') this.phase = 'idle';
  }

  progress(p) {
    if (this.phase !== 'downloading') return;
    const n = Number(p && p.percent);
    if (Number.isFinite(n)) this.percent = Math.max(this.percent, Math.min(100, Math.floor(n)));
  }

  downloaded(info) {
    const v = cleanVersion(info && info.version) || this.version;
    if (!v) return;
    this.phase = 'ready';
    this.version = v;
    this.percent = 100;
  }

  /** An error never undoes a finished download: that update still installs on quit. */
  error() {
    if (this.phase !== 'ready') this.phase = 'error';
  }

  /** Restart and install is allowed only once an update was downloaded. */
  canInstall() {
    return this.phase === 'ready' && !!this.version;
  }

  /** What the window gets: null unless something is being downloaded or is ready. */
  view() {
    if (this.phase === 'downloading') return { kind: 'auto', phase: 'downloading', version: this.version, percent: this.percent };
    if (this.phase === 'ready') return { kind: 'auto', phase: 'ready', version: this.version };
    return null;
  }
}

/** The answer to the window's `update:install`, and whether to go ahead. */
function installDecision(state, { fixtures } = {}) {
  if (!state || typeof state.canInstall !== 'function' || !state.canInstall()) {
    return { ok: false, code: 'NOT_READY', message: 'No update has been downloaded.' };
  }
  return fixtures ? { ok: true, installing: false } : { ok: true, installing: true };
}

/** A fixture state for screenshots: SCOUTBOARD_FIXTURE_UPDATE_STATE=downloading|ready. */
function fixtureView(stateName, version) {
  const v = cleanVersion(version);
  if (!v) return null;
  if (stateName === 'downloading') return { kind: 'auto', phase: 'downloading', version: v, percent: 42 };
  if (stateName === 'ready') return { kind: 'auto', phase: 'ready', version: v };
  return null;
}

module.exports = { copyKind, updaterMode, AutoUpdateState, installDecision, fixtureView, PHASES, CHECK_EVERY_MS };
