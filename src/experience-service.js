// Upload validation and experience creation. Only PNG/JPEG bytes that sharp
// can decode within the pixel limit are accepted; stored drawings are normalized
// PNGs and are never served publicly.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {
  EXPERIENCE_STATUS,
  MAX_INPUT_PIXELS,
  MAX_SOURCE_DIMENSION,
  MIN_IMAGE_DIMENSION,
  SOURCE_KINDS,
} from './config.js';
import {
  experiencePaths,
  generateExperienceId,
  saveExperience,
} from './experience-store.js';

const ALLOWED_FORMATS = new Set(['png', 'jpeg']);
const BG_WHITE = '#ffffff';

export class ExperienceValidationError extends Error {
  constructor(message, statusCode = 422) {
    super(message);
    this.name = 'ExperienceValidationError';
    this.statusCode = statusCode;
  }
}

export function parseSourceKind(value) {
  if (value === undefined || value === null || value === '') return SOURCE_KINDS.paper;
  if (value === SOURCE_KINDS.paper || value === SOURCE_KINDS.transparent) return value;
  throw new ExperienceValidationError('Unknown background removal option.');
}

async function inspectImage(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new ExperienceValidationError('No drawing file was uploaded.');
  }
  let metadata;
  try {
    metadata = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
  } catch {
    throw new ExperienceValidationError('The uploaded file is not a readable PNG or JPEG image.');
  }
  if (!ALLOWED_FORMATS.has(metadata.format)) {
    throw new ExperienceValidationError('Unsupported image type. Upload a PNG or JPEG drawing.');
  }
  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;
  if (width < MIN_IMAGE_DIMENSION || height < MIN_IMAGE_DIMENSION) {
    throw new ExperienceValidationError(
      `The image is too small (${width}x${height}). Use an image at least ${MIN_IMAGE_DIMENSION}px on each side.`,
    );
  }
  if (width * height > MAX_INPUT_PIXELS) {
    throw new ExperienceValidationError('The image has too many pixels. Downscale it and upload again.');
  }
  if (metadata.pages && metadata.pages > 1) {
    throw new ExperienceValidationError('Animated images are not supported. Upload a single PNG or JPEG.');
  }
  return metadata;
}

/**
 * Validates upload bytes and returns the normalized private source PNG.
 * @param {Buffer} buffer
 * @param {'paper'|'transparent'} sourceKind
 */
export async function normalizeDrawingUpload(buffer, sourceKind) {
  await inspectImage(buffer);

  if (sourceKind === SOURCE_KINDS.transparent) {
    const normalized = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize({
        width: MAX_SOURCE_DIMENSION,
        height: MAX_SOURCE_DIMENSION,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .ensureAlpha()
      .png()
      .toBuffer();
    const stats = await sharp(normalized).stats();
    if (stats.isOpaque) {
      throw new ExperienceValidationError(
        'This image has no transparent background. Choose "Remove paper background" or upload a PNG with transparency.',
      );
    }
    return normalized;
  }

  return sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS })
    .rotate()
    .resize({
      width: MAX_SOURCE_DIMENSION,
      height: MAX_SOURCE_DIMENSION,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .flatten({ background: BG_WHITE })
    .png()
    .toBuffer();
}

export async function createExperienceFromUpload({ buffer, sourceKind = SOURCE_KINDS.paper }) {
  const kind = parseSourceKind(sourceKind);
  const normalized = await normalizeDrawingUpload(buffer, kind);
  const id = generateExperienceId();
  const { drawing } = experiencePaths(id);
  await mkdir(path.dirname(drawing), { recursive: true });
  await writeFile(drawing, normalized);

  const now = new Date().toISOString();
  const record = {
    id,
    status: EXPERIENCE_STATUS.uploaded,
    sourceKind: kind,
    createdAt: now,
    updatedAt: now,
    targetAspect: null,
    error: null,
  };
  await saveExperience(record);
  return record;
}

export function toPublicExperience(record) {
  const payload = {
    id: record.id,
    status: record.status,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
  if (record.status === EXPERIENCE_STATUS.ready) {
    payload.arUrl = `/ar/${record.id}`;
    payload.cardUrl = `/api/experiences/${record.id}/card`;
    payload.targetAspect = record.targetAspect;
  }
  if (record.status === EXPERIENCE_STATUS.failed && record.error) {
    payload.error = record.error;
  }
  return payload;
}
