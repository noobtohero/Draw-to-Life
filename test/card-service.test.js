import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { computeCardLayout, renderCardPng } from '../src/card-service.js';
import { CARD_DPI, CARD_LAYOUT_MM } from '../src/config.js';

const mmToPx = (mm) => Math.round((mm / 25.4) * CARD_DPI);

test('card layout keeps the target aspect ratio between the character art and QR box', () => {
  const layout = computeCardLayout(1200, 800);
  assert.equal(layout.cardWidth, mmToPx(CARD_LAYOUT_MM.width));
  assert.equal(layout.cardHeight, mmToPx(CARD_LAYOUT_MM.height));

  const expectedWidth = mmToPx(CARD_LAYOUT_MM.targetWidth);
  assert.equal(layout.target.width, expectedWidth);
  assert.ok(Math.abs(layout.target.height - Math.round((expectedWidth * 800) / 1200)) <= 1);

  assert.ok(layout.art.y + layout.art.height <= layout.target.y, 'art window sits above the marker');
  assert.ok(layout.target.x >= 0 && layout.target.x + layout.target.width <= layout.cardWidth);
  assert.ok(layout.qr.y >= layout.target.y + layout.target.height, 'QR must start below the target');
  assert.ok(layout.qr.y + layout.qr.size <= layout.cardHeight);
  assert.ok(layout.qr.x >= 0 && layout.qr.x + layout.qr.size <= layout.cardWidth);
  assert.ok(layout.bottom.y >= layout.target.y + layout.target.height);
  assert.ok(layout.bottom.y + layout.bottom.height <= layout.cardHeight);
  assert.ok(layout.title.y >= layout.frame.y);
  assert.ok(layout.instructions.maxCharsPerLine > 20);
});

test('card layout rejects targets too tall for the page', () => {
  assert.throws(() => computeCardLayout(400, 1600), /overflow/);
  assert.throws(() => computeCardLayout(0, 800), /positive/);
});

test('renderCardPng produces a 300 DPI PNG including the character image', async () => {
  const marker = await sharp({
    create: { width: 120, height: 80, channels: 3, background: '#1d3557' },
  }).png().toBuffer();
  const character = await sharp({
    create: { width: 40, height: 40, channels: 4, background: { r: 255, g: 0, b: 255, alpha: 1 } },
  }).png().toBuffer();

  const card = await renderCardPng({
    targetImage: marker,
    targetWidth: 120,
    targetHeight: 80,
    qrText: 'https://example.test/ar/marker',
    characterImage: character,
  });
  const metadata = await sharp(card).metadata();
  const expected = computeCardLayout(120, 80);

  assert.equal(metadata.format, 'png');
  assert.equal(metadata.width, expected.cardWidth);
  assert.equal(metadata.height, expected.cardHeight);
  assert.equal(metadata.density, CARD_DPI);
  assert.ok(card.length > 1000);

  const { data, info } = await sharp(card).raw().toBuffer({ resolveWithObject: true });
  const centerX = Math.round(expected.art.inner.x + expected.art.inner.width / 2);
  const centerY = Math.round(expected.art.inner.y + expected.art.inner.height / 2);
  const offset = (centerY * info.width + centerX) * info.channels;
  assert.ok(data[offset] > 200, `character red channel at art center (${data[offset]})`);
  assert.ok(data[offset + 1] < 80, `character green channel at art center (${data[offset + 1]})`);
  assert.ok(data[offset + 2] > 200, `character blue channel at art center (${data[offset + 2]})`);
});
