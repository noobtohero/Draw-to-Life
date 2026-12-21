import { UPLOAD_MAX_PIXELS, UPLOAD_MIN_DIMENSION } from '../config.js';
import { loadSharp } from './sharp-loader.js';

export const ALLOWED_UPLOAD_MIMES = Object.freeze(['image/png', 'image/jpeg']);

// Stored images are capped so later processing (segmentation, card rendering)
// stays fast on a small shared host.
export const MAX_SOURCE_DIMENSION = 1600;

// A PNG counts as "already transparent" when at least this share of pixels is
// not fully opaque.
export const TRANSPARENT_ALPHA_MAX = 250;
export const TRANSPARENT_MIN_FRACTION = 0.01;

export class UploadValidationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'UploadValidationError';
    this.code = code;
    this.status = 422;
  }
}

function countTransparentPixels(rgba) {
  let transparent = 0;
  for (let index = 3; index < rgba.length; index += 4) {
    if (rgba[index] < TRANSPARENT_ALPHA_MAX) transparent += 1;
  }
  return transparent;
}

/**
 * Validates an uploaded image and returns its normalized raw RGBA pixels.
 *
 * The pixels are rotated according to the EXIF orientation and resized down to
 * `MAX_SOURCE_DIMENSION`; the metadata is dropped in the process, so the stored
 * original never carries camera, location or device information.
 */
export async function normalizeUploadedImage(buffer, mimeType) {
  const sharp = await loadSharp();

  if (!ALLOWED_UPLOAD_MIMES.includes(mimeType)) {
    throw new UploadValidationError(
      'unsupported_media_type',
      'Only PNG and JPEG images are supported.',
    );
  }

  let metadata;
  try {
    metadata = await sharp(buffer, { limitInputPixels: UPLOAD_MAX_PIXELS }).metadata();
  } catch (error) {
    if (/pixel limit/i.test(error.message)) {
      throw new UploadValidationError('image_too_large', 'The image has too many pixels.');
    }
    throw new UploadValidationError('invalid_image', 'The uploaded file could not be read as an image.');
  }

  if (metadata.pages && metadata.pages > 1) {
    throw new UploadValidationError('animated_image', 'Animated images are not supported.');
  }
  if (!metadata.width || !metadata.height) {
    throw new UploadValidationError('invalid_image', 'The uploaded file could not be read as an image.');
  }
  if (metadata.width < UPLOAD_MIN_DIMENSION || metadata.height < UPLOAD_MIN_DIMENSION) {
    throw new UploadValidationError(
      'image_too_small',
      `The image must be at least ${UPLOAD_MIN_DIMENSION} pixels on every side.`,
    );
  }

  const { data, info } = await sharp(buffer, { limitInputPixels: UPLOAD_MAX_PIXELS })
    .rotate()
    .resize({
      width: MAX_SOURCE_DIMENSION,
      height: MAX_SOURCE_DIMENSION,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const pixelCount = info.width * info.height;
  const transparent = countTransparentPixels(data);

  return {
    data,
    width: info.width,
    height: info.height,
    channels: info.channels,
    hasAlpha: transparent / pixelCount >= TRANSPARENT_MIN_FRACTION,
  };
}
