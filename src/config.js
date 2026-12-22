// Environment readers shared by the configuration module.
//
// Every reader validates eagerly and throws a message that names the variable,
// so a misconfigured deployment fails at start-up instead of failing later in a
// request handler.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readString, readInt, readBool, readEnum } from './env.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const APP_NAME = 'Draw to Life';
export const NODE_ENV = readEnum('NODE_ENV', 'development', ['development', 'test', 'production']);
export const HOST = readString('HOST', '0.0.0.0');
export const PORT = readInt('PORT', 3000, { min: 1, max: 65535 });

export const STORAGE_DIR = path.resolve(ROOT_DIR, readString('STORAGE_DIR', 'storage'));
export const DATABASE_PATH = path.resolve(ROOT_DIR, readString('DATABASE_PATH', 'storage/app.db'));
export const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
export const PUBLIC_BUILD_DIR = path.join(PUBLIC_DIR, 'build');

// Optional fixed origin for absolute links (card print pages, share links).
// When unset, the server derives the origin from the request.
export const PUBLIC_BASE_URL = readString('PUBLIC_BASE_URL', '');

// --- Home feed ---------------------------------------------------------------
export const HOME_RECENT_CHARACTERS_LIMIT = readInt('HOME_RECENT_CHARACTERS_LIMIT', 12, { min: 1 });
export const HOME_RECENT_CHARACTERS_MAX_LIMIT = readInt('HOME_RECENT_CHARACTERS_MAX_LIMIT', 24, { min: 1 });
if (HOME_RECENT_CHARACTERS_LIMIT > HOME_RECENT_CHARACTERS_MAX_LIMIT) {
  throw new Error('HOME_RECENT_CHARACTERS_LIMIT must not exceed HOME_RECENT_CHARACTERS_MAX_LIMIT');
}

// --- Marker dictionary --------------------------------------------------------
// Capacity is finite: ArUco dictionaries ship a fixed number of codes, so the
// server must know how many marker IDs exist before allocating one.
export const MARKER_DICTIONARIES = Object.freeze({
  ARUCO_MIP_36h12: Object.freeze({ capacity: 250, bits: 36, minHammingDistance: 12 }),
});
export const AR_MARKER_DICTIONARY = readEnum(
  'AR_MARKER_DICTIONARY',
  'ARUCO_MIP_36h12',
  Object.keys(MARKER_DICTIONARIES),
);
export const AR_MARKER_CAPACITY = MARKER_DICTIONARIES[AR_MARKER_DICTIONARY].capacity;
export const AR_MARKER_MAX_ID = AR_MARKER_CAPACITY - 1;

// Printed marker edge length in millimetres. The player needs the same value
// to convert image measurements into table-space millimetres.
export const AR_MARKER_SIZE_MM = readInt('AR_MARKER_SIZE_MM', 36, { min: 10, max: 200 });

// --- AR player runtime --------------------------------------------------------
export const AR_MAX_ACTIVE_CHARACTERS = readInt('AR_MAX_ACTIVE_CHARACTERS', 2, { min: 1, max: 8 });
export const AR_DETECT_FRAME_WIDTH = readInt('AR_DETECT_FRAME_WIDTH', 640, { min: 160, max: 1920 });
export const AR_DETECT_MAX_FPS = readInt('AR_DETECT_MAX_FPS', 10, { min: 1, max: 60 });
export const AR_TRACKING_LOSS_POLICY = readEnum('AR_TRACKING_LOSS_POLICY', 'pause', ['pause', 'stop']);
export const AR_REFERENCE_LOSS_GRACE_MS = readInt('AR_REFERENCE_LOSS_GRACE_MS', 1500, { min: 0 });
export const AR_GREET_DISTANCE_MM = readInt('AR_GREET_DISTANCE_MM', 60, { min: 1 });

// --- Upload limits ------------------------------------------------------------
export const UPLOAD_MAX_BYTES = readInt('UPLOAD_MAX_BYTES', 12 * 1024 * 1024, { min: 1024 });
export const UPLOAD_MAX_PIXELS = readInt('UPLOAD_MAX_PIXELS', 40_000_000, { min: 1000 });
export const UPLOAD_MIN_DIMENSION = readInt('UPLOAD_MIN_DIMENSION', 32, { min: 1 });
export const UPLOAD_RATE_LIMIT_WINDOW_MS = readInt('UPLOAD_RATE_LIMIT_WINDOW_MS', 10 * 60 * 1000, { min: 1000 });
export const UPLOAD_RATE_LIMIT_MAX = readInt('UPLOAD_RATE_LIMIT_MAX', 12, { min: 1 });

// --- Public endpoints ---------------------------------------------------------
// The player and the feed are open to everyone, so they get their own limits
// to keep a single client from flooding the server.
export const LOOKUP_RATE_LIMIT_WINDOW_MS = readInt('LOOKUP_RATE_LIMIT_WINDOW_MS', 60 * 1000, { min: 1000 });
export const LOOKUP_RATE_LIMIT_MAX = readInt('LOOKUP_RATE_LIMIT_MAX', 120, { min: 1 });
export const REPORT_RATE_LIMIT_WINDOW_MS = readInt('REPORT_RATE_LIMIT_WINDOW_MS', 60 * 60 * 1000, { min: 1000 });
export const REPORT_RATE_LIMIT_MAX = readInt('REPORT_RATE_LIMIT_MAX', 5, { min: 1 });

// Token for the moderation endpoints. Without it the moderation API stays
// closed, so a misconfigured deployment cannot expose the report list.
export const ADMIN_TOKEN = readString('ADMIN_TOKEN', '');

// Reasons a published character can be reported for.
export const REPORT_REASONS = Object.freeze(['wrong-content', 'personal-data', 'offensive', 'other']);

// --- Processing modes ---------------------------------------------------------
export const BACKGROUND_REMOVAL_MODES = Object.freeze(['heuristic', 'auto', 'ml']);
export const BACKGROUND_REMOVAL_MODE = readEnum(
  'BACKGROUND_REMOVAL_MODE',
  'heuristic',
  BACKGROUND_REMOVAL_MODES,
);

// The simulated player replaces the camera with generated card images. It is a
// development aid and stays disabled in production.
export const SIMULATED_PLAYER_ENABLED = readBool('SIMULATED_PLAYER_ENABLED', false);

// Optional OpenRouter-backed animation. The key never leaves the server and the
// feature stays disabled until it is explicitly enabled.
export const AI_CHARACTER_ANIMATION_ENABLED = readBool('AI_CHARACTER_ANIMATION_ENABLED', false);
export const OPENROUTER_API_KEY = readString('OPENROUTER_API_KEY', '');
