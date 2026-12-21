// Downloads and warms the ML background-removal model into storage/models.
// Usage: npm run fetch-bg-model
import { mkdir } from 'node:fs/promises';
import { BACKGROUND_REMOVAL_MODES, ML_BACKGROUND_MODEL_DTYPE, ML_BACKGROUND_MODEL_ID, MODELS_DIR } from '../src/config.js';
import { loadBackgroundSegmenter } from '../src/ml-background-removal.js';

await mkdir(MODELS_DIR, { recursive: true });
console.log(`Fetching ${ML_BACKGROUND_MODEL_ID} (${ML_BACKGROUND_MODEL_DTYPE}) into ${MODELS_DIR}...`);
const startedAt = Date.now();
await loadBackgroundSegmenter();
console.log(`Model ready in ${Date.now() - startedAt} ms.`);
console.log(`Removal mode: ${process.env.BACKGROUND_REMOVAL ?? BACKGROUND_REMOVAL_MODES.auto}`);
