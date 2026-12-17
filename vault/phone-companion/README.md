# Phone companion (vaulted in 1.1.0)

Entry on a phone over the home Wi-Fi: a small read-only web app (live match, rank, matches, store, dodge log,
friends online), paired by QR code or 6-digit code. Built for 1.1.0, never released; vaulted before release.

Files:
- `src/phone.js` (home-network server), `src/qr.js` (QR encoder), `src/phone-ui/` (the phone web app), `test/phone.test.js`
- `cut-main.js`: the `// ---------- Phone companion` block cut from `src/main.js` (before "Test runs only: switch the
  fixture's match phase"), plus the module-level `let phone = null;` and `if (phone) phone.stop();` in `will-quit`.
- `cut-preload.js`: the `phone`, `setPhone`, `phonePair`, `phoneEndPair`, `phoneRemove`, `onPhone` bridge calls.
- `cut-app.js`: the Settings → Phone companion section from `src/ui/app.js` (put `phoneSection(body),` back before the
  Startup section in `buildSheetBody`, and make `openSettings` run `Promise.all([loadSettings(), loadPhone()])` and
  call `syncPhoneTick()` after redrawing).
- `cut-settings.js`: `getPhone()` / `setPhone()` from `src/settings.js`.
- `cut-css.css`: the `.phone-*` rules from `src/ui/components.css`.
- `cut-i18n.js`: the `set.phone*` and `ph.*` strings (8 languages: en, es, pt-BR, fr, de, ja, ko, tr). Languages added
  in 1.1.0 need these keys translated before restoring.

To restore: move the files back, paste the cuts back, add `node test/phone.test.js` to the npm test script and the
"phone app has every key it uses" test back to `test/i18n.test.js` (see git history), and the README/PRIVACY notes.
