# Remembered players (vaulted in 0.7.0)

Removed from the app: the players-met store, "Met N×" in Live match, the Player search page and its profiles,
tags, games together on Friends, names of other players in past scoreboards, and Settings → "Forget remembered players".

Files here:
- `src/riot/history.js` (the players-met store, `players-met.json` in userData) and `src/riot/profiles.js`.
- `main-parts.js`: the IPC handlers cut from `src/main.js` (`search`, `players:*`, `searches:*`, friends' games together and tags).
- `ui/search.js` (see `ui/README.md`), `test/profiles.test.js`.

To restore: copy the files back, construct `new History({ file: path.join(userData, 'players-met.json') })` in main.js and pass it
to `MatchBrowser` and `Service` again, re-add the handlers from `main-parts.js`, and restore `Service.refFor/recordMatch/search`,
the `seen`/`ref` fields in `describe`, `MatchBrowser.namesFor` and the history checks in `test/run.js` (see the 0.6.0 build).
An existing `players-met.json` is left on disk untouched.
