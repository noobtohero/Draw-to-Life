import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { CARD_STAT_RANGES, MARKER_SPEC, THEME_IDS } from '../config.js';
import { HttpError, badRequest, notFound } from '../lib/errors.js';
import { assertMarkerId } from '../services/marker.js';
import { isUploadId } from '../services/uploads.js';
import { isJobId } from '../services/jobs.js';

const createCardSchema = z.object({
  uploadId: z.string().trim().min(1),
  jobId: z.string().trim().min(1),
  name: z.string().trim().min(1).max(40),
  flavor: z.string().trim().max(200).optional().default(''),
  theme: z.enum([...THEME_IDS]),
});

function parseLimit(raw, { defaultValue, max }) {
  if (raw === undefined || raw === '') return defaultValue;
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!/^\d+$/.test(String(value))) throw badRequest('INVALID_LIMIT', 'limit must be a positive integer');
  const parsed = Number.parseInt(String(value), 10);
  if (parsed < 1) throw badRequest('INVALID_LIMIT', 'limit must be a positive integer');
  return Math.min(parsed, max);
}

function parseMarkerId(raw) {
  if (!/^\d+$/.test(String(raw))) throw badRequest('INVALID_MARKER_ID', 'Marker id must be an integer');
  const id = Number.parseInt(String(raw), 10);
  assertMarkerId(id);
  return id;
}

function sendImageFile(res, asset, cacheControl, next) {
  res.type(asset.mime);
  res.setHeader('Cache-Control', cacheControl);
  res.sendFile(asset.absolutePath, (error) => {
    if (error && !res.headersSent) next(notFound('Image not found'));
  });
}

