# Entry

*Formerly Scoutboard. Named for the player who always goes in first.*

**[Download for Windows](https://github.com/Paul1xxz/entry/releases/latest/download/Entry.exe)** · [All releases](https://github.com/Paul1xxz/entry/releases) · [Changelog](CHANGELOG.md) · [Privacy](PRIVACY.md)

A desktop companion for VALORANT on Windows. It reads data from your game; the one thing it can do in the game is the Dodge button (see below). It shows:

- **Live match**: in the lobby, your queue and party (name, rank, level); a lock-in countdown in agent select; your team during agent select, and both teams once the match loads. For every player: rank (with the game's rank icons) and rating, peak rank, K/D, ADR and ACS, their last 10 competitive results, and which players queued together. Click a player for their recent games; click a game for its scoreboard.
- **Dodge button** (agent select): hold it for 2 seconds to leave agent select. It is the same as closing the game: you get the normal RR loss and queue timeout. A click or a short press does nothing. It is off by default; turn it on in Settings.
- **Game mode** (on by default, a switch on the Live match page): while you are in agent select or a match, Entry pauses its other background reads (friends, store, ranked history, the settings-sync offer) and picks them up after.
- **Matches**: your match history (each row with a small picture of the map) with a tab per game mode and agent and map filters, stats coloured green or red by how good they are, and full scoreboards (rounds, rank at the time, ACS, kills, deaths, K/D, ADR, headshot %, first bloods).
- **Ranked history**: your rank with its picture and RR bar, this session's wins and losses, and how each recent competitive game moved your rating (with the map's picture).
- **Accounts**: your accounts with name, tag, region, rank and level, plus a username and password you can copy into the Riot Client. Passwords are encrypted with your Windows account and never leave this PC; Entry never signs in for you. Each account shows whether the Riot Client's "Stay signed in" is on and when it expires (for the account signed in on this PC), any active penalty, and its match history when you click it (for accounts that have been signed in with Entry open).
- **Store**: daily offers on black tiles, a Night Market showcase when it's open, your wallet (VP, Kingdom Credits, Radianite), the Kingdom Credits store, and an estimate of what your skins are worth. In the last 2 hours before the daily reset a countdown appears next to Store.
- **Settings sync**: save one account's VALORANT settings (sensitivity, crosshair, keybinds, HUD, audio and the rest of the game's account settings) and copy them to another account with one button. When you switch accounts, a bar offers to copy your default settings. The other account's settings are backed up first, so you can undo. VALORANT must be closed while copying (the Riot Client stays open). It will not change graphics settings or the enemy highlight (player outline) colour; set those in the game on each account.
- **Dodge log**: the signed-in account's dodges (time, map, mode, how, RR change) for 30 days, remakes read from your match history, your last dodge's RR loss, and any active penalty and how long it has left.
- **Reaction test**: a click-when-it-changes test, and Range: Neon Rush, an abstract aim game in a neon tunnel with Noodle, a goofy bean in the middle who dances after every kill (and gets bonked by a gorilla in boxing gloves when your health runs out). Every mode is endless (Endless, Switch, Track, Micro) and there is no score: your survival time, big at the top, is the score, and your best time per mode is kept. 10:00 is a major achievement. It calms down with Windows' reduce-motion setting. Neon Rush is also on Live match while you're in the menus or the queue; it closes when the match loads, and Settings → Live match decides whether it shows and whether it stays open in agent select.
- **Aim routines**: KovaaK's playlists VALORANT pros use, with search, team and country filters and a Copy button for each share code.
- **Languages**: English, Español, Português (Brasil), Français, Deutsch, 日本語, 한국어 and Türkçe for the sidebar, top bar, Settings and page headings (Settings → Language; Match Windows by default). Agent, map and weapon names stay as the game shows them.
- **Crosshair**: build a crosshair from presets and six simple controls (advanced options folded away), previewed at in-game size on game-like scenes, then copy the code into VALORANT.
- **Friends**: who's online and what they're doing (in a match with map and score, agent select, in queue, menus, away, offline), with search, rank, level, party size, and a detail page with their recent stats and matches. Read-only; it only refreshes while the tab is open.
- **Strategy board**: pick a map, drag (or click to pick up and click to place) agents and abilities, abilities with their real areas (smokes, walls, cones; turn them by their handle), sized text boxes, the game's callouts, a play in up to 5 steps, a round imported from a replay that plays inside the board, save boards, export a picture or a `.scoutboard` file and open one.
- **Replays**: a 2D replay of any match (except deathmatch, which has no rounds) from Riot's match data (positions are exact at each kill and estimated in between), with play, pause, speed, kill markers, drawing and storyboard notes that pop up while you watch. Saved replays stay after Riot's history drops the match. Export and import `.scoutreplay` files to share them with your notes.
- **Auto-pause**: pauses Spotify, YouTube, Twitch and other media through Windows' media controls when a match starts, and can resume them afterwards. Discord is always left alone. Off by default.
- **Settings** (gear button): close to tray (on by default: the window's X keeps Entry in the system tray; quit from the tray icon's menu), bring Entry to the front when a match is found (off by default), the Dodge button, appearance (Light, Dark or Match Windows), Discord status (off by default), Tabs (turn off any tab you don't use; it then isn't loaded and does no background work), Start with Windows (off), and the update check (off by default; it checks the public GitHub releases of Paul1xxz/entry).
- **Phone companion** (off by default; Settings → Phone companion): open Entry on your phone over your home Wi-Fi as a small web app (add it to your home screen). Pair by scanning a QR code; the phone shows your live match (ranks and stats, hidden names stay hidden), rank, RR and session wins/losses, recent matches with scoreboards, the store and your wallet, the dodge log and friends online. Read-only, and the phone never signs in to Riot.
- **Feedback** (bottom of the sidebar): opens a pre-filled GitHub issue in your browser, or copies the text.

