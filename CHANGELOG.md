# Changelog

## 1.3.7

- **Fixed: Past names could miss names.** 1.3.6 took Riot's rule (a change every 90 days, 30 before November 2023) as proof that no other name could fit between two matches it had read, and stopped. Real accounts have names that lasted days or weeks. The rule now only decides where to look first. After that a match from every day the account played is read, and only then does the page say it's done.
- The page shows how many of the days played are checked, about how long is left, and a `~` in front of a match count that can still change. Names still show within seconds, and Stop keeps what was found. With a free HenrikDev key it checks about 25 days a minute; a search can now go on for up to two hours.
- Requests still on their way count against HenrikDev's limit, so a long search doesn't run over it at the end of each minute.

## 1.3.6

- **New look for the whole app.** Neutral greys in both themes, Sofia Sans instead of Inter, 4 to 6 px corners, words instead of tags. Colour now means something: pink is what you can press, green and red are wins and losses, a party has its own colour. No gradients, glows, pills or all-caps labels. Nothing moved: the sidebar, Settings and every page keep their layout.
- **Live match, easier to read.** Rank, K/D and Last 10 stand out; level, peak, ADR and ACS step back. Players in the same party are listed together with one line down their rows. The team's name sits in the table header, and the copy and tracker icons show when you point at a player.
- **Live match and lobby redesigned.** The match header has the map's picture, with the lock timer and the Dodge button together. Windows 1400 px and wider also show headshot % and games won per player. The lobby shows player cards, the time in the queue and its servers.
- **Past names is much faster.** It opens far fewer matches: a name can't be changed more often than every 30 days (90 since November 2023), so a match is only read where another name could still fit, and the exact match of a change is looked for between two evenings of play first. Up to eight are read at once, within the limit HenrikDev reports. An account with about a year of games takes around 5 seconds instead of over a minute. Every name comes first, usually within seconds, and the page says when all of them are there; exact dates and counts follow. New: a Stop button, a second search replaces the one that's running, a search started over the limit waits and goes on by itself, the account's own region is tried when the picked one has nothing, and a name changed since the last match is listed too.
- **Live match loads recent games faster.** Entry counts the full matches it reads and stays under Riot's limit for them, so a full lobby no longer ends in a 60-second pause for ranks, names and store as well. The first five players take about 17 seconds instead of 28. A match Career has just read isn't read twice.
- One lost answer from Riot's match servers is asked for again after 4 seconds instead of showing a warning and waiting up to 18.
- The Crosshair tab uses about 100 MB less memory and downloads about 15 MB less: its small scene tiles no longer load the full-size map pictures.
- The log no longer gets the same line every 10 seconds while the game is closed, so it goes back further.
- **Replays rebuilt around the map.** Everything you watch fits the window: a larger map cropped to the part that's used, both teams beside it (gun, who is alive, kills, deaths and assists up to that moment), the score and round clock, and the round's kills, plant and defuse as a list you can click. Between the moments Riot records, players now follow the likely way over the map's floor (worked out from the minimap picture on your PC) instead of a straight line through walls; attackers set off from their side, a teleport is a short hop, and players standing together no longer hide each other. Places at kills, the plant and the defuse are still exact, and the map says when they aren't. New: place names, zoom (wheel, or + and −), Keep playing into the next round, and keys: arrows, `,` `.` for kills, `[` `]` for rounds. The storyboard shows once you have notes.
- **Strategy board:** the map fills its space, place names no longer cover each other or run off the edge, zoom with the mouse wheel, up to ten steps instead of five, and agents (and their trails) go round walls from step to step. The hint no longer covers the map. Exported pictures are cropped the same way.
- Fixed: the introduction on the Replays page was in English in every language; the grid showed through in exported storyboard pictures.
- **The Accounts tab is gone**, with its saved logins, the match history of saved accounts and the "Stay signed in" check behind it. `accounts.json` is left where it is: still encrypted, no longer read. The bar that offers your default settings after you switch accounts now shows on Settings sync only.
- **Games on Live match, rebuilt.** Nine small buttons became a row of five icons, shown while you're in the lobby or the queue: click one and you're playing. New: **Drone dash** (fly through the gaps) and **Tower** (stack the slabs). Snake, Block breaker and Blockfall stay, and answer faster: Snake turns the moment you press instead of on its next step and keeps quick double presses, Blockfall moves at its own rate instead of Windows' key repeat, and a press during an animation is kept instead of lost. New 3D cartoon art made for Entry (`src/ui/games`, about 350 KB), hit effects and quiet sounds (Sound on/off under the game). The art is rendered ahead of time and only copied to the screen, so the games leave the graphics card to VALORANT. When a match is found a running game pauses and agent select comes first; in agent select and in a match the games are one line. Removed: Bullet dodge, Drifter, Runner, Lanes and Orbit. Neon Rush is still under Reaction test. Settings has one switch for the games instead of three.
- **Dodge log rebuilt.** Only your own dodges, for the account you're on: the RR and queue time each one cost, the seconds left to lock in and the lineup (agents and ranks, no names). At the top: whether you can queue, what your last dodge cost, and your dodges, RR lost and time locked out over 24 hours, 7 and 30 days. Agent selects that ended because someone else dodged aren't kept: Riot puts you straight back in the queue then, which is how Entry tells. Switching accounts switches the log at once.
- **Fixed: dodges by closing VALORANT were never saved**, because the account wasn't known any more by then. A dodge now belongs to the account whose agent select it was, even if you switch right after, and the queue time it cost is read once the game is open again.
- **Faster match detection, far fewer requests.** Your own presence in the Riot Client (a read on this PC, every 1.5 s) says when agent select or a match starts and ends. Riot is asked when it changes, when the two disagree and every 30 s as a check; if the presence stays wrong for 15 s Entry goes back to asking every time. In a loaded match nothing is asked in between.
- **Works with VALORANT closed.** The last rank, Career list, opened scoreboards and store are kept in `last-seen.json` (on this PC, no IDs) and shown with when they were read.
- Settings no longer repeats the same notes. The settings-copy offer shows only on Accounts and Settings sync.
- Fixed: the first box of a row of stats had no space at its edge; a saved replay pushed its row out of line; the Drifter and Lanes icons were invisible in light mode; a game's start text ran over the game.
- Fixed: Career said "lost the connection · NO_CLIENT" when VALORANT simply wasn't open.
- **Fixed: in the tray, Entry stopped following the game.** Auto-pause, Discord status, "Bring Entry to the front when a match is found" and saved accounts were skipped while the window was hidden.
- **Fixed: a damaged `settings.json` reset every setting.** Each save also writes `settings.json.bak`; a file that can't be read is kept as `settings.json.bad` and the spare copy is used.
- **Fixed: a short connection drop during agent select could be logged as a dodge.** It now counts only if the game stays gone for 30 seconds or comes back in the menus.
- **Fixed: Last 10 and stats went stale.** Last 10 was read once at agent select, before Riot had posted a game that had just ended; it's read again when the match loads. Player stats were kept until Entry restarted; they're read again in each new match (only new games are downloaded). W/L now comes from the match result, not the sign of the RR.
- A page that keeps failing (Career, Store) is retried after 15 s, 30 s, 60 s … up to 10 minutes, and no longer slows Live match down. Reconnect and Refresh try at once.
- **Fixed: Career behind Last 10.** Riot's match list can lag behind its RR list. Career and each player's recent games now add ranked games found only in the RR list, and Career adds new games after a match without pressing Refresh.
- **Fixed: wrong queue delay.** The party's `RestrictedSeconds` is a fixed number that can come from someone else's dodge, so it kept restarting the timer. Queue delays now come only from your own penalties.
- Live match: Game mode is a small switch in the header, the settings-copy offer is hidden during a match, average rank per team, larger Last 10 boxes, a pink edge on your row.
- Career: RR per game for the newest ranked games Riot lists; the Session chip shows the total.
- Store: daily offers first, then the Night Market, wallet and account worth last.
- Friends are listed busiest first; North American servers use the game's names.
- Past names says a HenrikDev key is needed.
- The log no longer records the "not in a match" answer every few seconds.

