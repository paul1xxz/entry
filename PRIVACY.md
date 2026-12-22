# Privacy

Entry runs on your PC. It has no server and no account, and it collects no analytics.

**What it reads.** Your signed-in Riot Client's local interface (through its lockfile) and Riot's game services, using your own session. Session tokens are kept in memory only.

**What it stores, on your PC only** (in `%AppData%\Entry`):

- Your settings, saved crosshairs, strategy boards and replays.
- Settings-sync copies of your own VALORANT settings and their backups.
- The dodge log, tagged per account by a salted hash, never by your Riot ID.
- A troubleshooting log (`logs\entry.log`, at most about 3 MB in 3 files): which connection step worked or failed and, per request to Riot, the service, the path with IDs replaced by `{id}`, the status code and timing. Tokens, cookies, account IDs and your Windows user name are removed before anything is written. It never leaves your PC unless you copy it yourself (Settings → Troubleshooting → Copy diagnostics). Your region is also remembered per account, keyed by a salted hash.
- `accounts.json`, only if you saved logins in the Accounts tab of an older version (it was removed in 1.3.6). They stay encrypted with your Windows account (Electron safeStorage); Entry no longer reads them, shows them or sends them anywhere. Delete the file to remove them.

**What it does not store.** Other players. Names from matches it reads are only kept in memory while you look at them, except in replays you choose to save: a saved replay holds the players' Riot IDs from that match's data, as its scoreboard shows them (no account IDs). Delete the replay to remove them.

**What leaves your PC.**

- Requests to Riot (with your own session), the same ones the game client makes. If the Riot Client's own entitlements read fails, Entry exchanges your session's access token for an entitlements token at Riot's entitlements service (entitlements.auth.riotgames.com), as the game does.
- Agent, map and skin pictures from valorant-api.com (no account data is sent).
- Updates (on by default, can be turned off in Settings → Updates): Entry asks this repository's GitHub releases (Paul1xxz/entry) whether there is a newer version. The installed version (Entry-Setup.exe) checks when Entry opens and every 6 hours and, if there is one, downloads it from those GitHub releases (checked against its sha512) and installs it when you restart or quit Entry. The portable version (Entry.exe) only asks once when it opens and shows a note; it downloads nothing. Nothing about you is sent.
- Only if you turn it on: Discord status (your rank and whether you're in a match, sent to your local Discord app).

To remove everything, uninstall Entry in Windows Settings → Apps (or delete `Entry.exe`), then delete `%AppData%\Entry` (and `%AppData%\Scoutboard` if you used Entry under its old name).
