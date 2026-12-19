import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import jsQR from 'jsqr';
import { computeCardLayout, renderCardPng } from '../src/card-service.js';
import { CARD_DPI, CARD_LAYOUT_MM } from '../src/config.js';
import { DEFAULT_THEME } from '../src/theme-service.js';

const mmToPx = (mm) => Math.round((mm / 25.4) * CARD_DPI);

test('card layout keeps one target artwork between the title bar and QR box', () => {
  const layout = computeCardLayout(1200, 800);
  assert.equal(layout.cardWidth, mmToPx(CARD_LAYOUT_MM.width));
  assert.equal(layout.cardHeight, mmToPx(CARD_LAYOUT_MM.height));

  const expectedWidth = mmToPx(CARD_LAYOUT_MM.targetWidth);
  assert.equal(layout.target.width, expectedWidth);
  assert.ok(Math.abs(layout.target.height - Math.round((expectedWidth * 800) / 1200)) <= 1);

  assert.ok(layout.title.y + layout.title.height <= layout.target.y, 'artwork sits below the title');
  assert.ok(layout.target.x >= 0 && layout.target.x + layout.target.width <= layout.cardWidth);
  assert.ok(layout.bottom.y >= layout.target.y + layout.target.height, 'text box sits below the artwork');
  assert.ok(layout.qr.y >= layout.target.y + layout.target.height, 'QR must start below the target');
  assert.ok(layout.qr.y + layout.qr.size <= layout.cardHeight);
  assert.ok(layout.qr.x >= 0 && layout.qr.x + layout.qr.size <= layout.cardWidth);
  assert.ok(layout.bottom.y + layout.bottom.height <= layout.cardHeight);
  assert.ok(layout.title.y >= layout.frame.y);
  assert.ok(layout.instructions.maxCharsPerLine > 20);
  assert.ok(layout.flavor.maxCharsPerLine > 20);
});

test('card layout rejects targets too tall for the page', () => {
  assert.throws(() => computeCardLayout(400, 1600), /overflow/);
  assert.throws(() => computeCardLayout(0, 800), /positive/);
});

test('renderCardPng produces a 300 DPI PNG with the unified artwork and themed frame', async () => {
  const artwork = await sharp({
    create: { width: 120, height: 80, channels: 3, background: '#ff00ff' },
  }).png().toBuffer();

  const card = await renderCardPng({
    targetImage: artwork,
    targetWidth: 120,
    targetHeight: 80,
    qrText: 'https://example.test/ar/marker',
    theme: { ...DEFAULT_THEME, accent: '#ff5500' },
  });
  const metadata = await sharp(card).metadata();
  const expected = computeCardLayout(120, 80);

  assert.equal(metadata.format, 'png');
  assert.equal(metadata.width, expected.cardWidth);
  assert.equal(metadata.height, expected.cardHeight);
  assert.equal(metadata.density, CARD_DPI);
  assert.ok(card.length > 1000);

  const { data, info } = await sharp(card).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const centerX = Math.round(expected.target.x + expected.target.width / 2);
  const centerY = Math.round(expected.target.y + expected.target.height / 2);
  const offset = (centerY * info.width + centerX) * info.channels;
  assert.ok(data[offset] > 200, `artwork red channel at target center (${data[offset]})`);
  assert.ok(data[offset + 1] < 80, `artwork green channel at target center (${data[offset + 1]})`);
  assert.ok(data[offset + 2] > 200, `artwork blue channel at target center (${data[offset + 2]})`);

  const qr = jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), info.width, info.height);
  assert.ok(qr, 'QR code should be decodable from the rendered 300 DPI card');
  assert.equal(qr.data, 'https://example.test/ar/marker');
});
