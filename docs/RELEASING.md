# Releasing Entry

1. Bump `version` in `package.json`, add an entry to `src/whatsnew.js` and `CHANGELOG.md`.
2. `npm test`, then `npm run dist` (`electron-builder --win nsis portable --x64 --publish never`). `dist/` then holds the four release files:
   - `Entry-Setup.exe` — the installer (recommended download; updates itself)
   - `Entry-Setup.exe.blockmap` — lets installed copies download only what changed
   - `latest.yml` — tells installed copies the newest version, file name and sha512
   - `Entry.exe` — the portable version
3. On GitHub: **Releases → Draft a new release**.
   - **Choose a tag** → type `v<version>` (e.g. `v1.3.0`, matching `package.json`) → **Create new tag on publish**.
   - Title `Entry <version>`; paste the changelog entry.
   - Under **Attach binaries**, drop **all four files** from step 2. Keep the names exactly as built: the download page links to `releases/latest/download/Entry-Setup.exe` and `.../Entry.exe`, and `latest.yml` names `Entry-Setup.exe`. Never rename or re-zip them, and always upload the `latest.yml` from the same build as the `.exe` (its sha512 must match, or installed copies refuse the update).
   - **Never tick "Set as a pre-release"**, and leave **Set as the latest release** ticked. Installed copies only update to the latest full release; a pre-release is ignored and the `releases/latest/download/...` links don't point at it.
4. Publish. Installed copies find it when they next open (or within 6 hours), download it in the background and install it on restart. Portable copies show a note with a Download button.

Updates only ever come from this repository (`publish` in `electron-builder.yml`: GitHub, Paul1xxz/entry). A version is only installed if it is newer than the running one.

## One-time setup

- **Download page:** Settings → Pages → Source: *Deploy from a branch*, Branch `main`, folder `/docs`. It appears at `https://paul1xxz.github.io/entry/`.
- **Private vulnerability reports:** Settings → Security → enable *Private vulnerability reporting*.
- **Discord status:** create an application at discord.com/developers, copy its Application ID into `package.json` → `scoutboard.discordAppId`, so users don't have to paste their own.
- **Code signing (optional, removes the blue SmartScreen box over time):** buy a code-signing certificate (or use Azure Trusted Signing), then set `signExecutable` in `electron-builder.yml`. Once signed, keep signing every release with the same publisher name: electron-updater then also checks the installer's signature.
- **Riot:** a public app using Riot's data should be registered at developer.riotgames.com (Production key application, describe the app). Entry uses no developer key, but Riot's policy expects registration for public products.
