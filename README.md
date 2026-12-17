# Scoutboard

A desktop companion for VALORANT on Windows. It reads data from your game; the one thing it can do in the game is the Dodge button (see below). It shows:

- **Live match**: your team during agent select, and both teams once the match loads. For every player: rank (with the game's rank icons) and rating, peak rank, K/D, ADR and ACS, their last 10 competitive results, and which players queued together. Click a player for their recent games; click a game for its scoreboard.
- **Dodge button** (agent select): hold it for 2 seconds to leave agent select. It is the same as closing the game: you get the normal RR loss and queue timeout. A click or a short press does nothing. It is on by default while it is being tested and can be switched off in Settings.
- **Suspicious activity alert**: in Competitive matches, a player is flagged only when all three are true across their ranked games this act (up to the last 10): K/D under 0.8, win rate under 40% and ADR under 120. The window turns red with a banner naming each flagged player and their numbers, and Scoutboard comes to the front (at most once a minute). Both parts can be switched off in Settings. There are no Windows notifications.
- **Matches**: your match history in every queue, with full scoreboards (rounds, rank at the time, ACS, kills, deaths, K/D, ADR, headshot %, first bloods).
- **Ranked history**: recent competitive games and how each moved your rating.
- **Player search**: profiles for players you've met with a visible name: rank, peak, last-10 stats, games with and against you, every match you shared and your tags. Your last 5 searches are kept.
- **Accounts**: your accounts with name, tag, region, rank and level, plus a username and password you can copy into the Riot Client. Passwords are encrypted with your Windows account and never leave this PC; Scoutboard never signs in for you. Each account shows whether the Riot Client's "Stay signed in" is on and when it expires (for the account signed in on this PC), any active penalty, and its match history when you click it (for accounts that have been signed in with Scoutboard open).
- **Store**: daily offers on black tiles, and a Night Market showcase when it's open. In the last 2 hours before the daily reset a countdown appears next to Store.
- **Settings sync**: save one account's VALORANT settings (sensitivity, crosshair, keybinds, HUD, audio and the rest of the game's account settings) and copy them to another account with one button. When you switch accounts, a bar offers to copy your default settings. The other account's settings are backed up first, so you can undo. VALORANT must be closed while copying (the Riot Client stays open). It will not change graphics settings or the enemy highlight (player outline) colour; set those in the game on each account.
- **Dodge log**: every dodge with time, map, mode and RR change, plus any active penalty and how long it has left.
- **Reaction test**: a click-when-it-changes test and a target mode, with your best results.
- **Crosshair**: build a crosshair from presets and six simple controls (advanced options folded away), previewed at in-game size on game-like scenes, then copy the code into VALORANT.
- **Friends**: who's online and what they're doing (in a match with map and score, agent select, in queue, menus, away, offline), with search, favourites, a "Free to play" filter, rank, level, party size, games together, and a detail page with their recent stats and matches. Read-only; it only refreshes while the tab is open.
- **Strategy board**: pick a map, drag agents and abilities on, draw with pen, arrow, area and text, show a play in up to 5 steps, save boards and export a picture.
- **Replays**: a 2D replay of any match from Riot's match data (positions are exact at each kill and estimated in between), with play, pause, speed, kill markers, drawing and storyboard notes that pop up while you watch. Saved replays stay after Riot's history drops the match.
- **Range in queue**: explains that VALORANT offers no way for apps to do this; use the in-game Range button while you queue.
- **Auto-pause**: pauses Spotify, YouTube, Twitch and other media through Windows' media controls when a match starts, and can resume them afterwards. Discord is always left alone. Off by default.
- **Appear offline**: launch VALORANT from Scoutboard and show as offline or on mobile to friends (like Deceive). Scoutboard must keep running while you play; closing the window sends it to the tray.
- **Settings** (gear button): alert switches, bring Scoutboard to the front when a match is found (off by default), the Dodge button, appearance (Light, Dark or Match Windows), Discord status (off by default), Tabs (turn off any tab you don't use; it then isn't loaded and does no background work), Start with Windows (off), update check (off; no update source yet), and forgetting remembered players.

It is an original app. It is not Ascend, DailyVal or any other existing product, and it is not approved by Riot.

## Run it

