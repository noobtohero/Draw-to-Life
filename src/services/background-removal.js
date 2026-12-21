import { loadSharp } from './sharp-loader.js';

// Paper-background removal tuning.
//
// Distance is the Euclidean RGB distance (0..441) between a pixel and the
// estimated paper colour. Pixels closer than `lowDistance` are erased, the
// alpha ramps between `lowDistance` and `highDistance`, and pixels farther
// than `highDistance` are always kept. Only paper-coloured pixels connected to
// the image border are erased, so white parts inside the drawing (eye
// highlights, gaps between lines) survive.
export const PAPER_REMOVAL_DEFAULTS = Object.freeze({
  lowDistance: 28,
  highDistance: 62,
  trimAlphaThreshold: 16,
  trimPaddingPx: 24,
});

function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? Math.round((sorted[middle - 1] + sorted[middle]) / 2) : sorted[middle];
}

/**
 * Estimates the paper colour from the border ring of the drawing.
 *
 * Sampling the border keeps the estimate independent of the artwork itself and
 * matches how a drawing is usually photographed on a sheet of paper.
 */
export function estimatePaperColor(rgba, width, height) {
  const reds = [];
  const greens = [];
  const blues = [];

  const pushPixel = (x, y) => {
    const offset = (y * width + x) * 4;
    reds.push(rgba[offset]);
    greens.push(rgba[offset + 1]);
    blues.push(rgba[offset + 2]);
  };

  // Sample every 4th border pixel to keep the estimate cheap on large images.
  const step = 4;
  for (let x = 0; x < width; x += step) {
    pushPixel(x, 0);
    pushPixel(x, height - 1);
  }
  for (let y = 0; y < height; y += step) {
    pushPixel(0, y);
    pushPixel(width - 1, y);
  }

  return { r: median(reds), g: median(greens), b: median(blues) };
}

function colorDistance(rgba, index, paper) {
  const r = rgba[index] - paper.r;
  const g = rgba[index + 1] - paper.g;
  const b = rgba[index + 2] - paper.b;
  return Math.sqrt(r * r + g * g + b * b);
}

/**
 * Removes a plain paper background from raw RGBA pixels.
 *
 * Returns the RGBA buffer with an alpha channel plus the bounding box of the
 * remaining artwork, so the caller can crop to the drawing.
 */
export function removePaperBackground(rgba, width, height, options = {}) {
  const settings = { ...PAPER_REMOVAL_DEFAULTS, ...options };
  const paper = estimatePaperColor(rgba, width, height);
  const pixelCount = width * height;

  const alpha = new Uint8Array(pixelCount).fill(255);
  const erased = new Uint8Array(pixelCount);
  const queue = new Int32Array(pixelCount);
  let queueLength = 0;

  const pushIfPaper = (pixelIndex) => {
    if (erased[pixelIndex]) return;
    const offset = pixelIndex * 4;
    if (colorDistance(rgba, offset, paper) >= settings.lowDistance) return;
    erased[pixelIndex] = 1;
    queue[queueLength] = pixelIndex;
    queueLength += 1;
  };

  for (let x = 0; x < width; x += 1) {
    pushIfPaper(x);
    pushIfPaper((height - 1) * width + x);
  }
  for (let y = 0; y < height; y += 1) {
    pushIfPaper(y * width);
    pushIfPaper(y * width + width - 1);
  }

  while (queueLength > 0) {
    queueLength -= 1;
    const pixelIndex = queue[queueLength];
    const x = pixelIndex % width;
    const y = (pixelIndex - x) / width;

    if (x > 0) pushIfPaper(pixelIndex - 1);
    if (x < width - 1) pushIfPaper(pixelIndex + 1);
    if (y > 0) pushIfPaper(pixelIndex - width);
    if (y < height - 1) pushIfPaper(pixelIndex + width);
  }

  // Soften the border between removed paper and kept artwork.
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixelIndex = y * width + x;
      if (erased[pixelIndex]) {
        alpha[pixelIndex] = 0;
        continue;
      }
      const distance = colorDistance(rgba, pixelIndex * 4, paper);
      if (distance >= settings.highDistance) continue;

      const neighbours = [
        x > 0 ? pixelIndex - 1 : -1,
        x < width - 1 ? pixelIndex + 1 : -1,
        y > 0 ? pixelIndex - width : -1,
        y < height - 1 ? pixelIndex + width : -1,
      ];
      const touchesPaper = neighbours.some((index) => index >= 0 && erased[index]);
      if (!touchesPaper) continue;

      const ratio = (distance - settings.lowDistance) / (settings.highDistance - settings.lowDistance);
      alpha[pixelIndex] = Math.round(Math.max(0, Math.min(1, ratio)) * 255);
    }
  }

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixelIndex = y * width + x;
      if (alpha[pixelIndex] <= settings.trimAlphaThreshold) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  if (maxX < 0) {
    return { data: rgba, width, height, bounds: null, removedAll: true };
  }

  const padding = settings.trimPaddingPx;
  const left = Math.max(0, minX - padding);
  const top = Math.max(0, minY - padding);
  const right = Math.min(width - 1, maxX + padding);
  const bottom = Math.min(height - 1, maxY + padding);

  const output = Buffer.alloc((right - left + 1) * (bottom - top + 1) * 4);
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      const source = (y * width + x) * 4;
      const target = ((y - top) * (right - left + 1) + (x - left)) * 4;
      output[target] = rgba[source];
      output[target + 1] = rgba[source + 1];
      output[target + 2] = rgba[source + 2];
      output[target + 3] = alpha[y * width + x];
    }
  }

  return {
    data: output,
    width: right - left + 1,
    height: bottom - top + 1,
    bounds: { left, top, right, bottom },
    removedAll: false,
  };
}

/** Encodes raw RGBA pixels as a PNG buffer. */
export async function encodePng(rgba, width, height) {
  const sharp = await loadSharp();
  return sharp(rgba, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

/** Bounding box of the pixels that are opaque enough to be part of the artwork. */
export function findOpaqueBounds(rgba, width, height, threshold = PAPER_REMOVAL_DEFAULTS.trimAlphaThreshold) {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (rgba[(y * width + x) * 4 + 3] <= threshold) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  if (maxX < 0) return null;
  return { left: minX, top: minY, right: maxX, bottom: maxY };
}

/** Copies a rectangle of raw RGBA pixels into a new buffer. */
export function cropRgba(rgba, width, height, bounds) {
  const cropWidth = bounds.right - bounds.left + 1;
  const cropHeight = bounds.bottom - bounds.top + 1;
  const output = Buffer.alloc(cropWidth * cropHeight * 4);

  for (let y = bounds.top; y <= bounds.bottom; y += 1) {
    for (let x = bounds.left; x <= bounds.right; x += 1) {
      const source = (y * width + x) * 4;
      const target = ((y - bounds.top) * cropWidth + (x - bounds.left)) * 4;
      output[target] = rgba[source];
      output[target + 1] = rgba[source + 1];
      output[target + 2] = rgba[source + 2];
      output[target + 3] = rgba[source + 3];
    }
  }

  return { data: output, width: cropWidth, height: cropHeight };
}
