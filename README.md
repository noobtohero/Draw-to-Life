# Draw to Life — WebAR Prototype (Phase 2)

A mobile-browser WebAR proof of concept: upload a drawing, print its unique card with a QR code,
scan the QR with your phone, point the camera at the card, and a transparent character appears
anchored to the marker with an idle bounce and a tap-to-jump animation.

Phase 2 adds the upload page, heuristic-first background removal (with an optional ML path),
per-experience opaque IDs, a unique generated handler marker per experience, per-experience
MindAR target compilation, and trading-card style printable cards that show the processed drawing.
The Phase 1 sample (`/ar/marker`, `/api/cards/marker`) keeps working with the new card design.

## Requirements

- **Node.js 22+** locally (the specification targets Node.js 24 for deployment).
- No native build toolchain: `canvas` is pinned to v3 (prebuilt binaries) via an npm `override`
  so MindAR's Node compiler runs without Visual Studio on Windows.

## Quick start

```bash
npm install
npm start
```

Then open <http://localhost:3000/upload> and upload a PNG or JPEG drawing. A laptop camera can be
used on the AR page for a quick check, but real testing needs a phone over HTTPS.

Generated sample assets are already committed, so after `npm install` the built-in sample runs
as-is. To regenerate them:

| Command | What it does |
| --- | --- |
| `npm run make-marker` | Draws the deterministic 1200×800 sample marker → `assets/target/marker.png` |
| `npm run compile-target` | Compiles the sample marker to MindAR format → `storage/targets/marker.mind` |
| `npm run make-sample-drawing` | Draws the stand-in paper drawing → `assets/drawings/sample-dino.png` |
| `npm run prepare-character` | Removes the paper background → `storage/characters/dino.png` |
| `npm run make-card -- --url <launch-url> [--character <png>]` | Builds the A6 300 DPI trading-card PNG → `storage/cards/marker-card.png` (defaults to the processed dino character) |
| `npm run fetch-bg-model` | Optional: downloads/caches the server ML background-removal model into `storage/models/` (gitignored) |
| `npm run dev:https` | Serves the app over HTTPS on the LAN with a self-signed certificate (phone testing) |
| `npm test` | Runs the Node test suite (42 tests) |

The `canvas` override exists because `mind-ar@1.2.5` declares `canvas@^2`, which has no prebuilt
binaries for Node 22 on Windows; its Node compiler only uses `createCanvas`/`loadImage`, which are
compatible with `canvas@3`.

## How a user experience works

1. **Upload** — `GET /upload` is a mobile-first page (file picker / camera, preview, progress and
   result panels; the user does not choose background options). `POST /api/experiences` accepts
   `multipart/form-data` with one `drawing` file; optional `sourceKind` (`auto`, `paper`,
   `transparent`) remains for API compatibility/debugging:
   - **Default heuristic-first mode:** the page uploads the image unchanged; the server script
     removes the plain-paper background during preparation. No model download, no CDN call.
   - **Optional ML mode (`BACKGROUND_REMOVAL=auto` or `ml`):** `/api/config` enables the
     on-device ML worker first (`public/js/bg-worker.js`, pinned transformers.js from jsDelivr,
     q8 model ~44 MB cached in the browser Cache API); when disabled or unsuccessful, the server
     handles removal. The default mode reports `clientBackgroundRemoval: false`.
   - `auto` (default): pixels decide. A PNG with real transparency (at least 1% of pixels not
     fully opaque after normalization) is treated as prepared transparent art and keeps its alpha;
     JPEGs and opaque PNGs are treated as paper drawings. The upload is auto-rotated, capped at
     1600px and stored as a private PNG. Transparent PNGs are used as the character directly;
     opaque drawings go through background removal during preparation.
   - `paper`: force the paper-drawing path (always flattens and runs background removal).
   - `transparent`: force the prepared-PNG path; opaque images return a readable 422 error.
2. **Validation** — only PNG/JPEG bytes that `sharp` can decode are accepted: 12 MB upload limit,
   40,000,000 pixel cap (decompression-bomb guard), minimum 32px per side, animated images
   rejected. Failures return 4xx JSON with a readable `error`; uploads are rate-limited per client
   IP (12 per 10 minutes).
3. **Store** — each upload gets an opaque, unguessable 16-hex-character ID (8 random bytes) and a
   JSON record under `storage/experiences/<id>.json`, saved atomically. The normalized upload is
   stored at `storage/drawings/<id>.png` and is **never served publicly**.
