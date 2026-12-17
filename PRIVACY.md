# Privacy

Entry runs on your PC. It has no server and no account, and it collects no analytics.

**What it reads.** Your signed-in Riot Client's local interface (through its lockfile) and Riot's game services, using your own session. Session tokens are kept in memory only.

**What it stores, on your PC only** (in `%AppData%\Entry`):

- Your settings, saved crosshairs, strategy boards and replays.
- Settings-sync copies of your own VALORANT settings and their backups.
- The dodge log, tagged per account by a salted hash, never by your Riot ID.
- Logins you choose to save in Accounts, encrypted with your Windows account (Electron safeStorage). They are never shown in logs and never sent anywhere.

**What it does not store.** Other players. Their names from matches it reads are never saved.

**What leaves your PC.**

- Requests to Riot (with your own session), the same ones the game client makes.
- Agent, map and skin pictures from valorant-api.com (no account data is sent).
- Only if you turn them on: the update check (GitHub releases of this repository), Discord status (your rank and whether you're in a match, sent to your local Discord app).
- Feedback opens a GitHub issue in your browser; nothing is sent unless you submit it there.

To remove everything, delete `%AppData%\Entry` and `Entry.exe` (and `%AppData%\Scoutboard` if you used Entry under its old name).
