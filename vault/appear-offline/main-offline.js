// Parts removed from src/main.js in 0.7.0 (Appear offline). Paste back in the places named in README.md.

// ---------- Appear offline: the chat proxy and the tray icon that keeps it running ----------

const offlineLauncher = optional('./offline/launcher');
const offlineState = {
  ctl: null, // the running controller from src/offline, while VALORANT runs through Scoutboard
  active: false,
  mode: null, // what friends see right now (null until a launch)
  fixtureTimer: null,
  starting: false,
  hiddenToTray: false, // the window was closed while chat ran through Scoutboard
};
let tray = null;
let quitting = false;

/** What the window and the tray see: never ports, hosts, certificates or chat. */
function offlineStatus() {
  const mode = OFFLINE_MODES.includes(offlineState.mode) ? offlineState.mode : settings ? settings.getOfflineMode() : 'offline';
  return { active: offlineState.active, mode, available: FIXTURES || (!!offlineLauncher && process.platform === 'win32') };
}

function setOfflineActive(active, mode) {
  const before = JSON.stringify(offlineStatus());
  offlineState.active = !!active;
  if (OFFLINE_MODES.includes(mode)) offlineState.mode = mode;
  if (!offlineState.active) offlineState.ctl = null;
  if (offlineState.active) ensureTray();
  else dropTray();
  updateTray();
  const now = offlineStatus();
  if (JSON.stringify(now) !== before && win && !win.isDestroyed()) win.webContents.send('offline:status', now);
  // Closed to the tray earlier and the proxy is no longer needed: closing means quitting again.
  if (!offlineState.active && offlineState.hiddenToTray && !quitting) {
    offlineState.hiddenToTray = false;
    quitting = true;
    app.quit();
  }
}

/** Pick a status string out of whatever the controller reports. */
function readControllerStatus(s) {
  if (typeof s === 'string') return { active: !['stopped', 'off', 'closed', 'error', 'idle'].includes(s), mode: null };
  if (s && typeof s === 'object') {
    const active = typeof s.active === 'boolean' ? s.active : typeof s.running === 'boolean' ? s.running : null;
    return { active, mode: OFFLINE_MODES.includes(s.mode) ? s.mode : null };
  }
  return { active: null, mode: null };
}

/** The tray icon: a small pink disc drawn here, so nothing outside src/ is needed. */
function trayImage() {
  const size = 32;
  const buf = Buffer.alloc(size * size * 4);
  const c = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c);
      const i = (y * size + x) * 4;
      const edge = Math.max(0, Math.min(1, 15.5 - d)); // soft outer edge
      const ring = d > 6 && d < 9.5 ? 1 : 0; // a white ring: "you, hidden"
      const [r, g, b] = ring ? [255, 255, 255] : [0xe8, 0x3e, 0x8c];
      buf[i] = b; // BGRA
      buf[i + 1] = g;
      buf[i + 2] = r;
      buf[i + 3] = Math.round(255 * edge);
    }
  }
  try {
    return nativeImage.createFromBitmap(buf, { width: size, height: size, scaleFactor: 2 });
  } catch {
    return nativeImage.createEmpty();
  }
}

const MODE_LABEL = { online: 'Showing online', offline: 'Appearing offline', mobile: 'Appearing on mobile' };

function showWindow() {
  if (!win || win.isDestroyed()) {
    createWindow();
    return;
  }
  if (win.isMinimized()) win.restore();
  offlineState.hiddenToTray = false;
  win.show();
  win.focus();
}

