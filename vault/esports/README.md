# Esports tab (vault, not shipped)

A VALORANT esports page built outside the app: Today (live match with map scores and a Watch button,
upcoming matches with countdowns, latest results, your teams, news), Schedule (per league, "only my
teams"), Standings (two groups per league, top four marked, tiebreakers), Brackets (Masters double
elimination with the champion, league playoffs seeded from the current standings, Champions groups),
Teams (star favourites, highlighted everywhere), team pages (roster, form, map record, upcoming and
recent), player pages (rating, ACS, K/D, ADR, KAST, HS%, FK–FD, agents, DPI/sens/eDPI, crosshair code
with Copy), match pages (veto, a tab per map plus "All maps", both scoreboards; upcoming matches show
form, head to head and a pick), Pick'em (local only: 10 points a right pick, +2 after three in a row,
locks at the start) and News. **Spoiler-free** hides every score, standing, form and stat until you
press Show for that item.

## Files
- `esports-logic.js`: pure helpers (series state, countdowns, standings with tiebreakers, spoiler view,
  favourites, pick'em scoring, player totals and rating, team form, days). Tested.
- `esports-adapter.js`: the data source turned into the page's model. Tested with a sample answer.
- `esports-fixtures.js`: **made-up sample data** (fixed seed, frozen clock on Sat 18 Jul 2026 18:40 UTC).
  Team names are the real VCT partner teams so the screens look familiar; every player handle,
  result, stat, setting, pick and news line is invented. Never ship it as real data.
- `esports.js`, `esports.css`: the page (`window.ScoutEsports.view()`), drawn with `ScoutUI.h`.
- `shots-plan.js` + `../harness.js`: screenshots of every screen, light and dark.
- `test/esports.test.js`: `node vault/esports/test/esports.test.js`.

## Data source (researched 17 Dec 2026)
- Schedule and series results: Riot's official VALORANT esports schedule (what valorantesports.com
  shows), read through **HenrikDev's API**: `GET https://api.henrikdev.xyz/valorant/v1/esports/schedule?region=&league=`
  (docs: docs.henrikdev.xyz/api-reference/valorant/get-valorantv1esportsschedule). Fields used:
  `date, state, type, vod, league{name, identifier, region}, tournament{name, season},
  match{id, game_type{count}, teams[{name, code, icon, game_wins}]}`. `fromHenrikSchedule()` maps it.
- Per-map scores, vetoes, scoreboards and player stats are not in that answer. Planned source:
  HenrikDev's vlr.gg endpoints (v2 events / team matches), or vlr.gg directly. Not written yet.
- Neither host could be reached from the build workspace, so nothing here has run against real data.
- Decide before shipping: HenrikDev asks for a free API key on most endpoints (Scoutboard's README
  promises "No API keys" for Riot keys; this would be a third-party key), and its rate limits.

## Wiring it in later
1. Main process: fetch the schedule on page open only (no background polling; Game mode pauses it),
   cache for 5 minutes, pass `{ teams, events, matches, news }` to the window over a new preload call.
2. Copy `esports-logic.js`, `esports-adapter.js`, `esports.js`, `esports.css` to `src/ui/`; add to
   `TABS`, `PAGE_FILES` (`['esports-logic.js', 'esports.js']`), `OWN_PAGES` (`ScoutEsports`) and
   `SELF_DRAWN` in `app.js`, a nav button in `index.html`, `'esports'` in `settings.js` `TAB_IDS`
   (and the count in `test/main-logic.test.js`), and `nav.esports` in `i18n.js`.
3. Call `ScoutEsports.setData(model)` when the data arrives (without `now`, so the clock is live).
4. Links open in the browser through the app's existing external-link handling.
5. Team logos: the adapter keeps `icon` URLs; the window's CSP only allows media.valorant-api.com, so
   either add the logo host to `img-src` or keep the coloured code badges.
6. Light: the only timer updates countdown text, only while the page is shown and a match starts
   within two days.

## Screenshots
`xvfb-run -a npx electron --no-sandbox vault/harness.js esports /tmp/vault-shots/esports`
(`--no-sandbox` only when running as root in a container).
