# Suspicious-activity warning (vaulted in 0.8.x)

Removed from the app at the user's request: the red alert banner and window tint in Live match,
bringing Scoutboard to the front for a flagged player, the top-bar "Suspicious activity possibly
detected" pill, the "Suspect" badges and tinted rows, the player-card note, and Settings → Alerts.
Live match otherwise works as before. The rule was: in Competitive, a player is flagged only when
K/D < 0.8, win rate < 40% and ADR < 120 across their ranked games this act (up to the last 10).

Files here:
- `src/riot/suspect.js` (the rule, `evaluateSuspect`), `test/suspect.test.js` (it also exercises
  `Service`, so it runs only once the files are back in `src/`).
- `parts/service-parts.js`: `require('./suspect')`, the `suspect` field in `describePlayers`,
  `Service.suspectFor` and `Service.liveExtras` (builds `live.alert`), and the three call sites.
- `parts/effects.js.orig`: `src/effects.js` before the cut (the `popup` effect, `POPUP_GAP_MS`,
  alert keys in `EffectState`).
- `parts/main-parts.js`: the `onSnapshot` block that brought the window forward for an alert,
  `alerts: settings.getAlerts()` in the settings view, and the `settings:alerts` IPC handler.
- `parts/fixture-parts.js`: `withSuspect` and `alertFor` from `test/fixtures/sample.js`.
- `parts/css-parts.css`: the banner, tint, pill, badge and row styles, and the `--suspect-tint` tokens.
- `parts/i18n-parts.js`: the `set.alerts*` strings.
- `parts/app-parts.md`: the window code (helpers, banner, badges, Settings switches, top-bar pill).

Kept in the app: `Settings.getAlerts/setAlerts` in `src/settings.js` (the saved switches, unused now),
and `StatsStore.matchesFor` in `src/riot/stats.js` (per-match numbers with their act).

To restore: copy `src/riot/suspect.js` and `test/suspect.test.js` back, paste the parts back where
their headers say, add `setAlerts: (obj) => ipcRenderer.invoke('settings:alerts', obj)` to
`src/preload.js`, put the alert assertions back in `test/run.js` / `test/main-logic.test.js` /
`test/shots.js` (see the 0.8.0 build), and add `node test/suspect.test.js` to the test script.
