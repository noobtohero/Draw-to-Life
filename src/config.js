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

// --- Printable card layout ----------------------------------------------------
// The target is rendered at the exact compiled aspect ratio; the QR sits outside
// the target region so it never has to be part of the .mind compilation.
export const CARD_DPI = 300;
export const CARD_LAYOUT_MM = Object.freeze({
  width: 105, // A6 portrait
  height: 148,
  margin: 8,
  targetWidth: 89,
  qrSize: 34,
  gapBelowTarget: 6,
});
