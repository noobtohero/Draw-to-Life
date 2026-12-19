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

test('parseSourceKind defaults to paper and rejects unknown options', () => {
  assert.equal(parseSourceKind(undefined), 'paper');
  assert.equal(parseSourceKind(''), 'paper');
  assert.equal(parseSourceKind('paper'), 'paper');
  assert.equal(parseSourceKind('transparent'), 'transparent');
  assert.throws(() => parseSourceKind('magic'), ExperienceValidationError);
});

test('normalizeDrawingUpload rejects unreadable, unsupported, tiny and animated images', async () => {
  await assert.rejects(
    normalizeDrawingUpload(Buffer.from('this is not an image'), 'paper'),
    /not a readable PNG or JPEG/,
  );

  const webp = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#ff0000' } })
    .webp().toBuffer();
  await assert.rejects(normalizeDrawingUpload(webp, 'paper'), /Unsupported image type/);

  const tiny = await opaquePng(16, 16);
  await assert.rejects(normalizeDrawingUpload(tiny, 'paper'), /too small/);

  await assert.rejects(normalizeDrawingUpload(Buffer.alloc(0), 'paper'), /No drawing file/);
});

test('paper uploads normalize to opaque PNG within the source size limit', async () => {
  const jpeg = await sharp({ create: { width: 200, height: 150, channels: 3, background: '#f2e8cf' } })
    .jpeg().toBuffer();
  const normalized = await normalizeDrawingUpload(jpeg, 'paper');
  const metadata = await sharp(normalized).metadata();
  assert.equal(metadata.format, 'png');
  assert.equal(metadata.width, 200);
  assert.equal(metadata.height, 150);
  assert.equal((await sharp(normalized).stats()).isOpaque, true);
});

test('transparent mode accepts real transparency and rejects opaque PNGs', async () => {
  const opaque = await opaquePng(64, 64, '#ff0000');
  await assert.rejects(
    normalizeDrawingUpload(opaque, 'transparent'),
    /no transparent background/,
  );

  const transparent = await sharp({
    create: { width: 80, height: 80, channels: 4, background: { r: 42, g: 157, b: 143, alpha: 0.5 } },
  }).png().toBuffer();
  const normalized = await normalizeDrawingUpload(transparent, 'transparent');
  const metadata = await sharp(normalized).metadata();
  assert.equal(metadata.format, 'png');
  assert.equal(metadata.hasAlpha, true);
  assert.equal((await sharp(normalized).stats()).isOpaque, false);
});
