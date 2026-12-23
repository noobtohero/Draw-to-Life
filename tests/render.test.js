import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { CARD_SPEC, PRINT_SPEC } from '../src/config.js';
import { markerMatrix, markerSvg } from '../src/services/marker.js';
import {
  normalizeArt,
  renderCardPng,
  renderCharacter,
  renderMarkerPng,
  renderPrintSheet,
  renderThumb,
} from '../src/services/render/index.js';

async function makeArtworkPng(width = 320, height = 240) {
  const shape = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <circle cx="${width / 2}" cy="${height / 2}" r="${Math.min(width, height) * 0.32}" fill="#e11d48"/>
      <rect x="${width * 0.42}" y="${height * 0.2}" width="${width * 0.16}" height="${height * 0.6}" fill="#facc15"/>
    </svg>`,
  );
  return sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: shape }])
    .png()
    .toBuffer();
}

test('normalizeArt trims transparent borders and returns a data URI', async () => {
  const art = await makeArtworkPng();
  const normalized = await normalizeArt(art);
  assert.ok(normalized.width <= CARD_SPEC.artMaxEdge);
  assert.ok(normalized.height <= CARD_SPEC.artMaxEdge);
  // Trimmed to the painted content instead of the full 320x240 canvas.
  assert.ok(normalized.width < 320);
  assert.ok(normalized.height < 240);
  assert.match(normalized.dataUri, /^data:image\/png;base64,/);
  const meta = await sharp(normalized.buffer).metadata();
  assert.equal(meta.format, 'png');
  assert.equal(meta.hasAlpha, true);
});

test('normalizeArt rejects fully transparent images', async () => {
  const empty = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .png()
    .toBuffer();
  await assert.rejects(() => normalizeArt(empty), /fully transparent/i);
});

test('renderCardPng produces a 1500x2100 card, thumb and print sheet at spec sizes', async () => {
  const art = await normalizeArt(await makeArtworkPng());
  const cardPng = await renderCardPng({
    id: 'abc123def456',
    name: 'มังกรเพลิงทดสอบ',
    flavor: 'คำบรรยายทดสอบสำหรับการ์ดใบนี้',
    theme: 'ember',
    hp: 120,
    atk: 18,
    markerId: 42,
    markerMatrix: markerMatrix(42),
    artDataUri: art.dataUri,
    artWidth: art.width,
    artHeight: art.height,
  });
  const cardMeta = await sharp(cardPng).metadata();
  assert.equal(cardMeta.format, 'png');
  assert.equal(cardMeta.width, CARD_SPEC.width);
  assert.equal(cardMeta.height, CARD_SPEC.height);
  assert.equal(cardMeta.density, CARD_SPEC.dpi);

  const thumb = await renderThumb(cardPng);
  const thumbMeta = await sharp(thumb).metadata();
  assert.equal(thumbMeta.format, 'webp');
  assert.equal(thumbMeta.width, CARD_SPEC.thumbWidth);
  assert.equal(thumbMeta.height, CARD_SPEC.thumbHeight);

  const character = await renderCharacter(art.buffer);
  const characterMeta = await sharp(character).metadata();
  assert.equal(characterMeta.format, 'webp');
  assert.ok(characterMeta.width <= 480 && characterMeta.height <= 480);
  assert.equal(characterMeta.hasAlpha, true);

  const print = await renderPrintSheet(cardPng, { name: 'มังกรเพลิงทดสอบ' });
  const printMeta = await sharp(print).metadata();
  assert.equal(printMeta.format, 'png');
  assert.equal(printMeta.width, PRINT_SPEC.pageWidth);
  assert.equal(printMeta.height, PRINT_SPEC.pageHeight);
  assert.equal(printMeta.density, PRINT_SPEC.dpi);
});

test('renderMarkerPng renders a decodable 5x5 BCH marker with a white quiet zone', async () => {
  const markerId = 1;
  const quietZone = 150;
  const png = await renderMarkerPng(markerSvg(markerId, { quietZone }), 1024);
  const meta = await sharp(png).metadata();
  assert.equal(meta.format, 'png');
  assert.equal(meta.width, 1024);
  assert.equal(meta.height, 1024);

  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const total = 1000 + quietZone * 2;
  const scale = info.width / total;
  const squareStart = quietZone * scale;
  const squareSize = 1000 * scale;
  const dataStart = squareStart + 0.25 * squareSize;
  const cell = (0.5 * squareSize) / 5;
  const luminanceAt = (x, y) => {
    const px = Math.min(info.width - 1, Math.max(0, Math.round(x)));
    const py = Math.min(info.height - 1, Math.max(0, Math.round(y)));
    const offset = (py * info.width + px) * 3;
    return 0.299 * data[offset] + 0.587 * data[offset + 1] + 0.114 * data[offset + 2];
  };

  // Quiet zone and outer black frame.
  assert.ok(luminanceAt(20, 20) > 240, 'quiet zone should be white');
  assert.ok(luminanceAt(squareStart + squareSize * 0.1, squareStart + squareSize * 0.1) < 20, 'outer frame should be black');

  const expected = markerMatrix(markerId);
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 5; col++) {
      const value = luminanceAt(dataStart + (col + 0.5) * cell, dataStart + (row + 0.5) * cell);
      if (expected[row][col] === 1) assert.ok(value < 40, `cell ${row},${col} should be black`);
      else assert.ok(value > 215, `cell ${row},${col} should be white`);
    }
  }
});
