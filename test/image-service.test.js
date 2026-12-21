import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { removePaperBackground, estimatePaperColor } from '../src/image-service.js';

const PAPER = '#f0e6cc';

async function makeDrawingSvg({ width = 280, height = 220 } = {}) {
  // A dark square outline enclosing a white interior on cream paper.
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="${width}" height="${height}" fill="${PAPER}"/>
    <rect x="70" y="50" width="140" height="120" fill="#ffffff" stroke="#1d3557" stroke-width="14"/>
  </svg>`);
}

async function pixelAlpha(pngBuffer, x, y) {
  const { data, info } = await sharp(pngBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const offset = (y * info.width + x) * 4;
  return { alpha: data[offset + 3], r: data[offset], g: data[offset + 1], b: data[offset + 2] };
}

test('paper is erased, outlines and enclosed whites survive', async () => {
  const input = await sharp(await makeDrawingSvg()).png().toBuffer();
  const { buffer, maskBuffer, stats } = await removePaperBackground(input, {
    trimPaddingPx: 24,
    erodePx: 1,
    featherSigma: 0.8,
  });

  const metadata = await sharp(buffer).metadata();
  assert.equal(metadata.hasAlpha, true);
  // Stroke outer box is 154x134 (7px half-stroke around the 140x120 rect), plus
  // 24px padding on each side and a few pixels of feathered alpha spread.
  assert.ok(metadata.width >= 202 && metadata.width <= 208, `unexpected width ${metadata.width}`);
  assert.ok(metadata.height >= 182 && metadata.height <= 188, `unexpected height ${metadata.height}`);

  // Corner lies inside the transparent padding.
  const corner = await pixelAlpha(buffer, 1, 1);
  assert.equal(corner.alpha, 0);

  // Centre is enclosed white and must remain opaque.
  const centre = await pixelAlpha(buffer, Math.floor(metadata.width / 2), Math.floor(metadata.height / 2));
  assert.ok(centre.alpha > 250, `expected opaque interior, got alpha ${centre.alpha}`);
  assert.ok(centre.r > 240 && centre.g > 240 && centre.b > 240);

  // The ink outline stays opaque: walk the middle row from the left edge inward
  // until the dark stroke appears.
  const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const middleY = Math.floor(info.height / 2);
  let outline = null;
  for (let x = 0; x < info.width; x += 1) {
    const offset = (middleY * info.width + x) * 4;
    if (data[offset + 3] > 200 && data[offset] < 90 && data[offset + 1] < 100 && data[offset + 2] < 130) {
      outline = { alpha: data[offset + 3], x };
      break;
    }
  }
  assert.ok(outline, 'expected an opaque dark outline pixel on the middle row');
  assert.ok(outline.x > 24, 'transparent padding should precede the stroke');

  // Soft alpha edge exists (ramp + feather).
  let partial = 0;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] > 0 && data[i] < 255) partial += 1;
  }
  assert.ok(partial > 0, 'expected partially transparent edge pixels');

  assert.ok(stats.erasedFraction > 0.2);
  assert.ok(maskBuffer.length > 0);
});

test('plain paper is rejected', async () => {
  const input = await sharp({
    create: { width: 160, height: 120, channels: 3, background: PAPER },
  }).png().toBuffer();
  await assert.rejects(() => removePaperBackground(input), /No foreground detected/);
});

test('estimatePaperColor is robust to a few stray dark pixels on the border', () => {
  const width = 100;
  const height = 80;
  const data = Buffer.alloc(width * height * 4, 240);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = 240;
    data[i * 4 + 1] = 230;
    data[i * 4 + 2] = 204;
    data[i * 4 + 3] = 255;
  }
  // 10 dark intruders along the top edge.
  for (let x = 0; x < 10; x += 1) {
    data[x * 4] = 10;
    data[x * 4 + 1] = 10;
    data[x * 4 + 2] = 10;
  }
  const paper = estimatePaperColor(data, width, height, 0.05);
  assert.equal(paper.r, 240);
  assert.equal(paper.g, 230);
  assert.equal(paper.b, 204);
});

test('highDistance must exceed lowDistance', async () => {
  const input = await sharp(await makeDrawingSvg()).png().toBuffer();
  await assert.rejects(() => removePaperBackground(input, { lowDistance: 50, highDistance: 50 }), /highDistance/);
});
