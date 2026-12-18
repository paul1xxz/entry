# Privacy

Entry runs on your PC. It has no server and no account, and it collects no analytics.

**What it reads.** Your signed-in Riot Client's local interface (through its lockfile) and Riot's game services, using your own session. Session tokens are kept in memory only.

**What it stores, on your PC only** (in `%AppData%\Entry`):

- Your settings, saved crosshairs, strategy boards and replays.
- Settings-sync copies of your own VALORANT settings and their backups.
- The dodge log, tagged per account by a salted hash, never by your Riot ID.
- Logins you choose to save in Accounts, encrypted with your Windows account (Electron safeStorage). They are never shown in logs and never sent anywhere.

**What it does not store.** Other players. Names from matches it reads are only kept in memory while you look at them, except in replays you choose to save: a saved replay holds the players' Riot IDs from that match's data, as its scoreboard shows them (no account IDs). Delete the replay to remove them.

**What leaves your PC.**

- Requests to Riot (with your own session), the same ones the game client makes.
- Agent, map and skin pictures from valorant-api.com (no account data is sent).
- The update check (on by default, can be turned off in Settings): one request to this repository's GitHub releases when Entry opens. Nothing about you is sent.
- Only if you turn it on: Discord status (your rank and whether you're in a match, sent to your local Discord app).

To remove everything, delete `%AppData%\Entry` and `Entry.exe` (and `%AppData%\Scoutboard` if you used Entry under its old name).
