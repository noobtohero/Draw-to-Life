# Draw to Life — WebAR Prototype (Phase 1)

A mobile-browser WebAR proof of concept: print a marker card, open the AR page on your phone,
point the camera at the card, and a transparent dinosaur PNG appears anchored to the marker with
an idle bounce and a tap-to-jump animation.

Phase 1 scope only — one predefined marker and one character. Upload, per-experience QR codes and
the experience store arrive in Phase 2.

## Requirements

- **Node.js 22+** locally (the specification targets Node.js 24 for deployment; no API in use
  requires 24).
- No native build toolchain: `canvas` is pinned to v3 (prebuilt binaries) via an npm `override`
  so MindAR's Node compiler runs without Visual Studio on Windows.

## Quick start

```bash
npm install
npm start
```

Then open <http://localhost:3000/>. A laptop camera can be used on the AR page for a quick check,
but real testing needs a phone over HTTPS.

Generated assets are already committed, so after `npm install` the experience runs as-is. To
regenerate them:

| Command | What it does |
| --- | --- |
| `npm run make-marker` | Draws the deterministic 1200×800 marker → `assets/target/marker.png` |
| `npm run compile-target` | Compiles the marker to MindAR format → `storage/targets/marker.mind` |
| `npm run make-sample-drawing` | Draws the stand-in paper drawing → `assets/drawings/sample-dino.png` |
| `npm run prepare-character` | Removes the paper background → `storage/characters/dino.png` |
| `npm run make-card -- --url <launch-url>` | Builds the A6 300 DPI printable PNG → `storage/cards/marker-card.png` |
| `npm run dev:https` | Serves the app over HTTPS on the LAN with a self-signed certificate (phone testing) |
| `npm test` | Runs the Node test suite |

The `canvas` override exists because `mind-ar@1.2.5` declares `canvas@^2`, which has no prebuilt
binaries for Node 22 on Windows; its Node compiler only uses `createCanvas`/`loadImage`, which are
compatible with `canvas@3`.

## Testing on a phone

A phone cannot reach `localhost`, and mobile browsers only expose the camera over HTTPS.

### Option A — same Wi-Fi LAN (no tunnel)

```bash
npm run dev:https
```

This prints HTTPS URLs for every LAN IPv4 address of this computer, for example
`https://192.168.1.20:3443/ar/marker`. Open that URL on the iPhone, accept the self-signed
certificate warning once, tap **Start camera**, and allow the camera. Download the matching card
from `https://192.168.1.20:3443/api/cards/marker` — its QR encodes that exact LAN HTTPS address.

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

# Then open the tunnel URL and download the card from it:
#   https://YOUR-TUNNEL-HOST/api/cards/marker
```

### Option C — Plesk / any HTTPS deployment

Deploy the repo to Plesk's Node.js hosting (application root = repo root, Node 22 or 24, run
`npm install`). Plesk serves Node apps through Phusion Passenger, which loads the startup file
with CommonJS `require()` — so set the **Application Startup File to `server.cjs`**. That tiny
CommonJS wrapper dynamically imports the ESM `server.js`, which starts listening by itself.

The app reads `PORT` from the environment and trusts one TLS-terminating proxy hop, so
`X-Forwarded-Proto` is respected. Visit `https://YOUR-DOMAIN/ar/marker` on the iPhone and download
the card from `https://YOUR-DOMAIN/api/cards/marker`.

### How the card QR gets its URL

`GET /api/cards/marker` renders the card per request using the requesting origin (scheme + host,
honouring `X-Forwarded-Proto` / `X-Forwarded-Host`) unless `PUBLIC_BASE_URL` is set. So a card
downloaded from whichever URL you are actually using always has a matching QR; rendered variants
are cached in memory (up to 8). `npm run make-card -- --url <launch-url>` still produces a static
file and defaults to `PUBLIC_BASE_URL`, or `http://localhost:$PORT` when neither is available.

Print the card at **100% scale on A6 paper** (or A4 without cropping the marker). The marker region
is rendered at the exact aspect ratio of the image that was compiled into `marker.mind`; the QR
code sits outside it. Scan the QR code to open the AR page, tap **Start camera**, allow camera
access, and point at the marker.

If you change the marker (`assets/target/marker.png`), re-run `npm run compile-target` so the
compiled target matches the new printed card.

### Device test checklist

