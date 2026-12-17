# Duo minigames (vault, not shipped)

Quick 1v1 games for you and your duo to play in a live match's down time (buy phase, after you die)
or in queue. 33 games, each one over in about a minute (every real-time game has a hard 90 s cap,
most turn games are much shorter). Nothing here is wired into the shipped app: `electron-builder.yml`
only packages `src/`, and the vault is not in `npm test`.

Moves only ever travel over a minigames transport (local, or our own relay). **Never Riot chat.**

## The games
| Group | Games |
|---|---|
| Quick turns | Tic-tac-toe, Four in a row (Connect Four style), Rock paper scissors (Bo5, hidden picks), Dots and boxes (3x3), Last stick (Nim, own pick), Pig dice (own pick), Speed checkers (6x6, 8 s a move), Wild eights (crazy-eights style), Sea battle (5x5 Battleship style, ships placed for you) |
| Words and quiz | VALORANT trivia (30 original questions), VALORANT hangman (agents and maps, race, spike-shaped lives instead of a gallows), Word hunt (4x4 letters, 60 s), Anagrams (six letters, 45 s), Who is it? (20-questions style, agents and maps), Memory race |
| Arcade (real-time) | Reaction duel, Paddle duel (Pong), Air hockey, Table soccer (two rods each), Table tennis (top-down, ball height + bounce rules), Neon trails (light cycles), Tank duel (shots bounce once), Sumo push (dash), Target race (own pick) |
| Aim and shoot | Pool race (3 balls each + black), Cup race (cup pong style), Darts (9 darts, wobbling hand), Archery (6 arrows, wind), Hoops (40 s shootout), Knock-off (knockout style), Curling (3 stones each), Mini golf race (same hole, both at once), Paint cannons (artillery with hills and wind) |

The party pack (pool, cup race, darts, archery, hoops, knock-off, word hunt, anagrams, checkers,
paint cannons, wild eights, who is it?) takes its *mechanics* from the iMessage game collections;
names, rules details, art and code are our own. Trademarked names are avoided in the UI
("Four in a row", "Sea battle", "Paddle duel", "Neon trails").
All art is drawn on a canvas from shapes, in the app's theme colours (light and dark); no images.
The product name lives in one constant (`APP_NAME` in `ui/minigames.js`, overridable with
`self.MG_APP_NAME`) because the app is going to be renamed.

## Files
- `logic/` pure, deterministic game modules (no DOM, no timers, no network), shared by node and the page:
  `core.js` (registry, seeded RNG, `simulate`), `turn.js`, `realtime.js`, `party.js`, `data.js`
  (word list for hangman + trivia), `words-en.js` (35k English words from SCOWL for Word hunt and
  Anagrams, offensive words removed; licence in `LICENSE-words.txt`), `index.js` (node entry).
  Contract per game: `init(seed)`, `move(state, p, m)` (turn games), `step(state, [in0, in1])`
  (fixed 1/60 s tick), `view(state, p)` (hides the other side's secrets: ships, picks, hands,
  the hangman word, trivia answer...), `bot(view, p, rnd, mem)`.
- `net/transport.js` the pluggable transport: `connect(room) → {role}`, `send(msg)`, `onMessage(fn)`,
  `onStatus(fn)`, `close()`. `localPair()` (both players in one window) and `relayTransport(url)`
  (WebSocket client for the relay).
- `net/session.js` host-authoritative session over any transport. The host (player 0) owns the state,
  applies both players' moves, steps real-time games at 60 Hz and sends the guest a *view* (30 Hz
  snapshots for real-time, on change for turn games). The guest only sends moves and held keys
  (only when they change). Also pause/resume (both screens) and rematch.
- `main-parts.js` main-process part: `roomIdFor(partyId)` (salted SHA-256), `duoInfo(party, selfId, nameOf)`,
  `registerMinigamesIpc(ipcMain, getDuo)` and the `RELAY_URL` constant.
- `relay/worker.js` + `relay/wrangler.toml` Cloudflare Worker + Durable Object relay (not deployed).
- `ui/minigames.js`, `ui/minigames-draw.js`, `ui/minigames-draw2.js`, `ui/minigames.css` the page
  (`window.ScoutMinigames`): picker, play screen, opponent modes **vs Bot**, **Same keyboard**
  (left WASD + Space, right arrows + Enter; turn games by mouse in turns) and **Duo (relay)**.
