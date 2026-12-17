# Player search page (vaulted in 0.7.0)

`search.js` is the renderer side of the remembered-players feature (Player search page: search over players you've met, profiles, tags, "Met N×").
Every part of it needed remembered players, so the whole page was vaulted.

To restore: copy `search.js` back to `src/ui/search.js`, restore the backend (see the README one folder up), and in `src/ui/app.js` / `index.html` bring back the `search` nav item and the `search: { js: ['search.js'], css: ['search.css'] }` page entry.
