import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { cropTransparentCharacter } from '../src/character-crop.js';
import { removeBackgroundForExperience } from '../src/background-removal.js';
import { removeBackgroundWithMl } from '../src/ml-background-removal.js';

function makeRgba(width, height, alphaAt) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      data[offset] = 42;
      data[offset + 1] = 157;
      data[offset + 2] = 143;
      data[offset + 3] = alphaAt(x, y);
    }
  }
  return data;
}

test('cropTransparentCharacter trims to alpha bounds and adds padding', async () => {
  const width = 50;
  const height = 50;
  const rgba = makeRgba(width, height, (x, y) => (x >= 20 && x <= 29 && y >= 15 && y <= 24 ? 255 : 0));
  const result = await cropTransparentCharacter(rgba, width, height, { paddingPx: 3 });
  assert.equal(result.width, 10 + 6);
  assert.equal(result.height, 10 + 6);
  assert.ok(Math.abs(result.foregroundFraction - 100 / 2500) < 1e-9);
  assert.ok(result.buffer.length > 0);
});

test('cropTransparentCharacter rejects empty masks and nearly full masks', async () => {
  const empty = makeRgba(20, 20, () => 0);
  await assert.rejects(
    cropTransparentCharacter(empty, 20, 20, { minForegroundFraction: 0.005 }),
    /No foreground detected/,
  );

  const full = makeRgba(20, 20, () => 255);
  await assert.rejects(
    cropTransparentCharacter(full, 20, 20, { maxForegroundFraction: 0.995 }),
    /did not isolate a foreground/,
  );
});

test('removeBackgroundForExperience uses ML first and falls back to the heuristic', async () => {
  const source = Buffer.from('drawing');
  const mlResult = { buffer: Buffer.from('ml'), mode: 'ml' };
  const heuristicResult = { buffer: Buffer.from('heuristic'), mode: 'heuristic' };
  let heuristicCalls = 0;

  const usedMl = await removeBackgroundForExperience(source, {
    mode: 'auto',
    mlRemover: async () => mlResult,
    heuristicRemover: async () => {
      heuristicCalls += 1;
      return heuristicResult;
    },
  });
  assert.equal(usedMl, mlResult);
  assert.equal(heuristicCalls, 0);

  const fellBack = await removeBackgroundForExperience(source, {
    mode: 'auto',
    mlRemover: async () => {
      throw new Error('model unavailable');
    },
    heuristicRemover: async () => {
      heuristicCalls += 1;
      return heuristicResult;
    },
  });
  assert.equal(fellBack, heuristicResult);
  assert.equal(heuristicCalls, 1);

  await assert.rejects(
    removeBackgroundForExperience(source, {
      mode: 'ml',
      mlRemover: async () => {
        throw new Error('model unavailable');
      },
      heuristicRemover: async () => heuristicResult,
    }),
    /model unavailable/,
  );

  let mlCalls = 0;
  const heuristicOnly = await removeBackgroundForExperience(source, {
    mode: 'heuristic',
    mlRemover: async () => {
      mlCalls += 1;
      return mlResult;
    },
    heuristicRemover: async () => heuristicResult,
  });
  assert.equal(heuristicOnly, heuristicResult);
  assert.equal(mlCalls, 0);
});

test('removeBackgroundWithMl accepts an injected segmenter and crops the RGBA output', async () => {
  const width = 40;
  const height = 30;
  const rgba = makeRgba(width, height, (x, y) => (x >= 10 && x <= 19 && y >= 10 && y <= 19 ? 255 : 0));
  const inputPng = await sharp({ create: { width, height, channels: 3, background: '#ffffff' } })
    .png().toBuffer();
  const result = await removeBackgroundWithMl(inputPng, {
    segmenter: async () => ({ data: rgba, width, height, channels: 4 }),
  });
  // Default trim padding (24px) covers the whole 40x30 frame for a 10x10 subject.
  assert.equal(result.width, width);
  assert.equal(result.height, height);
  assert.ok(result.buffer.length > 0);
  assert.ok(Math.abs(result.foregroundFraction - 100 / (width * height)) < 1e-9);
});
