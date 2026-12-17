# Releasing Scoutboard

1. Bump `version` in `package.json`, add an entry to `src/whatsnew.js` and `CHANGELOG.md`.
2. `npm test`, then `npm run dist`. The app is `dist/Scoutboard.exe`.
3. On GitHub: **Releases → Draft a new release**.
   - **Choose a tag** → type `v<version>` → **Create new tag on publish**.
   - Title `Scoutboard <version>`; paste the changelog entry.
   - Under **Attach binaries**, drop `Scoutboard.exe` (keep the name exactly, the download page links to `releases/latest/download/Scoutboard.exe`).
   - Tick **Set as a pre-release** for `-rc` versions; untick it for the final.
4. Publish. The in-app update check (if a user turned it on) sees it within a day.

## One-time setup

- **Download page:** Settings → Pages → Source: *Deploy from a branch*, Branch `main`, folder `/docs`. It appears at `https://paul1xxz.github.io/entry/`.
- **Private vulnerability reports:** Settings → Security → enable *Private vulnerability reporting*.
- **Discord status:** create an application at discord.com/developers, copy its Application ID into `package.json` → `scoutboard.discordAppId`, so users don't have to paste their own.
- **Code signing (optional, removes the blue SmartScreen box over time):** buy a code-signing certificate (or use Azure Trusted Signing), then set `signExecutable` in `electron-builder.yml`.
- **Riot:** a public app using Riot's data should be registered at developer.riotgames.com (Production key application, describe the app). Scoutboard uses no developer key, but Riot's policy expects registration for public products.
