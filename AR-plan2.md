# AR Card Creator & Interactive Player — Full MVP Plan

**Version:** 0.3  
**Status:** Implementation specification / proposed decisions  
**Platform:** Mobile Web (Android Chrome, iOS Safari), Node.js 24 backend  
**Core:** js-aruco2 + pose estimation + Three.js, no QR code

## 1. Product goal

Children or creators upload/take a photo of a unique drawing, isolate the character, compose a collectible card inspired by trading-card layouts (without copying protected Pokémon/Yu-Gi-Oh assets), print it with a machine-readable non-QR ArUco marker, and open a separate WebAR player to scan multiple cards. Characters appear anchored to their cards, move toward one another in a shared marker-relative tabletop coordinate frame, and play a simple greeting animation. Each successfully created and publicly approved character may appear in a newest-characters feed on Home.

### Principles
- No QR code and no mandatory app installation; `/play` is opened via a normal web link/bookmark.
- Every drawing may be unique; no per-drawing MindAR target compilation required.
- Easy, mobile-first creation and play flows; minimal steps and clear recovery from failures.
- Target Android and iOS devices including low-end phones with **2 GB RAM**; this is a test target, not a guarantee.
- Offload expensive processing to backend; use client only for camera, preview, marker detection and rendering.
- AI/LLM/ML requests use **OpenRouter API** via backend, with capability checks; never expose keys in client.
- Favor established dependencies and maintainable modular design over custom implementations.

## 2. User journeys

### A. Create card
1. Visit `/create`; upload a drawing or take a photo using phone camera.
2. Validate image type/size, correct orientation, optionally crop and rotate.
3. Upload original; server runs background removal, preserving original. Show before/after and allow correction/retry/manual eraser or restore where feasible.
4. Compose cutout character onto a licensed/original collectible-card template; adjust position/scale, name, optional theme, background and border.
5. Allocate unique card ID and unique marker ID from the selected dictionary; render an **unmodified, high-contrast marker** in a reserved printed area. Preview marker readability.
6. Save draft, then publish/finish. Server generates print-quality output and lightweight preview/AR assets.
7. Show `/cards/:cardId` with print/download and a clear **Play AR** link to `/play`.
8. If publication is permitted, character enters newest-characters feed on `/` automatically.

### B. Play AR
1. Visit `/play` directly (not from a QR); grant camera permission.
2. Detect two printed cards' ArUco markers; read IDs and corner positions.
3. Fetch character metadata/assets by IDs in a batched request; cache recent assets.
4. Estimate poses using camera calibration/approximation; map all observed cards into one camera/table-relative coordinate frame.
5. Use one visible marker as the session's reference frame, place 2.5D sprites above their respective cards, and animate them toward a shared meeting point.
6. Trigger greeting animation once when both reach the interaction distance; provide Reset and sound toggle.
7. If reference tracking is lost, freeze/pause safely and prompt user to reframe; do not pretend true SLAM world persistence.

### C. Home / Recent Characters (new requirement)
- `/` displays **latest X eligible successfully created characters**, newest first.
- `X` is a configurable positive integer (`HOME_RECENT_CHARACTERS_LIMIT`), not a magic number in source. Default proposal: **12**, subject to product decision.
- On successful publish/creation completion, the feed reflects the new character on next fetch or cache invalidation; no full-page refresh required if using client-side revalidation.
- Cards show thumbnail, display name, creation/publication time, and link to character/card detail. Use lazy-loaded images, responsive grid, skeleton/empty states and pagination or **View more** link.
- Never show drafts, failed jobs, deleted/hidden content or private characters. **Default new uploads to private** until explicit publication/guardian/owner permission as applicable; moderate public submissions. Avoid exposing child names or original photo metadata.
- Ordering: `published_at DESC, id DESC` for deterministic ties. If a character is edited, do not reorder unless republished by explicit policy.
- API: `GET /api/characters/recent?limit=X` with server-side max cap and public-only filter. Cache briefly; invalidate after publish/unpublish/delete. Ensure no duplicates and show a useful empty state.

