# Draw to Life

AR card game web app: turn a drawing into a collectible trading card with an embedded AR marker, then scan two or more printed cards with a phone camera to watch the characters stand upright above the cards and auto-battle.

- Production: <https://ar.noobtohero.com>
- Working branch: `dev/plan2` (production deploys from `main` on Plesk)

## Features

- **Create** (`/create`): upload a PNG/JPG/WEBP drawing, pick a background-removal mode, choose one of 4 themes (`ember`, `tide`, `verdant`, `void`), set a name and optional flavor text, and receive a print-ready card.
  - **Fast cutout** (default): local, on-server background removal. Existing transparency is kept, uniform paper backgrounds are flood-filled from the border, and photos/gradients fall back to **MODNet** (`Xenova/modnet` via `@huggingface/transformers`).
  - **AI redraw** (optional): sends the drawing to **OpenRouter** with a configured image model, then runs the generated image through the same local cutout. Disabled cleanly when `OPENROUTER_API_KEY` / `OPENROUTER_REDRAW_MODEL` are not set.
- **Home** (`/`): a live galaxy canvas showing the latest created characters (default 12, max 24, configurable via `RECENT_DEFAULT_LIMIT` / `RECENT_MAX_LIMIT`, with a 3-step selector in the UI). Click a character to open its card.
- **Card detail** (`/cards/:id`): card preview, stats (HP/ATK), theme, marker preview and download links.
- **Print sheet** (`/cards/:id/print`): A4 @ 300 DPI sheet with the card at its real 2.5 × 3.5 in size, crop marks and a print stylesheet.
- **AR scan** (`/scan`): rear-camera AR using AR.js marker tracking and Three.js.
  - `?demo=1` — no-camera simulator using recent cards (needs at least 2 cards in the system); includes a "simulate marker loss" button.
  - `?debug=1` — debug overlay with sensor status, quaternion, marker poses and FPS.
  - `?card=<id>` — prefer a specific card in demo mode.
  - Characters are always upright relative to gravity and face the player (vertical billboard around world up). Device orientation supplies gravity when available; otherwise the card/marker up axis is used.
  - Auto-battle: 2+ tracked living cards fight in join order (HP/ATK from the card), with damage numbers, hit flashes, particle bursts, faint and victory effects. If a marker is lost, the battle pauses after a short grace period; returning resumes it, and staying lost for about 5 seconds removes the card from the field. Rounds restart automatically after victory (or via the restart button).
- **Original uploads stay private**: uploaded originals are re-encoded with `sharp` (max 2048 px edge, EXIF/GPS metadata stripped) and served only behind unguessable 24-hex ids. Finished cards are public immediately, with no login.

## Tech stack

- **Backend**: Node.js >= 22.5 (ESM), built-in `node:sqlite` (`DatabaseSync`), Express 5, `sharp`, `fontkit` (SVG text outlines), `zod`, `multer`, `helmet`, `compression`, `express-rate-limit`, `@huggingface/transformers`.
- **Frontend**: Vue 3 + Vue Router, Vite 8, Tailwind CSS 4, Three.js, `@ar-js-org/ar.js` (bundled only in the lazy-loaded `/scan` chunk).
- **Card rendering**: original SVG design rendered with `sharp`; bundled OFL fonts Kanit (Thai) and Cinzel (display).

## Requirements

- Node.js **22.5+** (uses `node:sqlite`; experimental warning is expected).
- npm.
- For camera AR: HTTPS (or `localhost`) and a device with a rear camera. The browser must be allowed camera access and, for upright characters, motion/orientation access.

## Quick start

```bash
npm install
cp .env.example .env      # optional: fill in OpenRouter settings for AI redraw
npm run build             # builds the Vue client into public/build (tracked)
npm start                 # http://localhost:3000
```

Development with hot reload:

```bash
npm run dev               # API server on :3000 (node --watch)
npm run dev:client        # Vite dev server on :5173, proxies /api to :3000
```

