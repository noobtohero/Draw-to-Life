# Draw to Life — WebAR Prototype (Phase 2)

A mobile-browser WebAR proof of concept: upload a drawing, print its unique card with a QR code,
scan the QR with your phone, lay the card flat on a table, point the camera at it, and a
transparent character stands upright on the card with an idle bounce (optionally an AI-generated
idle animation loop) and a tap-to-jump animation.

Phase 2 adds the upload page, heuristic-first background removal (with an optional ML path),
per-experience opaque IDs, a theme extracted from each processed drawing, a unified tracking
artwork that blends the character into its generated secret marker, per-experience MindAR target
compilation, themed trading-card style printable cards, and an optional button-triggered AI idle
animation via OpenRouter. The Phase 1 sample (`/ar/marker`, `/api/cards/marker`) uses the same
unified-artwork design.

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
| `npm run make-marker` | Blends the processed dino into its themed tracking artwork → `assets/target/marker.png` (1200×800) |
| `npm run compile-target` | Compiles that unified artwork to MindAR format → `storage/targets/marker.mind` |
| `npm run make-sample-drawing` | Draws the stand-in paper drawing → `assets/drawings/sample-dino.png` |
| `npm run prepare-character` | Removes the paper background → `storage/characters/dino.png` |
| `npm run make-card -- --url <launch-url>` | Builds the themed A6 300 DPI trading-card PNG → `storage/cards/marker-card.png` |
| `npm run fetch-bg-model` | Optional: downloads/caches the server ML background-removal model into `storage/models/` (gitignored) |
| `npm run dev:https` | Serves the app over HTTPS on the LAN with a self-signed certificate (phone testing) |
| `npm test` | Runs the Node test suite (68 tests) |

### Optional AI idle animation (OpenRouter)

The upload result panel shows a **Create AI animation** button only when `OPENROUTER_API_KEY` is
configured. Clicking it explicitly sends the processed character PNG to OpenRouter for a vision
LLM motion plan and an animated transparent GIF (8 frames filling GPT Image's 4×2 sheet,
768 px long-edge frames, 180 ms/frame by default); the server
decodes it into 512px-class transparent WebP frames for AR. If the key is missing or anything fails, the button
is hidden / the static character with built-in bounce and tap-jump keeps working.

| Env var | Default | Purpose |
| --- | --- | --- |
| `OPENROUTER_API_KEY` | (unset = feature disabled) | Server-only key; never sent to the browser |
| `OPENROUTER_VISION_MODEL` | `google/gemini-2.5-flash-lite` | Vision LLM that writes the motion prompt |
| `OPENROUTER_IMAGE_MODEL` | `openai/gpt-image-2.6-flare` | Image model returning transparent animated GIF (supports `input_references`, `output_format: gif`, `background: transparent`) |
| `OPENROUTER_IMAGE_QUALITY` | `low` | Cost/quality tradeoff for image generation |
| `OPENROUTER_IMAGE_COMPLEXITY` | `high` | Provider planning effort (`low`/`medium`/`high`); higher keeps multi-frame motion consistent |
| `OPENROUTER_DATA_COLLECTION` | `deny` | OpenRouter provider routing (`deny` avoids providers that train on data) |
| `OPENROUTER_ZDR` | unset | Set `1` to require zero-data-retention endpoints (may fail if none available) |
| `OPENROUTER_API_URL` | `https://openrouter.ai/api/v1` | Override for testing/proxying |

Observed local cost was about **$0.04 per 8-frame animation** at 768×576 frames (image generation is billed by
OpenRouter/upstream provider; check current pricing). Frame files live in
`storage/animations/<id>/` (gitignored). The prototype sends only the processed character (not
the original paper photo) and never sends images automatically.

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
   - extracts a deterministic theme from the character's opaque pixels
     (`src/theme-service.js`: accent, light/dark accents and secondary color; grayscale art falls
     back to the default teal/orange theme) and stores it in the experience record;
   - generates a themed, seeded high-feature 1200×800 marker pattern and composites the character
     into it (glow + dashed magic rings) as **one unified target artwork** in
     `storage/markers/<id>.png` (`src/marker-service.js`);
   - compiles that exact combined artwork with MindAR `OfflineCompiler` into
     `storage/targets/<id>.mind`, so the secret marker is literally part of the illustration.
   Timeout is 240 seconds; failures are recorded as a readable message.
