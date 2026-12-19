// ML background removal for opaque drawings (photos/scans on paper).
// Runs ISNet in the build child process via transformers.js + onnxruntime-node.
// Callers fall back to the deterministic paper heuristic when this fails.
import { env, pipeline, RawImage } from '@huggingface/transformers';
import {
  ML_BACKGROUND_MODEL_DTYPE,
  ML_BACKGROUND_MODEL_ID,
  ML_INFERENCE_TIMEOUT_MS,
  ML_MAX_FOREGROUND_FRACTION,
  ML_MIN_FOREGROUND_FRACTION,
  MODELS_DIR,
  PAPER_REMOVAL_DEFAULTS,
} from './config.js';
import { cropTransparentCharacter } from './character-crop.js';

let segmenterPromise = null;
let envConfigured = false;

function configureModelEnv() {
  if (envConfigured) return;
  // Keep weights under storage/ (gitignored) and allow downloading on first use.
  env.cacheDir = MODELS_DIR;
  env.allowLocalModels = true;
  env.allowRemoteModels = true;
  envConfigured = true;
}

export function loadBackgroundSegmenter() {
  configureModelEnv();
  if (!segmenterPromise) {
    segmenterPromise = pipeline('background-removal', ML_BACKGROUND_MODEL_ID, {
      dtype: ML_BACKGROUND_MODEL_DTYPE,
    }).catch((error) => {
      segmenterPromise = null;
      throw error;
    });
  }
  return segmenterPromise;
}

function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Removes the background from an opaque PNG using ML segmentation and returns a
 * trimmed transparent PNG. Throws when the model output is unusable.
 * @param {Buffer} inputPng
 * @param {{segmenter?: (image: RawImage) => Promise<{data: Uint8ClampedArray, width: number, height: number, channels: number}>}} options
 */
export async function removeBackgroundWithMl(inputPng, options = {}) {
  const segmenter = options.segmenter ?? await withTimeout(
    loadBackgroundSegmenter(),
    ML_INFERENCE_TIMEOUT_MS,
    'Loading the background removal model timed out.',
  );
  const image = await RawImage.fromBlob(new Blob([inputPng], { type: 'image/png' }));
  const output = await withTimeout(
    segmenter(image),
    ML_INFERENCE_TIMEOUT_MS,
    'Background removal timed out.',
  );
  if (!output || !output.data || output.channels !== 4) {
    throw new Error('Background removal returned an unexpected image.');
  }
  return cropTransparentCharacter(output.data, output.width, output.height, {
    paddingPx: PAPER_REMOVAL_DEFAULTS.trimPaddingPx,
    alphaThreshold: PAPER_REMOVAL_DEFAULTS.trimAlphaThreshold,
    minForegroundFraction: ML_MIN_FOREGROUND_FRACTION,
    maxForegroundFraction: ML_MAX_FOREGROUND_FRACTION,
  });
}
