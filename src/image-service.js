// Turns a paper drawing (photo or scan) into a transparent character PNG.
// Heuristic only: it removes paper that is connected to the image border and
// close in colour to the estimated paper tone. Coloured fills, dark line art
// and interior whites survive. Shadows, textured paper and coloured paper are
// known limitations; manual replacement in storage/characters stays possible.
import sharp from 'sharp';
import { PAPER_REMOVAL_DEFAULTS } from './config.js';

const CHANNELS = 4;
const NEIGHBOR_OFFSETS = [
  [0, -1],
  [0, 1],
  [-1, 0],
  [1, 0],
];
const GAUSSIAN_KERNEL_CACHE = new Map();

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

// Robust paper estimate: median of each channel over a frame along all borders.
export function estimatePaperColor(data, width, height, frameFraction) {
  const band = Math.max(2, Math.round(Math.min(width, height) * frameFraction));
  const reds = [];
  const greens = [];
  const blues = [];
  const sample = (x, y) => {
    const offset = (y * width + x) * CHANNELS;
    reds.push(data[offset]);
    greens.push(data[offset + 1]);
    blues.push(data[offset + 2]);
  };
  for (let y = 0; y < height; y += 1) {
    const topRow = y < band;
    const bottomRow = y >= height - band;
    if (topRow || bottomRow) {
      for (let x = 0; x < width; x += 1) sample(x, y);
    } else {
      for (let x = 0; x < band; x += 1) sample(x, y);
      for (let x = width - band; x < width; x += 1) sample(x, y);
    }
  }
  return { r: median(reds), g: median(greens), b: median(blues) };
}

function gaussianKernel(sigma) {
  const cached = GAUSSIAN_KERNEL_CACHE.get(sigma);
  if (cached) return cached;
  const radius = Math.max(1, Math.ceil(sigma * 2));
  const kernel = new Float32Array(radius * 2 + 1);
  let sum = 0;
  for (let i = -radius; i <= radius; i += 1) {
    const value = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel[i + radius] = value;
    sum += value;
  }
  for (let i = 0; i < kernel.length; i += 1) kernel[i] /= sum;
  GAUSSIAN_KERNEL_CACHE.set(sigma, { kernel, radius });
  return GAUSSIAN_KERNEL_CACHE.get(sigma);
}

// Separable blur over a single-channel float buffer; edges are clamped.
function blurAlpha(alpha, width, height, sigma) {
  if (sigma <= 0) return alpha;
  const { kernel, radius } = gaussianKernel(sigma);
  const horizontal = new Float32Array(alpha.length);
  const result = new Float32Array(alpha.length);

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let acc = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const sx = Math.min(width - 1, Math.max(0, x + k));
        acc += alpha[row + sx] * kernel[k + radius];
      }
      horizontal[row + x] = acc;
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let acc = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const sy = Math.min(height - 1, Math.max(0, y + k));
        acc += horizontal[sy * width + x] * kernel[k + radius];
      }
      result[y * width + x] = acc;
    }
  }
  return result;
}

/**
 * @param {Buffer|string} input image file path or buffer (PNG/JPEG)
 * @param {object} overrides see PAPER_REMOVAL_DEFAULTS
 * @returns {Promise<{buffer: Buffer, maskBuffer: Buffer, stats: object}>}
 */
