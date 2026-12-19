// Upload validation and experience creation. Only PNG/JPEG bytes that sharp
// can decode within the pixel limit are accepted; stored drawings are normalized
// PNGs and are never served publicly.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {
  ANIMATION_STATUS,
  AUTO_TRANSPARENT_ALPHA_MAX,
  AUTO_TRANSPARENT_MIN_FRACTION,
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
const RGBA_CHANNELS = 4;

export class ExperienceValidationError extends Error {
  constructor(message, statusCode = 422) {
    super(message);
    this.name = 'ExperienceValidationError';
    this.statusCode = statusCode;
  }
}

export function parseSourceKind(value) {
  if (value === undefined || value === null || value === '') return SOURCE_KINDS.auto;
  if (Object.values(SOURCE_KINDS).includes(value)) return value;
  throw new ExperienceValidationError(
    'Unknown background option. Use auto, paper or transparent.',
  );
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

function normalizedSizeOptions() {
  return {
    width: MAX_SOURCE_DIMENSION,
    height: MAX_SOURCE_DIMENSION,
    fit: 'inside',
    withoutEnlargement: true,
  };
}

async function renderNormalizedRgba(buffer) {
  return sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS })
    .rotate()
    .resize(normalizedSizeOptions())
    .ensureAlpha()
    .png()
    .toBuffer();
}

// Detects real transparency without trusting the file extension or MIME type.
async function hasUsefulTransparency(pngBuffer) {
  const metadata = await sharp(pngBuffer).metadata();
  if (!metadata.hasAlpha) return false;
  const stats = await sharp(pngBuffer).stats();
  if (stats.isOpaque) return false;
  const { data, info } = await sharp(pngBuffer).raw().toBuffer({ resolveWithObject: true });
  let transparentPixels = 0;
  const pixelCount = info.width * info.height;
  for (let i = 0; i < pixelCount; i += 1) {
    if (data[i * RGBA_CHANNELS + 3] < AUTO_TRANSPARENT_ALPHA_MAX) transparentPixels += 1;
  }
  return transparentPixels / pixelCount >= AUTO_TRANSPARENT_MIN_FRACTION;
}

/**
 * Validates uploaded drawing bytes and normalizes them into a stored PNG.
 * In "auto" mode transparency is detected from pixels: prepared transparent
 * PNGs keep their alpha channel, opaque images are treated as paper drawings.
 * @param {Buffer} buffer
 * @param {'auto'|'paper'|'transparent'} sourceKind
 * @returns {Promise<{buffer: Buffer, sourceKind: 'paper'|'transparent'}>}
 */
export async function normalizeDrawingUpload(buffer, sourceKind) {
  const requestedKind = parseSourceKind(sourceKind);
  await inspectImage(buffer);

  if (requestedKind === SOURCE_KINDS.transparent) {
    const normalized = await renderNormalizedRgba(buffer);
    const stats = await sharp(normalized).stats();
    if (stats.isOpaque) {
      throw new ExperienceValidationError(
        'This image has no transparent background. Upload a PNG with transparency, or let background removal handle it automatically.',
      );
    }
    return { buffer: normalized, sourceKind: SOURCE_KINDS.transparent };
  }

  if (requestedKind === SOURCE_KINDS.auto) {
    const normalized = await renderNormalizedRgba(buffer);
    if (await hasUsefulTransparency(normalized)) {
      return { buffer: normalized, sourceKind: SOURCE_KINDS.transparent };
    }
    const flattened = await sharp(normalized).flatten({ background: BG_WHITE }).png().toBuffer();
    return { buffer: flattened, sourceKind: SOURCE_KINDS.paper };
  }

  const flattened = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS })
    .rotate()
    .resize(normalizedSizeOptions())
    .flatten({ background: BG_WHITE })
    .png()
    .toBuffer();
  return { buffer: flattened, sourceKind: SOURCE_KINDS.paper };
}

export async function createExperienceFromUpload({ buffer, sourceKind = SOURCE_KINDS.auto }) {
  const normalized = await normalizeDrawingUpload(buffer, sourceKind);
  const id = generateExperienceId();
  const { drawing } = experiencePaths(id);
  await mkdir(path.dirname(drawing), { recursive: true });
  await writeFile(drawing, normalized.buffer);

  const now = new Date().toISOString();
  const record = {
    id,
    status: EXPERIENCE_STATUS.uploaded,
    sourceKind: normalized.sourceKind,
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
    animationStatus: record.animationStatus ?? ANIMATION_STATUS.idle,
  };
  if (record.status === EXPERIENCE_STATUS.ready) {
    payload.arUrl = `/ar/${record.id}`;
    payload.cardUrl = `/api/experiences/${record.id}/card`;
    payload.targetAspect = record.targetAspect;
  }
  if (record.status === EXPERIENCE_STATUS.failed && record.error) {
    payload.error = record.error;
  }
  if (record.animationStatus === ANIMATION_STATUS.failed && record.animationError) {
    payload.animationError = record.animationError;
  }
  return payload;
}