/** Quit from the tray: chat goes through Scoutboard, so this asks first. */
async function quitFromTray() {
  if (offlineState.active) {
    const opts = {
      type: 'warning',
      buttons: ['Quit', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
      title: 'Quit Scoutboard?',
      message: 'Quit Scoutboard?',
      detail: 'VALORANT chat goes through Scoutboard while you appear offline. If you quit, chat disconnects: friends, party invites and messages stop working until you restart the Riot Client.',
    };
    let r;
    try {
      r = win && !win.isDestroyed() && win.isVisible() ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
    } catch {
      return;
    }
    if (!r || r.response !== 0) return;
  }
  quitting = true;
  app.quit();
}

function trayMenu() {
  const st = offlineStatus();
  return Menu.buildFromTemplate([
    { label: st.active ? MODE_LABEL[st.mode] || 'Appear offline' : 'Appear offline is off', enabled: false },
    { type: 'separator' },
    ...OFFLINE_MODES.map((m) => ({
      label: m === 'online' ? 'Online' : m === 'offline' ? 'Offline' : 'Mobile',
      type: 'radio',
      checked: st.mode === m,
      enabled: st.active,
      click: () => switchOfflineMode(m),
    })),
    { type: 'separator' },
    { label: 'Show Scoutboard', click: showWindow },
    { label: 'Quit Scoutboard…', click: () => quitFromTray() },
  ]);
}

function ensureTray() {
  if (tray) return;
  try {
    tray = new Tray(trayImage());
    tray.on('click', showWindow);
    tray.on('double-click', showWindow);
    updateTray();
  } catch {
    tray = null; // no tray on this desktop: closing the window then quits as usual (see 'close')
  }
}

function updateTray() {
  if (!tray) return;
  try {
    const st = offlineStatus();
    tray.setToolTip(`Scoutboard · ${MODE_LABEL[st.mode] || 'Appear offline'}`);
    tray.setContextMenu(trayMenu());
  } catch {
    /* the tray is a convenience */
  }
}

function dropTray() {
  if (!tray) return;
  try {
    tray.destroy();
  } catch {
    /* already gone */
  }
  tray = null;
}

/** Change what friends see. Saved as the choice for next time; the running proxy re-sends your presence. */
async function switchOfflineMode(mode) {
  if (!OFFLINE_MODES.includes(mode)) return { ok: false, code: 'BAD_INPUT', message: 'Pick Online, Offline or Mobile.' };
  settings.setOfflineMode(mode);
  const ctl = offlineState.ctl;
  if (offlineState.active && ctl && !FIXTURES) {
    try {
      const fn = ctl.setMode || ctl.mode;
      if (typeof fn === 'function') await fn.call(ctl, mode);
    } catch {
      return Object.assign({ ok: false, code: 'ERROR', message: 'Couldn’t switch right now. Try again in a moment.' }, offlineStatus());
    }
  }
  if (offlineState.active || offlineState.mode) setOfflineActive(offlineState.active, mode);
  else if (win && !win.isDestroyed()) win.webContents.send('offline:status', offlineStatus());
  updateTray();
  return Object.assign({ ok: true }, offlineStatus());
}

/** Start the Riot Client through Scoutboard's chat proxy (src/offline), so friends see `mode`. */
async function launchOffline(mode) {
  const unavailable = { ok: false, code: 'UNAVAILABLE', message: 'Appear offline is not available in this version.' };
  if (!offlineLauncher || typeof offlineLauncher.launch !== 'function') return unavailable;
  if (offlineState.starting) return { ok: false, code: 'BUSY', message: 'VALORANT is already starting.' };
  offlineState.starting = true;
  try {
    const ctl = await offlineLauncher.launch({ mode });
    if (!ctl || ctl.ok === false || typeof ctl.on !== 'function') {
      return {
        ok: false,
        code: ctl && typeof ctl.code === 'string' ? ctl.code : 'ERROR',
        message: ctl && typeof ctl.message === 'string' ? ctl.message : 'Couldn’t start VALORANT through Scoutboard. Try again, or start it the normal way.',
      };
    }
    offlineState.ctl = ctl;
    const ended = () => {
      if (offlineState.ctl !== ctl) return;
      setOfflineActive(false);
    };
    // Only "running or not" and the mode are read from the controller: never hosts, ports or chat.
    ctl.on('status', (st) => {
      if (offlineState.ctl !== ctl) return;
      const r = readControllerStatus(st);
      if (r.active === false) ended();
      else setOfflineActive(true, r.mode || undefined);
    });
    ctl.on('exit', ended);
    ctl.on('error', () => {});
    setOfflineActive(true, mode);
    return Object.assign({ ok: true }, offlineStatus(), { status: offlineStatus() });
  } catch {
    return { ok: false, code: 'ERROR', message: 'Couldn’t start VALORANT through Scoutboard. Try again, or start it the normal way.' };
  } finally {
    offlineState.starting = false;
  }
}

async function stopOffline() {
  const ctl = offlineState.ctl;
  offlineState.ctl = null;
  if (offlineState.fixtureTimer) clearTimeout(offlineState.fixtureTimer);
  if (ctl && typeof ctl.stop === 'function') {
    try {
      await ctl.stop();
    } catch {
      /* closing anyway */
    }
  }
}


// ----- next part -----
  // While VALORANT chat runs through Scoutboard, closing the window hides it to the tray.
  win.on('close', (e) => {
    if (offlineState.active && !quitting && tray) {
      e.preventDefault();
      offlineState.hiddenToTray = true;
      win.hide();
    }
  });

// ----- next part -----
      // Appear offline: the mode for the next launch and whether it is running now.
      offlineMode: settings.getOfflineMode(),
      offline: offlineStatus(),

// ----- next part -----
    // ---------- Appear offline ----------
    ipcMain.handle('offline:status', () => offlineStatus());
    ipcMain.handle('offline:mode', (_e, mode) => switchOfflineMode(mode));
    ipcMain.handle('offline:launch', async (_e, mode) => {
      const want = OFFLINE_MODES.includes(mode) ? mode : settings.getOfflineMode();
      settings.setOfflineMode(want);
      if (offlineState.active) return Object.assign({ ok: true }, offlineStatus(), { status: offlineStatus() });
      if (FIXTURES) {
        // Test runs: nothing is started; the status turns active as if the Riot Client came up.
        if (process.env.SCOUTBOARD_FIXTURE_RIOT_RUNNING === '1') {
          return { ok: false, code: 'RIOT_RUNNING', message: 'The Riot Client is open. Close it first, then press Launch VALORANT again.' };
        }
        setOfflineActive(true, want);
        return Object.assign({ ok: true }, offlineStatus(), { status: offlineStatus() });
      }
      return launchOffline(want);
    });
    // "Close the Riot Client": only from its clearly labelled button, which asks first in the window.
    ipcMain.handle('offline:closeRiot', async () => {
      if (FIXTURES) return { ok: true };
      const fn = offlineLauncher && (offlineLauncher.closeRiotClient || offlineLauncher.closeRiot);
      if (typeof fn !== 'function') return { ok: false, code: 'UNAVAILABLE', message: 'Close the Riot Client yourself (right-click its icon by the clock and pick Exit).' };
      try {
        const r = await fn.call(offlineLauncher);
        if (r && r.ok === false) return { ok: false, code: typeof r.code === 'string' ? r.code : 'ERROR', message: typeof r.message === 'string' ? r.message : 'Couldn’t close the Riot Client.' };
        return { ok: true };
      } catch (err) {
        return { ok: false, code: (err && err.code) || 'ERROR', message: 'Couldn’t close the Riot Client. Close it yourself, then press Launch VALORANT.' };
      }
    });


// ----- next part -----
      // The Riot Client "closing": Appear offline ends, the tray goes, closing the window quits again.
      ipcMain.handle('fixtures:offlineEnd', () => {
        setOfflineActive(false);
        return offlineStatus();
      });