The first fast-cutout run on an image that needs MODNet downloads `Xenova/modnet` into `storage/models` (or `MODELS_DIR`). Pure paper-background drawings and transparent PNGs are handled without the model.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port. |
| `HOST` | `0.0.0.0` | Bind address. |
| `NODE_ENV` | `development` | `production` enables `trust proxy` and keeps rate limiting on. |
| `TRUST_PROXY` | unset | Set `1` to trust one proxy hop (also implied by `NODE_ENV=production`). |
| `STORAGE_DIR` | `./storage` | Root for runtime uploads, generated cards, DB and model cache. |
| `DATABASE_PATH` | `<STORAGE_DIR>/draw-to-life.sqlite` | SQLite database file. |
| `MODELS_DIR` | `<STORAGE_DIR>/models` | Cache directory for the MODNet model. |
| `PUBLIC_DIR` | `./public/build` | Built client directory served by Express. |
| `RATE_LIMIT_MAX` | `120` | Max write requests (uploads, cutout, redraw, cards) per IP per 10 minutes. |
| `RECENT_DEFAULT_LIMIT` | `12` | Default number of latest characters shown on the Home galaxy (clamped to `RECENT_MAX_LIMIT`). |
| `RECENT_MAX_LIMIT` | `24` | Maximum `limit` accepted by `/api/characters/recent` (hard cap 100). |
| `OPENROUTER_API_KEY` | empty | Server-side OpenRouter key. Never sent to the browser. |
| `OPENROUTER_REDRAW_MODEL` | empty | Image model id supporting image output + reference image input (e.g. `google/gemini-3.1-flash-image`). |
| `OPENROUTER_BASE_URL` | `https://openrouter.ai/api/v1` | OpenRouter API base URL. |
| `OPENROUTER_TIMEOUT_MS` | `180000` | Timeout for redraw generation requests. |

`.env` is ignored by git. In production set these values in the Plesk environment instead of committing them.

## Scripts

| Command | Description |
| --- | --- |
| `npm start` | Start the production server (`server.js`, `server.cjs` for Passenger). |
| `npm run dev` | Start the API with `node --watch`. |
| `npm run dev:client` | Start the Vite dev server (port 5173, `/api` proxied to :3000). |
| `npm run build` | Build the client into `public/build`. Rebuild and commit with source changes. |
| `npm test` | Run the Node test suite (`node --test`). |
| `npm run make-mockups` | Regenerate sample card mockups in `docs/mockups/`. |

## Project structure

```
server.js / server.cjs     Express entry points (ESM / Passenger loader)
src/
  app.js                   App factory: security headers, API router, SPA fallback, errors
  config.js                Constants and env config
  db/index.js              node:sqlite schema + migrations
  routes/api.js            REST API
  services/
    uploads.js             Sanitised private uploads
    cutout.js              Alpha passthrough → border flood fill → MODNet fallback
    redraw.js              OpenRouter image client with capability checks
    jobs.js                Sequential cutout/redraw job queue
    cards.js               Card creation, stats, assets, listing
    markers.js             Marker info + cached marker PNGs
    marker.js              AR.js 5x5 BCH(22,12,5) encoder + SVG
    render/                Font outlines, card SVG, sharp rendering (card/thumb/character/print/marker)
web/                       Vue client source (built to public/build)
  src/views/               HomeView, CreateView, CardView, PrintView, ScanView, NotFoundView
  src/components/          AppHeader, GalaxyField (canvas galaxy)
  src/lib/api.js           API wrapper + job polling
  src/lib/ar/              AR engine (AR.js + Three.js), battle state machine, orientation math, sensor
  public/                  favicon, camera_para.dat, bundled fonts + OFL licenses
tests/                     node:test suites (API, rendering, marker, cutout, redraw, orientation/battle)
assets/fonts/              Kanit + Cinzel fonts and OFL licenses used for card rendering
docs/mockups/              Sample card and print-sheet mockups
scripts/make-mockups.mjs   Mockup generator
```

## Card and marker specifications

- Card: **1500 × 2100 px** PNG, 5:7 aspect, 2.5 × 3.5 in @ 600 DPI (DPI is embedded in the PNG), 4 colorways.
- Thumbnail: 450 × 630 WebP. Character asset for the galaxy/AR: transparent WebP, max 480 px edge.
- Print sheet: **2480 × 3508 px** (A4 @ 300 DPI, embedded in the PNG), card placed at 750 × 1050 px with crop marks.
- Marker: AR.js matrix code **5×5_BCH_22_12_5**, ids `0–4095`, pattern ratio 0.5, black-region labeling.
  - Each card embeds a white 640 × 640 marker panel with a 520 × 520 black square (data area 260 px, cells 52 px) at the bottom of the card.
  - Standalone marker images (`/api/markers/:id/image`) are 1024 px PNGs with a 15% white quiet zone.