**The easy way:** double-click `Scoutboard.exe`, then open VALORANT or just the Riot Client. Nothing to install. It takes a few seconds to appear each time because the single file unpacks itself first.

Windows will show a blue "Windows protected your PC" box the first time, because the app is not code-signed. Choose **More info**, then **Run anyway**.

**Without the game:** once Scoutboard has seen VALORANT run once, opening just the Riot Client (signed in) is enough for the store, matches, ranked history, accounts and player search. Live match needs the game.

**From source:** install [Node.js](https://nodejs.org) (LTS), then double-click `Start.bat`, or run `npm install` and `npm start`. To rebuild the single-file app yourself, run `npm run dist`; it lands in `dist/`.

## What it does and does not do

- **No password.** It uses the session of the Riot Client already signed in on your PC. It reads the Riot Client's lockfile, asks the local client for session tokens, and keeps them in memory only. Nothing asks for, stores or sends a password.
- **Reads only, except two buttons.** Every request goes through a fixed read-only allowlist in `src/riot/client.js`. Queueing, picking or locking agents, chat, invites and loadout changes are not on it, so the app cannot do them. Two things are separate, fixed requests that run only when you press their button: Dodge (held for 2 seconds, only for the match the servers say you are in) and Settings sync's Copy settings (your own settings, written to the account signed in now, after a backup).
- **No game tampering.** It does not read game memory, inject anything or draw over the game.
- **Light.** Hardware acceleration is off, the window does not redraw when nothing changed, it checks less often when nothing is happening (every 10 seconds with no client, 30 seconds in Riot-Client-only mode), and nothing animates on a loop.
- **Hidden names stay hidden.** If a player hides their name from people outside their party, Scoutboard shows the same placeholder the game shows and never looks the name up. Party members are the exception, because the game shows you their names too.
- **No API keys.** Nothing asks for a Riot developer key.
- **Discord status** (off by default) needs a free Discord Application ID that you create at discord.com/developers and paste into Settings. It shows your rank and whether you're in a match, never other players.
- **Players you've met** (visible ones only: never you, never anyone hiding their name) are remembered in a file in Scoutboard's own app-data folder. "Forget remembered players" in Settings clears it.
- **Player stats** come from each player's recent competitive matches, read through your own session in the background. Only each player's own numbers are kept; the names of others in those matches are never stored.
- **Hidden players are never profiled.** Tags and "met before" only apply to players whose names were visible. The suspicious-activity flag uses stats only, so it can apply to a hidden player without revealing who they are.
- **Asset names and pictures** (agents, maps, skins, rank icons) come from valorant-api.com, a public catalogue; if they can't be loaded, a drawn emblem is shown instead. Nothing about your account is sent there.
- **No enemy team in agent select.** The game does not send it until the match loads.

## Know the risk

The live match, rank, store and dodge features use the game client's own interface. Riot does not offer or support that interface for third-party apps, can change or block it at any time, and has said that unapproved apps can lead to action against accounts. The Dodge button and Settings sync are the features that change something, so they carry the most risk. Use it at your own risk, and switch it off in Settings if you'd rather not take that risk. If you want to publish an app like this, apply for Riot's approval first.

## Status

- Tested against a simulated Riot client and with test data (`npm test`), and every screen was checked in light and dark.
- The Windows `.exe` was built on Linux and has **not** been started on a Windows PC.
- It has **not** been run against the live game, including Riot-Client-only mode, Dodge, Settings sync, penalties and "Stay signed in". Riot changes these endpoints without notice, so expect to fix small things on first contact.

## Layout

```
src/main.js          window and wiring
src/preload.js       the only bridge between the window and the app
src/riot/client.js   lockfile, local session, read-only allowlist, dodge
src/riot/service.js  polling and turning answers into what the window shows
src/riot/assets.js   agent, map, skin names and rank icons
src/riot/prefs.js    VALORANT settings format (Settings sync)
src/settings-sync.js saved settings, backups, copy and undo
src/accounts.js      saved accounts and encrypted logins
src/dodgelog.js      dodge log
src/discord.js       Discord status
src/ui/              the window (plain HTML, CSS, JavaScript)
test/                simulated Riot client, test data and checks
```

---

Scoutboard isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.
