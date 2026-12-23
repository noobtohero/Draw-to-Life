import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const RECENT_DEFAULT_LIMIT = 12;
export const RECENT_MAX_LIMIT = 24;
export const RECENT_HARD_MAX_LIMIT = 100;
export const CARDS_PAGE_MAX_LIMIT = 48;
export const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
export const MAX_UPLOAD_EDGE = 2048;
export const MAX_IMAGE_PIXELS = 60_000_000;

// Card stats are derived deterministically from the card id (see cardService.rollStats).
export const CARD_STATS = Object.freeze({
  hpBase: 80,
  hpStep: 10,
  hpVariants: 6,
  atkBase: 12,
  atkVariants: 10,
});
export const CARD_STAT_RANGES = Object.freeze({
  hpMin: CARD_STATS.hpBase,
  hpMax: CARD_STATS.hpBase + CARD_STATS.hpStep * (CARD_STATS.hpVariants - 1),
  atkMin: CARD_STATS.atkBase,
  atkMax: CARD_STATS.atkBase + CARD_STATS.atkVariants - 1,
});

export const CARD_SPEC = Object.freeze({
  width: 1500,
  height: 2100,
  aspect: 5 / 7,
  widthInches: 2.5,
  heightInches: 3.5,
  dpi: 600,
  thumbWidth: 450,
  thumbHeight: 630,
  artMaxEdge: 1200,
  markerPanelSize: 640,
  markerSquareSize: 520,
});

export const PRINT_SPEC = Object.freeze({
  // A4 at 300 DPI
  pageWidth: 2480,
  pageHeight: 3508,
  dpi: 300,
  // 2.5 x 3.5 in at 300 DPI
  cardWidth: 750,
  cardHeight: 1050,
});

export const MARKER_SPEC = Object.freeze({
  minId: 0,
  maxId: 4095,
  count: 4096,
  // Quiet zone around standalone marker images, as a fraction of the black square size.
  imageQuietZone: 0.15,
  imageSize: 1024,
});

export const THEME_IDS = Object.freeze(['ember', 'tide', 'verdant', 'void']);

export const MODNET_MODEL_ID = 'Xenova/modnet';

export const OPENROUTER_DEFAULT_BASE_URL = 'https://openrouter.ai/api/v1';
export const OPENROUTER_REDRAW_TIMEOUT_MS = 180_000;
export const OPENROUTER_CAPABILITY_TTL_MS = 10 * 60_000;
export const REDRAW_MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024;

export const JOB_STATUS = Object.freeze({
  queued: 'queued',
  running: 'running',
  done: 'done',
  failed: 'failed',
});

function parsePositiveInt(value, fallback) {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function parseBoundedInt(value, fallback, { min, max }) {
  const n = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function loadConfig(env = process.env, overrides = {}) {
  const storageDir = path.resolve(overrides.storageDir ?? env.STORAGE_DIR ?? path.join(ROOT_DIR, 'storage'));
  const publicDir = path.resolve(overrides.publicDir ?? env.PUBLIC_DIR ?? path.join(ROOT_DIR, 'public', 'build'));
  const nodeEnv = env.NODE_ENV ?? 'development';

  const rateLimitEnabled = overrides.rateLimitEnabled ?? (nodeEnv !== 'test');
  const recentMaxLimit = parseBoundedInt(overrides.recentMaxLimit ?? env.RECENT_MAX_LIMIT, RECENT_MAX_LIMIT, {
    min: 1,
    max: RECENT_HARD_MAX_LIMIT,
  });
  const recentDefaultLimit = parseBoundedInt(
    overrides.recentDefaultLimit ?? env.RECENT_DEFAULT_LIMIT,
    Math.min(RECENT_DEFAULT_LIMIT, recentMaxLimit),
    { min: 1, max: recentMaxLimit },
  );

  return {
    rootDir: ROOT_DIR,
    nodeEnv,
    port: parsePositiveInt(env.PORT, 3000),
    host: env.HOST || '0.0.0.0',
    storageDir,
    publicDir,
    uploadsDir: path.join(storageDir, 'uploads'),
    cardsDir: path.join(storageDir, 'cards'),
    modelsDir: path.resolve(overrides.modelsDir ?? env.MODELS_DIR ?? path.join(storageDir, 'models')),
    databasePath: overrides.databasePath ?? env.DATABASE_PATH ?? path.join(storageDir, 'draw-to-life.sqlite'),
    maxUploadBytes: MAX_UPLOAD_BYTES,
    maxUploadEdge: MAX_UPLOAD_EDGE,
    maxImagePixels: MAX_IMAGE_PIXELS,
    recentDefaultLimit,
    recentMaxLimit,
    cardsPageMaxLimit: CARDS_PAGE_MAX_LIMIT,
    trustProxy: env.TRUST_PROXY === '1' || nodeEnv === 'production' ? 1 : false,
    rateLimit: {
      enabled: rateLimitEnabled,
      windowMs: 10 * 60_000,
      limit: parsePositiveInt(overrides.rateLimitMax ?? env.RATE_LIMIT_MAX, 120),
    },
    openrouter: {
      apiKey: overrides.openrouterApiKey ?? env.OPENROUTER_API_KEY ?? '',
      model: overrides.openrouterRedrawModel ?? env.OPENROUTER_REDRAW_MODEL ?? '',
      baseUrl: overrides.openrouterBaseUrl ?? env.OPENROUTER_BASE_URL ?? OPENROUTER_DEFAULT_BASE_URL,
      timeoutMs: parsePositiveInt(env.OPENROUTER_TIMEOUT_MS, OPENROUTER_REDRAW_TIMEOUT_MS),
    },
    modnet: {
      modelId: MODNET_MODEL_ID,
    },
    jobs: {
      // Tests can opt out of automatic queue draining.
      autoStart: overrides.jobAutoStart ?? true,
    },
  };
}
