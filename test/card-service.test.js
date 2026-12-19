import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { computeCardLayout, renderCardPng } from '../src/card-service.js';
import { CARD_DPI, CARD_LAYOUT_MM } from '../src/config.js';

const mmToPx = (mm) => Math.round((mm / 25.4) * CARD_DPI);

test('card layout keeps the target aspect ratio and places the QR outside it', () => {
  const layout = computeCardLayout(1200, 800);
  assert.equal(layout.cardWidth, mmToPx(CARD_LAYOUT_MM.width));
  assert.equal(layout.cardHeight, mmToPx(CARD_LAYOUT_MM.height));

  const expectedWidth = mmToPx(CARD_LAYOUT_MM.targetWidth);
  assert.equal(layout.target.width, expectedWidth);
  assert.ok(Math.abs(layout.target.height - Math.round((expectedWidth * 800) / 1200)) <= 1);

  assert.ok(layout.target.x >= 0 && layout.target.x + layout.target.width <= layout.cardWidth);
  assert.ok(layout.qr.y >= layout.target.y + layout.target.height, 'QR must start below the target');
  assert.ok(layout.qr.y + layout.qr.size <= layout.cardHeight);
  assert.ok(layout.qr.x >= 0 && layout.qr.x + layout.qr.size <= layout.cardWidth);
  assert.ok(layout.title.y - layout.title.fontSize >= 0);
  assert.ok(layout.rule.y > layout.target.y + layout.target.height && layout.rule.y < layout.qr.y);
});

test('card layout rejects targets too tall for the page', () => {
  assert.throws(() => computeCardLayout(400, 1600), /overflow/);
  assert.throws(() => computeCardLayout(0, 800), /positive/);
});

test('renderCardPng produces a 300 DPI PNG of the expected size', async () => {
  const marker = await sharp({
    create: { width: 120, height: 80, channels: 3, background: '#1d3557' },
  }).png().toBuffer();

  const card = await renderCardPng({
    targetImage: marker,
    targetWidth: 120,
    targetHeight: 80,
    qrText: 'https://example.test/ar/marker',
  });
  const metadata = await sharp(card).metadata();
  const expected = computeCardLayout(120, 80);

  assert.equal(metadata.format, 'png');
  assert.equal(metadata.width, expected.cardWidth);
  assert.equal(metadata.height, expected.cardHeight);
  assert.equal(metadata.density, CARD_DPI);
  assert.ok(card.length > 1000);
});
