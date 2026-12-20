// Orchestrates the optional AI idle animation stage:
// processed character -> vision LLM motion plan -> OpenRouter image model GIF
// -> validated transparent PNG frames + manifest -> experience record.
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {
  ANIMATIONS_DIR,
  ANIMATION_FRAME_COUNT,
  ANIMATION_FRAME_DURATION_MS,
  ANIMATION_IMAGE_TIMEOUT_MS,
  ANIMATION_MAX_CHARACTER_BYTES,
  ANIMATION_MAX_FRAME_DIMENSION,
  ANIMATION_MAX_FRAMES,
  ANIMATION_MAX_RESPONSE_BYTES,
  ANIMATION_MIN_FRAMES,
  ANIMATION_STATUS,
  ANIMATION_VISION_TIMEOUT_MS,
  OPENROUTER_API_KEY,
  OPENROUTER_DATA_COLLECTION,
  OPENROUTER_IMAGE_COMPLEXITY,
  OPENROUTER_IMAGE_MODEL,
  OPENROUTER_IMAGE_QUALITY,
  OPENROUTER_VISION_MODEL,
  OPENROUTER_ZDR,
} from './config.js';
import { experiencePaths, getExperience, updateExperience } from './experience-store.js';
import {
  OpenRouterError,
  requestAnimationBrief,
  requestAnimationGif,
} from './openrouter-client.js';

export class AnimationError extends Error {
  constructor(message, kind = 'animation') {
    super(message);
    this.name = 'AnimationError';
    this.kind = kind;
  }
}

const SUPPORTED_ASPECT_RATIOS = Object.freeze({
  '1:1': 1,
  '4:3': 4 / 3,
  '3:4': 3 / 4,
  '3:2': 3 / 2,
  '2:3': 2 / 3,
  '16:9': 16 / 9,
  '9:16': 9 / 16,
});

const MIN_PROMPT_LENGTH = 20;
const MAX_PROMPT_LENGTH = 1500;
const MAX_SUMMARY_LENGTH = 240;
const GIF_MAGIC = ['GIF87a', 'GIF89a'];
// Requested long edge of each GIF frame. 768 px is a multiple of 16, stays
// within GPT Image's 4x2 sheet budget for 8 frames, and still downsamples
// cleanly to the 512 px-class AR frames.
const GIF_FRAME_LONG_EDGE = 768;
const GIF_FRAME_EDGE_STEP = 16;
// Visible alpha threshold used to detect a character touching a frame edge.
const FRAME_FOREGROUND_ALPHA = 16;
// A pixel counts as changed when its RGBA channels move by more than this sum.
const FRAME_MOTION_PIXEL_DELTA = 24;
// Reject near-static outputs that would look like duplicate frames in AR.
const MIN_MOTION_PIXEL_FRACTION = 0.002;
const SAFE_MARGIN_PERCENT = 15;

export function chooseAspectRatio(width, height) {
  if (!(width > 0) || !(height > 0)) return '1:1';
  const ratio = width / height;
  let best = '1:1';
  let bestDistance = Infinity;
  for (const [label, value] of Object.entries(SUPPORTED_ASPECT_RATIOS)) {
    const distance = Math.abs(Math.log(ratio) - Math.log(value));
    if (distance < bestDistance) {
      best = label;
      bestDistance = distance;
    }
  }
  return best;
}

// GIF output takes an explicit per-frame pixel size with both edges multiples
// of 16, rather than an aspect-ratio name.
export function chooseAnimationFrameSize(aspectRatio) {
  const ratio = SUPPORTED_ASPECT_RATIOS[aspectRatio] ?? 1;
  const longRatio = Math.max(ratio, 1 / ratio);
  const shortEdge = Math.max(
    GIF_FRAME_EDGE_STEP,
    Math.round((GIF_FRAME_LONG_EDGE / longRatio) / GIF_FRAME_EDGE_STEP) * GIF_FRAME_EDGE_STEP,
  );
  return ratio >= 1
    ? `${GIF_FRAME_LONG_EDGE}x${shortEdge}`
    : `${shortEdge}x${GIF_FRAME_LONG_EDGE}`;
}