It is an original app. It is not Ascend, DailyVal or any other existing product, and it is not approved by Riot.

## Run it

**The easy way:** double-click `Entry.exe`, then open VALORANT or just the Riot Client. Nothing to install. It takes a few seconds to appear each time because the single file unpacks itself first.

Windows will show a blue "Windows protected your PC" box the first time, because the app is not code-signed. Choose **More info**, then **Run anyway**.

**Without the game:** once Entry has seen VALORANT run once, opening just the Riot Client (signed in) is enough for the store, matches, ranked history, accounts and friends. Live match needs the game.

**From source:** install [Node.js](https://nodejs.org) (LTS), then double-click `Start.bat`, or run `npm install` and `npm start`. To rebuild the single-file app yourself, run `npm run dist`; it lands in `dist/`.

## What it does and does not do

- **Never signs in for you.** It uses the session of the Riot Client already signed in on your PC. It reads the Riot Client's lockfile, asks the local client for session tokens, and keeps them in memory only. Logins you choose to save in Accounts are encrypted with your Windows account, only copied to your clipboard when you ask, and never sent anywhere.
- **Reads only, except two buttons.** Every request goes through a fixed read-only allowlist in `src/riot/client.js`. Queueing, picking or locking agents, chat, invites and loadout changes are not on it, so the app cannot do them. Two things are separate, fixed requests that run only when you press their button: Dodge (held for 2 seconds, only for the match the servers say you are in) and Settings sync's Copy settings (your own settings, written to the account signed in now, after a backup).
- **No game tampering.** It does not read game memory, inject anything or draw over the game.
- **Light.** Hardware acceleration is off, the window does not redraw when nothing changed, it checks less often when nothing is happening (every 10 seconds with no client, 30 seconds in Riot-Client-only mode), and nothing animates on a loop.
- **Hidden names stay hidden.** If a player hides their name from people outside their party, Entry shows the same placeholder the game shows and never looks the name up. Party members are the exception, because the game shows you their names too.
- **No API keys.** Nothing asks for a Riot developer key.
- **Discord status** (off by default) needs a free Discord Application ID that you create at discord.com/developers and paste into Settings. It shows your rank and whether you're in a match, never other players.
- **Player stats** come from each player's recent competitive matches, read through your own session in the background. Only each player's own numbers are kept; the names of others in those matches are never stored.
- **Players are not remembered.**
- **Asset names and pictures** (agents, maps, skins, rank icons) come from valorant-api.com, a public catalogue; if they can't be loaded, a drawn emblem is shown instead. Nothing about your account is sent there.
- **Phone companion** (off by default): when you turn it on, Entry listens on your PC's home-network address only and answers only devices on private (home) networks. A phone pairs with a one-time QR code (or 6-digit code, rate-limited) and gets a long random key in an HttpOnly cookie; the PC keeps only its SHA-256 hash, lists paired phones and can remove them. The phone gets what the window shows minus anything that identifies an account (no account, match or party IDs, tokens or passwords), and can't dodge or change settings. There's no HTTPS on a home network, so the traffic isn't encrypted: use it only on a Wi-Fi you trust. While Game mode holds, the phone gets the last saved copy instead of new reads.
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
src/phone.js         phone companion server (home network only, read-only)
src/qr.js            QR code encoder for phone pairing
src/phone-ui/        the phone web app
src/ui/              the window (plain HTML, CSS, JavaScript)
test/                simulated Riot client, test data and checks
```

---

Entry isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

## Licence

Copyright (c) 2026 Paul1xxz. All rights reserved. See `LICENSE`. Removed features are kept, unshipped, in `vault/`.
