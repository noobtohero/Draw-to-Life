import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { badRequest } from '../lib/errors.js';

const ID_PATTERN = /^[a-f0-9]{24}$/;

export function isUploadId(value) {
  return typeof value === 'string' && ID_PATTERN.test(value);
}

/**
 * Decodes an uploaded image, applies EXIF orientation, strips all metadata, caps dimensions and re-encodes it.
 * The original bytes are never persisted.
 */
export async function sanitizeImage(inputBuffer, { maxEdge, maxPixels }) {
  let metadata;
  try {
    metadata = await sharp(inputBuffer, { failOn: 'error', limitInputPixels: maxPixels }).metadata();
  } catch {
    throw badRequest('INVALID_IMAGE', 'The uploaded file is not a supported image');
  }
  if (!metadata.width || !metadata.height) {
    throw badRequest('INVALID_IMAGE', 'The uploaded image has no readable dimensions');
  }

  const keepAlpha = Boolean(metadata.hasAlpha);
  let pipeline = sharp(inputBuffer, { failOn: 'error', limitInputPixels: maxPixels })
    .rotate()
    .resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true });

  pipeline = keepAlpha ? pipeline.png({ compressionLevel: 9 }) : pipeline.jpeg({ quality: 90 });

  let output;
  try {
    output = await pipeline.toBuffer({ resolveWithObject: true });
  } catch {
    throw badRequest('INVALID_IMAGE', 'The uploaded image could not be processed');
  }

  return {
    buffer: output.data,
    mime: keepAlpha ? 'image/png' : 'image/jpeg',
    ext: keepAlpha ? 'png' : 'jpg',
    width: output.info.width,
    height: output.info.height,
  };
}

export function createUploadService({ db, config }) {
  const insertUpload = db.prepare(
    'INSERT INTO uploads (id, original_path, mime, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const selectUpload = db.prepare('SELECT * FROM uploads WHERE id = ?');

  function toUpload(row) {
    if (!row) return null;
    return {
      id: row.id,
      originalPath: row.original_path,
      mime: row.mime,
      width: row.width,
      height: row.height,
      createdAt: row.created_at,
    };
  }

  async function createUpload(inputBuffer) {
    const sanitized = await sanitizeImage(inputBuffer, {
      maxEdge: config.maxUploadEdge,
      maxPixels: config.maxImagePixels,
    });
    const id = crypto.randomBytes(12).toString('hex');
    const relativePath = path.posix.join('uploads', id, `original.${sanitized.ext}`);
    const absolutePath = path.join(config.storageDir, relativePath);
    await fs.mkdir(path.dirname(absolutePath), { recursive: true });
    await fs.writeFile(absolutePath, sanitized.buffer);

    const createdAt = new Date().toISOString();
    insertUpload.run(id, relativePath, sanitized.mime, sanitized.width, sanitized.height, createdAt);
    return toUpload({ id, original_path: relativePath, mime: sanitized.mime, width: sanitized.width, height: sanitized.height, created_at: createdAt });
  }

  function getUpload(id) {
    if (!isUploadId(id)) return null;
    return toUpload(selectUpload.get(id));
  }

  function serializeUpload(upload) {
    return {
      id: upload.id,
      width: upload.width,
      height: upload.height,
      previewUrl: `/api/uploads/${upload.id}/original`,
      createdAt: upload.createdAt,
    };
  }

  return { createUpload, getUpload, serializeUpload };
}
