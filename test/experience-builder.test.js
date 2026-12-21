import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile, rm, stat } from 'node:fs/promises';
import sharp from 'sharp';
import { MARKER_HEIGHT, MARKER_WIDTH } from '../src/marker-service.js';
import { createExperienceFromUpload } from '../src/experience-service.js';
import { experiencePaths, getExperience } from '../src/experience-store.js';
import { buildExperience } from '../src/experience-builder.js';
import { removePaperBackground } from '../src/image-service.js';

const drawingPng = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240">
  <rect width="240" height="240" fill="#f4ecd8"/>
  <circle cx="120" cy="120" r="70" fill="#2a9d8f" stroke="#111111" stroke-width="8"/>
  <circle cx="95" cy="100" r="9" fill="#ffffff" stroke="#111111" stroke-width="4"/>
  <path d="M 88 150 Q 120 176 152 150" fill="none" stroke="#111111" stroke-width="7" stroke-linecap="round"/>
</svg>`)).png().toBuffer();

const plainPaperPng = await sharp({
  create: { width: 160, height: 160, channels: 3, background: '#f5f1e6' },
}).png().toBuffer();

const transparentPng = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180">
  <circle cx="90" cy="90" r="60" fill="#e9c46a" stroke="#111111" stroke-width="6"/>
</svg>`)).png().toBuffer();

const ids = new Set();

async function removeExperienceFiles(id) {
  for (const filePath of Object.values(experiencePaths(id))) {
    await rm(filePath, { force: true });
  }
}

test.afterEach(async () => {
  for (const id of ids) {
    await removeExperienceFiles(id).catch(() => {});
  }
  ids.clear();
});

test('buildExperience prepares character, unique marker and target, then marks ready', async () => {
  const record = await createExperienceFromUpload({ buffer: drawingPng, sourceKind: 'paper' });
  ids.add(record.id);

  let compiledMarker = null;
  const fakeTarget = Buffer.from('fake-compiled-target');
  const ready = await buildExperience(record.id, {
    removeBackground: (source) => removePaperBackground(source),
    compileTarget: async (markerPng) => {
      compiledMarker = markerPng;
      return fakeTarget;
    },
  });

  const paths = experiencePaths(record.id);
  assert.equal(ready.status, 'ready');
  assert.equal(ready.error, null);
  assert.ok(Math.abs(ready.targetAspect - MARKER_WIDTH / MARKER_HEIGHT) < 1e-9);

  const character = await readFile(paths.character);
  const characterMetadata = await sharp(character).metadata();
  assert.equal(characterMetadata.format, 'png');
  assert.equal(characterMetadata.hasAlpha, true);
  assert.equal((await sharp(character).stats()).isOpaque, false);

  const marker = await readFile(paths.marker);
  const markerMetadata = await sharp(marker).metadata();
  assert.equal(markerMetadata.width, MARKER_WIDTH);
  assert.equal(markerMetadata.height, MARKER_HEIGHT);
  assert.ok(compiledMarker && compiledMarker.equals(marker), 'compiler should receive the stored marker');

  assert.ok((await readFile(paths.target)).equals(fakeTarget));
  assert.equal((await getExperience(record.id)).status, 'ready');
  assert.match(ready.theme.accent, /^#[0-9a-f]{6}$/);
  assert.match(ready.theme.accentLight, /^#[0-9a-f]{6}$/);
  assert.match(ready.theme.accentDark, /^#[0-9a-f]{6}$/);
  assert.match(ready.theme.secondary, /^#[0-9a-f]{6}$/);
});

test('transparent uploads skip paper removal and keep their pixels', async () => {
  const record = await createExperienceFromUpload({ buffer: transparentPng, sourceKind: 'transparent' });
  ids.add(record.id);
  const ready = await buildExperience(record.id, {
    compileTarget: async () => Buffer.from('target'),
  });
  assert.equal(ready.status, 'ready');

  const paths = experiencePaths(record.id);
  const source = await readFile(paths.drawing);
  const character = await readFile(paths.character);
  assert.ok(source.equals(character), 'transparent character should be the normalized upload');
  await stat(paths.target);
});

test('plain paper fails safely and records a readable error', async () => {
  const record = await createExperienceFromUpload({ buffer: plainPaperPng, sourceKind: 'paper' });
  ids.add(record.id);

  let compileCalls = 0;
  await assert.rejects(
    buildExperience(record.id, {
      removeBackground: (source) => removePaperBackground(source),
      compileTarget: async () => {
        compileCalls += 1;
        return Buffer.from('target');
      },
    }),
    /No foreground detected/,
  );

  const failed = await getExperience(record.id);
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /No drawing was detected/);
  assert.equal(compileCalls, 0);
  await assert.rejects(stat(experiencePaths(record.id).target), { code: 'ENOENT' });
});

test('experience ids and paths reject traversal attempts', () => {
  assert.throws(() => experiencePaths('../etc'), /Invalid experience id/);
  assert.throws(() => experiencePaths('marker'), /Invalid experience id/);
  assert.ok(path.basename(experiencePaths('0123456789abcdef').record) === '0123456789abcdef.json');
});