- [ ] QR code opens the AR page over HTTPS.
- [ ] The page shows instructions and does not request the camera until **Start camera** is tapped.
- [ ] Denying camera permission shows a readable error and **Try again** works after re-allowing.
- [ ] The dinosaur appears anchored on the marker with an idle bounce.
- [ ] Tapping the dinosaur triggers a jump, then idle resumes.
- [ ] Moving the camera away shows the "Card lost" hint and hides the character; returning restores it.
- [ ] Test under different lighting, distances, glare and paper finishes.

## Preparing your own drawing

Any PNG/JPEG photo or scan of a drawing on plain, evenly lit paper works as input:

```bash
npm run prepare-character -- --input path/to/drawing.png
# optional tuning
npm run prepare-character -- --input path/to/photo.jpg --low 24 --high 56 --paper "#f0e6cc" --debug-mask storage/cards/mask-preview.png
```

How it works (`src/image-service.js`):

1. Auto-rotates, downsizes to 1600px max, flattens transparency.
2. Estimates the paper colour as the median of border pixels.
3. Flood-fills from the image border through pixels close to the paper colour (Euclidean RGB
   distance between `lowDistance` 28 and `highDistance` 62 by default). Only paper connected to
   the border is erased, so enclosed whites such as eye highlights or gaps in line art survive.
4. Erodes the erased region by 1px, feathers the alpha edge, trims to the character with 24px
   transparent padding.

**Limitations:** shadows, gradients, textured or coloured paper can leave halos or erase parts of
light drawings. Tune `--low`/`--high`, or replace `storage/characters/dino.png` manually with your
own transparent PNG (keep it reasonably wrapped in alpha around the character). Manual
replacement is always acceptable for Phase 1.

## AR behaviour

`public/ar.html` + `public/js/ar.js`:

- **States:** loading → intro (Start camera) → scanning → tracking; tracking loss shows a
  "Card lost" hint and hides the character; camera or load failures show a readable error with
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

## Server API (Phase 1)

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/` | Landing page with links to the AR page and card download |
| `GET` | `/ar/:id` | AR experience page; only `marker` exists in Phase 1 |
| `GET` | `/api/ar/:id` | Safe config: target URL, character URL, card URL, marker aspect |
| `GET` | `/api/cards/:id` | Downloads the printable card PNG rendered for the requesting origin |
| `GET` | `/healthz` | Liveness check |

Static mounts expose `public/`, `assets/`, compiled targets (`/media/targets`), prepared characters
(`/media/characters`) and browser vendor modules (`/vendor/three`, `/vendor/three-addons`,
`/vendor/mind-ar`). Source drawings and tuning data are not served as user uploads (Phase 2 adds
the upload path and the experience store).

## Project layout

```text
package.json             ESM, Node >=22; canvas override for MindAR's Node compiler
server.cjs               Plesk/Passenger CommonJS startup wrapper (imports server.js)
server.js                Express 5 server, static mounts, API, request logging
src/config.js            Paths, env, tuning constants (no magic values in logic)
src/image-service.js     Paper-background removal (sharp)
src/qr-service.js        QR PNG generation (qrcode)
src/card-service.js      Card layout + PNG composition (sharp)
public/                  Landing page, AR page, CSS, ar.js, animation.js
assets/                  Marker source image, sample drawing
storage/                 Generated targets, characters, cards
scripts/                 make-marker, compile-target, make-sample-drawing, prepare-character, make-card
test/                    node:test suites
```

## Verification status

- `npm test` — 19 tests: animation state machine, paper removal on synthetic images, card layout
  and 300 DPI output, compiled target format/aspect, HTTP routes, per-origin card rendering and
  asset serving.
- `npm run compile-target` — verified locally: 1200×800 marker compiled to a ~740 KB `.mind` in
  about 21 seconds (pure-JS TensorFlow; the startup banner is expected).
- `npm run dev:https` — verified locally: self-signed certificate includes `localhost`, `127.0.0.1`
  and the LAN IPv4 address; `/ar/marker` and `/api/cards/marker` respond over HTTPS.
- `npm audit --omit=dev` — 0 vulnerabilities (sharp upgraded to 0.35.6).
- **Not yet verified:** camera permission and tracking on physical Android/iOS devices, printed
  card tracking quality, and Plesk deployment. Those are the remaining Phase 1 exit criteria.
