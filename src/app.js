import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import compression from 'compression';
import multer from 'multer';
import { ROOT_DIR } from './config.js';
import { openDatabase } from './db/index.js';
import { HttpError } from './lib/errors.js';
import { createUploadService } from './services/uploads.js';
import { createCutoutService } from './services/cutout.js';
import { createRedrawClient } from './services/redraw.js';
import { createJobService } from './services/jobs.js';
import { createCardService } from './services/cards.js';
import { createMarkerService } from './services/markers.js';
import { createApiRouter } from './routes/api.js';

function readVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export function createApp(config, { fetchImpl = fetch, logger = console } = {}) {
  fs.mkdirSync(config.storageDir, { recursive: true });
  fs.mkdirSync(config.uploadsDir, { recursive: true });
  fs.mkdirSync(config.cardsDir, { recursive: true });
  fs.mkdirSync(config.modelsDir, { recursive: true });

  const db = openDatabase(config.databasePath);
  const uploadService = createUploadService({ db, config });
  const cutoutService = createCutoutService(config);
  const redrawClient = createRedrawClient({ ...config.openrouter, fetchImpl });
  const jobService = createJobService({ db, config, uploadService, cutoutService, redrawClient, logger });
  const cardService = createCardService({ db, config, uploadService, jobService });
  const markerService = createMarkerService({ cardService });
  const services = { db, uploadService, cutoutService, redrawClient, jobService, cardService, markerService };

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          mediaSrc: ["'self'", 'blob:'],
          fontSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          workerSrc: ["'self'", 'blob:'],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'self'"],
          upgradeInsecureRequests: null,
        },
      },
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: 'same-origin' },
    }),
  );
  app.use(compression());
  app.use(express.json({ limit: '100kb' }));

  app.use('/api', createApiRouter({ config, services, version: readVersion() }));
  app.use('/api', (req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'API route not found' } });
  });

  // Built SPA (public/build). In development use the Vite dev server for the client.
  const indexFile = path.join(config.publicDir, 'index.html');
  app.use(
    express.static(config.publicDir, {
      index: false,
      setHeaders(res, filePath) {
        const normalized = filePath.split(path.sep).join('/');
        if (normalized.includes('/assets/')) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (normalized.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }),
  );
  app.get(/^(?!\/api(?:\/|$)).*/, (req, res) => {
    if (!fs.existsSync(indexFile)) {
      res
        .status(503)
        .type('text/plain')
        .send('Client build not found. Run "npm run build" (or use "npm run dev:client" during development).');
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexFile);
  });

  // Central error handler.
  // eslint-disable-next-line no-unused-vars
  app.use((error, req, res, next) => {
    if (res.headersSent) return;
    if (error instanceof HttpError) {
      res.status(error.status).json({
        error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) },
      });
      return;
    }
    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          error: { code: 'FILE_TOO_LARGE', message: `Image is too large (max ${Math.round(config.maxUploadBytes / (1024 * 1024))} MB)` },
        });
        return;
      }
      res.status(400).json({ error: { code: 'UPLOAD_ERROR', message: error.message } });
      return;
    }
    if (error?.type === 'entity.too.large') {
      res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' } });
      return;
    }
    if (error instanceof SyntaxError && error.status === 400) {
      res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON' } });
      return;
    }
    logger.error?.('[error]', error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' } });
  });

  if (config.jobs.autoStart) jobService.resumePending();

  function close() {
    jobService.stop();
    try {
      db.close();
    } catch {
      // already closed
    }
  }

  return { app, db, services, close };
}
