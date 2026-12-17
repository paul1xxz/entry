# Feedback (vaulted in 1.2.0)

The sidebar's Feedback tab (bottom of the sidebar): a text box with **Send** (opened a pre-filled GitHub issue
on Paul1xxz/entry in the browser) and **Copy** (copied the text plus the new-issue link). Removed from the app
for now because Send made every user go to GitHub and sign in. The plan to bring it back is "option 1" below.

## What was cut (and where it goes back)

- `src/feedback.js` → back to `src/feedback.js`; `test/feedback.test.js` → back to `test/` and add
  `node test/feedback.test.js` to the `npm test` script in package.json.
- `cut-main.js`: the `require('./feedback')` line (top of `src/main.js`) and the `feedback:open` / `feedback:copy`
  IPC handlers (inside the IPC setup, just before "What's new").
- `cut-preload.js`: `feedbackOpen` / `feedbackCopy` in `src/preload.js`.
- `cut-app.js`: `viewFeedback()` and its state from `src/ui/app.js`, the `view === 'feedback'` branch in `render()`
  and the `#feedbackNav` click wiring.
- `cut-index.html`: the sidebar button (in `.side-foot`, before `#conn`).
- `cut-css.css`: the `.fb-*` rules and the nav icon from `src/ui/style.css`.
- `cut-i18n.js`: `nav.feedback` in all 17 languages (the page's own text was English only; translate it when restoring).
- README.md and PRIVACY.md had one line each about Feedback (see git history) — put back the new wording.

## Option 1 (planned): Send from inside the app, no GitHub account needed

```
Entry (Send) ──POST JSON──▶ Cloudflare Worker ──GitHub API (token is a Worker secret)──▶ new issue on Paul1xxz/entry
```

- The app POSTs `{ text, appVersion, windowsVersion, website }` to `https://entry-feedback.<your-subdomain>.workers.dev/feedback`.
  Nothing else: no account names, no Riot ids, no IP in the issue. `website` is a hidden honeypot field left empty.
- The Worker (draft in `worker/worker.js`, config in `worker/wrangler.toml`):
  - only `POST /feedback` with JSON; body ≤ 8 KB; text 10–4000 characters; control characters stripped;
  - honeypot filled → pretends success, creates nothing;
  - rate limit: 5 reports per IP per hour (KV counter keyed by a salted SHA-256 of the IP, expires after 1 hour);
  - creates the issue with title `Feedback: <first line>`, the text, a `Entry 1.2.0 · Windows …` footer and the
    `feedback` label; returns `{ ok, number }`.
  - The GitHub token exists only as the Worker secret `GITHUB_TOKEN`; it is never in the app, the repo or logs.
- In the app: Send → main process does the `fetch` (not the renderer; add the Worker host to the allowed hosts),
  shows "Sent, thanks!" or the error; **Copy stays** as the fallback (copies the text + the new-issue link) for
  when the Worker is down or rate-limited. PRIVACY.md must say: feedback text and app/Windows version go to a
  Cloudflare Worker and become a public GitHub issue.

### Steps for you (one time)

1. **GitHub token**: github.com → your avatar → Settings → Developer settings → Personal access tokens →
   **Fine-grained tokens** → Generate new token. Name `entry-feedback`, expiration up to 1 year (put a reminder to
   renew), Resource owner: Paul1xxz, Repository access: **Only select repositories → Paul1xxz/entry**,
   Permissions → Repository permissions → **Issues: Read and write** (nothing else). Generate and copy it (shown once).
2. Create a `feedback` label on the repo (Issues → Labels → New label), or remove `labels` from worker.js.
3. **Cloudflare account**: sign up free at dash.cloudflare.com (the free Workers plan is enough). Install Node.js if
   you don't have it.
4. In a terminal, in `vault/feedback/worker/`:
   - `npx wrangler login` (opens the browser to allow Wrangler)
   - `npx wrangler kv namespace create RATE` → copy the `id` it prints into `wrangler.toml`
   - `npx wrangler secret put GITHUB_TOKEN` → paste the token from step 1
   - `npx wrangler secret put IP_SALT` → paste any long random text
   - `npx wrangler deploy` → it prints the URL, e.g. `https://entry-feedback.<name>.workers.dev`
5. Test: `curl -X POST https://entry-feedback.<name>.workers.dev/feedback -H "content-type: application/json" -d "{\"text\":\"Test from curl, please close\"}"`
   → an issue appears on the repo. Close it.
6. Send the Worker URL to whoever restores this feature; it goes in package.json (`scoutboard.feedbackUrl`), and the
   app's Send uses it.

To revoke: delete the token on GitHub (the Worker then returns `GITHUB_401`), or `npx wrangler delete`.
