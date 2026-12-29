# WISP · Stay Unseen.

Real-world hide and seek after dark, built around the will-o'-the-wisp: Wisps are the hiders, faint marsh lights that drift away and vanish; Wanderers are the seekers who follow them. Played in the browser on your phone.

- Rooms for up to 15 players. The server picks 1–3 Wanderers (seekers) at random, with optional fair rotation, and a rematch keeps the same room.
- Wanderers get a glimpse of where the Wisps were every few minutes, never their live location.
- **Fair start:** during the head start (2 minutes by default; the host can set 1 to 5), wisps see the wanderers live on their map, so they can tell nobody leaves the start point early. A wanderer more than 100 m from the start (40% of the play area's radius in a smaller area) shows in red, with a warning. When the head start ends, the wanderers vanish from the wisps' maps.
- Wisps (hiders) see each other as live lights on the map. A light goes out when that wisp is caught.
- **Play area:** a circle around the start point. It starts 350 m across (300 m in night mode), about the size of a college campus such as Marian Engineering College, Trivandrum (9.7 ha). The host can set anything from 100 m to 3 km across.
- A battle-royale zone shrinks after each catch, and after long stretches with no catch. It never closes in tighter than 80 m across.
- Each team has a push-to-talk walkie-talkie. Wisps are caught by scanning their QR code.
- You can record POV clips during the game. After the game they're put together into a highlight reel.
- **Big screen:** in the lobby, the host taps **Big screen** to get a shareable link (`/tv?room=CODE`) and a 6-digit password. Open the link on a TV or laptop and type the password. The map of the zone fills the screen, with the clock, which wisps are still glowing and a feed beside it. Full-screen pop-ups mark every catch, zone change, head-start end, quit, SOS and the result. It is made for an audience: everyone moves live on the map (wisps as flames, wanderers as lanterns, an SOS in red), so keep it out of the players' sight. It never gets catch codes, player ids, the SOS link or the safety log. Five wrong passwords throw the password away, and **New password** unlinks any screen already showing the room. When everyone has left, or nobody has been connected for a minute, the screen shows **Room closed**, and it picks the game up again if players come back.
- **Game modes:** the host picks one in the lobby. In every mode the wisps also win by lasting until time runs out, and the wanderers win by catching them all.
  - **Classic:** last wisp glowing.
  - **Beacons:** three beacons are placed inside the zone. A wisp standing within 20 m of one for 30 s lights it (progress drains slowly when they step away). Light all three and the wisps win. A beacon left outside a shrinking zone moves back inside it.
  - **Rescue:** a caught wisp isn't out for good. A wisp still glowing who finds them can scan their code to relight them. Three relights and the wisps win. Relighting has the same limits as a catch (close by, 5 wrong codes a minute).
  - **Escape:** halfway through, an exit opens near the edge of the zone. Two wisps standing at it together for 20 s escape and win. The exit moves with the zone.
  - Wanderers see beacons and the exit too, so they know where to wait. Lighting, relighting and the exit opening are announced to everyone.
  - **Last wisp standing (Classic):** when one wisp is left glowing, the endgame starts. Everyone is told who it is. That wisp gets one quiet minute with no glimpse to slip away; after that the wanderers get a glimpse every 2 minutes (or more often, if the room's setting is shorter). Phones and the big screen show it.
- **Events** (host switch in the lobby, on by default): now and then the server changes the conditions for a while. One at a time, never the same twice in a row, none in the first 10 minutes, at least 6 minutes apart. Every event is announced when it starts and when it ends.
  - **Fogfall** (90 s): it starts just before a glimpse, which comes out blurred: each spot can be up to 120 m off, with a 150 m circle (in a smaller area, at most 40% and 50% of its radius).
  - **Lost signal** (90 s): it covers a glimpse, which doesn't come at all.
  - **Moonlight:** 30 s after it's announced, the wanderers get an extra glimpse of every wisp, with the way each one is heading. Wisps are warned too.
  - **Echo:** the wanderers get one old glimpse of a wisp (at least 2 minutes out of date, from the server's private trail), marked as an echo with its age. It disappears at the next glimpse.
  - **Stillness** (3 min): holding still isn't reported.
- **Wisp abilities** (host switch in the lobby, on by default): each wisp gets one at random, shown on their role screen. Only they can see it, and the server checks every use. Abilities work after the head start and never affect zone penalties.
  - **Veil** (1 use): you're left out of the next glimpse. The wanderers keep your last one.
  - **Afterglow** (1 use): the next glimpse shows a place you were at least 2 minutes ago and at least 80 m from where you are. If there's no such place, the charge comes back.
  - **Drifter** (2 uses): resets your stillness, so you can hold still another 3 minutes before the wanderers are told.
  - **Kindle** (2 uses): tells you how many wanderers are within 150 m, and whether the nearest is under 60 m. Never where.
- **Better glimpses:** each glimpse fades as it ages and carries a faint circle for how sure the phone was of its position (wider in fog). Every 4th glimpse gives each wisp's direction over the last minute (or "holding still") instead of a place, and leaves the map as it was.
- **Results:** a match summary (time played, catches, wisps still glowing, distance everyone walked, the mode's objective) and awards: The Phantom (longest glow), The Survivor (never caught), The Tracker (most catches), The Explorer and The Wanderer (furthest walked, wisp and wanderer), The Guardian (most relights), The Lightkeeper (most beacons) and The Escape Artist. Everyone can vote for a rematch, another mode or the lobby; the host sees the count and sets up the next game. Stats last only for the match.
- **How to play:** when the host presses Start, every phone (and the big screen) shows four how-to-play cards, 5 seconds each (a fifth for the game mode), then the roles are drawn. One card, **Wanderers see you**, spells out that the wanderers see where every wisp is at each glimpse (and every 30 s outside the circle), so nobody is surprised. The home screen has a **How to play** button too.
- **Fair play:** a player's secret id never leaves the server (everyone else sees a separate public id), so nobody can rejoin as someone else. Wrong catch codes are limited to 5 a minute, and a catch only counts when the two phones are close (about 60 m plus GPS accuracy) or a location is missing. A wisp that stays within 25 m for 3 minutes is reported to the wanderers (not where), and that wisp is told.
- **GPS accuracy:** each phone reports how sure it is of its position. Your own dot has a faint circle showing that, and a **Weak GPS** chip appears above ±30 m. The zone edge forgives up to 30 m of that error, and fixes worse than ±100 m never count against a wisp (zone penalties, glimpses and the still-wisp hint use the last good fix instead).
- Leaving asks first: **Leave Room** and **Quit** open a confirmation, and closing or reloading the page during a room asks too.
- **Safety:**
  - SOS (hold 2 s or tap 3 times) pauses the game and shares your live location, camera and audio with everyone, plus a live link for your emergency contacts.
  - SOS with no connection: the phone shows its own SOS screen at once, with **Call 112** and texts to your emergency contacts (with your last known location), and sends the SOS to the room as soon as it's back online.
  - Silent SOS, a call-112 button and "going with a buddy".
  - Night mode, offline checks, no-go areas and a safety log.

## Stack

| Part | What |
|---|---|
| Web app (`public/`) | Plain HTML, CSS and JavaScript. MapLibre GL JS with OpenFreeMap tiles, qrcode-generator, jsQR / BarcodeDetector, MediaRecorder, Geolocation, Wake Lock |
| Site (`functions/`, `src/router.js`) | Cloudflare Pages with Pages Functions. It serves the app at `*.pages.dev` and forwards game traffic to the rooms |
| Game rooms (`src/rooms.js`, `rooms/`) | A small Cloudflare Worker named `wisp-rooms`. Each room is a Durable Object (SQLite-backed) that uses WebSocket hibernation and alarms for the game clock |
| Clips and SOS recordings | Stored in each room's Durable Object (SQLite), split into 1 MB parts. No R2 and no card needed |

**Look:** everything is pixel art. Wisps are animated pixel flames, drawn frame by frame in sprite sheets (`public/sprites/`), and the map is drawn at low resolution and scaled up without smoothing. `tools/make-sprites.py` (Python with Pillow) redraws every sprite and `public/icon.svg`; run it after changing a colour or a frame. Fonts and their licences are listed in `public/fonts/FONTS.txt`. The emergency-contact page (`live.html`) stays in a plain system font so it is easy to read in a hurry. Every screen follows one design system, `public/tokens.css`, documented in `DESIGN.md`; run `python3 tools/check-design.py` before pushing a style change.

**Loading:** the home screen loads only what it needs. The map library (1 MB) loads in the background after the intro, and the QR reader only on phones without a built-in barcode detector.

**Code layout:** `public/app.js` is the phone app, `public/sound.js` makes every sound (radio filter and sound effects), `public/wisp-map.js` is shared with the big screen (map, wordmark, intro, how-to-play cards, loader).

**Intro and sounds:** the home screen opens with a wisp flying in and lighting the wordmark. Game moments (joins, the draw, head start over, glimpses, zone warnings, catches, the end) have small chiptune sounds made in the browser; they can be switched off in the lobby.

**Walkie-talkie:** voice clips play through a handheld-radio filter on the listener's phone (voice band only, a little overdrive and hiss, and a squelch burst at the start and end). The clip sent over the network stays clean.

`src/game.js` holds the game rules. Players only ever see the pages.dev address. The rooms Worker has no public URL of its own, because Pages can use a Durable Object but can't host one.

## Deploy to Cloudflare from GitHub (free)

Both parts deploy from this same repository, and both redeploy automatically on every push. **Do the rooms Worker first.**

**1. The rooms Worker**
1. Sign in at https://dash.cloudflare.com (a free account is enough).
2. Go to **Workers & Pages → Create → Workers → Import a repository**, connect GitHub and pick this repo.
3. Set the project name to **`wisp-rooms`**.
4. Set the deploy command to `npx wrangler deploy -c rooms/wrangler.jsonc`. Leave the build command empty.
5. Click **Deploy**.

**2. The site (pages.dev)**
1. Go to **Workers & Pages → Create → Pages → Import an existing Git repository** and pick the same repo.
2. Set the project name to **`wisp`**. That gives `https://wisp.pages.dev`. If the name is taken, Cloudflare adds a suffix such as `wisp-4xk.pages.dev`; choose another name if you want a cleaner one.
3. Set the framework preset to **None**, leave the build command empty and set the build output directory to **`public`**.
4. Click **Save and Deploy**. The Durable Object binding comes from `wrangler.toml`, so you don't need to set it in the dashboard.

If you already made a Worker named `wisp` from an earlier version of this repo, delete it under **Workers & Pages → wisp → Settings**. Its builds will now fail because the root config belongs to Pages.

Open the pages.dev URL on your phones and allow location access. You can also use "Add to Home Screen". To check the setup, open `/health` on your site: it should show `{"ok":true,...}`.

### Clips and SOS recordings

These work with no extra setup. Each room keeps its own files:
- **POV clips** are up to 30 seconds each, with a limit of 8 MB per file.
- **SOS recordings** are saved in 5-minute files of up to 32 MB each.
- **Each room can hold up to 400 MB.** The free plan allows 5 GB of Durable Object storage for the whole account.

Clips and recordings are deleted automatically after 30 days.

### Serve it at kharjun.com/wisp

The app works at a domain's root or under a path: every link, socket and fetch is built from where `wisp-map.js` was loaded, so invite links, the TV link, SOS live links and the desktop QR code all use whatever address the game was opened on.

kharjun.com's own router Worker serves it: it has a `/wisp` entry pointing at `https://wisp-68o.pages.dev`, strips the `/wisp` prefix, and passes WebSocket responses (status 101) back untouched, which the game's live connection needs.

## Run it locally

You need Node.js 20 or newer.

```bash
npm install
```

In one terminal, start the rooms Worker:

```bash
npm run dev:rooms
```

In a second terminal, start the site:

```bash
npm run dev
```

Open http://localhost:8788. Phones only allow location and camera on HTTPS, so for real play use the deployed site.

## Free-plan limits

On the Workers Free plan you get 100,000 requests per day. Each incoming WebSocket message counts as 1/20 of a request. That covers many games a day for a group of friends. A Durable Object only runs while a room is in use.

## Tests

The game rules have fast unit tests (no browser needed): who can see what, rejoining, the how-to-play countdown, catch limits and distance, the still-wisp hint, each game mode's win, the fair start (wanderers visible to wisps only during the head start), events (timing, no repeats, fog, lost signal, moonlight, echo, the host switch), direction glimpses, each ability and its limits, last wisp standing, and the awards, summary and votes.

```bash
npm test
```

Set `WISP_SUBPATH=1` and `PROXY_CONFIG=<wrangler.toml of a router Worker>` to run the end-to-end test with the app under `/wisp/` behind that router (point its `/wisp` origin at `http://127.0.0.1:3111`).

The end-to-end test (`npm run test:e2e`) starts the rooms Worker and the Pages site locally, then plays a 4-player game in headless Chromium. It covers the how-to-play countdown, pings, a catch (refused from afar, then up close), zone shrinking, SOS sent while offline, SOS with live media, the emergency-contact live page, resuming, game end, the highlight reel and the safety log.

```bash
npm install --no-save playwright
```

```bash
npx playwright install chromium
```

```bash
npm run test:e2e
```

## Other scripts

- `node test/preview.js` plays a quick game in each mode (Beacons, Rescue, Escape) and saves phone and big-screen screenshots to `$SHOTS` (default `/tmp`).

- `python3 tools/pack.py` (or `npm run pack`) zips everything the GitHub repo needs into `wisp-upload.zip`, laid out like the repo. Unzip it at the top of the repo (next to README.md), then upload.
- `npm run vendor` copies MapLibre, qrcode-generator and jsQR from `node_modules` into `public/vendor/`. Run it after updating those packages.
- `npm run deploy:rooms` and `npm run deploy:site` deploy from your own computer instead of GitHub. Run `npx wrangler login` first.

## Safety note

Wisp is a game played in real places. Agree on boundaries before you start, stay out of roads and private property, and keep your phone charged. In an emergency, call your local emergency number first.
