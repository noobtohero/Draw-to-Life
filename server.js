import express from 'express';
import compression from 'compression';
import multer from 'multer';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { renderCardPng } from './src/card-service.js';
import { DEFAULT_THEME, extractThemeFromCharacter } from './src/theme-service.js';
import {
  AI_ANIMATION_ENABLED,
  ANIMATIONS_DIR,
  ANIMATION_STATUS,
  ASSETS_DIR,
  BACKGROUND_REMOVAL_MODE,
  BACKGROUND_REMOVAL_MODES,
  CARD_CACHE_LIMIT,
  CHARACTERS_DIR,
  EXPERIENCE_STATUS,
  MARKER_CHARACTER,
  MARKER_ID,
  MARKER_SOURCE,
  MARKER_TARGET,
  MAX_QUEUED_ANIMATIONS,
  MAX_QUEUED_BUILDS,
  MAX_UPLOAD_BYTES,
  PORT,
  PUBLIC_BASE_URL,
  PUBLIC_DIR,
  ROOT_DIR,
  SCAN_PAGE_PATH,
  TARGETS_DIR,
  UPLOAD_RATE_LIMIT,
} from './src/config.js';
import {
  ExperienceValidationError,
  createExperienceFromUpload,
  parseSourceKind,
  toPublicExperience,
} from './src/experience-service.js';
import {
  experiencePaths,
  getExperience,
  isValidExperienceId,
  updateExperience,
} from './src/experience-store.js';
import {
  BuildQueueFullError,
  enqueueExperienceBuild,
  queueLength,
  recoverPendingExperiences,
} from './src/experience-queue.js';
import {
  AnimationQueueFullError,
  animationQueueLength,
  enqueueExperienceAnimation,
  failInterruptedAnimations,
} from './src/animation-queue.js';
import { toPublicAnimation } from './src/animation-service.js';
import { getArCatalog, getArCatalogTarget } from './src/catalog-service.js';

const NODE_MODULES = path.join(ROOT_DIR, 'node_modules');
const CARD_DOWNLOAD_NAME = `${MARKER_ID}-card.png`;
// Vendor libraries are versioned by package-lock.json, so long-lived caching is safe.
const VENDOR_CACHE = { maxAge: '30d', immutable: true };
const MAX_UPLOAD_FIELDS = 4;
const MAX_UPLOAD_PARTS = 8;
const MAX_UPLOAD_MB = Math.round(MAX_UPLOAD_BYTES / (1024 * 1024));
const RATE_LIMIT_PRUNE_THRESHOLD = 1000;
const RATE_LIMIT_MAX_ENTRIES = 10000;
const cardCache = new Map();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
    fields: MAX_UPLOAD_FIELDS,
    parts: MAX_UPLOAD_PARTS,
  },
});

// Loaded lazily: keeping top-level await out of this module lets Phusion
// Passenger (Plesk) load it with require() on Node versions that support
// synchronous ESM require.
let markerAssetPromise = null;
function loadMarkerAsset() {
  if (!markerAssetPromise) {
    markerAssetPromise = (async () => {
      const image = await readFile(MARKER_SOURCE).catch(() => null);
      const metadata = image ? await sharp(image).metadata().catch(() => null) : null;
      const character = await readFile(MARKER_CHARACTER).catch(() => null);
      const theme = character
        ? await extractThemeFromCharacter(character).catch(() => DEFAULT_THEME)
        : DEFAULT_THEME;
      return { image, metadata, theme };
    })();
  }
  return markerAssetPromise;
}

function resolvePublicBaseUrl(req) {
  if (PUBLIC_BASE_URL) return PUBLIC_BASE_URL;
  const forwardedHost = req.get('x-forwarded-host');
  const host = forwardedHost ? forwardedHost.split(',')[0].trim() : req.get('host');
  return host ? `${req.protocol}://${host}` : `http://localhost:${PORT}`;
}