## 1.3.4

1.3.3 was never released on its own, so 1.3.4 also brings everything listed under 1.3.3 below (every page translated into all 17 languages).

- **Fixed: "Waiting for VALORANT" / nothing loads while the game is open.** Connecting is sturdier at every step:
  - The game is found by its product id in any letter case, by its session key, by its launch arguments (`-ares-deployment`, `-product=valorant`) or by its executable, not only by an exact `productId === 'valorant'`.
  - The sign-in tokens: a busy or restarted Riot Client gets a second try (the lockfile is read again and the wait is longer); if the local entitlements read still fails, Entry uses the Riot Client's access token and exchanges it for an entitlements token, the way the game does. Tokens are also read again every 30 minutes instead of only when Riot refuses them.
  - Riot refusing a request with 403 (or 400, e.g. BAD_CLAIMS or a version it no longer accepts) now reads the lockfile, tokens and game version again and retries once, like 401 did. Twice in a row is shown as a sign-in problem with Riot's error code instead of a silent empty page.
  - The game version sent to Riot comes from the running game first (its session, then `ShooterGame.log`), then valorant-api.com; before, a valorant-api.com version cached for up to a day always won, and it was never read again while Entry ran.
  - The region: launch arguments, then the game's log (`glz-<region>-1.<shard>.a.pvp.net`), then the Riot Client's account region, then the region remembered for that account (new: per account, by a salted hash, never the ID). Before, a missing `-ares-deployment` argument meant "region unknown" with no way around it.