## 3. Routes and information architecture

| Route | Purpose | Access |
| --- | --- | --- |
| `/` | Landing page, recent X published characters, Create / Play CTA | Public |
| `/create` | Upload/take picture wizard | Creator |
| `/create/:draftId` | Resume edit/cutout/composition | Owner |
| `/cards/:cardId` | Card preview and print/export; sharing policy enforced | Owner or published viewer |
| `/characters/:characterId` | Public character detail, only if published | Public if published |
| `/play` | Camera AR player, marker scanning, no QR | Public |
| `/api/uploads` | Signed/validated image upload | Authorized creator |
| `/api/background-removal/jobs` | Submit/status/result | Owner |
| `/api/cards` | Create/update/publish cards | Owner |
| `/api/cards/lookup` | Batch marker-ID lookup for player | Public, published only |
| `/api/characters/recent` | Public latest X characters | Public |
| `/api/ai/jobs` | Optional future AI job orchestration | Owner |

Design rule: Creator and Player bundles are independent and lazy-loaded. `/play` does not load editor, background removal or AI SDKs; `/create` does not load the AR renderer until explicitly previewing AR.

## 4. Recommended stack

| Layer | Choice | Notes |
| --- | --- | --- |
| Frontend | Vite + vanilla JS modules | Lightweight and mobile-first |
| UI | Tailwind CSS or simple established component styles | Choose one, avoid duplicate UI frameworks |
| Card composition | Fabric.js (creator only) | Server re-renders authoritative print output |
| AR marker detection | js-aruco2 | Detect ID and corners; choose supported dictionary |
| Pose | POSIT-compatible estimator / calibrated PnP adapter | Validate coordinate conventions and camera intrinsics |
| AR display | Three.js | 2.5D billboard sprite/texture, animation |
| API | Node.js 24 + Express | Route validation, auth, asset metadata |
| Image processing | Sharp (server) | Resize, orient, composite, print assets |
| Background removal | Pluggable server-side provider/worker | Verify provider/model quality on children's drawings; manual correction fallback |
| Storage | SQLite for single-instance MVP + filesystem/object assets | Migrate to managed DB/object store if multi-instance |
| Async jobs | Durable queue with retries/status | Persistent job records, logs, idempotency |
| AI | OpenRouter API through server adapter | Future feature; model capability verification required |

**Important:** Background removal and automatic 2.5D/3D animation are separate capabilities. OpenRouter is the required gateway for AI/LLM/ML requests, but do not assume any model offered there can output production-ready rigged 3D assets without a verified workflow and post-processing.

## 5. Data model (proposed)

- `characters`: `id`, `owner_id`, `name`, `original_asset_id`, `cutout_asset_id`, `preview_asset_id`, `visibility`, `status`, `created_at`, `published_at`, `deleted_at`.
- `cards`: `id`, `character_id`, `template_id`, `marker_dictionary`, `marker_id`, `print_asset_id`, `status`, `created_at`.
- `assets`: `id`, `mime`, `size`, `width`, `height`, `storage_key`, `purpose`, `created_at`.
- `jobs`: `id`, `type`, `owner_id`, `status`, `progress`, `attempts`, `error_code`, `input_asset_id`, `output_asset_id`, timestamps.
- `templates`: `id`, `name`, `version`, `asset_keys`, `active`.
- `animation_profiles`: `id`, `character_id`, `type`, `asset_id`, `state` (initially static/sprite).

Constraints: unique `(marker_dictionary, marker_id)`; one published card must map to a valid published character. Marker IDs are finite per dictionary; plan capacity and a safe exhausted-ID error. Reuse only after explicit lifecycle policy. Do not treat a visible marker as authentication or anti-counterfeit proof.

## 6. Card template and print requirements