export function parseAnimationBrief(content) {
  if (typeof content !== 'string' || content.trim().length === 0) {
    throw new AnimationError('AI planner returned no animation plan.', 'invalid_brief');
  }
  let raw = content.trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) raw = fenced[1].trim();
  if (!raw.startsWith('{')) {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) raw = raw.slice(start, end + 1);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new AnimationError('AI planner returned an unreadable animation plan.', 'invalid_brief');
  }
  const imagePrompt = String(parsed?.imagePrompt ?? parsed?.prompt ?? '').trim().replace(/\s+/g, ' ');
  const summary = String(parsed?.summary ?? '').trim().replace(/\s+/g, ' ').slice(0, MAX_SUMMARY_LENGTH);
  if (imagePrompt.length < MIN_PROMPT_LENGTH || imagePrompt.length > MAX_PROMPT_LENGTH) {
    throw new AnimationError('AI planner returned an unusable animation prompt.', 'invalid_brief');
  }
  return { summary, imagePrompt };
}

export function buildAnimationImagePrompt(imagePrompt, { frameCount, frameDurationMs }) {
  const motion = String(imagePrompt ?? '').trim().replace(/\s+/g, ' ');
  if (!motion) throw new AnimationError('Animation prompt is empty.', 'invalid_prompt');
  return [
    `Create a looping idle animation GIF with exactly ${frameCount} frames at ${frameDurationMs} ms per frame.`,
    `Animate the attached character image. Motion: ${motion}`,
    'One clear, small, in-place loop: start in the resting pose, perform the motion, and return to the same resting pose. The first and last frames should match so the loop has no jump.',
    'Locked camera: no cuts, no zoom, no pan. Keep the character the same size, proportions, line weight, colors, shapes and identity in every frame.',
    `Keep the character centered with its feet/base at the same position and scale, and leave at least ${SAFE_MARGIN_PERCENT}% empty transparent margin on every side in every frame; nothing may touch or cross the frame edges.`,
    'Flat 2D cartoon illustration exactly like the reference. Transparent background that stays empty in every frame: no white/checker background, no ground, no shadow, no text, no frame, no extra objects.',
  ].join(' ');
}

function animationFileName(index) {
  return `frame-${index}.webp`;
}

function borderHasForeground(data, width, height, alphaThreshold = FRAME_FOREGROUND_ALPHA) {
  const pixelIsVisible = (x, y) => data[(y * width + x) * 4 + 3] > alphaThreshold;
  for (let x = 0; x < width; x += 1) {
    if (pixelIsVisible(x, 0) || pixelIsVisible(x, height - 1)) return true;
  }
  for (let y = 1; y < height - 1; y += 1) {
    if (pixelIsVisible(0, y) || pixelIsVisible(width - 1, y)) return true;
  }
  return false;
}

function frameMotionFraction(previous, current) {
  const { width, height } = previous.info;
  const a = previous.data;
  const b = current.data;
  let changed = 0;
  for (let i = 0; i < a.length; i += 4) {
    // Hidden RGB values under fully transparent pixels are irrelevant.
    if (a[i + 3] <= FRAME_FOREGROUND_ALPHA && b[i + 3] <= FRAME_FOREGROUND_ALPHA) continue;
    const delta = Math.abs(a[i] - b[i])
      + Math.abs(a[i + 1] - b[i + 1])
      + Math.abs(a[i + 2] - b[i + 2])
      + Math.abs(a[i + 3] - b[i + 3]);
    if (delta > FRAME_MOTION_PIXEL_DELTA) changed += 1;
  }
  return changed / (width * height);
}

/**
 * Decodes an animated GIF into normalized transparent PNG frames.
 * @param {Buffer} gifBuffer
 */