export async function removePaperBackground(input, overrides = {}) {
  const opts = { ...PAPER_REMOVAL_DEFAULTS, ...overrides };
  if (!(opts.highDistance > opts.lowDistance)) {
    throw new Error('highDistance must be greater than lowDistance');
  }

  const { data, info } = await sharp(input)
    .rotate()
    .resize({
      width: opts.maxDimension,
      height: opts.maxDimension,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .flatten({ background: '#ffffff' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { width, height } = info;
  const pixelCount = width * height;
  // paperColor ({r,g,b}) overrides border sampling when the frame is not paper.
  const paper = opts.paperColor ?? estimatePaperColor(data, width, height, opts.frameFraction);

  // Colour distance from the estimated paper tone for every pixel.
  const distance = new Float32Array(pixelCount);
  const colorRange = opts.highDistance - opts.lowDistance;
  for (let i = 0; i < pixelCount; i += 1) {
    const offset = i * CHANNELS;
    const dr = data[offset] - paper.r;
    const dg = data[offset + 1] - paper.g;
    const db = data[offset + 2] - paper.b;
    distance[i] = Math.sqrt(dr * dr + dg * dg + db * db);
  }

  // Flood fill from the border through paper-coloured pixels only, so white
  // areas enclosed by line art are never erased.
  const background = new Uint8Array(pixelCount);
  const stack = new Int32Array(pixelCount);
  let stackTop = 0;
  const pushIfPaper = (index) => {
    if (background[index] === 0 && distance[index] <= opts.highDistance) {
      background[index] = 1;
      stack[stackTop++] = index;
    }
  };
  for (let x = 0; x < width; x += 1) {
    pushIfPaper(x);
    pushIfPaper((height - 1) * width + x);
  }
  for (let y = 0; y < height; y += 1) {
    pushIfPaper(y * width);
    pushIfPaper(y * width + width - 1);
  }
  while (stackTop > 0) {
    const index = stack[--stackTop];
    const x = index % width;
    const y = (index - x) / width;
    for (const [dx, dy] of NEIGHBOR_OFFSETS) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      pushIfPaper(ny * width + nx);
    }
  }

  // Shrink the erased region slightly so antialiased outlines keep their ink.
  for (let iteration = 0; iteration < opts.erodePx; iteration += 1) {
    const next = new Uint8Array(background);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = y * width + x;
        if (background[index] === 0) continue;
        for (const [dx, dy] of NEIGHBOR_OFFSETS) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          if (background[ny * width + nx] === 0) {
            next[index] = 0;
            break;
          }
        }
      }
    }
    background.set(next);
  }

  // Soft alpha ramp inside the background region (0 at low, 1 at high).
  let alpha = new Float32Array(pixelCount);
  for (let i = 0; i < pixelCount; i += 1) {
    if (background[i] === 0) {
      alpha[i] = 1;
    } else {
      const t = (distance[i] - opts.lowDistance) / colorRange;
      alpha[i] = Math.min(1, Math.max(0, t));
    }
  }
  alpha = blurAlpha(alpha, width, height, opts.featherSigma);

  // Crop to the visible character plus a small transparent padding.
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (alpha[y * width + x] * 255 >= opts.trimAlphaThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) {
    throw new Error('No foreground detected: the image looks like plain paper.');
  }
  const pad = opts.trimPaddingPx;
  minX = Math.max(0, minX - pad);
  minY = Math.max(0, minY - pad);
  maxX = Math.min(width - 1, maxX + pad);
  maxY = Math.min(height - 1, maxY + pad);
  const outWidth = maxX - minX + 1;
  const outHeight = maxY - minY + 1;

  const output = Buffer.alloc(outWidth * outHeight * CHANNELS);
  const mask = Buffer.alloc(outWidth * outHeight * 3);
  let erasedPixels = 0;
  for (let y = 0; y < outHeight; y += 1) {
    for (let x = 0; x < outWidth; x += 1) {
      const src = (minY + y) * width + (minX + x);
      const dst = y * outWidth + x;
      const alphaByte = Math.round(alpha[src] * 255);
      output[dst * CHANNELS] = data[src * CHANNELS];
      output[dst * CHANNELS + 1] = data[src * CHANNELS + 1];
      output[dst * CHANNELS + 2] = data[src * CHANNELS + 2];
      output[dst * CHANNELS + 3] = alphaByte;
      mask[dst * 3] = alphaByte;
      mask[dst * 3 + 1] = alphaByte;
      mask[dst * 3 + 2] = alphaByte;
      if (alphaByte < opts.trimAlphaThreshold) erasedPixels += 1;
    }
  }

  const buffer = await sharp(output, { raw: { width: outWidth, height: outHeight, channels: CHANNELS } })
    .png()
    .toBuffer();
  const maskBuffer = await sharp(mask, { raw: { width: outWidth, height: outHeight, channels: 3 } })
    .png()
    .toBuffer();

  return {
    buffer,
    maskBuffer,
    stats: {
      sourceWidth: width,
      sourceHeight: height,
      width: outWidth,
      height: outHeight,
      paperColor: paper,
      erasedFraction: erasedPixels / (outWidth * outHeight),
    },
  };
}