- Use original collectible-card visual language: character artwork area, title, optional stats/description, theme, border, and a dedicated marker zone.
- Do **not** copy branded card artwork, logos, trademarked layout details, or protected game assets.
- Print at an explicitly configured physical size and DPI; preserve correct marker geometry/aspect and a quiet margin.
- Marker must remain visibly high-contrast and geometrically intact. Decorative camouflage can break detection; test on real printed cards and different lighting.
- Provide PNG/PDF print export as a later delivery option if required; MVP can start with high-resolution PNG and browser print.
- Validate marker printability before publishing; if not readable, block publish and provide guidance.

## 7. AR coordinates and interaction logic

- Detect marker corners and estimate each marker pose relative to the camera.
- Normalize poses into one session coordinate system using a **currently visible reference marker** and known marker dimensions; use transforms to place sprites on the same virtual tabletop plane.
- All cards are assumed flat on one table for MVP. Do not claim automatic real-world plane detection.
- Define character spawn positions relative to card pose, then interpolate toward a meeting point in the shared reference frame.
- Character states: `idle_on_card -> walking -> greeting -> idle_at_meeting`; pause on tracking loss, resume after stable reacquisition, reset if reference changes discontinuously.
- Smooth poses, apply confidence thresholds and hysteresis; avoid animation triggers every frame.
- When reference disappears, freeze and show 'Keep the reference card in view'; if all markers disappear, stop movement and hide/fade after a grace period.
- No world anchoring after all markers disappear; no SLAM in MVP.

## 8. Mobile performance and accessibility

- Performance target: 2 GB RAM Android/iOS phones, validated with real devices; degrade gracefully.
- Default MVP: 2 simultaneous characters, configurable by capability profile; limit render resolution/pixel ratio.
- Detect on downscaled video frames at adaptive cadence; keep camera/video rendering separate. Consider Web Worker with transferable data where supported; measure copy overhead.
- Lazy-load player assets only for visible markers; compress sprites and textures, avoid oversized transparent textures.
- Stop camera and release GPU resources when page is hidden/closed or mode switches; cancel stale fetches.
- Avoid browser-side ML models and high-resolution compositing on low-memory devices.
- Test iOS Safari camera permissions, secure HTTPS origin, orientation changes, tab backgrounding, WebGL support and thermal throttling.
- Provide clear camera-permission error and unsupported-device fallback, readable buttons and touch targets.
- Set budgets through measured device tests (memory, frame rate, initial load and thermal behavior), not unsupported guarantees.

## 9. Background removal pipeline

1. Upload image securely with MIME/signature/size validation and EXIF stripping.
2. Save immutable original; enqueue background-removal job on server.
3. Run provider/worker; generate cutout with alpha channel and thumbnail.
4. Preview result, let user retry or manually restore/erase edges.
5. On approval, mark cutout ready for card composition.
6. Log job state and errors, checkpoint outputs, retry transient failures; never overwrite original.

Special QA: drawings on white paper, white parts of character, shadows, multiple figures, low contrast, cropped limbs. Do not promise perfect segmentation.

## 10. Optional future AI 2.5D/3D pipeline

`approved cutout -> OpenRouter capability-checked model(s) -> structured layers / pose or asset proposal -> validation/post-processing -> animation assets -> preview -> user approval`.

- Feature flag `AI_CHARACTER_ANIMATION_ENABLED=false` by default.
- Backend holds OpenRouter credentials, selects models via configuration, logs cost/token usage and job states without leaking sensitive prompts or images.
- Verify available model modalities, outputs, licensing and cost before implementing. If no suitable model exists, mark capability unsupported rather than silently replacing the required OpenRouter route with another AI provider.
- 2.5D can start with manually authored sprite frames; 3D mesh generation and rigging are **not** MVP acceptance criteria.

## 11. Security, privacy and moderation

