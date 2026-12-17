# Appear offline (vaulted in 0.7.0)

Launched VALORANT through a local chat proxy so friends saw you offline or on mobile, with a tray icon that kept it running.

Files: `src/offline/*` (proxy, launcher, certificate), `main-offline.js` (the parts cut from `src/main.js`: state, tray,
close-to-tray, settings view fields and the `offline:*` IPC), `test/offline.test.js`.

To restore: move `src/offline` back, paste the parts of `main-offline.js` back into `src/main.js` (Tray/dialog/nativeImage
imports, the `quitting` flag and `before-quit` handler, `stopOffline()`/`dropTray()` in `will-quit`), re-add
`OFFLINE_MODES` and `getOfflineMode/setOfflineMode` to `src/settings.js`, the preload calls (`launchValorant`,
`setOfflineMode`, `offlineStatus`, `onOffline`, `closeRiotClient`), and the launch button, pill and Settings section in
`src/ui/app.js` (see the 0.6.0 build). Add `test/offline.test.js` back to the npm test script.
