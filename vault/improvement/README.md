# Improvement tab (vault, not shipped)

Shows whether you are getting better, in rank terms, over months and acts rather than day to day.

## What it shows
- **Monthly** (default), **Per act** and **Weekly** views, plus **Per game** as a detail view.
- A headline in rank terms ("+0.4 of a division this act" / "this month"), an
  **Improving / Holding steady / Dropping** label from the last three months with the rate per month,
  where you're playing (the trend's rank and RR) and how many games and acts are counted.
- The chart: each period's average (dots), a **smoothed curve** (LOESS weighted by games per period;
  a 20-game moving average in the per-game view), a **shaded noise band** (95% of where a period's
  average lands from game-to-game luck alone: ±1.96·σ/√n), act boundaries, a y-axis **zoomed to your
  own range and labelled in ranks** (Gold 3, Plat 1 · 50…), hover tooltip and a table view.
- **What drives it**: a sparkline per stat (raw value per period, smoothed), its value now and before,
  and its effect on the score in divisions.
- **How the score is weighed**: every weight, plus the biggest movers lately.

## The score (improve-logic.js, tested)
Everything is in **divisions** (Gold 2 → Gold 3 = 1.0 = 100 RR; Iron 1 = 0 … Immortal 3 = 23, Radiant 24).
Per game: `0.40 × your rank + 0.25 × lobby average rank + 0.35 × (lobby rank + how you played)`.
"How you played" = the weighted average of each stat's z-score (clamped to ±3) times 1 division per
standard deviation. Stat weights (of the 0.35): ADR 6%, K/D 5%, ACS 5%, HS% 4%, KAST 4%, win 2%,
first kills 2%, first deaths 2% (lower is better), damage per 1000 credits 1.5%, clutches 1.5%,
multikills 1.5%, plants + defuses 0.5%. Rank and lobby rank weigh the most, as asked.

## Baseline: your own history (no reliable per-rank source found)
The brief asked to normalise each stat against typical values for your rank. Searched 17 Dec 2026:
public sources give rank *distribution* (e.g. esportstales, Nov 2026) but no reliable table of average
ADR/ACS/HS%/KAST per rank. Lobby-relative stats (K/D, ACS, ADR, KAST) average about the same in every
rank by construction, so the tab uses **your own history** as the baseline (each stat's mean and SD
over all your games) and lets rank and lobby rank carry the "for your rank" part. Consequence: when
you climb into harder lobbies your raw stats may dip while the score still rises; the page says so.
"1 SD of performance = 1 division" is an assumption, not a measured value; tune `DIV_PER_SD`.
If a trustworthy per-rank table appears, replace `baseline()` with a per-rank lookup (same shape).

## Files
- `improve-logic.js` (pure), `improve-fixtures.js` (**made-up** ~690 games over 7 acts, fixed seed;
  act dates are stand-ins, not Riot's calendar), `improve.js` + `improve.css` (the page,
  `window.ScoutImprove`), `shots-plan.js`, `test/improve.test.js`.

## Wiring it in later
1. Main process: build the game list from the competitive match history the app already reads
   (own player's row only: rounds, kills, deaths, assists, damage, score, shots/headshots, KAST rounds,
   first kills/deaths, clutches, multikills, plants, defuses, credits spent, rank tier + RR after the
   game, average rank of the other nine players). No other player's name or id is kept.
   Riot's history only goes back so far: keep a small local store of these per-game rows.
2. Copy the files to `src/ui/`, register the tab like Esports (see ../esports/README.md), and call
   `ScoutImprove.setData({ games, acts })` with act dates from the content service.
3. Nothing runs on a timer; it draws on open and on clicks.

## Screenshots
`xvfb-run -a npx electron --no-sandbox vault/harness.js improvement /tmp/vault-shots/improvement`
