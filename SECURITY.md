# Security

Please report security problems privately through GitHub: **Security → Report a vulnerability** on this repository. Don't open a public issue for them.

Scope that matters most:

- Anything that lets a web page, file or other program reach the app's Riot session, saved logins or the window bridge (`src/preload.js`).
- Any way the app could make a Riot request outside its read-only allowlist (`src/riot/client.js`), other than the Dodge and Settings sync buttons.
- Saved logins leaving the PC or appearing in logs.

Only the latest release is supported.
