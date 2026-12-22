import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {
  ExperienceValidationError,
  normalizeDrawingUpload,
  parseSourceKind,
} from '../src/experience-service.js';

const opaquePng = (width = 64, height = 64, background = '#ffffff') => sharp({
  create: { width, height, channels: 4, background },
}).png().toBuffer();

const transparentPng = (width = 100, height = 100) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
  <circle cx="${width / 2}" cy="${height / 2}" r="${width / 3}" fill="#2a9d8f"/>
</svg>`)).png().toBuffer();

test('parseSourceKind defaults to auto and rejects unknown options', () => {
  assert.equal(parseSourceKind(undefined), 'auto');
  assert.equal(parseSourceKind(''), 'auto');
  assert.equal(parseSourceKind('auto'), 'auto');
  assert.equal(parseSourceKind('paper'), 'paper');
  assert.equal(parseSourceKind('transparent'), 'transparent');
  assert.throws(() => parseSourceKind('magic'), ExperienceValidationError);
});

test('normalizeDrawingUpload rejects unreadable, unsupported, tiny and animated images', async () => {
  await assert.rejects(
    normalizeDrawingUpload(Buffer.from('this is not an image'), 'auto'),
    /not a readable PNG or JPEG/,
  );

  const webp = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#ff0000' } })
    .webp().toBuffer();
  await assert.rejects(normalizeDrawingUpload(webp, 'auto'), /Unsupported image type/);

  const tiny = await opaquePng(16, 16);
  await assert.rejects(normalizeDrawingUpload(tiny, 'auto'), /too small/);

  await assert.rejects(normalizeDrawingUpload(Buffer.alloc(0), 'auto'), /No drawing file/);
});

test('paper uploads normalize to opaque PNG within the source size limit', async () => {
  const jpeg = await sharp({ create: { width: 200, height: 150, channels: 3, background: '#f2e8cf' } })
    .jpeg().toBuffer();
  const normalized = await normalizeDrawingUpload(jpeg, 'paper');
  assert.equal(normalized.sourceKind, 'paper');
  const metadata = await sharp(normalized.buffer).metadata();
  assert.equal(metadata.format, 'png');
  assert.equal(metadata.width, 200);
  assert.equal(metadata.height, 150);
  assert.equal((await sharp(normalized.buffer).stats()).isOpaque, true);
});

test('transparent mode accepts real transparency and rejects opaque PNGs', async () => {
  const opaque = await opaquePng(64, 64, '#ff0000');
  await assert.rejects(
    normalizeDrawingUpload(opaque, 'transparent'),
    /no transparent background/,
  );

  const transparent = await transparentPng(80, 80);
  const normalized = await normalizeDrawingUpload(transparent, 'transparent');
  assert.equal(normalized.sourceKind, 'transparent');
  const metadata = await sharp(normalized.buffer).metadata();
  assert.equal(metadata.format, 'png');
  assert.equal(metadata.hasAlpha, true);
  assert.equal((await sharp(normalized.buffer).stats()).isOpaque, false);
});

test('auto mode detects transparent PNGs and treats opaque images as paper', async () => {
  const transparent = await normalizeDrawingUpload(await transparentPng(), 'auto');
  assert.equal(transparent.sourceKind, 'transparent');
  assert.equal((await sharp(transparent.buffer).stats()).isOpaque, false);

  const jpeg = await sharp({ create: { width: 120, height: 80, channels: 3, background: '#f2e8cf' } })
    .jpeg().toBuffer();
  const opaqueJpeg = await normalizeDrawingUpload(jpeg, 'auto');
  assert.equal(opaqueJpeg.sourceKind, 'paper');
  assert.equal((await sharp(opaqueJpeg.buffer).stats()).isOpaque, true);

  // A PNG with only a negligible transparent corner is not treated as prepared art.
  const almostOpaqueSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">
    <rect width="200" height="200" fill="#ffffff"/>
    <rect x="0" y="0" width="4" height="4" fill="none"/>
  </svg>`;
  const almostOpaque = await sharp(Buffer.from(almostOpaqueSvg)).png().toBuffer();
  const detected = await normalizeDrawingUpload(almostOpaque, 'auto');
  assert.equal(detected.sourceKind, 'paper');
  assert.equal((await sharp(detected.buffer).stats()).isOpaque, true);
});