- **Rate limiting.** A 429 from Riot now pauses that service (pd, glz or shared) for `Retry-After`, or 30 s, 60 s, 120 s … up to 10 minutes; nothing is sent to it meanwhile, the polling slows down to match, and background player stats wait it out (and load a little slower, 400 ms apart). Before, Entry kept asking every few seconds (and reloading a full lobby's stats), which could keep the limit going, also after a restart.
- **Every page says what's wrong.** Live match, Career and Store show the reason (rate limited with a countdown, sign-in refused, Riot server problem, no connection, request refused) with the error code and a **Reconnect** button, instead of loading forever or staying empty. The not-connected screens tell apart "Riot Client open, VALORANT not found", "VALORANT found, sign-in unavailable" and "region unknown".
- **Settings → Troubleshooting.** Connection state, Riot Client found, sign-in (and how it was read), region and shard (and where they came from), game version (and its source), rate limit, the last connection problem and the last error per page. Buttons: Reconnect (reads the lockfile, tokens, region and version again), Open log folder, Copy diagnostics (a redacted text summary for bug reports).
- **Log file.** `%AppData%\Entry\logs\entry.log`, at most about 1 MB, 3 files kept. One line per connection step and per request: service, method, path with IDs replaced by `{id}`, status, Riot's error code and time taken. Tokens, cookies, account IDs, Windows user names and long keys are removed before anything is written.
- New texts are translated into all 17 languages.

## 1.3.3

- **Every page translated, in all 17 languages.** Live match (every state, badges, tooltips, the Game mode bar, the Dodge button, the games panel and every game's text including Neon Rush), Career (filters, tabs, scoreboard headers, results, rounds, empty, loading and error states), Dodge log, Store (offers, Night Market, Kingdom Credits store, wallet, account worth), Accounts, Friends, Reaction test, Crosshair, Aim routines, Replays and the 2D replay player, Strategy board, Settings sync, Auto-pause, the update card, the What's new card, the not-connected screens, confirmations and notes. About 1,100 new texts.
- Ranks (Gold → ゴールド, Oro, Золото…), roles, game modes, round endings, team names, penalty names and hidden players ("Player 3") follow the language; dates and numbers use its format (Arabic keeps Western digits). Countries in Aim routines use Windows' own names for them.
- Changing the language redraws every page at once, including pages that were already built (an open replay stays at the same moment).
- Agent, map, weapon and skin names (and map callouts) stay in English, as Riot's data gives them; Settings now says so instead of "Some pages are still in English".
- Under the hood: `src/ui/i18n.js` is one table with a row per key and every language in each row, and `test/i18n.test.js` checks that every key used anywhere in the UI exists in all 17 languages with the same placeholders, and that no language keeps English sentences (brand names and Riot terms like RR, ACS, VP excepted).

## 1.3.2

- Account worth works again. When Riot doesn't return the store's price list, skins are priced at the usual price for their content tier; skins with no tier (battle pass, contracts, free) still count as 0, and Radianite upgrade levels aren't counted.

## 1.3.1

- The Settings button at the bottom of the sidebar now shows the word "Settings" next to the gear.

## 1.3.0

- **Installer and automatic updates.** New `Entry-Setup.exe`: a one-click, per-user install (no admin prompt) with Desktop and Start menu shortcuts. The installed version updates itself with electron-updater: it checks GitHub releases (Paul1xxz/entry) when Entry opens and every 6 hours, downloads a new version in the background (its sha512 is checked against `latest.yml`) and installs it when you restart or quit Entry. Pre-releases and older versions are never installed.
- The pink update card at the top right now shows "Downloading update · v1.3.1 · 42%", then "Update ready · v1.3.1" with a **Restart** button. Both stay until you close them; a downloaded update installs on quit anyway. No Windows notifications.
- The portable `Entry.exe` is still built: it keeps the GitHub check and the note with a **Download** button that opens the release page. The installed and portable versions share `%AppData%\Entry`, so settings carry over.
- Settings → Updates explains both and shows whether this copy is Installed or Portable. If the automatic update fails, Entry falls back to the note.

## 1.2.3

- A game opened from a Live match player's recent games is always split into its two teams with rounds (from that player's side when Entry can tell who they are, otherwise Winning team / Losing team), never one long list.
- Games stay open through agent select by default ("Keep games open in agent select" is on), and they can always be played during a match (the separate switch is gone).

- The update check is now on by default (one request to GitHub releases when Entry opens; turn it off in Settings → Updates).
- A new version shows as a pink card with a Download button at the top right, easier to notice than the old small pill.
- Live match games can be played during a match: an open game stays open when the match loads, and the game buttons are there in the match (games pause when you tab back into VALORANT). Turn it off with Settings → Live match → Play games during a match (on by default); off, games close when the match loads, as before.
- Neon Rush is now last in the games picker; Snake is the first game for new users.
- Neon Rush gets much harder over time: after a gentle first 20 seconds it keeps climbing, and from 2:00 it steps up every 30 seconds (faster, more and smaller shapes, double spawns, weaving shapes, more damage), with a small "LEVEL" note under the timer. Retuned so a beginner lasts about 0:35, a decent player 1:20, a really good one 3:00 and an elite one 5:00; 10:00 is near-impossible.
- Fixed: a game opened from a player's recent games in Live match now shows the same scoreboard as Career (both teams, rounds and result, seen from that player's side) instead of one long list of players. Back returns to Live match. Players who hide their name stay hidden there too.