4. **Background preparation** — the server enqueues the ID in an in-memory queue (cap 20 including
   the running build, concurrency 1). A worker spawns `node scripts/build-experience.mjs <id>` in a
   child process so MindAR's pure-JS feature extraction never blocks HTTP requests. Status moves
   `uploaded → preparing → ready` (or `failed` with a user-safe `error`). Pending records are
   re-queued automatically when the server starts.
   The build:
   - for paper drawings, the default mode runs the deterministic paper-colour flood-fill script
     (`src/image-service.js`): removes paper connected to the image border, crops to the drawing
     with transparent padding, and never needs a model download. When
     `BACKGROUND_REMOVAL=auto` (optional) it first tries ISNet int8 ONNX ML segmentation
     (`src/ml-background-removal.js`) and falls back to the heuristic; `=ml` uses ML only.
     Transparent uploads skip removal and keep the normalized PNG;
   - writes the transparent character to `storage/characters/<id>.png`;
   - deterministically generates a unique high-feature 1200×800 marker PNG seeded from the
     experience ID (`src/marker-service.js`), written to `storage/markers/<id>.png`;
   - compiles that marker with MindAR `OfflineCompiler` into `storage/targets/<id>.mind`.
   Timeout is 240 seconds; failures are recorded as a readable message.
5. **Polling** — `upload.js` polls `GET /api/experiences/:id` every 1.5 s. When `ready`, the page
   shows the printable card preview, a download link and an **Open AR on this device** link.
6. **AR** — `GET /ar/:id` serves the AR page for any existing experience. It reads
   `GET /api/ar/:id` for the compiled target, prepared character, card URL and target aspect. The
   page loads `/media/targets/<id>.mind` and `/media/characters/<id>.png`. Camera access is only
   requested after tapping **Start camera**.
7. **Card** — `GET /api/experiences/:id/card` returns an A6 300 DPI PNG designed like a trading
   card (gold/teal frame, title bar with AR badge, art window, tracking marker panel and parchment
   QR/text box). The art window shows the **real processed character** after background removal
   (`storage/characters/<id>.png`; sample uses `dino.png`). Below it is the experience's tracking
   marker at its exact compiled aspect ratio, and the bottom box contains a QR code pointing to
   `<origin>/ar/<id>`, instructions and a `WEBAR CREATURE · TAP TO JUMP` footer. Cards are rendered
   per requesting origin (honouring `X-Forwarded-Proto`/`X-Forwarded-Host` behind one trusted
   proxy, or `PUBLIC_BASE_URL` if set) and cached in memory by `(id, origin)` up to 32 entries.

### Decisions and MVP assumptions

- **Printable card is PNG (300 DPI A6), not PDF.** It prints correctly at 100% scale.
- **The tracking target is a unique generated marker per experience**, not the user's drawing
  itself. This keeps tracking reliable regardless of drawing quality and lets any drawing become
  the animated character.
- **Trading-card layout includes the processed drawing.** The character art window shows the
  post-background-removal PNG (not the raw drawing), framed as a collectible card; the marker and
  QR remain fully visible for scanning. Card is PNG (300 DPI A6), not PDF.
- **Background removal is heuristic-first for the prototype evaluation round.** Opaque drawings
  go through the deterministic paper-colour script by default (no 44 MB model download, no CDN
  dependency, predictable timing). A transparent PNG is auto-detected from alpha pixels and used
  directly. The ML path (client Web Worker + server ISNet) remains available with
  `BACKGROUND_REMOVAL=auto` (client ML with server fallback) or `=ml`; the upload page reads
  `/api/config` and skips client ML unless enabled. Shadows, textured or coloured paper can still
  leave halos or erase thin strokes in heuristic mode.
- **Evaluation gate before manual UI or ML default:** test real drawings/photos with people first.
  If heuristic results are unsatisfactory, choose the next step from observed failures: enable the
  already-built ML path (weights `xrds/isnet-general-onnx-int8`, MIT, ~44 MB cached in
  `storage/models/` or the browser Cache API) or add a simple manual background-removal UI
  (background-colour picker / eraser). When optional ML is enabled it may fetch pinned
  transformers.js from jsDelivr and weights from Hugging Face; image pixels stay in the browser or
  on the server and are not sent to those hosts.
- **Preparation is asynchronous and single-instance.** The queue lives in process memory and
  records/assets live on local disk; it is designed for the single Plesk Node instance, not
  horizontally scaled servers. Real compiles take roughly 30–45 seconds each.
