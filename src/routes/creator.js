import { randomUUID } from 'node:crypto';
import express from 'express';
import multer from 'multer';
import { UPLOAD_MAX_BYTES } from '../config.js';
import { getAsset, insertAsset } from '../domain/assets.js';
import {
  CHARACTER_STATUS,
  createCharacter,
  getCharacter,
  updateCharacter,
} from '../domain/characters.js';
import { JOB_TYPE, createJob, getJob } from '../domain/jobs.js';
import { HttpError } from '../middleware/error.js';
import {
  assetAbsolutePath,
  assetRelativePath,
  createAssetId,
  createOwnerToken,
  hashOwnerToken,
} from '../services/assets.js';
import { encodePng } from '../services/background-removal.js';
import { writeAssetFile } from '../services/storage.js';
import { normalizeUploadedImage } from '../services/upload.js';

export const UPLOAD_FIELD_NAME = 'drawing';

const IMAGE_PURPOSES = Object.freeze(['original', 'cutout', 'preview']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: UPLOAD_MAX_BYTES,
    files: 1,
    fields: 2,
    parts: 3,
  },
});

function newId() {
  return randomUUID().replace(/-/g, '');
}

function requireOwnerToken(req) {
  const token = req.get('x-owner-token');
  if (!token) {
    throw new HttpError(401, 'owner_token_required', 'An owner token is required.');
  }
  return token;
}

function assertOwner(character, token) {
  if (!character) {
    throw new HttpError(404, 'character_not_found', 'The character does not exist.');
  }
  if (character.owner_token_hash !== hashOwnerToken(token)) {
    throw new HttpError(403, 'not_owner', 'This owner token cannot access the character.');
  }
}

export function createCreatorRouter({ db, jobRunner, uploadRateLimiter }) {
  const router = express.Router();

  router.post('/api/uploads', uploadRateLimiter, upload.single(UPLOAD_FIELD_NAME), async (req, res, next) => {
    try {
      const file = req.file;
      if (!file) {
        throw new HttpError(400, 'file_required', 'Attach an image in the "drawing" field.');
      }

      const normalized = await normalizeUploadedImage(file.buffer, file.mimetype);
      // The stored original is re-encoded, so camera metadata never reaches
      // the server storage.
      const png = await encodePng(normalized.data, normalized.width, normalized.height);

      const assetId = createAssetId();
      const storageKey = assetRelativePath('original', assetId, 'png');
      writeAssetFile(storageKey, png);
      const now = new Date().toISOString();
      insertAsset(db, {
        id: assetId,
        purpose: 'original',
        mime: 'image/png',
        byteSize: png.length,
        width: normalized.width,
        height: normalized.height,
        storageKey,
        createdAt: now,
      });

      const ownerToken = createOwnerToken();
      const character = createCharacter(db, {
        id: newId(),
        ownerTokenHash: hashOwnerToken(ownerToken),
        originalAssetId: assetId,
        now,
      });

      res.status(201).json({
        characterId: character.id,
        ownerToken,
        status: character.status,
        hasAlpha: normalized.hasAlpha,
        width: normalized.width,
        height: normalized.height,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/api/characters/:id', (req, res, next) => {
    try {
      const token = requireOwnerToken(req);
      const character = getCharacter(db, req.params.id);
      assertOwner(character, token);

      res.json({
        id: character.id,
        status: character.status,
        displayName: character.display_name,
        hasCutout: Boolean(character.cutout_asset_id),
        images: {
          original: `/api/characters/${character.id}/image/original`,
          cutout: character.cutout_asset_id
            ? `/api/characters/${character.id}/image/cutout`
            : null,
          preview: character.preview_asset_id
            ? `/api/characters/${character.id}/image/preview`
            : null,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/api/characters/:id/background-removal', (req, res, next) => {
    try {
      const token = requireOwnerToken(req);
      const character = getCharacter(db, req.params.id);
      assertOwner(character, token);

      if (character.status === CHARACTER_STATUS.deleted) {
        throw new HttpError(409, 'character_deleted', 'This character was deleted.');
      }

      const now = new Date().toISOString();
      const job = createJob(db, {
        id: newId(),
        type: JOB_TYPE.backgroundRemoval,
        characterId: character.id,
        inputAssetId: character.original_asset_id,
        now,
      });
      updateCharacter(db, character.id, {
        status: CHARACTER_STATUS.processing,
        updated_at: now,
      });
      jobRunner.enqueue(job.id);

      res.status(202).json({ jobId: job.id, status: job.status });
    } catch (error) {
      next(error);
    }
  });

  router.get('/api/jobs/:jobId', (req, res, next) => {
    try {
      const token = requireOwnerToken(req);
      const job = getJob(db, req.params.jobId);
      if (!job) {
        throw new HttpError(404, 'job_not_found', 'The job does not exist.');
      }
      const character = getCharacter(db, job.character_id);
      assertOwner(character, token);

      res.json({
        id: job.id,
        type: job.type,
        status: job.status,
        attempts: job.attempts,
        errorCode: job.error_code,
        errorMessage: job.error_message,
        createdAt: job.created_at,
        updatedAt: job.updated_at,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/api/characters/:id/image/:purpose', (req, res, next) => {
    try {
      const token = requireOwnerToken(req);
      const character = getCharacter(db, req.params.id);
      assertOwner(character, token);

      const purpose = req.params.purpose;
      if (!IMAGE_PURPOSES.includes(purpose)) {
        throw new HttpError(404, 'unknown_image', 'Unknown image type.');
      }

      const assetId =
        purpose === 'original'
          ? character.original_asset_id
          : purpose === 'cutout'
            ? character.cutout_asset_id
            : character.preview_asset_id;
      if (!assetId) {
        throw new HttpError(404, 'image_not_ready', 'This image is not available yet.');
      }

      const asset = getAsset(db, assetId);
      if (!asset) {
        throw new HttpError(404, 'image_not_found', 'This image is not available.');
      }

      res.set('Cache-Control', 'private, max-age=0, no-store');
      res.type(asset.mime).sendFile(assetAbsolutePath(asset.storage_key));
    } catch (error) {
      next(error);
    }
  });

  return router;
}