export function createApiRouter({ config, services, version }) {
  const router = express.Router();
  const { uploadService, jobService, cardService, markerService, redrawClient } = services;

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.maxUploadBytes, files: 1, fields: 6, fieldSize: 4096 },
    fileFilter: (req, file, cb) => {
      if (!/^image\//i.test(file.mimetype)) {
        cb(new HttpError(400, 'UNSUPPORTED_FILE_TYPE', 'Only image uploads are accepted'));
        return;
      }
      cb(null, true);
    },
  });

  const writeLimiter = rateLimit({
    windowMs: config.rateLimit.windowMs,
    limit: config.rateLimit.limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: () => !config.rateLimit.enabled,
    handler: (req, res) => {
      res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests. Please wait a moment and try again.' } });
    },
  });

  router.get('/health', (req, res) => {
    const redraw = redrawClient.describe();
    res.json({
      ok: true,
      name: 'draw-to-life',
      version,
      time: new Date().toISOString(),
      capabilities: {
        redraw: redraw.configured,
        redrawModel: redraw.configured ? redraw.model : null,
        cutout: true,
      },
      limits: {
        recentDefault: config.recentDefaultLimit,
        recentMax: config.recentMaxLimit,
        maxUploadBytes: config.maxUploadBytes,
        markerCount: MARKER_SPEC.count,
        themes: THEME_IDS,
        stats: CARD_STAT_RANGES,
      },
    });
  });

  // ---- Uploads (sanitized originals stay private behind unguessable ids) ----
  router.post('/uploads', writeLimiter, (req, res, next) => {
    upload.single('image')(req, res, (error) => {
      if (error) return next(error);
      (async () => {
        if (!req.file?.buffer?.length) {
          throw badRequest('FILE_REQUIRED', 'Attach an image file in the "image" field');
        }
        const uploadRow = await uploadService.createUpload(req.file.buffer);
        res.status(201).json(uploadService.serializeUpload(uploadRow));
      })().catch(next);
    });
  });

  router.get('/uploads/:id/original', (req, res, next) => {
    if (!isUploadId(req.params.id)) return next(notFound('Upload not found'));
    const uploadRow = uploadService.getUpload(req.params.id);
    if (!uploadRow) return next(notFound('Upload not found'));
    res.type(uploadRow.mime);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(path.join(config.storageDir, uploadRow.originalPath), (error) => {
      if (error && !res.headersSent) next(notFound('Upload not found'));
    });
  });

  router.post('/uploads/:id/cutout', writeLimiter, (req, res, next) => {
    try {
      const { job } = jobService.requestJob(req.params.id, 'cutout');
      res.status(job.status === 'queued' || job.status === 'running' ? 202 : 200).json(job);
    } catch (error) {
      next(error);
    }
  });

  router.post('/uploads/:id/redraw', writeLimiter, (req, res, next) => {
    try {
      const uploadRow = uploadService.getUpload(req.params.id);
      if (!uploadRow) throw notFound('Upload not found');
      if (!redrawClient.isConfigured()) {
        throw new HttpError(503, 'REDRAW_NOT_CONFIGURED', 'AI redraw is not configured on this server');
      }
      const { job } = jobService.requestJob(req.params.id, 'redraw');
      res.status(job.status === 'queued' || job.status === 'running' ? 202 : 200).json(job);
    } catch (error) {
      next(error);
    }
  });

  // ---- Jobs ----
  router.get('/jobs/:id', (req, res, next) => {
    if (!isJobId(req.params.id)) return next(notFound('Job not found'));
    const job = jobService.getJob(req.params.id);
    if (!job) return next(notFound('Job not found'));
    res.json(job);
  });

  router.get('/jobs/:id/result', (req, res, next) => {
    if (!isJobId(req.params.id)) return next(notFound('Job not found'));
    const job = jobService.getJob(req.params.id);
    if (!job) return next(notFound('Job not found'));
    if (job.status !== 'done') return next(new HttpError(409, 'JOB_NOT_READY', 'Job result is not ready yet'));
    const absolutePath = jobService.getResultPath(req.params.id);
    if (!absolutePath) return next(notFound('Job result not found'));
    res.type('image/png');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.sendFile(absolutePath, (error) => {
      if (error && !res.headersSent) next(notFound('Job result not found'));
    });
  });

  // ---- Cards ----
  router.post('/cards', writeLimiter, async (req, res, next) => {
    try {
      const parsed = createCardSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        const issues = parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));
        throw new HttpError(400, 'VALIDATION_ERROR', issues[0]?.message ?? 'Invalid request body', { issues });
      }
      const card = await cardService.createCard(parsed.data);
      res.status(201).json(card);
    } catch (error) {
      next(error);
    }
  });

  router.get('/cards', (req, res, next) => {
    try {
      const limit = parseLimit(req.query.limit, { defaultValue: config.recentDefaultLimit, max: config.cardsPageMaxLimit });
      const rawOffset = req.query.offset;
      let offset = 0;
      if (rawOffset !== undefined && rawOffset !== '') {
        if (!/^\d+$/.test(String(rawOffset))) throw badRequest('INVALID_OFFSET', 'offset must be a non-negative integer');
        offset = Number.parseInt(String(rawOffset), 10);
      }
      res.json(cardService.listCards({ limit, offset }));
    } catch (error) {
      next(error);
    }
  });

  router.get('/cards/:id', (req, res, next) => {
    const card = cardService.getCard(req.params.id);
    if (!card) return next(notFound('Card not found'));
    res.json(card);
  });

  for (const kind of ['image', 'art', 'thumb', 'character', 'print']) {
    router.get(`/cards/:id/${kind}`, (req, res, next) => {
      const asset = cardService.getAsset(req.params.id, kind);
      if (!asset) return next(notFound('Card not found'));
      sendImageFile(res, asset, 'public, max-age=31536000, immutable', next);
    });
  }

  // ---- Home galaxy feed ----
  router.get('/characters/recent', (req, res, next) => {
    try {
      const limit = parseLimit(req.query.limit, {
        defaultValue: config.recentDefaultLimit,
        max: config.recentMaxLimit,
      });
      res.json({
        items: cardService.listRecent(limit),
        limit,
        defaultLimit: config.recentDefaultLimit,
        maxLimit: config.recentMaxLimit,
      });
    } catch (error) {
      next(error);
    }
  });

  // ---- Markers ----
  router.get('/markers/:markerId', (req, res, next) => {
    try {
      const markerId = parseMarkerId(req.params.markerId);
      res.json(markerService.getMarkerInfo(markerId));
    } catch (error) {
      next(error);
    }
  });

  router.get('/markers/:markerId/image', async (req, res, next) => {
    try {
      const markerId = parseMarkerId(req.params.markerId);
      const png = await markerService.getMarkerPng(markerId);
      res.type('image/png');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.send(png);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
