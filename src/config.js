import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
export const ASSETS_DIR = path.join(ROOT_DIR, 'assets');
export const STORAGE_DIR = path.join(ROOT_DIR, 'storage');
export const TARGETS_DIR = path.join(STORAGE_DIR, 'targets');
export const CHARACTERS_DIR = path.join(STORAGE_DIR, 'characters');
export const CARDS_DIR = path.join(STORAGE_DIR, 'cards');
export const DRAWINGS_DIR = path.join(STORAGE_DIR, 'drawings');
export const EXPERIENCES_DIR = path.join(STORAGE_DIR, 'experiences');
export const ANIMATIONS_DIR = path.join(STORAGE_DIR, 'animations');
// Marker source images for user-created experiences (private; only the compiled
// .mind and the rendered card are exposed).
export const MARKERS_DIR = path.join(STORAGE_DIR, 'markers');
export const MARKER_SOURCE_DIR = path.join(ASSETS_DIR, 'target');
export const SAMPLE_DRAWING_DIR = path.join(ASSETS_DIR, 'drawings');

export const PORT = Number.parseInt(process.env.PORT ?? '3000', 10);

// Optional fixed origin for QR launch URLs. When unset, the server builds cards
// for whichever origin requested them (so Plesk/tunnel/LAN URLs are correct
// automatically) and the CLI falls back to http://localhost:<PORT>.
export const PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL
  ? process.env.PUBLIC_BASE_URL.replace(/\/+$/, '')
  : null;

// Phase 1 ships exactly one predefined marker/character pair.
export const MARKER_ID = 'marker';
export const MARKER_SOURCE = path.join(MARKER_SOURCE_DIR, `${MARKER_ID}.png`);
export const MARKER_TARGET = path.join(TARGETS_DIR, `${MARKER_ID}.mind`);
export const MARKER_CARD = path.join(CARDS_DIR, `${MARKER_ID}-card.png`);
export const MARKER_CHARACTER = path.join(CHARACTERS_DIR, 'dino.png');
export const SAMPLE_DRAWING = path.join(SAMPLE_DRAWING_DIR, 'sample-dino.png');

// MindAR's Node compiler runs on pure-JS TensorFlow, so feature extraction time
// grows quickly with pixel count. 1200px keeps compilation in the tens of seconds.
export const TARGET_MAX_DIMENSION = 1200;

// --- Paper-background removal tuning -----------------------------------------
// Distance is Euclidean RGB distance (0..441) between a pixel and the estimated
// paper colour. Pixels closer than LOW are erased; the alpha ramp runs from LOW
// to HIGH; pixels farther than HIGH are always kept. Only paper-coloured pixels
// connected to the image border are erased, so interior whites (eye highlights,
// gaps between lines) survive.
export const PAPER_REMOVAL_DEFAULTS = Object.freeze({
  maxDimension: 1600,
  frameFraction: 0.04,
  lowDistance: 28,
  highDistance: 62,
  erodePx: 1,
  featherSigma: 0.8,
  trimAlphaThreshold: 16,
  trimPaddingPx: 24,
});

// --- Printable trading-card layout --------------------------------------------
// A6 portrait trading-card frame: title bar, one unified illustration window
// (the compiled character + marker target artwork at its exact aspect ratio),
// and a parchment QR/text box below. The QR sits outside the target region.
export const CARD_DPI = 300;
export const CARD_LAYOUT_MM = Object.freeze({
  width: 105, // A6 portrait
  height: 148,
  margin: 4, // outer card frame inset from the print edge
  contentInset: 8, // inner content edge
  cornerRadius: 4,
  titleHeight: 11,
  targetWidth: 89,
  gap: 2,
  qrSize: 30,
  bottomMinHeight: 36,
});
// Per-origin cards are cached in memory; bound the cache so many generated
// experiences cannot grow it without limit.
export const CARD_CACHE_LIMIT = 32;

// Shared card scanner: one QR URL and one combined MindAR target containing
// the sample card plus every ready experience's compiled target. The merged
// target is served from memory at a versioned URL.
export const SCAN_PAGE_PATH = '/scan';
export const CATALOG_TARGET_URL = '/api/ar/catalog.mind';

// --- Phase 2: uploads and per-experience preparation ---------------------------
export const MAX_UPLOAD_BYTES = 12 * 1024 * 1024; // multipart request limit
// Guard against decompression bombs before sharp decodes user pixels.
export const MAX_INPUT_PIXELS = 40_000_000;
export const MIN_IMAGE_DIMENSION = 32;
// Stored source images and generated characters are capped like paper removal.
export const MAX_SOURCE_DIMENSION = PAPER_REMOVAL_DEFAULTS.maxDimension;

// Opaque, URL-safe IDs: 8 random bytes -> 16 lowercase hex characters.
export const EXPERIENCE_ID_BYTES = 8;
export const EXPERIENCE_ID_PATTERN = /^[a-f0-9]{16}$/;
export const EXPERIENCE_STATUS = Object.freeze({
  uploaded: 'uploaded',
  preparing: 'preparing',
  ready: 'ready',
  failed: 'failed',
});
export const SOURCE_KINDS = Object.freeze({
  auto: 'auto', // detect transparency at upload; opaque images use background removal
  paper: 'paper', // always remove the paper background during preparation
  transparent: 'transparent', // already-prepared transparent PNG; kept as-is
});

