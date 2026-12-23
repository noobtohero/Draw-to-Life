import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { createCutoutService } from '../src/services/cutout.js';

function createService() {
  // The MODNet fallback is never reached by these fixtures; modelsDir is only referenced lazily.
  return createCutoutService({ modelsDir: 'storage/models', modnet: { modelId: 'Xenova/modnet' } });
}

async function decode(buffer) {
  return sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
}

function pixel(raw, width, x, y) {
  const offset = (y * width + x) * 4;
  return [raw[offset], raw[offset + 1], raw[offset + 2], raw[offset + 3]];
}

test('cutout keeps existing transparency for PNG stickers', async () => {
  const width = 80;
  const height = 60;
  const shape = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><circle cx="40" cy="30" r="18" fill="#2563eb"/></svg>`,
  );
  const input = await sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: shape }])
    .png()
    .toBuffer();

  const output = await createService().removeBackground(input);
  const meta = await sharp(output).metadata();
  assert.equal(meta.format, 'png');
  assert.equal(meta.hasAlpha, true);
  assert.equal(meta.width, width);
  assert.equal(meta.height, height);

  const { data, info } = await decode(output);
  const center = pixel(data, info.width, 40, 30);
  assert.ok(center[3] > 240, 'sticker centre stays opaque');
  assert.ok(center[2] > 180 && center[0] < 80, 'sticker colours are preserved');
  const corner = pixel(data, info.width, 1, 1);
  assert.ok(corner[3] < 16, 'sticker background stays transparent');
});

test('cutout flood-fills a uniform paper background from the border', async () => {
  const width = 120;
  const height = 100;
  const paper = { r: 232, g: 220, b: 200 };
  const shape = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <rect x="40" y="20" width="40" height="60" rx="8" fill="#16a34a"/>
      <circle cx="60" cy="50" r="10" fill="#fde047"/>
    </svg>`,
  );
  const input = await sharp({ create: { width, height, channels: 3, background: paper } })
    .composite([{ input: shape }])
    .png()
    .toBuffer();

  const output = await createService().removeBackground(input);
  const meta = await sharp(output).metadata();
  assert.equal(meta.format, 'png');
  assert.equal(meta.hasAlpha, true);
  assert.equal(meta.width, width);
  assert.equal(meta.height, height);

  const { data, info } = await decode(output);
  for (const [x, y] of [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
    [20, 50],
    [100, 50],
  ]) {
    assert.ok(pixel(data, info.width, x, y)[3] < 16, `background pixel (${x},${y}) should be transparent`);
  }
  for (const [x, y] of [
    [45, 50],
    [60, 50],
    [75, 30],
    [60, 75],
  ]) {
    assert.ok(pixel(data, info.width, x, y)[3] > 240, `foreground pixel (${x},${y}) should stay opaque`);
  }
  const foreground = pixel(data, info.width, 60, 50);
  assert.deepEqual(foreground.slice(0, 3), [253, 224, 71], 'foreground colour is preserved');
  const transparent = pixel(data, info.width, 5, 5);
  assert.ok(transparent[0] >= 0 && transparent[0] <= 255, 'output remains a valid RGBA image');
});

test('cutout keeps enclosed paper-coloured holes inside a drawing', async () => {
  const width = 100;
  const height = 100;
  const paper = { r: 240, g: 240, b: 240 };
  const shape = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <rect x="20" y="20" width="60" height="60" fill="#111827"/>
      <rect x="40" y="40" width="20" height="20" fill="#f0f0f0"/>
    </svg>`,
  );
  const input = await sharp({ create: { width, height, channels: 3, background: paper } })
    .composite([{ input: shape }])
    .png()
    .toBuffer();

  const output = await createService().removeBackground(input);
  const { data, info } = await decode(output);
  // Flood fill only reaches background connected to the border, so an enclosed white eye stays opaque.
  assert.ok(pixel(data, info.width, 50, 50)[3] > 240, 'enclosed hole stays part of the character');
  assert.ok(pixel(data, info.width, 10, 10)[3] < 16, 'outer paper is removed');
  assert.ok(pixel(data, info.width, 25, 25)[3] > 240, 'dark shape stays opaque');
});
