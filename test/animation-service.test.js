import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import sharp from 'sharp';
import { ANIMATION_STATUS } from '../src/config.js';
import {
  AnimationError,
  buildAnimationImagePrompt,
  chooseAnimationFrameSize,
  chooseAspectRatio,
  decodeAnimationGif,
  generateExperienceAnimation,
  parseAnimationBrief,
  toPublicAnimation,
} from '../src/animation-service.js';
import {
  experiencePaths,
  getExperience,
  saveExperience,
} from '../src/experience-store.js';

const fixtureGif = await readFile(new URL('./fixtures/animation-sample.gif', import.meta.url));
const dinoCharacter = await readFile(new URL('../storage/characters/dino.png', import.meta.url));

test('chooseAspectRatio picks the closest supported ratio', () => {
  assert.equal(chooseAspectRatio(900, 700), '4:3');
  assert.equal(chooseAspectRatio(700, 900), '3:4');
  assert.equal(chooseAspectRatio(1200, 800), '3:2');
  assert.equal(chooseAspectRatio(600, 600), '1:1');
  assert.equal(chooseAspectRatio(0, 100), '1:1');
});

test('chooseAnimationFrameSize returns multiples of 16 within the GIF sheet budget', () => {
  assert.equal(chooseAnimationFrameSize('1:1'), '768x768');
  assert.equal(chooseAnimationFrameSize('4:3'), '768x576');
  assert.equal(chooseAnimationFrameSize('3:4'), '576x768');
  assert.equal(chooseAnimationFrameSize('3:2'), '768x512');
  assert.equal(chooseAnimationFrameSize('2:3'), '512x768');
  assert.equal(chooseAnimationFrameSize('16:9'), '768x432');
  assert.equal(chooseAnimationFrameSize('9:16'), '432x768');
  for (const ratio of ['1:1', '4:3', '3:4', '3:2', '2:3', '16:9', '9:16']) {
    const [width, height] = chooseAnimationFrameSize(ratio).split('x').map(Number);
    assert.equal(width % 16, 0);
    assert.equal(height % 16, 0);
  }
});

test('parseAnimationBrief accepts JSON and fenced JSON, rejects unusable plans', () => {
  const parsed = parseAnimationBrief('{"summary":"Happy dino","imagePrompt":"A gentle looping idle sway of the green dinosaur."}');
  assert.equal(parsed.summary, 'Happy dino');
  assert.match(parsed.imagePrompt, /gentle looping/);

  const fenced = parseAnimationBrief('```json\n{"summary":"x","imagePrompt":"A long enough animation prompt for this character."}\n```');
  assert.match(fenced.imagePrompt, /long enough/);

  assert.throws(() => parseAnimationBrief('not json'), AnimationError);
  assert.throws(() => parseAnimationBrief('{"summary":"x","imagePrompt":"short"}'), AnimationError);
  assert.throws(() => parseAnimationBrief(''), AnimationError);
});

test('buildAnimationImagePrompt includes frame settings and reference instructions', () => {
  const prompt = buildAnimationImagePrompt('Gentle tail sway and breathing.', {
    frameCount: 8,
    frameDurationMs: 180,
  });
  assert.match(prompt, /exactly 8 frames/);
  assert.match(prompt, /180 ms per frame/);
  assert.match(prompt, /Gentle tail sway/);
  assert.match(prompt, /first and last frames should match/);
  assert.match(prompt, /15% empty transparent margin/);
  assert.match(prompt, /Transparent background/);
  assert.match(prompt, /no text/);
});

test('decodeAnimationGif rejects duplicate and cropped animation frames', async () => {
  const transparent = { r: 0, g: 0, b: 0, alpha: 0 };
  const green = { r: 40, g: 180, b: 90, alpha: 1 };
  const makeFrame = (left) => sharp({
    create: { width: 64, height: 64, channels: 4, background: transparent },
  }).composite([{
    input: { create: { width: 20, height: 20, channels: 4, background: green } },
    left,
    top: 22,
  }]).png().toBuffer();

  const duplicateGif = await sharp([await makeFrame(22), await makeFrame(22), await makeFrame(22)], {
    join: { animated: true },
  }).gif({ loop: 0, delay: [180, 180, 180], keepDuplicateFrames: true }).toBuffer();
  await assert.rejects(decodeAnimationGif(duplicateGif), /duplicate frames/);

  const croppedGif = await sharp([await makeFrame(0), await makeFrame(4)], {
    join: { animated: true },
  }).gif({ loop: 0, delay: [180, 180], keepDuplicateFrames: true }).toBuffer();
  await assert.rejects(decodeAnimationGif(croppedGif), /cropped the character/);
});

test('decodeAnimationGif extracts normalized transparent frames', async () => {
  const decoded = await decodeAnimationGif(fixtureGif, { maxFrames: 12, maxDimension: 256 });
  assert.equal(decoded.frameCount, 4);
  assert.equal(decoded.width, 256);
  assert.equal(decoded.height, 192);
  assert.equal(decoded.frames.length, 4);
  for (const frame of decoded.frames) {
    const metadata = await sharp(frame).metadata();
    assert.equal(metadata.format, 'webp');
    assert.equal(metadata.width, 256);
    assert.equal(metadata.height, 192);
    assert.equal((await sharp(frame).stats()).isOpaque, false);
  }

  await assert.rejects(decodeAnimationGif(Buffer.from('not a gif')), /animated GIF/);
  const singleFrame = await sharp({ create: { width: 32, height: 32, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 0.5 } } })
    .gif().toBuffer();
  await assert.rejects(decodeAnimationGif(singleFrame), /only one frame/);
});