5. **Polling** — `upload.js` polls `GET /api/experiences/:id` every 1.5 s. When `ready`, the page
   shows the printable card preview, a download link and an **Open AR on this device** link.
6. **AR** — `GET /scan` (and `/ar`) serves the shared card scanner. It reads
   `GET /api/ar/catalog`, which merges the sample card plus every ready experience's compiled
   `.mind` target (`dataList` entries concatenated in the same order) into one in-memory bundle
   served at `GET /api/ar/catalog.mind?v=<version>`. Each catalog entry carries its `targetIndex`,
   character URL, card URL, target aspect and optional animation manifest. The scanner page adds
   one MindAR anchor per target and lazy-loads the character/animation for whichever card is
   recognized, so showing another card switches characters without reloading. Direct
   `GET /ar/:id` still serves a single-experience AR page backed by `GET /api/ar/:id` for old
   printed cards and "Open AR on this device". Camera access is only requested after tapping
   **Start camera**.
7. **Card** — `GET /api/experiences/:id/card` returns an A6 300 DPI themed trading-card PNG:
   frame and title bar colored from the character theme, AR badge, **one unified illustration
   window** printing the compiled character + marker artwork at its exact aspect ratio, and a
   parchment QR/text box (QR, caption, flavor text, instructions, footer). The bottom QR points to
   the same `<origin>/scan` URL on every card. Cards are rendered per requesting origin (honouring
   `X-Forwarded-Proto`/`X-Forwarded-Host` behind one trusted proxy, or `PUBLIC_BASE_URL` if set)
   and cached in memory by `(id, origin)` up to 32 entries.
8. **Optional AI animation** — when enabled (`OPENROUTER_API_KEY` set), `upload.js` shows a
   **Create AI animation** button in the result panel. `POST /api/experiences/:id/animate` queues
   a separate child process (`scripts/animate-experience.mjs`); status moves
   `idle → queued → generating → ready | failed` on the experience record and is exposed through
   `GET /api/experiences/:id/animation` (and `animationStatus` in the normal status poll). The
   worker:
   - calls an OpenRouter vision LLM via `/chat/completions` with the processed character PNG and
     validates its JSON `{ summary, imagePrompt }` motion plan;
   - calls OpenRouter `/api/v1/images` with the same character as `input_references`, requesting
     an animated GIF (`output_format: gif`, `background: transparent`, 8 frames, 180 ms/frame,
     explicit per-frame `size` such as `768x576`, provider-passthrough
     `provider.options.openai.complexity: high`, quality from env) with `provider.data_collection: deny`;
   - decodes the GIF with `sharp` into normalized transparent WebP frames (≤512px, quality 82 /
     alpha 92), verifies every frame has alpha/foreground, rejects frames whose character touches
     an edge or outputs whose frames are near-duplicates with no visible motion, and atomically
     writes `storage/animations/<id>/frame-N.webp` + `manifest.json` (versioned manifest);
     failures are stored as a safe `animationError` and the main experience stays `ready`.
   `GET /api/ar/:id` adds an `animation` manifest (`fps`, `frameDurationMs`, `width`, `height`,
   versioned frame URLs) when ready. The AR page preloads those textures and loops them on the
   standing character; tap-to-jump and the built-in bounce remain the same physics/fallback. If
   frames fail to load, the original static character is used seamlessly.

### Decisions and MVP assumptions

- **Printable card is PNG (300 DPI A6), not PDF.** It prints correctly at 100% scale.
- **The tracking target is the unified character + marker artwork**, generated uniquely per
  experience from a seeded marker pattern. The processed character is blended into the same image
  that MindAR compiles, so the printed illustration and the tracking target are identical pixels;
  the character area's low feature density is balanced by dense themed patterns around it.
- **Theme colors come from the character.** The marker pattern, card frame and title bar use
  accent/light/dark/secondary colors extracted from the processed drawing; QR and parchment text
  keep fixed high-contrast colors for scan/read reliability.
- **Trading-card layout** prints the unified artwork as the large central illustration window;
  the marker is no longer a separate block. The printed card is PNG (300 DPI A6), not PDF.