- `preview.html` / `preview.js` / `preview.css` standalone preview; `shots.js` screenshot script.
- `test/logic.test.js`, `test/net.test.js`.

## Run it
```
node vault/minigames/test/logic.test.js
node vault/minigames/test/net.test.js
xvfb-run -a npx electron --no-sandbox vault/minigames/shots.js /tmp/vault-shots/minigames
```
The local modes use the same messages as the relay (the bot plays as the guest over `localPair()`),
so the protocol is exercised without a server.

## Restoring it into the app
1. Copy `logic/`, `net/` and `ui/*` into `src/ui/minigames/` (keep the folder layout; the files are
   plain scripts that attach to `self.MG`, `self.MGNet`, `self.MGDraw`, `self.ScoutMinigames`).
   Add the `<script>` tags in the order `preview.html` uses, and `minigames.css`, to `src/ui/index.html`.
2. Copy `main-parts.js` to `src/minigames-main.js`. In `src/main.js`:
   `require('./minigames-main').registerMinigamesIpc(ipcMain, getDuo)`, where `getDuo()` reads the
   party the app already fetches (`GET parties/v1/players/{self}` then `parties/v1/parties/{id}`, see
   `src/riot/service.js`) and returns `duoInfo(party, selfId, nameOf)`. Only `{ duo, room, partner, relay }`
   leaves the main process; **the raw party id and PUUIDs must never be sent to the renderer.**
3. `src/preload.js`: add `minigamesDuo: () => ipcRenderer.invoke('minigames:duo')` to the bridge.
4. Nav: add a `nav-item` (`data-view="minigames"`) and on open call
   `ScoutMinigames.mount(viewEl, { getDuo: () => window.scoutboard.minigamesDuo() })`.
   Optional: a small "Play vs <duo>?" toast when `duo` turns true in queue / agent select.
5. CSP in `src/ui/index.html`: add `connect-src https://<your-relay>.workers.dev wss://<your-relay>.workers.dev`
   (today the app has no `connect-src`, so WebSockets are blocked).
6. Pause: when the live-match phase says a round is running (not buy phase / not dead), call
   `ScoutMinigames.pause(true, 'Round live')`, and `pause(false)` when it ends; both screens freeze.
7. Add the two test files to `package.json`'s `test` script (fix the `require` paths).

## Going live: what you need to provide
No API keys or tokens are stored in the app. The relay URL is not a secret.
1. A free Cloudflare account (https://dash.cloudflare.com/sign-up). The Workers **Free** plan is enough.
2. In a terminal: `cd vault/minigames/relay` (or wherever you copied it), then `npx wrangler login`
   (opens the browser once, the login stays on your PC, not in the app).
3. `npx wrangler deploy`. Wrangler prints an address like `https://scoutboard-relay.<you>.workers.dev`.
4. Paste that address into `RELAY_URL` in `main-parts.js` (→ `src/minigames-main.js`) and into the CSP
   (step 5 above), then build. Both duo players need the same app version (same room salt and protocol).

### What the relay does
`GET /room/<64 hex>` upgrades to a WebSocket and joins a Durable Object named after that room id.
The first player is the host, the second the guest; a third gets 409. It forwards each text message
to the other player (max 16 KB per message, 90 messages/s per socket), tells the other side when
someone joins or leaves, and stores and logs nothing. The room id is SHA-256 of a fixed salt plus
the party id, made in the main process; the relay never sees a Riot id.

### Free tier limits (Cloudflare docs, checked Dec 2026)
- Workers Free: 100,000 requests a day (each game connection is one request).
- Durable Objects on the Free plan: 100,000 requests a day and 13,000 GB-s of duration a day; incoming
  WebSocket messages are billed at a 20:1 ratio (20 messages = 1 request); only SQLite-backed Durable
  Objects (as in `wrangler.toml`) are available. Daily limits reset at 00:00 UTC; past a limit new
  requests fail until the reset.
- Rough cost: a real-time game sends ~30 snapshots/s from the host plus a few input messages, about
  2,000-3,000 messages a minute, i.e. ~150 "requests". Thousands of games a day fit in the free tier;
  WebSocket Hibernation keeps idle rooms from using duration.

## Known limits
- Host-authoritative means the host's client could cheat (it sees the full state); fine for duo fun.
- The guest sees real-time games with the relay's round-trip delay (no client prediction yet).
- Bots are simple and beatable; they exist for testing and the solo mode.
- The relay client has a connect timeout but no automatic reconnect.