## 1.2.2

- Bullet dodge, Lanes and other mouse-steered games no longer move on their own toward a resting pointer; the mouse steers only after you move it, and stops when it leaves the game.
- Career scoreboards and Replays now fill in every player's name from Riot's name service when the match data leaves it out.

## 1.2.1

- **Career and Replays show every player's name** after the match (gameName#tag from Riot's match data, as the game's own Career and trackers do). Names stay hidden in Live match, exactly as before. Your own row is found whatever the letter case of your account ID, so you always show by name.
- **Live match stats follow the mode:** each player's numbers come from their last 10 games of the mode you're playing (Competitive, Unrated, Swiftplay, Spike Rush, Deathmatch, Team Deathmatch, Escalation and more; custom games use Competitive), and the table says which ("stats: Team Deathmatch · last 10"). Modes without rounds show K/D, headshot % and kills per game instead of ADR and ACS; Deathmatch has no win rate. Rank and ranked form still show in every mode.
- **Live match fits the window:** compact rows, so both teams (5 + 5) fit the default 1200×800 window without scrolling, and Deathmatch's 14 players fit too.
- **Dodge button on by default again.** It shows in agent select of every mode that has one (Team Deathmatch included; Deathmatch has no agent select). The switch is now in Settings → Live match ("Show the Dodge button in agent select"); if you turned it off, it stays off, and agent select shows a small "Dodge is off · Settings" link.

## 1.2.0

- **Live match games:** new games: **Block breaker** (an endless wall of bricks creeps down; new, tougher rows keep coming, the ball speeds up and the paddle shrinks; three balls), **Blockfall** (falling four-cell pieces in a 10×20 well: turn, hold, soft and hard drop, line clears, faster every 10 lines) and five survival games where your time is the score, shown big at the top: **Bullet dodge** (mouse or WASD through aimed shots, rings, sweeping walls and spirals), **Drifter** (turn, thrust and shoot rocks that split; every wave is bigger), **Runner** (jump blocks, duck bars, ever faster), **Lanes** (switch lanes through faster, denser traffic) and **Orbit** (swap between two rings around a core past debris and comets). Best scores and best times are kept on this PC.
- **Removed games:** Anagram rush, Paper toss, Merge, Flap, Stack and Echo (their saved bests are dropped). Neon Rush and Snake stay.
- Every game now pauses when Entry, the game or the window loses focus (Esc pauses too), respects Windows' reduce-motion setting, keeps its popups small in the top-right corner, and ends with a compact results card. The panel rules are unchanged: nothing opens unless you press it, it closes when agent select starts (or, if kept, when the match loads) and it's never open in a match.
- **Feedback removed for now.** It will come back as a Send button that files the report from inside the app (no GitHub account needed), with Copy as a fallback.
- Discord status: the fallback picture is now the Entry logo.