test('generateExperienceAnimation writes frames/manifest and marks the record ready', async () => {
  const id = 'abcdef0123456789';
  const now = new Date().toISOString();
  const tempAnimations = await mkdtemp(path.join(os.tmpdir(), 'dtl-animations-'));
  await rm(experiencePaths(id).record, { force: true }).catch(() => {});
  try {
    const paths = experiencePaths(id);
    await rm(paths.record, { force: true });
    await rm(paths.character, { force: true });
    await saveExperience({
      id,
      status: 'ready',
      sourceKind: 'paper',
      createdAt: now,
      updatedAt: now,
      targetAspect: 1.5,
      error: null,
    });
    const { mkdir, writeFile } = await import('node:fs/promises');
    await mkdir(path.dirname(paths.character), { recursive: true });
    await writeFile(paths.character, dinoCharacter);

    const calls = [];
    const fetchImpl = async (url, options) => {
      calls.push({ url, body: JSON.parse(options.body) });
      if (url.endsWith('/chat/completions')) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          arrayBuffer: async () => Buffer.from(JSON.stringify({
            choices: [{
              message: {
                content: JSON.stringify({
                  summary: 'A friendly dinosaur',
                  imagePrompt: 'A gentle happy idle loop with breathing and a small tail sway for the green dinosaur.',
                }),
              },
            }],
          }), 'utf8'),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        arrayBuffer: async () => Buffer.from(JSON.stringify({
          data: [{ b64_json: fixtureGif.toString('base64'), media_type: 'image/gif' }],
          usage: { cost: 0.062 },
        }), 'utf8'),
      };
    };

    const record = await generateExperienceAnimation(id, {
      apiKey: 'test-key',
      fetchImpl,
      animationsDir: tempAnimations,
      imageQuality: 'low',
      imageComplexity: 'high',
    });
    assert.equal(record.animationStatus, ANIMATION_STATUS.ready);
    assert.equal(record.animation.frameCount, 4);
    assert.equal(record.animation.width, 256);
    assert.equal(record.animation.height, 192);
    assert.equal(record.animation.frames.length, 4);
    assert.equal(record.animationMeta.summary, 'A friendly dinosaur');
    assert.equal(record.animationMeta.cost, 0.062);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].body.model, 'google/gemini-2.5-flash-lite');
    assert.equal(calls[1].body.model, 'openai/gpt-image-2.6-flare');
    assert.match(calls[1].body.prompt, /gentle happy idle loop/i);
    assert.equal(calls[1].body.size, '768x576');
    assert.equal(calls[1].body.aspect_ratio, undefined);
    assert.equal(calls[1].body.complexity, undefined);
    assert.deepEqual(calls[1].body.provider, {
      data_collection: 'deny',
      options: { openai: { complexity: 'high' } },
    });
    assert.equal(record.animationMeta.imageComplexity, 'high');
    assert.equal(record.animationMeta.frameSize, '768x576');

    const manifest = JSON.parse(await readFile(path.join(tempAnimations, id, 'manifest.json'), 'utf8'));
    assert.equal(manifest.frameCount, 4);
    assert.match(manifest.frames[0], /frame-0\.webp/);
    await stat(path.join(tempAnimations, id, 'frame-3.webp'));

    const stored = await getExperience(id);
    assert.equal(stored.animationStatus, 'ready');
    const publicAnimation = toPublicAnimation(stored);
    assert.equal(publicAnimation.status, 'ready');
    assert.equal(publicAnimation.frames.length, 4);
    assert.match(publicAnimation.frames[0], new RegExp(`^/media/animations/${id}/frame-0\\.webp\\?v=`));
  } finally {
    await rm(experiencePaths(id).record, { force: true }).catch(() => {});
    await rm(experiencePaths(id).character, { force: true }).catch(() => {});
    await rm(tempAnimations, { recursive: true, force: true }).catch(() => {});
  }
});

test('generateExperienceAnimation records a safe failure without breaking the experience', async () => {
  const id = '1234567890abcdef';
  const now = new Date().toISOString();
  try {
    await saveExperience({
      id,
      status: 'ready',
      sourceKind: 'paper',
      createdAt: now,
      updatedAt: now,
      targetAspect: 1.5,
      error: null,
    });
    const { mkdir, writeFile } = await import('node:fs/promises');
    const characterPath = experiencePaths(id).character;
    await mkdir(path.dirname(characterPath), { recursive: true });
    await writeFile(characterPath, dinoCharacter);

    const fetchImpl = async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      arrayBuffer: async () => Buffer.from(JSON.stringify({
        choices: [{ message: { content: 'not json at all' } }],
      }), 'utf8'),
    });
    await assert.rejects(
      generateExperienceAnimation(id, { apiKey: 'test-key', fetchImpl }),
      AnimationError,
    );
    const stored = await getExperience(id);
    assert.equal(stored.animationStatus, 'failed');
    assert.match(stored.animationError, /unreadable animation plan/);
    assert.equal(stored.status, 'ready');
  } finally {
    await rm(experiencePaths(id).record, { force: true }).catch(() => {});
    await rm(experiencePaths(id).character, { force: true }).catch(() => {});
  }
});