export async function decodeAnimationGif(gifBuffer, {
  maxFrames = ANIMATION_MAX_FRAMES,
  maxDimension = ANIMATION_MAX_FRAME_DIMENSION,
} = {}) {
  if (!Buffer.isBuffer(gifBuffer) || gifBuffer.length < 6) {
    throw new AnimationError('AI animation returned an empty file.', 'invalid_gif');
  }
  if (gifBuffer.length > ANIMATION_MAX_RESPONSE_BYTES) {
    throw new AnimationError('AI animation file is too large.', 'too_large');
  }
  const magic = gifBuffer.subarray(0, 6).toString('ascii');
  if (!GIF_MAGIC.includes(magic)) {
    throw new AnimationError('AI animation did not return an animated GIF.', 'invalid_gif');
  }
  let metadata;
  try {
    metadata = await sharp(gifBuffer, { animated: true }).metadata();
  } catch {
    throw new AnimationError('AI animation GIF is unreadable.', 'invalid_gif');
  }
  const pages = metadata.pages ?? 1;
  if (pages < ANIMATION_MIN_FRAMES) {
    throw new AnimationError('AI animation returned only one frame.', 'too_few_frames');
  }
  if (pages > maxFrames) {
    throw new AnimationError('AI animation returned too many frames.', 'too_many_frames');
  }

  const frames = [];
  let width = 0;
  let height = 0;
  let previousRaw = null;
  let maxMotionFraction = 0;
  for (let page = 0; page < pages; page += 1) {
    let raw;
    try {
      raw = await sharp(gifBuffer, { page, pages: 1 })
        .ensureAlpha()
        .resize({ width: maxDimension, height: maxDimension, fit: 'inside', withoutEnlargement: true })
        .raw()
        .toBuffer({ resolveWithObject: true });
    } catch {
      throw new AnimationError('Could not read an animation frame.', 'invalid_gif');
    }
    if (page === 0) {
      width = raw.info.width;
      height = raw.info.height;
      if (!(width >= 16) || !(height >= 16)) {
        throw new AnimationError('AI animation frames are too small.', 'invalid_gif');
      }
    } else if (raw.info.width !== width || raw.info.height !== height) {
      try {
        raw = await sharp(raw.data, {
          raw: { width: raw.info.width, height: raw.info.height, channels: raw.info.channels },
        })
          .resize({ width, height, fit: 'fill', background: { r: 0, g: 0, b: 0, alpha: 0 } })
          .ensureAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
      } catch {
        throw new AnimationError('Could not read an animation frame.', 'invalid_gif');
      }
    }

    let minAlpha = 255;
    let maxAlpha = 0;
    for (let i = 3; i < raw.data.length; i += 4) {
      const alpha = raw.data[i];
      if (alpha < minAlpha) minAlpha = alpha;
      if (alpha > maxAlpha) maxAlpha = alpha;
    }
    if (minAlpha === 255) {
      throw new AnimationError('AI animation frames have an opaque background.', 'opaque');
    }
    if (maxAlpha < 128) {
      throw new AnimationError('AI animation frames are empty.', 'empty');
    }
    if (borderHasForeground(raw.data, raw.info.width, raw.info.height)) {
      throw new AnimationError('AI animation cropped the character at a frame edge. Please try again.', 'cropped');
    }
    // Compare source pixels, not lossy WebP re-encodes, so codec noise cannot
    // pass as motion and identical GIF pages are reliably rejected.
    if (previousRaw) {
      maxMotionFraction = Math.max(maxMotionFraction, frameMotionFraction(previousRaw, raw));
    }
    previousRaw = raw;

    let png;
    try {
      png = await sharp(raw.data, {
        raw: { width, height, channels: raw.info.channels },
      })
        .webp({ quality: 82, alphaQuality: 92, effort: 4 })
        .toBuffer();
    } catch {
      throw new AnimationError('Could not inspect an animation frame.', 'invalid_gif');
    }
    frames.push(png);
  }
  if (maxMotionFraction < MIN_MOTION_PIXEL_FRACTION) {
    throw new AnimationError('AI animation produced duplicate frames with no visible motion. Please try again.', 'static');
  }
  return { width, height, frameCount: frames.length, frames };
}

export function safeAnimationError(error) {
  if (error instanceof AnimationError) return error.message;
  if (error instanceof OpenRouterError) {
    if (error.kind === 'config') return 'AI animation is not configured.';
    if (error.kind === 'timeout') return 'AI animation took too long. Please try again.';
    if (error.kind === 'network') return 'Could not reach the AI animation service. Please try again.';
    if (['auth', 'credits', 'rate_limit'].includes(error.kind)) {
      return 'AI animation service is temporarily unavailable. Please try again later.';
    }
  }
  return 'Could not create AI animation. Please try again.';
}

export function toPublicAnimation(record) {
  const status = record.animationStatus ?? ANIMATION_STATUS.idle;
  const payload = { status };
  if (status === ANIMATION_STATUS.failed && record.animationError) {
    payload.error = record.animationError;
  }
  if (status === ANIMATION_STATUS.ready && record.animation) {
    const animation = record.animation;
    payload.version = animation.version;
    payload.fps = animation.fps;
    payload.frameDurationMs = animation.frameDurationMs;
    payload.frameCount = animation.frameCount;
    payload.width = animation.width;
    payload.height = animation.height;
    payload.frames = animation.frames.map(
      (file) => `/media/animations/${record.id}/${file}?v=${animation.version}`,
    );
  }
  return payload;
}

