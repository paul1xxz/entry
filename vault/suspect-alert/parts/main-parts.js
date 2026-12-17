// Cut from src/main.js (suspect alert vaulted). onSnapshot's effect block, the settings view field and the IPC handler.

    const switches = settings
      ? Object.assign(settings.getAlerts(), { tabInOnMatch: settings.getTabIn() })
      : { enabled: true, popup: true, tabInOnMatch: false };
    const d = decideEffects(effects, snap, switches);
    effects.apply(d.remember);
    if ((d.popup || d.tabIn) && win && !win.isDestroyed()) {
      if (onTopTimer) clearTimeout(onTopTimer);
      // An alert stays above other windows long enough to be read; a found match only needs the jump.
      onTopTimer = bringToFront(win, { ms: d.popup ? 8000 : 1500 });
    }

      alerts: settings.getAlerts(),

    ipcMain.handle('settings:alerts', (_e, arg) => {
      const next = {};
      if (arg && typeof arg === 'object') {
        if (typeof arg.enabled === 'boolean') next.enabled = arg.enabled;
        if (typeof arg.popup === 'boolean') next.popup = arg.popup;
      }
      settings.setAlerts(next);
      return settingsView();
    });

