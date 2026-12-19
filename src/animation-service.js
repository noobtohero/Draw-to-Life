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
    `Create a seamless looping idle animation as an animated GIF with exactly ${frameCount} frames`,
    `and about ${frameDurationMs} ms per frame.`,
    'Use the attached character image as the exact reference: keep the same drawing style, thick/thin line quality, colors, shapes, proportions, face and identity in every frame.',
    `Motion brief: ${motion}`,
    'The loop must start and end comfortably with no jump cut, subtle and friendly, suitable as a WebAR idle animation.',
    'Keep the whole character centered and fully visible with a stable size and position in every frame; no cropping, no zooming, no camera movement.',
    'Flat 2D cartoon illustration exactly like the reference. Transparent background with clean alpha edges, no white/checker background, no ground, no shadow, no text, no frame, no extra objects.',
  ].join(' ');
}

function animationFileName(index) {
  return `frame-${index}.webp`;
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
  for (let page = 0; page < pages; page += 1) {
    let extracted;
    try {
      extracted = await sharp(gifBuffer, { page, pages: 1 })
        .ensureAlpha()
        .resize({ width: maxDimension, height: maxDimension, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82, alphaQuality: 92, effort: 4 })
        .toBuffer({ resolveWithObject: true });
    } catch {
      throw new AnimationError('Could not read an animation frame.', 'invalid_gif');
    }
    let png = extracted.data;
    if (page === 0) {
      width = extracted.info.width;
      height = extracted.info.height;
      if (!(width >= 16) || !(height >= 16)) {
        throw new AnimationError('AI animation frames are too small.', 'invalid_gif');
      }
    } else if (extracted.info.width !== width || extracted.info.height !== height) {
      png = await sharp(png)
        .resize({ width, height, fit: 'fill', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .webp({ quality: 82, alphaQuality: 92, effort: 4 })
        .toBuffer();
    }
    let stats;
    try {
      stats = await sharp(png).stats();
    } catch {
      throw new AnimationError('Could not inspect an animation frame.', 'invalid_gif');
    }
    const alpha = stats.channels[3];
    if (stats.isOpaque) {
      throw new AnimationError('AI animation frames have an opaque background.', 'opaque');
    }
    if (!alpha || alpha.max < 128) {
      throw new AnimationError('AI animation frames are empty.', 'empty');
    }
    frames.push(png);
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
      aspectRatio,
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