function cacheCard(key, card) {
  if (cardCache.size >= CARD_CACHE_LIMIT) cardCache.clear();
  cardCache.set(key, card);
  return card;
}

async function renderCardForOrigin(origin) {
  const key = `${MARKER_ID}|${origin}`;
  const cached = cardCache.get(key);
  if (cached) return cached;
  const { image, metadata, theme } = await loadMarkerAsset();
  if (!image || !metadata) {
    throw new Error('Target artwork is missing from assets/target');
  }
  const card = await renderCardPng({
    targetImage: image,
    targetWidth: metadata.width,
    targetHeight: metadata.height,
    qrText: `${origin}${SCAN_PAGE_PATH}`,
    theme,
  });
  return cacheCard(key, card);
}

async function renderExperienceCard(id, origin, theme) {
  const key = `${id}|${origin}`;
  const cached = cardCache.get(key);
  if (cached) return cached;
  const { marker } = experiencePaths(id);
  const image = await readFile(marker);
  const metadata = await sharp(image).metadata();
  if (!metadata.width || !metadata.height) {
    throw new Error('Experience artwork image is unreadable');
  }
  const card = await renderCardPng({
    targetImage: image,
    targetWidth: metadata.width,
    targetHeight: metadata.height,
    qrText: `${origin}${SCAN_PAGE_PATH}`,
    theme: theme ?? DEFAULT_THEME,
  });
  return cacheCard(key, card);
}

function sendCard(res, card, filename) {
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(card);
}

