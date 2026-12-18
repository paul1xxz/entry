# Entry

*Formerly Scoutboard. Named for the player who always goes in first.*

**[Download for Windows](https://github.com/Paul1xxz/entry/releases/latest/download/Entry-Setup.exe)** (installer, updates itself) · [Portable version](https://github.com/Paul1xxz/entry/releases/latest/download/Entry.exe) · [All releases](https://github.com/Paul1xxz/entry/releases) · [Changelog](CHANGELOG.md) · [Privacy](PRIVACY.md) · [Follow on X](https://x.com/EntryAppli)

A desktop companion for VALORANT on Windows. It reads data from your game; the one thing it can do in the game is the Dodge button (see below). It shows:

- **Live match**: in the lobby, your queue and party (name, rank, level); a lock-in countdown in agent select; your team during agent select, and both teams once the match loads. For every player: rank (with the game's rank icons) and rating, peak rank, and stats from their last 10 games of the mode you're playing (K/D, ADR and ACS in round modes; K/D, headshot % and kills per game in Deathmatch, Team Deathmatch and Escalation), their last 10 ranked results, and which players queued together. Both teams fit the default window without scrolling. Click a player for their recent games; click a game for its scoreboard.
- **Dodge button** (agent select): hold it for 2 seconds to leave agent select. It is the same as closing the game: you get the normal RR loss and queue timeout. A click or a short press does nothing. It is on by default; turn it off in Settings → Live match.
- **Game mode** (on by default, a switch on the Live match page): while you are in agent select or a match, Entry pauses its other background reads (friends, store, your session record, the settings-sync offer) and picks them up after.
- **Career** (formerly Matches; click your rank in the top bar to open it): your match history (each row with a small picture of the map) with a tab per game mode and agent and map filters, stats coloured green or red by how good they are, and full scoreboards with every player's name (rounds, rank at the time, ACS, kills, deaths, K/D, ADR, headshot %, first bloods).
- **Accounts**: your accounts with name, tag, region, rank and level, plus a username and password you can copy into the Riot Client. Passwords are encrypted with your Windows account and never leave this PC; Entry never signs in for you. Each account shows whether the Riot Client's "Stay signed in" is on and when it expires (for the account signed in on this PC), any active penalty, and its match history when you click it (for accounts that have been signed in with Entry open).
- **Store**: daily offers on black tiles, a Night Market showcase when it's open, your wallet (VP, Kingdom Credits, Radianite), the Kingdom Credits store, and an estimate of what your skins are worth. In the last 2 hours before the daily reset a countdown appears next to Store.
- **Settings sync**: save one account's VALORANT settings (sensitivity, crosshair, keybinds, HUD, audio and the rest of the game's account settings) and copy them to another account with one button. When you switch accounts, a bar offers to copy your default settings. The other account's settings are backed up first, so you can undo. VALORANT must be closed while copying (the Riot Client stays open). It will not change graphics settings or the enemy highlight (player outline) colour; set those in the game on each account.
- **Dodge log**: the signed-in account's dodges (time, map, mode, how, RR change) for 30 days, remakes read from your match history, your last dodge's RR loss, and any active penalty and how long it has left.
- **Reaction test**: a click-when-it-changes test, and Range: Neon Rush, an abstract aim game in a neon tunnel: small kill popups at the edge, and when your health runs out a gorilla in boxing gloves punches the screen. Every mode is endless (Endless, Switch, Track, Micro) and keeps getting harder: after a gentle start, from 2:00 it steps up every 30 seconds (a small "LEVEL" note under the timer). There is no score: your survival time, big at the top, is the score, and your best time per mode is kept. 10:00 is a major achievement. It calms down with Windows' reduce-motion setting. Live match has a games panel (Snake, Block breaker, Blockfall, survival games: Bullet dodge, Drifter, Runner, Lanes and Orbit, and Neon Rush) in the menus, the queue and, by default, during the match: an open game stays open when the match loads and pauses when you tab back into VALORANT. Settings → Live match decides whether it shows, whether it stays open in agent select, and whether games can be played during a match.
- **Aim routines**: KovaaK's playlists VALORANT pros use, with search, team and country filters and a Copy button for each share code.
- **Languages**: every page in 17 languages: English, Español, Português (Brasil), Français, Deutsch, 日本語, 한국어, Türkçe, Русский, Polski, Italiano, Tiếng Việt, ไทย, Bahasa Indonesia, 繁體中文, 简体中文 and العربية (right to left). Settings → Language; Match Windows by default. Agent, map, weapon and skin names are shown in English, as Riot's data gives them.
- **Crosshair**: build a crosshair from presets and six simple controls (advanced options folded away), previewed at in-game size on game-like scenes, then copy the code into VALORANT.
- **Friends**: who's online and what they're doing (in a match with map and score, agent select, in queue, menus, away, offline), with search, rank, level, party size, and a detail page with their recent stats and matches. Read-only; it only refreshes while the tab is open.
- **Strategy board**: pick a map, drag (or click to pick up and click to place) agents and abilities, abilities with their real areas (smokes, walls, cones; turn them by their handle), sized text boxes, the game's callouts, a play in up to 5 steps, a round imported from a replay that plays inside the board, save boards, export a picture or a `.scoutboard` file and open one.
- **Replays**: a 2D replay of any match (except deathmatch, which has no rounds) from Riot's match data (positions are exact at each kill and estimated in between), with play, pause, speed, kill markers, drawing and storyboard notes that pop up while you watch. Saved replays stay after Riot's history drops the match. Export and import `.scoutreplay` files to share them with your notes.
- **Auto-pause**: pauses Spotify, YouTube, Twitch and other media through Windows' media controls when a match starts, and can resume them afterwards. Discord is always left alone. Off by default.
- **Settings** (gear button): close to tray (on by default: the window's X keeps Entry in the system tray; quit from the tray icon's menu), bring Entry to the front when a match is found (off by default), the Dodge button, appearance (Light, Dark or Match Windows), Discord status (off by default), Tabs (turn off any tab you don't use; it then isn't loaded and does no background work), Start with Windows (off), and updates (on by default; the installed version updates itself from the public GitHub releases of Paul1xxz/entry, the portable version shows a note with a download link; Settings → Updates shows which kind your copy is).

It is an original app. It is not Ascend, DailyVal or any other existing product, and it is not approved by Riot.

## Run it

**Recommended: `Entry-Setup.exe`.** Run it once: Entry installs for your Windows user only (no admin prompt), adds Desktop and Start menu shortcuts and opens. Then open VALORANT or just the Riot Client. The installed version **updates itself**: when a new version is out it downloads in the background (a pink card at the top right shows the progress) and installs when you restart Entry, or when you next quit it. Uninstall from Windows Settings → Apps; your settings in `%AppData%\Entry` are kept.

**Portable: `Entry.exe`.** One file, nothing to install: double-click it. It takes a few seconds to appear each time because the single file unpacks itself first. It doesn't update itself; when a new version is out it shows a note with a Download button. Both versions share the same settings, so you can switch between them.

Windows will show a blue "Windows protected your PC" box the first time, because the app is not code-signed. Choose **More info**, then **Run anyway**.

**Without the game:** once Entry has seen VALORANT run once, opening just the Riot Client (signed in) is enough for the store, Career, accounts and friends. Live match needs the game.

**From source:** install [Node.js](https://nodejs.org) (LTS), then double-click `Start.bat`, or run `npm install` and `npm start`. To build the installer and the portable app yourself, run `npm run dist`; they land in `dist/`.

## What it does and does not do

- **Never signs in for you.** It uses the session of the Riot Client already signed in on your PC. It reads the Riot Client's lockfile, asks the local client for session tokens, and keeps them in memory only. Logins you choose to save in Accounts are encrypted with your Windows account, only copied to your clipboard when you ask, and never sent anywhere.
- **Reads only, except two buttons.** Every request goes through a fixed read-only allowlist in `src/riot/client.js`. Queueing, picking or locking agents, chat, invites and loadout changes are not on it, so the app cannot do them. Two things are separate, fixed requests that run only when you press their button: Dodge (held for 2 seconds, only for the match the servers say you are in) and Settings sync's Copy settings (your own settings, written to the account signed in now, after a backup).
- **No game tampering.** It does not read game memory, inject anything or draw over the game.
- **Light.** Hardware acceleration is off, the window does not redraw when nothing changed, it checks less often when nothing is happening (every 10 seconds with no client, 30 seconds in Riot-Client-only mode), and nothing animates on a loop.
- **Hidden names stay hidden in Live match.** If a player hides their name from people outside their party, Live match (agent select and in game) shows the same placeholder the game shows and never looks the name up. Party members are the exception, because the game shows you their names too. Hiding only applies during the live match: Career and Replays show every player's name from Riot's match data once the match is over, as the game's own Career and trackers do.
- **No API keys.** Nothing asks for a Riot developer key.
- **Discord status** (off by default) needs a free Discord Application ID that you create at discord.com/developers and paste into Settings. It shows your rank and whether you're in a match, never other players.
- **Player stats** come from each player's recent matches of the mode you're playing, read through your own session in the background. Only each player's own numbers are kept; the names of others in those matches are never stored.
- **Players are not remembered.**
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

Entry isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

## Licence

Copyright (c) 2026 Paul1xxz. All rights reserved. See `LICENSE`. Removed features are kept, unshipped, in `vault/`.