// --- Automatic background handling -------------------------------------------
// Uploaded PNG/JPEGs are detected as transparent PNGs when at least this share
// of pixels is not fully opaque; everything else is treated as paper.
export const AUTO_TRANSPARENT_ALPHA_MAX = 250;
export const AUTO_TRANSPARENT_MIN_FRACTION = 0.01;

// Opaque uploads use ML segmentation first (when available), then fall back to
// the deterministic paper heuristic. Env override: auto | ml | heuristic.
export const BACKGROUND_REMOVAL_MODES = Object.freeze({
  auto: 'auto',
  ml: 'ml',
  heuristic: 'heuristic',
});
// Prototype default: deterministic script first for human evaluation. Set
// BACKGROUND_REMOVAL=auto (client or server ML with heuristic fallback) or =ml.
const requestedBackgroundRemoval = process.env.BACKGROUND_REMOVAL
  ?? BACKGROUND_REMOVAL_MODES.heuristic;
export const BACKGROUND_REMOVAL_MODE = Object.values(BACKGROUND_REMOVAL_MODES).includes(requestedBackgroundRemoval)
  ? requestedBackgroundRemoval
  : BACKGROUND_REMOVAL_MODES.heuristic;
export const MODELS_DIR = path.join(STORAGE_DIR, 'models');
// ISNet general-use, weight-only int8 ONNX (MIT). First use downloads ~44 MB
// into MODELS_DIR; model inference runs on CPU in the build child process.
export const ML_BACKGROUND_MODEL_ID = 'xrds/isnet-general-onnx-int8';
export const ML_BACKGROUND_MODEL_DTYPE = 'q8';
export const ML_INFERENCE_TIMEOUT_MS = 120_000;
// Reject masks that look empty or cover the whole page (segmentation failure).
export const ML_MIN_FOREGROUND_FRACTION = 0.005;
export const ML_MAX_FOREGROUND_FRACTION = 0.995;

// --- Optional AI idle animation (OpenRouter) ---------------------------------
// Disabled automatically when OPENROUTER_API_KEY is not configured. The key
// and model IDs stay server-side; only processed character PNGs are sent to
// OpenRouter when the user explicitly clicks the AI animation button.
export const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY ?? '';
export const AI_ANIMATION_ENABLED = Boolean(OPENROUTER_API_KEY);
export const OPENROUTER_API_URL = (process.env.OPENROUTER_API_URL ?? 'https://openrouter.ai/api/v1').replace(/\/+$/, '');
export const OPENROUTER_VISION_MODEL = process.env.OPENROUTER_VISION_MODEL ?? 'google/gemini-2.5-flash-lite';
export const OPENROUTER_IMAGE_MODEL = process.env.OPENROUTER_IMAGE_MODEL ?? 'openai/gpt-image-2.6-flare';
export const OPENROUTER_IMAGE_QUALITY = process.env.OPENROUTER_IMAGE_QUALITY ?? 'low';
// OpenAI's provider-side planning effort for GPT Image: low | medium | high.
// Higher effort keeps multi-frame GIF motion consistent (OpenRouter passes it
// through provider.options.openai.complexity).
const REQUESTED_IMAGE_COMPLEXITY = process.env.OPENROUTER_IMAGE_COMPLEXITY ?? 'high';
export const OPENROUTER_IMAGE_COMPLEXITY = ['low', 'medium', 'high'].includes(REQUESTED_IMAGE_COMPLEXITY)
  ? REQUESTED_IMAGE_COMPLEXITY
  : 'high';
export const OPENROUTER_DATA_COLLECTION = process.env.OPENROUTER_DATA_COLLECTION ?? 'deny';
export const OPENROUTER_ZDR = process.env.OPENROUTER_ZDR === '1';
export const ANIMATION_STATUS = Object.freeze({
  idle: 'idle',
  queued: 'queued',
  generating: 'generating',
  ready: 'ready',
  failed: 'failed',
});
// GPT Image's 4x2 GIF sheet is only sliced reliably when all eight cells are
// filled; six-frame requests came back with garbled or duplicated frames.
export const ANIMATION_FRAME_COUNT = 8;
export const ANIMATION_FRAME_DURATION_MS = 180;
export const ANIMATION_MIN_FRAMES = 2;
export const ANIMATION_MAX_FRAMES = 12;
export const ANIMATION_MAX_FRAME_DIMENSION = 512;
export const ANIMATION_MAX_CHARACTER_BYTES = 8 * 1024 * 1024;
export const ANIMATION_MAX_RESPONSE_BYTES = 12 * 1024 * 1024;
export const ANIMATION_VISION_TIMEOUT_MS = 30_000;
export const ANIMATION_IMAGE_TIMEOUT_MS = 120_000;
export const ANIMATION_JOB_TIMEOUT_MS = 180_000;
export const MAX_QUEUED_ANIMATIONS = 10;

// Background compilation runs in a child process, one at a time, so mind-ar's
// pure-JS feature extraction never blocks HTTP requests.
export const MAX_QUEUED_BUILDS = 20;
export const BUILD_TIMEOUT_MS = 240_000;
// Lightweight in-memory upload throttle per client IP.
export const UPLOAD_RATE_LIMIT = Object.freeze({
  windowMs: 10 * 60 * 1000,
  max: 12,
});
