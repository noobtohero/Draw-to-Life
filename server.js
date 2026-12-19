import express from 'express';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { renderCardPng } from './src/card-service.js';
import {
  ASSETS_DIR,
  CHARACTERS_DIR,
  MARKER_CHARACTER,
  MARKER_ID,
  MARKER_SOURCE,
  MARKER_TARGET,
  PORT,
  PUBLIC_BASE_URL,
  PUBLIC_DIR,
  ROOT_DIR,
  TARGETS_DIR,
} from './src/config.js';

const NODE_MODULES = path.join(ROOT_DIR, 'node_modules');
const CARD_DOWNLOAD_NAME = `${MARKER_ID}-card.png`;
// Vendor libraries are versioned by package-lock.json, so long-lived caching is safe.
const VENDOR_CACHE = { maxAge: '30d', immutable: true };
// Cards embed the requesting origin's launch URL; keep only a few rendered
// variants (one per origin) in memory.
const CARD_CACHE_LIMIT = 8;
const cardCache = new Map();

// Loaded lazily: keeping top-level await out of this module lets Phusion
// Passenger (Plesk) load it with require() on Node versions that support
// synchronous ESM require.
let markerAssetPromise = null;
function loadMarkerAsset() {
  if (!markerAssetPromise) {
    markerAssetPromise = (async () => {
      const image = await readFile(MARKER_SOURCE).catch(() => null);
      const metadata = image ? await sharp(image).metadata().catch(() => null) : null;
      return { image, metadata };
    })();
  }
  return markerAssetPromise;
}

function resolvePublicBaseUrl(req) {
  if (PUBLIC_BASE_URL) return PUBLIC_BASE_URL;
  const host = req.get('host');
  return host ? `${req.protocol}://${host}` : `http://localhost:${PORT}`;
}

async function renderCardForOrigin(origin) {
  const qrText = `${origin}/ar/${MARKER_ID}`;
  const cached = cardCache.get(qrText);
  if (cached) return cached;
  const { image, metadata } = await loadMarkerAsset();
  if (!image || !metadata) {
    throw new Error('Marker image is missing from assets/target');
  }
  const card = await renderCardPng({
    targetImage: image,
    targetWidth: metadata.width,
    targetHeight: metadata.height,
    qrText,
  });
  if (cardCache.size >= CARD_CACHE_LIMIT) cardCache.clear();
  cardCache.set(qrText, card);
  return card;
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

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  // Plesk and tunnels terminate TLS in front of Node; trust one proxy hop so
  // req.protocol reflects X-Forwarded-Proto when building card launch URLs.
  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    const startedAt = Date.now();
    res.on('finish', () => logRequest(req, res, startedAt));
    next();
  });
  app.use(securityHeaders);

  app.get('/healthz', (req, res) => res.json({ ok: true }));

  // --- API ------------------------------------------------------------------
  app.get('/api/ar/:id', async (req, res) => {
    const { id } = req.params;
    if (id !== MARKER_ID) {
      return res.status(404).json({ error: 'Unknown experience' });
    }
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
  });

  // Rendered per request origin so a card downloaded from the deployed site or
  // a LAN/tunnel address always contains a QR for that same address.
  app.get('/api/cards/:id', async (req, res, next) => {
    const { id } = req.params;
    if (id !== MARKER_ID) {
      return res.status(404).json({ error: 'Unknown card' });
    }
    try {
      const card = await renderCardForOrigin(resolvePublicBaseUrl(req));
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Content-Disposition', `attachment; filename="${CARD_DOWNLOAD_NAME}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(card);
    } catch (error) {
      next(error);
    }
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  // --- Pages ----------------------------------------------------------------
  app.get('/ar/:id', (req, res) => {
    if (req.params.id !== MARKER_ID) {
      return res.status(404).type('text/plain').send('Unknown experience');
    }
    return res.sendFile(path.join(PUBLIC_DIR, 'ar.html'));
  });

  // --- Static assets --------------------------------------------------------
  app.use(express.static(PUBLIC_DIR, { index: 'index.html' }));
  app.use('/assets', express.static(ASSETS_DIR));
  // Only compiled targets and prepared characters are public; source drawings stay private.
  app.use('/media/targets', express.static(TARGETS_DIR));
  app.use('/media/characters', express.static(CHARACTERS_DIR));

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

  return app;
}

export function startServer(port = PORT) {
  const app = createApp();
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
