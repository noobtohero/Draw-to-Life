# Draw to Life

Create a collectible AR card from a drawing and play it with a printed ArUco
marker — no QR code, no app installation and no per-drawing target compilation.

- **Creator** (`/create`): upload a drawing, remove the paper background, compose a
  printable card with a unique machine-readable marker.
- **Player** (`/play`): point the phone camera at two printed cards; the characters
  appear on the table, walk towards each other and greet.
- **Home** (`/`): the newest published characters.

The full specification lives in [AR-plan2.md](./AR-plan2.md), the agent rules in
[AGENTS.md](./AGENTS.md).

## Requirements

- **Node.js 22.5 or newer** — the database uses the built-in `node:sqlite` module.
  On an older host the pages still start, but every data route answers with
  `503 database_unavailable`.
- No native build toolchain is needed: `sharp` ships prebuilt binaries.

## Local development

```bash
npm install
npm run dev          # API server on http://localhost:3000
npm run dev:client   # Vite dev server on http://localhost:5173 (proxies /api)
npm test             # test suite (node:test)
npm run build        # builds the frontend into public/build
```

The compiled frontend in `public/build/` is tracked in git, because the
production host only installs dependencies and does not build the client.

## Configuration

Copy `.env.example` to `.env` for local development. Never commit a filled-in
`.env`; the server-only values live in the hosting environment.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | Port the server listens on (set by Plesk) |
| `STORAGE_DIR` | `storage` | Where uploads, cards and the database are stored |
| `DATABASE_PATH` | `storage/app.db` | SQLite database file |
| `HOME_RECENT_CHARACTERS_LIMIT` | `12` | Characters shown on the Home feed |
| `HOME_RECENT_CHARACTERS_MAX_LIMIT` | `24` | Upper bound the server clamps to |
| `AR_MARKER_DICTIONARY` | `ARUCO_MIP_36h12` | ArUco dictionary (250 ids) |
| `AR_MARKER_SIZE_MM` | `36` | Printed edge length of the marker square |
| `AR_MAX_ACTIVE_CHARACTERS` | `2` | Characters the player renders at once |
| `AR_DETECT_FRAME_WIDTH` | `640` | Width of the frame used for detection |
| `AR_DETECT_MAX_FPS` | `10` | Upper bound of detection frames per second |
| `UPLOAD_MAX_BYTES` | `12582912` | Maximum upload size |
| `BACKGROUND_REMOVAL_MODE` | `heuristic` | `heuristic`, `auto` or `ml` |
| `ADMIN_TOKEN` | (unset) | Token for the moderation endpoints; unset closes them |
| `AI_CHARACTER_ANIMATION_ENABLED` | `false` | Feature flag for the optional AI animation |
| `OPENROUTER_API_KEY` | (unset) | Server-only key for the optional AI animation |

## Deployment (Plesk / Phusion Passenger)

- Application root: the repository root, startup file: **`server.cjs`**.
- The deployment pulls `main`; `dev/plan2` is the working branch.
- The application user must be able to write to `storage/`.
- After a deploy, check `https://ar.noobtohero.com/api/health`. It reports the
  database state and the Node version of the host.

## Project layout

```
server.cjs          Passenger entry point (CommonJS wrapper)
server.js           Process bootstrap (listens only when started explicitly)
src/app.js          Application wiring: routes, services, job runner
src/config.js       Every tunable value, read from the environment
src/db/             SQLite connection, migrations and schema
src/domain/         Data access: characters, cards, assets, jobs, reports
src/routes/         API and page routes
src/services/       Upload, background removal, markers, card rendering, jobs
web/                Vite sources for the Home, creator, player and card pages
public/build/       Compiled frontend (tracked in git)
storage/            Runtime data (not tracked)
test/               Test suite
```

## API overview

| Route | Purpose |
| --- | --- |
| `GET /api/health` | Liveness, database state and Node version |
| `GET /api/config` | Public configuration for the browser |
| `POST /api/uploads` | Upload a drawing (returns the character id and owner token) |
| `POST /api/characters/:id/background-removal` | Queue the background removal job |
| `GET /api/jobs/:jobId` | Job status |
| `POST /api/characters/:id/cards` | Create a printable card with a unique marker |
| `POST /api/characters/:id/publish` | Publish the character so it appears on Home |
| `GET /api/characters/recent?limit=N` | Newest published characters |
| `POST /api/cards/lookup` | Batch lookup of published cards by marker id |
| `DELETE /api/characters/:id` | Delete a character (owner only) |
| `POST /api/characters/:id/report` | Report a published character |
| `GET /api/admin/reports` | Moderation list (requires `ADMIN_TOKEN`) |

Ownership is proven with the owner token that is returned once at upload time;
only its hash is stored. Accounts and full moderation workflows are not part of
the MVP yet.

## Testing

```bash
npm test
```

The suite covers the configuration, the database, the upload validation, the
background removal, the marker rendering (including reading a marker back with
the detector), the pose solver, the character state machine and every API route.

### Testing the player without a camera

With `SIMULATED_PLAYER_ENABLED=true` the page `/simulate` replaces the camera
with two generated cards that move slightly on a table. It runs the exact same
detection, tracking and animation code as `/play`, so the whole pipeline can be
checked on a development machine:

```bash
SIMULATED_PLAYER_ENABLED=true npm start
# open http://localhost:3000/simulate and press "เริ่มการจำลอง"
```

The simulated cards are created with the regular production pipeline, so their
markers and images are identical to a real card.

### Checklist for a real phone

1. Create a card on `/create` and download the print file.
2. Print it at 100 % scale (no "fit to page") on ordinary paper.
3. Open `https://ar.noobtohero.com/play` on the phone and allow the camera.
4. Put one card on the table and check that the character appears on it.
5. Put a second card next to it and check that both characters walk towards each
   other and greet.
6. Take the reference card out of the frame: the movement must stop and the
   page must ask for the card again.
7. Put it back: the characters continue.

## Working on the project

Follow the rules in [AGENTS.md](./AGENTS.md): run the tests, review the diff for
secrets, commit with Conventional Commits, push `dev/plan2` and then `main`
when the change is deployable, and verify the production URL afterwards.