- **Legacy experiences created before this design** keep their old marker image and render with
  the default card theme if no theme was stored; they are not rebuilt automatically. New uploads
  (and the regenerated Phase 1 sample) use the unified artwork and extracted theme.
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
- **AI idle animation is optional and consent-triggered.** The feature is disabled unless
  `OPENROUTER_API_KEY` is set; the button only appears in the result panel when enabled, and the
  upload/AR flow always works without it. Only the processed character PNG is sent to OpenRouter
  and its upstream provider(s); original drawings/photos stay private on this server. Requests
  route with `data_collection: deny` by default; costs are billed per generation (~$0.04 for 8
  frames at `quality: low` in local testing), so there is no automatic generation on upload.
  Generated frames are AI art and may vary/imperfectly loop; failures fall back to the built-in
  animation and never fail the experience. Interrupted jobs are marked failed on restart rather
  than retried to avoid duplicate charges.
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
asks for camera permission (and, on iOS 13+, motion/orientation access for gravity-based upright
tracking; denying it still works with the screen-up fallback).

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
on A6 paper** (or A4 without cropping the illustration).

### How the card QR gets its URL

Cards — both the Phase 1 sample and per-experience trading cards — are rendered per request using
the requesting origin (scheme + host, honouring `X-Forwarded-Proto` / `X-Forwarded-Host`) unless
`PUBLIC_BASE_URL` is set. Every card QR encodes `<origin>/scan` (the shared scanner); the card's
own artwork/marker is what identifies the experience when scanned. Rendered variants are cached
in memory by `(id, origin)` up to 32. `npm run make-card -- --url <launch-url>` still produces a
static sample card and defaults to `PUBLIC_BASE_URL`, or `http://localhost:$PORT` when neither is
available.

Scan the QR code to open the shared scanner, tap **Start camera**, allow camera access, and point
at any card illustration — the catalog target recognizes which card is in view. The combined
catalog bundle contains one compiled target per card (~0.77 MB each before compression), so it is
intended for a modest card set; direct `/ar/<id>` links remain available for old cards. Regenerate
the sample in order: `npm run make-marker` (unified artwork) →
`npm run compile-target` (`.mind` must match the artwork pixels) → `npm run make-card`.

### Device test checklist

- [ ] Upload page works on the phone: choose/take a photo, see preview, submit, see progress.
- [ ] Preparation reaches **ready** and shows the printable card preview and AR link.
- [ ] Download/print the card at 100% scale; QR code opens `/scan` over HTTPS (same URL for every card).
- [ ] The AR page shows instructions and does not request the camera until **Start camera** is
      tapped. (iOS may then also prompt for motion/orientation access.)
- [ ] Denying camera permission shows a readable error and **Try again** works after re-allowing.
- [ ] Put the card flat on a table, hold the phone at an angle: the character stands upright on
      the card and turns to face the phone as you move around it.
- [ ] Hold the card upright at 90° (or prop it up) and point the camera at it: the character
      stands upright on the card. On iOS Safari, allow motion/orientation access when prompted;
      if denied, the screen-up fallback still keeps the character upright facing the phone.
- [ ] The character stays anchored on top of the card with an idle bounce.
- [ ] Tapping the character triggers an upward jump, then idle resumes.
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
- **Placement & orientation (`public/js/ar-placement.js` + `ar.js`):** the character is rigidly
  attached to a pivot at its feet on the card surface. Each frame the rig builds a right-handed
  basis whose local +Y is world up and whose +Z (front) faces the camera, then slerps toward it.
  World up comes from **device gravity** (`deviceorientation` beta/gamma combined with the screen
  rotation angle; iOS 13+ orientation permission is requested from the **Start camera** tap),
  so the character stands truly vertical on a card lying flat, propped up, or held upright at
  90°. If sensors are missing, denied, or silent, `ar.js` falls back to **camera screen-up**,
  keeping the character upright and facing the camera relative to the phone display. Degenerate
  overhead views reuse the previous front direction; bob/jump remain in the rig's local up.
- **Animation** (`public/js/animation.js`): a pure state machine with no three.js or DOM
  dependencies — idle bob (cosine), jump (crouch → arc → land, stretch/squash) and a clamp on
  frame gaps so returning from a background tab does not skip the jump. `ar.js` maps its poses
  onto the mesh inside the standing rig: jump/bob move along the rig's world-up axis and
  squash/stretch scales within the character plane.