- **No automatic cleanup/expiry yet.** Uploads, characters, markers, targets and records
  accumulate under `storage/` (runtime files are gitignored; the Phase 1 sample files remain
  tracked).
- **Rate limiting is in-memory** per client IP and resets on restart; it is a lightweight abuse
  guard, not a full quota system.

## Security notes

- Only PNG/JPEG content that sharp can decode is accepted; sharp `limitInputPixels` + explicit
  dimension/limit checks guard against decompression bombs; multer imposes file count, field count,
  parts count and file-size limits.
- IDs are opaque random hex and strictly validated (`/^[a-f0-9]{16}$/`) before any path is built;
  paths are always derived from the validated ID, never from user-supplied file names.
- Source drawings (`storage/drawings`) and experience records (`storage/experiences`) are not
  mounted publicly. Only the compiled target, prepared character and rendered card are exposed via
  their ID-scoped routes. Source file names/messages never leak filesystem paths.
- `POST /api/experiences` is rate-limited; upload errors and preparation errors are readable but
  generic (internal errors are logged server-side without exposing user image content).
- Request logging records method, path, status and duration only. Camera video never leaves the
  phone.

## Testing on a phone

A phone cannot reach `localhost`, and mobile browsers only expose the camera over HTTPS.

### Option A — same Wi-Fi LAN (no tunnel)

```bash
npm run dev:https
```

This prints HTTPS URLs for every LAN IPv4 address, for example `https://192.168.1.20:3443/upload`.
Open it on the iPhone, upload a drawing, tap **Prepare my experience**, wait for the result, then
download the card from the result panel (or open the AR link directly). Tapping **Start camera**
asks for camera permission.

Notes:
- The certificate covers `localhost`, `127.0.0.1` and all LAN IPv4 addresses at startup. If the
  computer's IP changes, restart the script.
- iOS is strict about untrusted certificates; if the camera stays blocked after accepting the
  warning, or the Wi-Fi isolates clients, use Option B (tunnel) or Option C (deployed HTTPS).

### Option B — tunnel

```bash
# Terminal 1 — HTTPS tunnel to the local server
cloudflared tunnel --url http://localhost:3000

# Terminal 2 — start the server
npm start

# Open https://YOUR-TUNNEL-HOST/upload and use the flow there.
```

### Option C — Plesk / any HTTPS deployment

Deploy the repo to Plesk's Node.js hosting (application root = repo root, Node 22 or 24, run
`npm install`). Plesk serves Node apps through Phusion Passenger, which loads the startup file
with CommonJS `require()` — so set the **Application Startup File to `server.cjs`**. That tiny
CommonJS wrapper dynamically imports the ESM `server.js`, which starts listening by itself. The
server uses `process.env.PORT` when provided.

The app trusts one TLS-terminating proxy hop, so `X-Forwarded-Proto` is respected. Visit
`https://YOUR-DOMAIN/upload` on the phone, then print the card from the result panel at **100% scale
on A6 paper** (or A4 without cropping the marker).

### How the card QR gets its URL

Cards — both the Phase 1 sample and per-experience trading cards — are rendered per request using
the requesting origin (scheme + host, honouring `X-Forwarded-Proto` / `X-Forwarded-Host`) unless
`PUBLIC_BASE_URL` is set. A card downloaded from whichever URL you are actually using always has a
matching QR; rendered variants are cached in memory (up to 32). `npm run make-card -- --url
<launch-url> [--character <character.png>]` still produces a static sample card and defaults to
`PUBLIC_BASE_URL`, or `http://localhost:$PORT` when neither is available.

Scan the QR code to open the AR page, tap **Start camera**, allow camera access, and point at the
marker. If you regenerate the sample marker (`assets/target/marker.png`), re-run
`npm run compile-target` so the compiled target matches the printed sample card.

### Device test checklist

- [ ] Upload page works on the phone: choose/take a photo, see preview, submit, see progress.
- [ ] Preparation reaches **ready** and shows the printable card preview and AR link.
- [ ] Download/print the card at 100% scale; QR code opens `/ar/<id>` over HTTPS.
- [ ] The AR page shows instructions and does not request the camera until **Start camera** is
      tapped.
- [ ] Denying camera permission shows a readable error and **Try again** works after re-allowing.
- [ ] The character appears anchored on the printed card with an idle bounce.
- [ ] Tapping the character triggers a jump, then idle resumes.
- [ ] Moving the camera away shows the "Card lost" hint and hides the character; returning
      restores it.
