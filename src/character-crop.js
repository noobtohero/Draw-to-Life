// Shared helpers for alpha-mask character extraction (used by ML segmentation).
import sharp from 'sharp';
import { PAPER_REMOVAL_DEFAULTS } from './config.js';

const CHANNELS = 4;

/**
 * Crops an RGBA character to the visible alpha bounds plus transparent padding.
 * @param {Uint8ClampedArray|Uint8Array} rgba RGBA pixels
 * @param {number} width
 * @param {number} height
 * @param {{paddingPx?: number, alphaThreshold?: number, minForegroundFraction?: number, maxForegroundFraction?: number}} options
 * @returns {Promise<{buffer: Buffer, width: number, height: number, foregroundFraction: number}>}
 */
export async function cropTransparentCharacter(rgba, width, height, options = {}) {
  const paddingPx = options.paddingPx ?? PAPER_REMOVAL_DEFAULTS.trimPaddingPx;
  const alphaThreshold = options.alphaThreshold ?? PAPER_REMOVAL_DEFAULTS.trimAlphaThreshold;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error('Invalid character image dimensions.');
  }
  if (rgba.length < width * height * CHANNELS) {
    throw new Error('Character pixel buffer is smaller than its dimensions.');
  }

  const pixelCount = width * height;
  let foregroundPixels = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const alpha = rgba[(y * width + x) * CHANNELS + 3];
      if (alpha >= 128) foregroundPixels += 1;
      if (alpha < alphaThreshold) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  const foregroundFraction = foregroundPixels / pixelCount;
  const minFraction = options.minForegroundFraction ?? 0;
  const maxFraction = options.maxForegroundFraction ?? 1;
  if (maxX < minX || maxY < minY || foregroundFraction < minFraction) {
    throw new Error('No foreground detected: the model could not separate a drawing.');
  }
  if (foregroundFraction > maxFraction) {
    throw new Error('Segmentation did not isolate a foreground drawing.');
  }

  minX = Math.max(0, minX - paddingPx);
  minY = Math.max(0, minY - paddingPx);
  maxX = Math.min(width - 1, maxX + paddingPx);
  maxY = Math.min(height - 1, maxY + paddingPx);
  const outWidth = maxX - minX + 1;
  const outHeight = maxY - minY + 1;
  const output = Buffer.alloc(outWidth * outHeight * CHANNELS);
  for (let y = 0; y < outHeight; y += 1) {
    for (let x = 0; x < outWidth; x += 1) {
      const src = ((minY + y) * width + (minX + x)) * CHANNELS;
      const dst = (y * outWidth + x) * CHANNELS;
      output[dst] = rgba[src];
      output[dst + 1] = rgba[src + 1];
      output[dst + 2] = rgba[src + 2];
      output[dst + 3] = rgba[src + 3];
    }
  }
  const buffer = await sharp(output, { raw: { width: outWidth, height: outHeight, channels: CHANNELS } })
    .png()
    .toBuffer();
  return { buffer, width: outWidth, height: outHeight, foregroundFraction };
}
