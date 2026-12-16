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
| Server (`src/`) | Cloudflare Worker. Each room is a Durable Object (SQLite-backed) that uses WebSocket hibernation and alarms for the game clock |
| Clips (optional) | Cloudflare R2 |

`src/game.js` holds the game rules and `src/worker.js` holds the Cloudflare routing and storage.

## Run it locally

You need Node.js 20 or newer.

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:8787. To test on a phone on the same Wi-Fi, run `npx wrangler dev --ip 0.0.0.0`. Phones only allow location and camera on HTTPS, so for real play use the deployed site.

## Deploy to Cloudflare from GitHub (free)

1. Create a new GitHub repository and upload the contents of this folder. `node_modules` is not included and isn't needed.
2. Sign in at https://dash.cloudflare.com (a free account is enough).
3. Go to **Workers & Pages → Create → Import a repository**, connect GitHub and pick the repo.
4. Leave the build settings as they are. The deploy command is `npx wrangler deploy`. Then click **Deploy**.
5. You get a URL like `https://wisp.<your-subdomain>.workers.dev`. Every push to the main branch redeploys automatically.

Open the URL on your phones and allow location access. You can also use "Add to Home Screen".

### Optional: save clips and SOS recordings (R2)

Without R2 the game works fully, but the highlight reel and saved SOS recordings are turned off. Live SOS still works.

1. In the dashboard, open **R2** and create a bucket named `wisp-media`. R2 has a free tier, but Cloudflare may ask you to add a payment method first.
2. In `wrangler.jsonc`, remove the `//` in front of the `r2_buckets` line, then commit and push.

Saved SOS recordings and clips are deleted automatically after 30 days.

## Free-plan limits

On the Workers Free plan you get 100,000 requests per day. Each incoming WebSocket message counts as 1/20 of a request. That covers many games a day for a group of friends. A Durable Object only runs while a room is in use.

## Tests

The end-to-end test starts `wrangler dev`, then plays a 4-player game in headless Chromium. It covers pings, a catch, zone shrinking, SOS with live media, the emergency-contact live page, resuming, game end, the highlight reel and the safety log.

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
- `npm run deploy` deploys from your own computer. Run `npx wrangler login` first.

## Safety note

Wisp is a game played in real places. Agree on boundaries before you start, stay out of roads and private property, and keep your phone charged. In an emergency, call your local emergency number first.