export async function generateExperienceAnimation(id, options = {}) {
  const record = await getExperience(id);
  if (!record) throw new AnimationError('Experience not found.', 'not_found');
  if (record.status !== 'ready') {
    throw new AnimationError('The experience must be ready before creating AI animation.', 'not_ready');
  }
  const apiKey = options.apiKey ?? OPENROUTER_API_KEY;
  if (!apiKey) throw new AnimationError('AI animation is not configured.', 'config');

  const fetchImpl = options.fetchImpl ?? fetch;
  const requestBrief = options.requestBrief ?? requestAnimationBrief;
  const requestGif = options.requestGif ?? requestAnimationGif;
  const decodeGif = options.decodeGif ?? decodeAnimationGif;
  const frameCount = options.frameCount ?? ANIMATION_FRAME_COUNT;
  const frameDurationMs = options.frameDurationMs ?? ANIMATION_FRAME_DURATION_MS;
  const visionModel = options.visionModel ?? OPENROUTER_VISION_MODEL;
  const imageModel = options.imageModel ?? OPENROUTER_IMAGE_MODEL;
  const imageQuality = options.imageQuality ?? OPENROUTER_IMAGE_QUALITY;
  const imageComplexity = options.imageComplexity ?? OPENROUTER_IMAGE_COMPLEXITY;
  const dataCollection = options.dataCollection ?? OPENROUTER_DATA_COLLECTION;
  const zdr = options.zdr ?? OPENROUTER_ZDR;
  const animationsDir = options.animationsDir ?? ANIMATIONS_DIR;

  await updateExperience(id, { animationStatus: ANIMATION_STATUS.generating, animationError: null });
  try {
    const characterPng = await readFile(experiencePaths(id).character);
    if (characterPng.length > ANIMATION_MAX_CHARACTER_BYTES) {
      throw new AnimationError('Character image is too large for AI animation.', 'too_large');
    }
    const meta = await sharp(characterPng).metadata();
    const aspectRatio = chooseAspectRatio(meta.width, meta.height);
    const frameSize = chooseAnimationFrameSize(aspectRatio);

    const briefResult = await requestBrief({
      characterPng,
      apiKey,
      model: visionModel,
      fetchImpl,
      timeoutMs: ANIMATION_VISION_TIMEOUT_MS,
    });
    const brief = parseAnimationBrief(briefResult.content);
    const prompt = buildAnimationImagePrompt(brief.imagePrompt, { frameCount, frameDurationMs });
    const gifResult = await requestGif({
      characterPng,
      prompt,
      apiKey,
      model: imageModel,
      quality: imageQuality,
      complexity: imageComplexity,
      aspectRatio,
      frameSize,
      frameCount,
      frameDurationMs,
      dataCollection,
      zdr,
      fetchImpl,
      timeoutMs: ANIMATION_IMAGE_TIMEOUT_MS,
    });
    const decoded = await decodeGif(gifResult.gifBuffer, {
      maxFrames: ANIMATION_MAX_FRAMES,
      maxDimension: ANIMATION_MAX_FRAME_DIMENSION,
    });

    const targetDir = path.join(animationsDir, id);
    const tempDir = `${targetDir}.tmp-${process.pid}-${Date.now()}`;
    await mkdir(tempDir, { recursive: true });
    try {
      for (let index = 0; index < decoded.frames.length; index += 1) {
        await writeFile(path.join(tempDir, animationFileName(index)), decoded.frames[index]);
      }
      const manifest = {
        version: Date.now(),
        frameCount: decoded.frameCount,
        fps: Number((1000 / frameDurationMs).toFixed(2)),
        frameDurationMs,
        width: decoded.width,
        height: decoded.height,
        frames: decoded.frames.map((_, index) => animationFileName(index)),
        generatedAt: new Date().toISOString(),
      };
      await writeFile(
        path.join(tempDir, 'manifest.json'),
        `${JSON.stringify({ ...manifest, summary: brief.summary }, null, 2)}\n`,
        'utf8',
      );
      await rm(targetDir, { recursive: true, force: true });
      await rename(tempDir, targetDir);
      return await updateExperience(id, {
        animationStatus: ANIMATION_STATUS.ready,
        animationError: null,
        animation: manifest,
        animationMeta: {
          visionModel,
          imageModel,
          imageQuality,
          imageComplexity,
          frameSize,
          summary: brief.summary,
          cost: gifResult.usage?.cost ?? null,
        },
      });
    } catch (error) {
      await rm(tempDir, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
  } catch (error) {
    try {
      await updateExperience(id, {
        animationStatus: ANIMATION_STATUS.failed,
        animationError: safeAnimationError(error),
      });
    } catch {
      // Preserve the original error if the record disappeared.
    }
    throw error;
  }
}