function logRequest(req, res, startedAt) {
  const ms = Date.now() - startedAt;
  console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${ms}ms`);
}

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(self)');
  next();
}

function createRateLimiter({ windowMs, max }) {
  const hits = new Map();
  return function rateLimit(req, res, next) {
    const now = Date.now();
    if (hits.size > RATE_LIMIT_PRUNE_THRESHOLD) {
      for (const [key, entry] of hits) {
        if (entry.resetAt <= now) hits.delete(key);
      }
      // Bound memory even if many distinct addresses are active in one window.
      if (hits.size >= RATE_LIMIT_MAX_ENTRIES) hits.clear();
    }
    const key = req.ip ?? 'unknown';
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (entry.count >= max) {
      const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({ error: 'Too many uploads. Please wait a few minutes and try again.' });
    }
    entry.count += 1;
    return next();
  };
}

function handleUploadError(error, res) {
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        error: `The file is too large. Maximum upload size is ${MAX_UPLOAD_MB} MB.`,
      });
    }
    return res.status(400).json({ error: 'Upload one drawing image in the "drawing" field.' });
  }
  console.error('Upload failed', error);
  return res.status(400).json({ error: 'Upload failed. Please try again.' });
}

export function createApp(options = {}) {
  const enqueueBuild = options.enqueueBuild ?? enqueueExperienceBuild;
  const enqueueAnimation = options.enqueueAnimation ?? enqueueExperienceAnimation;
  const aiAnimationEnabled = options.aiAnimationEnabled ?? AI_ANIMATION_ENABLED;
  const uploadRateLimit = createRateLimiter(UPLOAD_RATE_LIMIT);

  const app = express();
  app.disable('x-powered-by');
  // Plesk and tunnels terminate TLS in front of Node; trust one proxy hop so
  // req.protocol reflects X-Forwarded-Proto when building card launch URLs.
  app.set('trust proxy', 1);
  // Compress text payloads (HTML/CSS/JS/JSON) for faster mobile loading.
  app.use(compression());
  app.use((req, res, next) => {
    const startedAt = Date.now();
    res.on('finish', () => logRequest(req, res, startedAt));
    next();
  });
  app.use(securityHeaders);

  app.get('/healthz', (req, res) => res.json({ ok: true }));

  // Runtime feature flags for the upload page (no user data or secrets).
  app.get('/api/config', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      backgroundRemoval: BACKGROUND_REMOVAL_MODE,
      clientBackgroundRemoval: BACKGROUND_REMOVAL_MODE !== BACKGROUND_REMOVAL_MODES.heuristic,
      aiAnimationEnabled,
    });
  });

  // --- Upload & per-experience API -------------------------------------------
  app.post('/api/experiences', uploadRateLimit, (req, res, next) => {
    upload.single('drawing')(req, res, async (uploadError) => {
      if (uploadError) return handleUploadError(uploadError, res);
      try {
        if (queueLength() >= MAX_QUEUED_BUILDS) {
          return res.status(503).json({
            error: 'The preparation queue is full. Please try again in a few minutes.',
          });
        }
        const sourceKind = parseSourceKind(req.body?.sourceKind);
        const record = await createExperienceFromUpload({
          buffer: req.file?.buffer,
          sourceKind,
        });
        try {
          enqueueBuild(record.id);
        } catch (queueError) {
          const queueFull = queueError instanceof BuildQueueFullError;
          const message = queueFull
            ? queueError.message
            : 'Could not start preparing this drawing.';
          await updateExperience(record.id, { status: EXPERIENCE_STATUS.failed, error: message })
            .catch(() => {});
          return res.status(queueFull ? 503 : 500).json({ error: message });
        }
        return res.status(202).json({
          ...toPublicExperience(record),
          statusUrl: `/api/experiences/${record.id}`,
        });
      } catch (error) {
        if (error instanceof ExperienceValidationError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        return next(error);
      }
    });
  });

  app.get('/api/experiences/:id', async (req, res) => {
    const { id } = req.params;
    if (!isValidExperienceId(id)) {
      return res.status(404).json({ error: 'Unknown experience' });
    }
    const record = await getExperience(id);
    if (!record) return res.status(404).json({ error: 'Unknown experience' });
    return res.json(toPublicExperience(record));
  });

  app.get('/api/experiences/:id/animation', async (req, res) => {
    const { id } = req.params;
    if (!isValidExperienceId(id)) {
      return res.status(404).json({ error: 'Unknown experience' });
    }
    const record = await getExperience(id);
    if (!record) return res.status(404).json({ error: 'Unknown experience' });
    return res.json(toPublicAnimation(record));
  });

  app.post('/api/experiences/:id/animate', async (req, res) => {
    const { id } = req.params;
    if (!isValidExperienceId(id)) {
      return res.status(404).json({ error: 'Unknown experience' });
    }
    const record = await getExperience(id);
    if (!record) return res.status(404).json({ error: 'Unknown experience' });
    if (record.status !== EXPERIENCE_STATUS.ready) {
      return res.status(409).json({ error: 'This experience is not ready yet.' });
    }
    if (!aiAnimationEnabled) {
      return res.status(503).json({ error: 'AI animation is not configured on this server.' });
    }
    const currentStatus = record.animationStatus ?? ANIMATION_STATUS.idle;
    if (currentStatus === ANIMATION_STATUS.queued || currentStatus === ANIMATION_STATUS.generating) {
      return res.status(202).json(toPublicAnimation(record));
    }
    if (currentStatus === ANIMATION_STATUS.ready) {
      return res.status(409).json({ error: 'AI animation is already ready.' });
    }
    if (animationQueueLength() >= MAX_QUEUED_ANIMATIONS) {
      return res.status(503).json({ error: 'The AI animation queue is full. Please try again in a few minutes.' });
    }
    try {
      await updateExperience(id, {
        animationStatus: ANIMATION_STATUS.queued,
        animationError: null,
      });
      enqueueAnimation(id);
    } catch (error) {
      const full = error instanceof AnimationQueueFullError;
      const message = full
        ? error.message
        : 'Could not start AI animation. Please try again.';
      await updateExperience(id, {
        animationStatus: ANIMATION_STATUS.failed,
        animationError: message,
      }).catch(() => {});
      return res.status(full ? 503 : 500).json({ error: message });
    }
    const updated = await getExperience(id);
    return res.status(202).json(toPublicAnimation(updated ?? { id, animationStatus: ANIMATION_STATUS.queued }));
  });

  app.get('/api/experiences/:id/card', async (req, res) => {
    const { id } = req.params;
    if (!isValidExperienceId(id)) {
      return res.status(404).json({ error: 'Unknown experience' });
    }
    const record = await getExperience(id);
    if (!record) return res.status(404).json({ error: 'Unknown experience' });
    if (record.status === EXPERIENCE_STATUS.failed) {
      return res.status(409).json({
        error: record.error ?? 'This experience could not be prepared.',
      });
    }
    if (record.status !== EXPERIENCE_STATUS.ready) {
      return res.status(409).json({ error: 'This card is not ready yet.' });
    }
    const { marker } = experiencePaths(id);
    if (!existsSync(marker)) {
      return res.status(503).json({
        error: 'Card image is missing. Please upload the drawing again.',
      });
    }
    const card = await renderExperienceCard(id, resolvePublicBaseUrl(req), record.theme);
    return sendCard(res, card, `draw-to-life-${id}.png`);
  });

  // --- AR configuration -------------------------------------------------------
  // Shared scanner catalog must be matched before the per-experience id route.
  app.get('/api/ar/catalog', async (req, res) => {
    try {
      const catalog = await getArCatalog();
      return res.json(catalog);
    } catch (error) {
      console.error('Could not build AR catalog', error);
      return res.status(503).json({ error: 'No AR cards are ready to scan yet.' });
    }
  });

  app.get('/api/ar/catalog.mind', async (req, res) => {
    try {
      const buffer = await getArCatalogTarget(req.query.v);
      if (!buffer) return res.status(404).json({ error: 'Scanner catalog version expired. Reload the scanner page.' });
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      return res.send(buffer);
    } catch (error) {
      console.error('Could not serve AR catalog target', error);
      return res.status(503).json({ error: 'No AR cards are ready to scan yet.' });
    }
  });

  app.get('/api/ar/:id', async (req, res) => {
    const { id } = req.params;
    if (id === MARKER_ID) {
      if (!existsSync(MARKER_TARGET) || !existsSync(MARKER_CHARACTER)) {
        return res.status(503).json({
          error: 'Experience is not ready yet. Run the target compile and character preparation scripts.',
        });
      }
      const { metadata } = await loadMarkerAsset();
      if (!metadata) {
        return res.status(500).json({ error: 'Marker image is missing from assets/target' });
      }
      return res.json({
        id,
        targetSrc: '/media/targets/marker.mind',
        characterSrc: '/media/characters/dino.png',
        cardUrl: `/api/cards/${id}`,
        targetAspect: metadata.width / metadata.height,
      });
    }

    if (!isValidExperienceId(id)) {
      return res.status(404).json({ error: 'Unknown experience' });
    }
    const record = await getExperience(id);
    if (!record) return res.status(404).json({ error: 'Unknown experience' });
    if (record.status === EXPERIENCE_STATUS.failed) {
      return res.status(409).json({
        error: record.error ?? 'This experience could not be prepared.',
      });
    }
    if (record.status !== EXPERIENCE_STATUS.ready) {
      return res.status(409).json({
        error: 'This experience is still being prepared. Try again in a moment.',
      });
    }
    const paths = experiencePaths(id);
    if (!existsSync(paths.target) || !existsSync(paths.character)) {
      return res.status(503).json({
        error: 'Experience assets are missing. Please upload the drawing again.',
      });
    }
    const arConfig = {
      id,
      targetSrc: `/media/targets/${id}.mind`,
      characterSrc: `/media/characters/${id}.png`,
      cardUrl: `/api/experiences/${id}/card`,
      targetAspect: record.targetAspect,
    };
    if (record.animationStatus === ANIMATION_STATUS.ready && record.animation) {
      const animation = toPublicAnimation(record);
      arConfig.animation = {
        version: animation.version,
        fps: animation.fps,
        frameDurationMs: animation.frameDurationMs,
        frameCount: animation.frameCount,
        width: animation.width,
        height: animation.height,
        frames: animation.frames,
      };
    }
    return res.json(arConfig);
  });

  // Phase 1 static marker card endpoint (kept for the built-in sample).
  app.get('/api/cards/:id', async (req, res, next) => {
    const { id } = req.params;
    if (id !== MARKER_ID) {
      return res.status(404).json({ error: 'Unknown card' });
    }
    try {
      const card = await renderCardForOrigin(resolvePublicBaseUrl(req));
      return sendCard(res, card, CARD_DOWNLOAD_NAME);
    } catch (error) {
      return next(error);
    }
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  // --- Pages ------------------------------------------------------------------
  // Shared card scanner page: QR codes on all cards point here, then MindAR
  // recognizes which card is in view from the combined catalog target.
  app.get([SCAN_PAGE_PATH, '/ar'], (req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'scan.html'));
  });

  app.get('/ar/:id', async (req, res) => {
    const { id } = req.params;
    const exists = id === MARKER_ID
      || (isValidExperienceId(id) && Boolean(await getExperience(id)));
    if (!exists) {
      return res.status(404).type('text/plain').send('Unknown experience');
    }
    return res.sendFile(path.join(PUBLIC_DIR, 'ar.html'));
  });

  app.get('/upload', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'upload.html')));

  // --- Static assets ----------------------------------------------------------
  app.use(express.static(PUBLIC_DIR, { index: 'index.html' }));
  app.use('/assets', express.static(ASSETS_DIR));
  // Only compiled targets and prepared characters are public; source drawings stay private.
  app.use('/media/targets', express.static(TARGETS_DIR));
  app.use('/media/characters', express.static(CHARACTERS_DIR));
  // Generated AI animation frames (versioned by manifest query string).
  app.use('/media/animations', express.static(ANIMATIONS_DIR, VENDOR_CACHE));

  // Vendor modules for the browser (import map in ar.html).
  app.use('/vendor/three', express.static(path.join(NODE_MODULES, 'three', 'build'), VENDOR_CACHE));
  app.use('/vendor/three-addons', express.static(path.join(NODE_MODULES, 'three', 'examples', 'jsm'), VENDOR_CACHE));
  app.use('/vendor/mind-ar', express.static(path.join(NODE_MODULES, 'mind-ar', 'dist'), VENDOR_CACHE));

  app.use((req, res) => {
    res.status(404).type('text/plain').send('Not found');
  });

  // eslint-disable-next-line no-unused-vars
  app.use((error, req, res, next) => {
    console.error(`Request failed: ${req.method} ${req.originalUrl}`, error);
    if (res.headersSent) return;
    if (req.path.startsWith('/api/')) {
      res.status(500).json({ error: 'Unexpected server error' });
    } else {
      res.status(500).type('text/plain').send('Unexpected server error');
    }
  });

  if (options.recoverPending) {
    recoverPendingExperiences().catch((error) => {
      console.error('Failed to recover pending experiences', error);
    });
    failInterruptedAnimations().catch((error) => {
      console.error('Failed to mark interrupted animations', error);
    });
  }

  return app;
}

export function startServer(port = PORT) {
  const app = createApp({ recoverPending: true });
  const server = app.listen(port, () => {
    console.log(`Draw to Life listening on port ${server.address().port}`);
    console.log(`AR page: /ar/${MARKER_ID}`);
  });
  return server;
}

// Start whenever this module is the process entry point OR is imported by a
// host wrapper such as Passenger's server.cjs. Tests (NODE_TEST_CONTEXT) and
// helper scripts that only need createApp (DTL_IMPORT_ONLY=1) opt out.
const isTestContext = Boolean(process.env.NODE_TEST_CONTEXT);
const isImportHelper = process.env.DTL_IMPORT_ONLY === '1';
if (!isTestContext && !isImportHelper) {
  startServer();
}