- **Tap:** pointer down/up within 12px and 400ms, raycast against the character mesh only while
  tracking. Pointer drags do not trigger jumps. The raycast follows the rig's current transform.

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
| `GET` | `/scan` | Shared card scanner page (all cards use this one QR URL) |
| `GET` | `/ar` | Alias for `/scan` |
| `GET` | `/ar/:id` | Legacy/direct single-experience AR page for `marker` or any existing experience (404 unknown) |
| `GET` | `/api/ar/catalog` | Shared scanner catalog: `targetSrc`, versioned entries with `targetIndex`, character/card URLs, aspect and optional animation |
| `GET` | `/api/ar/catalog.mind` | Combined MindAR target for the scanner (in-memory, versioned by `?v=` query) |
| `GET` | `/api/ar/:id` | Safe AR config: `targetSrc`, `characterSrc`, `cardUrl`, `targetAspect` (404 unknown, 409 not ready, 422 failed) |
| `GET` | `/api/cards/marker` | Phase 1 sample card PNG for the requesting origin |
| `GET` | `/healthz` | Liveness check |
| `GET` | `/api/config` | Public runtime flags: `backgroundRemoval` mode, client ML flag, `aiAnimationEnabled` |
| `POST` | `/api/experiences/:id/animate` | Queue an optional AI idle animation (202 queued; 409 if not ready/already ready; 503 if disabled) |
| `GET` | `/api/experiences/:id/animation` | AI animation status/error or versioned frame URLs when ready |
| `GET` | `/media/animations/:id/frame-N.webp` | Generated transparent animation frames (static, versioned by query; legacy `.png` frames still served) |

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
src/openrouter-client.js    OpenRouter chat/images client (timeout, size caps, errors)
src/animation-service.js    Motion plan validation, GIF decode, frames + manifest + statuses
src/animation-queue.js      Serial child-process queue for AI animations + startup cleanup
src/theme-service.js        Theme extraction from character colors + color mixing
src/marker-service.js       Themed marker pattern, character/target artwork composition
src/experience-store.js     Atomic JSON store, opaque IDs, per-experience paths
src/experience-service.js   Upload validation/normalization and public status payloads
src/experience-builder.js   Character + theme + unified artwork + MindAR target build pipeline
src/experience-queue.js     Serial child-process build queue and startup recovery
src/catalog-service.js      Shared scanner catalog: merges per-card .mind targets + public entries
src/card-service.js         Themed trading-card layout (unified illustration, QR/text box) + PNG
src/qr-service.js           QR PNG generation (qrcode)
public/                     Landing, upload, scan and AR pages, CSS, ar.js, ar-placement.js,
                            upload.js, bg-worker.js, animation.js
assets/                     Sample marker source image, sample drawing
storage/                    Runtime uploads/targets/characters/markers/cards/experiences (gitignored
                            except Phase 1 sample files)
scripts/                    make-marker, compile-target, make-sample-drawing, prepare-character,
                            make-card, build-experience, animate-experience, fetch-bg-model,
                            dev-https
test/                       node:test suites + animated GIF test fixture
```

## Phase 3 status (polish & testing)

- **Loading/scanning/lost/error UI:** done and exercised in Chromium (fake camera), including
  tracking-lost hint, camera error copy, retry, and AI-animation status/fallback UI.
- **Size/loading optimization:** done (compression middleware, modulepreload, WebP animation
  frames, bounded dimensions, vendor immutable caching).
- **Print/tracking mechanics:** automated checks cover exact target aspect ratio, 300 DPI card
  dims, QR decode from the rendered card, and standing-rig tracking under an oblique fake camera.
  Upright orientation uses device gravity with a camera screen-up fallback, so flat, propped and
  upright cards are covered without changing marker tracking.
- **HTTPS deployment:** live on Plesk at `https://ar.noobtohero.com`.
- **Remaining manual device gate:** end-to-end Phase 2/3 workflow on a physical Android Chrome and
  iPhone Safari (upload → print card → scan QR → flat-card standing character → AI animation
  button + tap jump → tracking lost/return under real lighting). Phase 1 iPhone tracking passed;
  Phase 2/3 real-device passes are still pending user testing.

## Verification status

- **Phase 1 human test:** passed on a real iPhone (2026-12-19) after deployment — QR scan, camera
  permission, marker tracking, idle bounce and tap-to-jump were confirmed. The tap fix
  (MindAR CSS3D overlay no longer swallows pointer events) is live on production.
