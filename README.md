# Wisp - Stay Unseen

Real-world hide and seek, played in the browser on your phone.

- Rooms for up to 15 players. The server picks 1–3 seekers at random, with optional fair rotation, and a rematch keeps the same room.
- Seekers get a snapshot of where hiders were every few minutes, never their live location.
- Hiders see each other as live "lights" on the map. A light goes out when that hider is caught.
- A battle-royale zone shrinks after each catch, and after long stretches with no catch.
- Each team has a push-to-talk walkie-talkie. Hiders are caught by scanning their QR code.
- You can record POV clips during the game. After the game they're put together into a highlight reel.
- **Safety:**
  - SOS (hold 2 s or tap 3 times) pauses the game and shares your live location, camera and audio with everyone, plus a live link for your emergency contacts.
  - Silent SOS, a call-112 button and "going with a buddy".
  - Night mode, offline checks, no-go areas and a safety log.

## Stack

| Part | What |
|---|---|
| Web app (`public/`) | Plain HTML, CSS and JavaScript. MapLibre GL JS with OpenFreeMap tiles, qrcode-generator, jsQR / BarcodeDetector, MediaRecorder, Geolocation, Wake Lock |
| Site (`functions/`, `src/router.js`) | Cloudflare Pages with Pages Functions. It serves the app at `*.pages.dev` and forwards game traffic to the rooms |
| Game rooms (`src/rooms.js`, `rooms/`) | A small Cloudflare Worker named `wisp-rooms`. Each room is a Durable Object (SQLite-backed) that uses WebSocket hibernation and alarms for the game clock |
| Clips (optional) | Cloudflare R2 |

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

### Optional: save clips and SOS recordings (R2)

Without R2 the game works fully, but the highlight reel and saved SOS recordings are turned off. Live SOS still works.

1. In the dashboard, open **R2** and create a bucket named `wisp-media`. R2 has a free tier, but Cloudflare may ask you to add a payment method first.
2. Uncomment the R2 lines in **both** `rooms/wrangler.jsonc` (remove `//`) and `wrangler.toml` (remove `#`), then commit and push.

Saved SOS recordings and clips are deleted automatically after 30 days.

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

The end-to-end test starts the rooms Worker and the Pages site locally, then plays a 4-player game in headless Chromium. It covers pings, a catch, zone shrinking, SOS with live media, the emergency-contact live page, resuming, game end, the highlight reel and the safety log.

```bash
npm install --no-save playwright
```

```bash
npx playwright install chromium
```

```bash
npm test
```

## Other scripts

- `npm run vendor` copies MapLibre, qrcode-generator and jsQR from `node_modules` into `public/vendor/`. Run it after updating those packages.
- `npm run deploy:rooms` and `npm run deploy:site` deploy from your own computer instead of GitHub. Run `npx wrangler login` first.

## Safety note

Wisp is a game played in real places. Agree on boundaries before you start, stay out of roads and private property, and keep your phone charged. In an emergency, call your local emergency number first.