- Treat uploaded children's drawings/photos as private by default. Obtain appropriate consent before public gallery display.
- Validate content, remove EXIF/location metadata, protect private asset URLs and rate-limit upload/lookup endpoints.
- Do not publish original child photos or personally identifying names by default; show only approved derived thumbnails.
- Authenticate creator/edit endpoints; enforce ownership; make public API return only published, safe fields.
- Public gallery must support hide/report/delete and moderation workflow. Include retention/deletion policy and backups.
- Use HTTPS, CSP and secure storage for keys. Marker ID is a public identifier, not a secret.

## 12. Build phases and deliverables

| Phase | Deliverable | Exit check |
| --- | --- | --- |
| 0 | Project setup, config, schema, routes, CI/test scripts | Build/test passes |
| 1 | `/create` upload/camera + job-based background removal | Cutout editable and saved |
| 2 | Card template, unique marker, print-ready export | Printed marker can be detected |
| 3 | `/play` camera + js-aruco2 multi-marker detection | Two distinct IDs read on target phones |
| 4 | Pose + shared table reference + Three.js sprites | Two characters placed consistently |
| 5 | Movement/greeting and tracking-loss handling | One stable interaction cycle |
| 6 | `/` recent X published characters + public detail | Publish appears; private/deleted excluded |
| 7 | Mobile optimization, security, privacy, regression | Android/iOS acceptance tests pass |
| Future | OpenRouter-assisted animation | Separate validated feature gate |

## 13. MVP acceptance tests

- Upload or take a photo, remove background, correct mistakes, compose and print a unique card.
- Create a second card with a different marker; no QR or per-image `.mind` compilation.
- Open `/play` on Android Chrome and iOS Safari over HTTPS; scan two cards and see two matching 2.5D characters.
- Characters approach and greet in a shared marker-relative frame while reference is visible; tracking loss pauses gracefully.
- A newly **published** character appears on Home among the latest X in descending order, without showing private/draft/deleted entries.
- Changing `HOME_RECENT_CHARACTERS_LIMIT` changes Home count without code edits, subject to server cap.
- Camera/AR remains usable under tested low-memory devices; failures produce useful messages rather than blank screens.
- Backend failures preserve originals and resumable job state; no OpenRouter API key reaches the browser.

## 14. Configuration (proposed defaults, adjust after testing)

```env
NODE_ENV=development
PORT=3000
HOME_RECENT_CHARACTERS_LIMIT=12
HOME_RECENT_CHARACTERS_MAX_LIMIT=24
AR_MAX_ACTIVE_CHARACTERS=2
AR_REFERENCE_LOSS_POLICY=pause
AI_CHARACTER_ANIMATION_ENABLED=false
OPENROUTER_API_KEY=server_only_secret
```

Do not commit real secrets. Configurable values above are **proposals**, not measured limits.

## 15. Open product decisions / risks

1. **Public gallery consent and moderation:** who can publish children's work and who approves it? Default to private until decided.
2. **Card print dimensions and marker dictionary/capacity:** select after actual device/print tests; don't invent unlimited IDs.
3. **Background removal implementation:** select and benchmark provider/worker on real drawing samples.
4. **Pose accuracy:** camera calibration, physical marker size and stable common coordinate transforms require prototype validation.
5. **Hosting:** check Node.js 24 support, background worker availability, storage and persistent process limitations on target Plesk/shared host.
6. **Gallery X:** default 12 is proposed; expose configuration and server cap.
7. **Optional AI:** verify OpenRouter model support for actual image-to-animation outputs before committing feature scope.

## 16. Explicitly out of MVP scope

- True SLAM/plane detection/world anchors that persist with no markers visible.
- AI auto-rigging or automatic production-quality 3D generation.
- Multiplayer across devices, advanced combat, physics or collectible-game rules.
- Anti-counterfeit authentication from marker ID alone.
- Guaranteed performance on all 2 GB devices without device-specific testing.

**Recommended first prototype:** print two cards with different ArUco IDs, detect both on an actual Android and iPhone, place two placeholder sprites, and make them greet. Build the creator and Home gallery around the proven tracking path.
