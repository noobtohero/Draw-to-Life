import sharp from 'sharp';

// Background removal tuning for flat drawings (paper / solid backgrounds).
const TRANSPARENT_ALPHA_THRESHOLD = 16;
const TRANSPARENT_FRACTION_TRIGGER = 0.02;
const BORDER_UNIFORM_P90_MAX = 38; // RGB distance at the 90th percentile of border pixels
const FLOOD_TOLERANCE_MIN = 24;
const FLOOD_TOLERANCE_MAX = 68;
const FLOOD_FOREGROUND_MIN_FRACTION = 0.012;
const FLOOD_FOREGROUND_MAX_FRACTION = 0.94;

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

function colorDistance(r, g, b, ref) {
  const dr = r - ref[0];
  const dg = g - ref[1];
  const db = b - ref[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Removes a uniform background connected to the image border (flood fill from the border colour).
 * Returns null when the border is not uniform enough to trust this approach.
 */
function uniformBackgroundCutout(raw, width, height) {
  const pixelCount = width * height;
  const borderSamples = [];
  const step = Math.max(1, Math.floor((width + height) / 400));
  for (let x = 0; x < width; x += step) {
    borderSamples.push(x, (height - 1) * width + x);
  }
  for (let y = 0; y < height; y += step) {
    borderSamples.push(y * width, y * width + (width - 1));
  }

  // Median border colour (per channel) is robust against a few stray pixels.
  const channelValues = [[], [], []];
  for (const pixelIndex of borderSamples) {
    const offset = pixelIndex * 4;
    channelValues[0].push(raw[offset]);
    channelValues[1].push(raw[offset + 1]);
    channelValues[2].push(raw[offset + 2]);
  }
  const reference = channelValues.map((values) => {
    values.sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)];
  });

  const borderDistances = [];
  for (const pixelIndex of borderSamples) {
    const offset = pixelIndex * 4;
    borderDistances.push(colorDistance(raw[offset], raw[offset + 1], raw[offset + 2], reference));
  }
  borderDistances.sort((a, b) => a - b);
  const p90 = percentile(borderDistances, 90);
  if (p90 > BORDER_UNIFORM_P90_MAX) return null;

  const tolerance = Math.min(FLOOD_TOLERANCE_MAX, Math.max(FLOOD_TOLERANCE_MIN, p90 * 2.2));

  const background = new Uint8Array(pixelCount);
  const queue = new Uint32Array(pixelCount);
  let head = 0;
  let tail = 0;

  const trySeed = (pixelIndex) => {
    if (background[pixelIndex]) return;
    const offset = pixelIndex * 4;
    if (colorDistance(raw[offset], raw[offset + 1], raw[offset + 2], reference) <= tolerance) {
      background[pixelIndex] = 1;
      queue[tail++] = pixelIndex;
    }
  };

  for (let x = 0; x < width; x++) {
    trySeed(x);
    trySeed((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    trySeed(y * width);
    trySeed(y * width + (width - 1));
  }

  while (head < tail) {
    const pixelIndex = queue[head++];
    const x = pixelIndex % width;
    const y = (pixelIndex - x) / width;
    const neighbours = [];
    if (x > 0) neighbours.push(pixelIndex - 1);
    if (x < width - 1) neighbours.push(pixelIndex + 1);
    if (y > 0) neighbours.push(pixelIndex - width);
    if (y < height - 1) neighbours.push(pixelIndex + width);
    for (const next of neighbours) {
      if (background[next]) continue;
      const offset = next * 4;
      if (colorDistance(raw[offset], raw[offset + 1], raw[offset + 2], reference) <= tolerance) {
        background[next] = 1;
        queue[tail++] = next;
      }
    }
  }

  const foregroundCount = pixelCount - tail;
  const foregroundFraction = foregroundCount / pixelCount;
  if (foregroundFraction < FLOOD_FOREGROUND_MIN_FRACTION || foregroundFraction > FLOOD_FOREGROUND_MAX_FRACTION) {
    return null;
  }

  // Soften the binary mask with a 3x3 box filter for a 1px anti-aliased edge.
  const output = Buffer.from(raw);
  const alpha = new Uint8Array(pixelCount);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      let count = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          sum += background[ny * width + nx] ? 0 : 1;
          count++;
        }
      }
      alpha[y * width + x] = Math.round((sum / count) * 255);
    }
  }
  for (let i = 0; i < pixelCount; i++) output[i * 4 + 3] = alpha[i];
  return output;
}

/**
 * Local fast background removal.
 * - Images that already have real transparency keep their alpha channel.
 * - Drawings on a uniform paper/solid background are cut out by border flood fill.
 * - Everything else goes through MODNet (Apache-2.0) via transformers.js, cached in storage/models.
 */
export function createCutoutService(config) {
  let segmenterPromise = null;

  async function getSegmenter() {
    if (!segmenterPromise) {
      segmenterPromise = (async () => {
        const { pipeline, env } = await import('@huggingface/transformers');
        env.cacheDir = config.modelsDir;
        env.allowLocalModels = true;
        return pipeline('background-removal', config.modnet.modelId, { dtype: 'fp32' });
      })().catch((error) => {
        segmenterPromise = null;
        throw error;
      });
    }
    return segmenterPromise;
  }

  async function modnetCutout(imageBuffer) {
    const inputMeta = await sharp(imageBuffer).metadata();
    const inputPng = await sharp(imageBuffer).png().toBuffer();
    const segmenter = await getSegmenter();
    const output = await segmenter(new Blob([inputPng], { type: 'image/png' }));
    const { data, width, height, channels } = output;
    if (!data || !width || !height) throw new Error('Background removal returned an empty result');
    const raw = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    let image = sharp(raw, { raw: { width, height, channels } });
    if (channels < 4) image = image.ensureAlpha();
    if (inputMeta.width && inputMeta.height && (width !== inputMeta.width || height !== inputMeta.height)) {
      image = image.resize(inputMeta.width, inputMeta.height, { fit: 'fill' });
    }
    return image.png({ compressionLevel: 9 }).toBuffer();
  }

  /** @param {Buffer} imageBuffer PNG/JPEG bytes @returns {Promise<Buffer>} RGBA PNG with transparent background */
  async function removeBackground(imageBuffer) {
    const { data: raw, info } = await sharp(imageBuffer).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const { width, height } = info;
    const pixelCount = width * height;

    // Already transparent (e.g. PNG sticker): keep the existing alpha channel.
    let transparentPixels = 0;
    for (let i = 0; i < pixelCount; i++) {
      if (raw[i * 4 + 3] < TRANSPARENT_ALPHA_THRESHOLD) transparentPixels++;
    }
    if (transparentPixels / pixelCount > TRANSPARENT_FRACTION_TRIGGER) {
      return sharp(raw, { raw: { width, height, channels: 4 } }).png({ compressionLevel: 9 }).toBuffer();
    }

    const flooded = uniformBackgroundCutout(raw, width, height);
    if (flooded) {
      return sharp(flooded, { raw: { width, height, channels: 4 } }).png({ compressionLevel: 9 }).toBuffer();
    }

    return modnetCutout(imageBuffer);
  }

  return { removeBackground };
}