- [ ] Uploading a plain blank page or failed drawing shows a readable preparation error.
- [ ] Test under different lighting, distances, glare and paper finishes.

## Preparing your own drawing (CLI alternative to the upload page)

Any PNG/JPEG photo or scan of a drawing on plain, evenly lit paper works as input:

```bash
npm run prepare-character -- --input path/to/drawing.png
# optional tuning
npm run prepare-character -- --input path/to/photo.jpg --low 24 --high 56 --paper "#f0e6cc" --debug-mask storage/cards/mask-preview.png
```

How the paper-removal heuristic works (`src/image-service.js`):

1. Auto-rotates, downsizes to 1600px max, flattens transparency.
2. Estimates the paper colour as the median of border pixels.
3. Flood-fills from the image border through pixels close to the paper colour (Euclidean RGB
   distance between `lowDistance` 28 and `highDistance` 62 by default). Only paper connected to
   the border is erased, so enclosed whites such as eye highlights or gaps in line art survive.
4. Erodes the erased region by 1px, feathers the alpha edge, trims to the character with 24px
   transparent padding.

**Limitations:** shadows, gradients, textured or coloured paper can leave halos or erase parts of
light drawings. The upload page needs no background option: transparent PNGs are auto-detected
and kept; opaque drawings use the heuristic script by default (or ML with
`BACKGROUND_REMOVAL=auto`). The CLIs above remain available for tuning.

## AR behaviour

`public/ar.html` + `public/js/ar.js`:

- **States:** loading → intro (Start camera) → scanning → tracking; tracking loss shows a
  "Card lost" hint and hides the character; camera failures show **Camera unavailable**, load or
  not-ready failures show **Couldn't open this experience**, each with a readable message and
  **Try again**.