- `npm test` — 68 tests pass: animation state machine, AR standing placement plus upright
  world-up basis (`DeviceOrientation` gravity/screen rotation and camera screen-up fallback),
  theme extraction (accent/secondary, transparency, grayscale fallback, color mixing), themed
  marker/artwork determinism (default sample artwork byte-identical to the committed file),
  character-in-artwork pixel check, trading-card layout and unified artwork pixel check plus
  QR decode from the rendered 300 DPI card, 300 DPI output, compiled target format/aspect, upload
  validation (auto transparency detection, forced paper/transparent modes), experience store/paths,
  build pipeline (fake compiler), ML selection/fallback and crop rules (fake segmenter, no model
  download in tests), HTTP API states, per-origin card rendering, rate limiting and asset serving,
  OpenRouter client request shapes/error mapping (mocked), GIF frame decoding/validation
  (duplicate/static and edge-cropped rejection), animation size selection, animation pipeline
  statuses and animation API manifest/fallback/disabled cases, shared scanner catalog merge and
  `/scan` catalog/page/QR behavior.
- **Phase 3 polish/optimization:** text responses (HTML/CSS/JS/JSON) are gzip/deflate-compressed
  (`compression` middleware); `ar.html` modulepreloads the Three.js/MindAR/AR modules; AI
  animation frames are WebP (~smaller than PNG with alpha); vendor modules keep 30-day immutable
  caching; upload/character dimensions are capped (1600px source, 512px animation frames).
- **AI animation local check (real OpenRouter):** with `.env` key configured, uploading the sample,
  clicking **Create AI animation** in the browser result panel returned `ready` with transparent
  frames, showed the status/fallback UI correctly, and the AR page loaded the versioned frames on
  the standing character in fake-camera tracking. The earlier 6-frame request produced garbled /
  duplicated frames from GPT Image's 4×2 GIF sheet; the pipeline now requests 8 frames filling the
  sheet plus a smaller explicit frame size (768×576, ~$0.039/call), uses explicit high complexity,
  and rejects static or edge-cropped GIFs before publishing frames.
- **Production note for AI animation:** `.env` is gitignored; set `OPENROUTER_API_KEY` (and optional
  model overrides) in the Plesk Node environment to show the button on production. Without it,
  `/api/config` reports `aiAnimationEnabled: false` and the feature stays hidden (the rest works
  normally).
- `npm audit --omit=dev` — re-checked after adding `@huggingface/transformers@4.3.2` (with
  `onnxruntime-node`).
- **Local card check:** the unified dino + themed-marker artwork was rendered, compiled, and
  displayed on the themed trading card; its QR decoded to the expected launch URL. Layout tests
  verify the QR sits below the artwork and that the printed illustration pixels match the target.
- **Hybrid orientation check:** automated tests cover gravity vectors for portrait/landscape/flat
  and tilted phones, screen rotation, upright/propped/flat card bases, and the degenerate overhead
  case. A local Chromium fake-camera smoke checks both the sensor path (synthetic
  `deviceorientation`) and the screen-up fallback; physical iPhone Safari permission prompt +
  Android Chrome gravity behavior remain in the manual device gate.
- **Optional ML path check (with `BACKGROUND_REMOVAL=auto`):** `npm run fetch-bg-model` cached
  `xrds/isnet-general-onnx-int8` (q8) in `storage/models/`; removing the background from
  `assets/drawings/sample-dino.png` via the ML path took ~5.5 s warm; the browser worker path and
  `transformers-cache` entries were verified in Chromium. Default mode heuristic-first skipped
  these by design.
- **Local real compile:** uploading `assets/drawings/sample-dino.png` via `POST /api/experiences`
  produced a real 1200×800 marker, character and `.mind` target in ~40–60 seconds; status
  progressed `uploaded → preparing → ready`, the card PNG was served and its QR decoded to the
  shared `/scan` launch URL.
- **Shared scanner local check:** with a second compiled test card added to the catalog, the
  merged two-target `.mind` bundle loaded in `/scan` under Chromium's fake camera; the sample card
  was recognized first, and after losing it the second card was recognized and its own character
  was requested for the matching target index. Direct `/ar/marker` still tracked and tap-to-jump
  worked after the AR script refactor. The combined `.mind` is ~0.77 MB per included card before
  compression.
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
- **Not yet verified on a real phone:** the Phase 2/3 flow end-to-end on iPhone/Android, the new
  trading-card design printed and tracked under real lighting/paper conditions, gravity-based
  standing orientation on a physical iPhone Safari permission prompt and Android Chrome (plus
  upright-card tracking), AI animation playback and optional on-device WASM ML + browser cache on
  iOS Safari/Android Chrome. Those are the remaining manual checks (Phase 3 exit requires at
  least one Android and one iOS device pass).