## 1.1.0 (unreleased)

- **Live match games:** the Neon Rush button on Live match is now a small games panel with a picker: Neon Rush plus seven quick single-player games, Snake, Anagram rush, Paper toss, Merge (2048-style), Flap, Stack and Echo. Best scores are kept on this PC. Same rules as before: nothing opens unless you press it, the panel closes when agent select starts (or, with "Keep games open in agent select", when the match loads), and it's never open in a match. Settings → Live match can hide it.
- **Neon Rush:** faster from the first second (more shapes, sooner and quicker), re-tuned so the 1, 2, 5 and 10 minute marks still mean what they did. Kill popups are small, sit in a feed at the top-right edge and fade fast, so they never cover the crosshair; streak calls are smaller too. Noodle (and his dances) are gone; when your health runs out the gorilla charges down the tunnel and punches the screen: cracked glass, K.O.!
- **Aim routines:** only tier-1 pros now (players on VCT partnered or international-league teams), with their current teams, plus Demon1 as a big aim creator. Free agents, tier-2 players and non-pros were removed.
- **Languages:** Russian, Polish, Italian, Vietnamese, Thai, Indonesian, Traditional Chinese, Simplified Chinese and Arabic (the whole window switches to right to left).
- **Career:** the Matches tab is now called Career (like the game's Career page), and clicking your rank in the top bar opens it on the Competitive tab. If Career is turned off in Settings, the rank isn't clickable.
- **Ranked history removed:** the tab is gone (your rank and RR stay in the top bar, and Career has every competitive game). Its rating read stays on for the top bar's session wins and losses.
- **Sidebar:** groups are now in the order Play, Account, Practice, Review, Tools.

## 1.0.0

First public release, and a new name: **Entry** (formerly Scoutboard). The download is now `Entry.exe`.

- **New name:** Scoutboard is now Entry. On the first start, your settings, saved accounts (logins stay encrypted), dodge log, boards, replays and Reaction test results are copied over from the old Scoutboard folder; the old folder is left as it was.
- **Neon Rush reworked:** every mode is endless (Endless, Switch, Track, Micro; the timed rounds are gone), no obstacles or spikes, and no score: your survival time is the score, shown big at the top middle, and your best time per mode is kept. Meet Noodle, the bean in the middle who dances after every kill; every kill gets a popup. When your health runs out, a gorilla in boxing gloves bonks him.
- **Neon Rush in Live match:** a Play Neon Rush button while you're in the menus or the queue. It closes when the match loads (by default already when agent select starts). Settings → Live match: show or hide it, keep it open in agent select, or open it when you start queueing.
- **Replays:** deathmatch games are no longer listed or saved (they have no rounds to replay).
- **Store:** your account's worth counts only skins that were sold in the store; others count as 0.
- **Sidebar** colours are back to the plain look.
- The Dodge button is now **off by default**. Turn it on in Settings → Agent select.
- Added README, privacy notes, security policy, issue templates and a download page.

## 0.9.0

- New Aim routines tab: KovaaK's playlists from VALORANT pros, with copy buttons.
- Neon Rush is now endless, with a Switch mode, obstacles from 1:00, milestones, frenzy and a dancing robot.
- Small map pictures on Matches and Ranked history.
- Closing the window now sends Entry to the tray (Settings → Close to tray).
- The suspicious-account warning has been removed for now.

## 0.8.0

- Replays play every round to its real end: defuse, detonation, time-out or the last kill.
- The Range in the Reaction test is now Neon Rush, with infinite ammo, combos and a results screen.
- More colour across the app; the sidebar is grouped into Play, Review, Practice, Account and Tools.
- Languages: Spanish, Portuguese (Brazil), French, German, Japanese, Korean and Turkish.

## 0.7.0

- Live match: lobby queue and party, lock-in countdown, and a Game mode switch.
- Matches: a tab per game mode, agent and map filters, coloured stats.
- Ranked history and the top bar redesigned.
- Store: wallet, Kingdom Credits store and an estimate of your account's worth.
- Dodge log per account, kept 30 days; remakes read from match history.
- Strategy board, Replays, Crosshair and Reaction test improvements; Feedback.
- Removed: Appear offline, Range in queue, remembered players, Player search, Friends favourites and the Free to play filter.

## 0.6.0 and earlier

Private test builds.