- **MindAR** (`mindar-image-three` via the page's import map) tracks the compiled marker; its
  built-in UI is disabled because the page renders its own overlays.
- **Character:** transparent PNG on a `PlaneGeometry`, sized from the image aspect ratio and
  placed on the lower part of the marker. Material is unlit `MeshBasicMaterial` with alpha test
  and no depth write.
- **Animation** (`public/js/animation.js`): a pure state machine with no three.js or DOM
  dependencies — idle bob (cosine), jump (crouch → arc → land, stretch/squash) and a clamp on
  frame gaps so returning from a background tab does not skip the jump. `ar.js` maps its poses
  onto the mesh.
- **Tap:** pointer down/up within 12px and 400ms, raycast against the character plane only while
  tracking. Pointer drags do not trigger jumps.

Three.js is pinned to `0.152.2` because `mindar@1.2.5` uses `sRGBEncoding` /
`renderer.outputEncoding`, which newer three releases removed.

## Server API (Phase 2)

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/` | Landing page with upload and sample links |
| `GET` | `/upload` | Upload page |
| `POST` | `/api/experiences` | Upload a drawing (`multipart/form-data`, field `drawing`, optional `sourceKind`); returns `202` with `{ id, status, createdAt, updatedAt, statusUrl }` |
| `GET` | `/api/experiences/:id` | Status poll; when `ready` adds `arUrl`, `cardUrl`, `targetAspect`; when `failed` adds `error` |
| `GET` | `/api/experiences/:id/card` | Printable A6 300 DPI PNG card for the requesting origin (409 until ready/failed info, 404 unknown) |
| `GET` | `/ar/:id` | AR page for `marker` or any existing experience (404 unknown) |
| `GET` | `/api/ar/:id` | Safe AR config: `targetSrc`, `characterSrc`, `cardUrl`, `targetAspect` (404 unknown, 409 not ready, 422 failed) |
| `GET` | `/api/cards/marker` | Phase 1 sample card PNG for the requesting origin |
| `GET` | `/healthz` | Liveness check |
| `GET` | `/api/config` | Public runtime flags: `backgroundRemoval` mode and whether client ML is enabled |

Static mounts expose `public/`, `assets/`, compiled targets (`/media/targets`), prepared characters
(`/media/characters`) and browser vendor modules (`/vendor/three`, `/vendor/three-addons`,
`/vendor/mind-ar`). Uploaded source drawings under `storage/drawings` are not mounted.

## Project layout

```text
package.json                ESM, Node >=22; canvas override for MindAR's Node compiler
server.cjs                  Plesk/Passenger CommonJS startup wrapper (imports server.js)
server.js                   Express 5 app: routes, upload API, card cache, static mounts, recovery
src/config.js               Paths, env, limits, tuning constants (no magic values in logic)
src/image-service.js        Paper-background removal heuristic (sharp)
src/character-crop.js       RGBA alpha-bound crop/padding + mask quality checks
src/ml-background-removal.js ISNet ONNX background removal via transformers.js
src/background-removal.js   Auto mode: ML first, heuristic fallback
src/marker-service.js       Deterministic high-feature marker SVG/PNG generator
src/experience-store.js     Atomic JSON store, opaque IDs, per-experience paths
src/experience-service.js   Upload validation/normalization and public status payloads
src/experience-builder.js   Character + marker + MindAR target build pipeline
src/experience-queue.js     Serial child-process build queue and startup recovery
src/card-service.js         Trading-card layout (character art, marker, QR) + PNG composition
src/qr-service.js           QR PNG generation (qrcode)
public/                     Landing, upload and AR pages, CSS, ar.js, upload.js, bg-worker.js,
                            animation.js
assets/                     Sample marker source image, sample drawing
storage/                    Runtime uploads/targets/characters/markers/cards/experiences (gitignored
                            except Phase 1 sample files)
scripts/                    make-marker, compile-target, make-sample-drawing, prepare-character,
                            make-card, build-experience, fetch-bg-model, dev-https
test/                       node:test suites
```

## Verification status

- **Phase 1 human test:** passed on a real iPhone (2026-12-19) after deployment — QR scan, camera
  permission, marker tracking, idle bounce and tap-to-jump were confirmed. The tap fix
  (MindAR CSS3D overlay no longer swallows pointer events) is live on production.
- `npm test` — 42 tests pass: animation state machine, paper removal on synthetic images,
  trading-card layout (character art window, marker aspect, QR box) and character-inclusion pixel
  check, 300 DPI output, compiled target format/aspect, marker determinism (default marker
  byte-identical to the committed sample), upload validation (auto transparency detection,
  forced paper/transparent modes), experience store/paths, build pipeline (fake compiler), ML
  selection/fallback and crop rules (fake segmenter, no model download in tests), HTTP API
  states, per-origin card rendering, rate limiting and asset serving.
- `npm audit --omit=dev` — re-checked after adding `@huggingface/transformers@4.3.2` (with
  `onnxruntime-node`).
- **Local card check:** the new trading-card PNG was rendered for the sample drawing (character
  art of the processed dino, marker panel, QR/text box) and its QR decoded to the expected launch
  URL. Layout tests verify the QR sits below the marker and that the art window contains the
  supplied character pixels.
- **Optional ML path check (with `BACKGROUND_REMOVAL=auto`):** `npm run fetch-bg-model` cached
  `xrds/isnet-general-onnx-int8` (q8) in `storage/models/`; removing the background from
  `assets/drawings/sample-dino.png` via the ML path took ~5.5 s warm; the browser worker path and
  `transformers-cache` entries were verified in Chromium. Default mode heuristic-first skipped
  these by design.
- **Local real compile:** uploading `assets/drawings/sample-dino.png` via `POST /api/experiences`
  produced a real 1200×800 marker, character and `.mind` target in ~40–60 seconds; status
  progressed `uploaded → preparing → ready`, the card PNG was served and its QR decoded to the
  expected `/ar/<id>` URL.
- **Local browser checks (Chromium):** the upload page flow (file pick, preview, submit, progress,
  result panel with card and links) worked with no console errors; with optional ML enabled on
  the server, on-device background removal via `/js/bg-worker.js` produced a transparent PNG
  (server recorded `sourceKind: "transparent"`) and a second upload reused `transformers-cache`.
  A generated experience's AR page loaded its own compiled target with a fake camera showing the
  generated marker, reached tracking, and a synthetic tap reached the AR canvas with no console
  errors. Default heuristic-first mode additionally serves `/api/config` with
  `clientBackgroundRemoval: false`.
- **Production deploy:** Plesk auto-deploy from `main` was verified for Phase 1. Heuristic-first
  Phase 2 and the trading-card card need only the post-deploy upload/compile check reported with
  each change (no model download required). Optional ML mode additionally needs the server to
  fetch/cache ISNet into `storage/models/` (or run `npm run fetch-bg-model` on the server).
- **Not yet verified on a real phone:** the Phase 2 upload flow end-to-end on iPhone, the new
  trading-card design printed and tracked under real lighting/paper conditions, heuristic/optional
  ML background quality on real photos, and optional on-device WASM ML + browser cache on iOS
  Safari. Those are the remaining manual checks.