- Stats are deterministic from the card id: `hp = 80 + (byte0 % 6) * 10` (80–130), `atk = 12 + (byte1 % 10)` (12–21).

## API overview

- `GET /api/health` — version, capabilities (`redraw`, `redrawModel`, `cutout`), limits.
- `POST /api/uploads` — multipart field `image`; returns sanitised upload id and `previewUrl`.
- `GET /api/uploads/:id/original` — private sanitised original (`Cache-Control: private`).
- `POST /api/uploads/:id/cutout` / `POST /api/uploads/:id/redraw` — create or reuse a job (`202` queued/running, `200` done). Redraw returns `503 REDRAW_NOT_CONFIGURED` when unset.
- `GET /api/jobs/:id`, `GET /api/jobs/:id/result` — job status and transparent PNG result.
- `POST /api/cards` — `{ uploadId, jobId, name, flavor?, theme }`; renders card assets and allocates an unused marker id.
- `GET /api/cards?limit=&offset=`, `GET /api/cards/:id` — public card feed/detail.
- `GET /api/cards/:id/{image,art,thumb,character,print}` — immutable card assets.
- `GET /api/characters/recent?limit=` — latest cards for the home galaxy (default 12, max 24; invalid limit → `400 INVALID_LIMIT`).
- `GET /api/markers/:markerId`, `GET /api/markers/:markerId/image` — marker info `{ markerId, card }` and PNG.

Errors use `{ "error": { "code", "message", "details?" } }`.

## Tests

```bash
npm test
```

Coverage includes marker BCH encoding/matrix/round-trip and rendered marker pixel checks, card/thumb/character/print rendering sizes, orientation math and upright billboard basis, battle state machine (attacks, faint, victory, pause/resume, 5-second removal, restart), cutout service (transparent passthrough, flood fill, enclosed holes), redraw client (capability validation, request shape, `b64_json`/URL responses, `response_format` fallback, provider errors), and an end-to-end API suite (security headers, upload validation and EXIF stripping, jobs, cards, assets, recent limits, markers, rate limiting, fake OpenRouter redraw flow). Tests use temporary storage directories and reuse the local `storage/models` cache; the live OpenRouter API is not called.

## Privacy and security

- Uploaded originals are sanitised (metadata stripped, re-encoded) and stored under `storage/uploads/<id>/`; they are not listed publicly. Finished cards are public by design.
- `helmet` sets a strict CSP (`default-src 'self'`, `wasm-unsafe-eval` for AR.js, `data:`/`blob:` for images, `media-src 'self' blob:`), `nosniff`, `same-origin` resource policy and no `X-Powered-By`.
- Write endpoints are rate limited; JSON bodies are capped at 100 kB; uploads at 12 MB (memory storage, image MIME check, pixel/size limits via `sharp`).
- The OpenRouter API key exists only on the server; `/api/health` reports whether redraw is configured and the model name, never the key.
- No login or accounts; treat card names/flavor text as public content.

## Deployment (Plesk / Passenger)

- Plesk runs `server.cjs`, which loads `server.js`; `NODE_ENV=production` enables trust proxy and rate limiting.
- `main` auto-deploys; develop on `dev/plan2`, run tests and `npm run build`, commit source **and** `public/build/`, then push `dev/plan2` and `main`.
- Set server-only env vars (`OPENROUTER_API_KEY`, `OPENROUTER_REDRAW_MODEL`, etc.) in the Plesk environment, never in the repo.
- Ensure the storage directory is writable and persists across deploys; SQLite uses WAL mode and pending jobs are re-queued on restart.
- After deploying, check `https://ar.noobtohero.com/api/health` and the affected routes. If a deploy is broken, revert `main` with a revert commit.

## Credits and licenses

- AR.js (`@ar-js-org/ar.js`) and Three.js — MIT.
- Kanit and Cinzel fonts — SIL Open Font License (license files under `assets/fonts/` and `web/public/fonts/`).
- MODNet (`Xenova/modnet`) via `@huggingface/transformers` — Apache-2.0.
- Card design and app artwork are original to this project and inspired by classic monster/TCG cards; no third-party card assets or logos are used.
