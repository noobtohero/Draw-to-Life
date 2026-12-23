import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadConfig, MAX_UPLOAD_BYTES } from '../src/config.js';

const MODELS_DIR = path.resolve('storage/models');
const SILENT_LOGGER = { error() {}, warn() {}, log() {} };
const HEX24 = /^[a-f0-9]{24}$/;
const HEX12 = /^[a-f0-9]{12}$/;

function binaryParser(res, callback) {
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}

function getBinary(app, url) {
  return request(app).get(url).buffer(true).parse(binaryParser);
}

async function makeDrawingPng({ width = 320, height = 240, background = { r: 232, g: 220, b: 200 }, color = '#2563eb' } = {}) {
  const shape = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <ellipse cx="${width / 2}" cy="${height / 2}" rx="${width * 0.22}" ry="${height * 0.28}" fill="${color}"/>
      <circle cx="${width * 0.55}" cy="${height * 0.42}" r="${Math.min(width, height) * 0.08}" fill="#fde047"/>
    </svg>`,
  );
  return sharp({ create: { width, height, channels: 3, background } })
    .composite([{ input: shape }])
    .png()
    .toBuffer();
}

async function uploadImage(app, buffer, filename = 'drawing.png', contentType = 'image/png') {
  return request(app).post('/api/uploads').attach('image', buffer, { filename, contentType });
}

async function createCardFromUpload(app, services, buffer, { name, theme = 'ember', flavor = '' }) {
  const uploadRes = await uploadImage(app, buffer);
  assert.equal(uploadRes.status, 201, JSON.stringify(uploadRes.body));
  const uploadId = uploadRes.body.id;
  const cutoutRes = await request(app).post(`/api/uploads/${uploadId}/cutout`);
  assert.ok([200, 202].includes(cutoutRes.status), JSON.stringify(cutoutRes.body));
  await services.jobService.waitForIdle();
  const jobRes = await request(app).get(`/api/jobs/${cutoutRes.body.id}`);
  assert.equal(jobRes.body.status, 'done', JSON.stringify(jobRes.body));
  const cardRes = await request(app).post('/api/cards').send({ uploadId, jobId: jobRes.body.id, name, flavor, theme });
  return { uploadId, job: jobRes.body, cardRes };
}

async function waitFor(predicate, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return false;
}

test('Draw to Life API end-to-end', async (t) => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'draw-to-life-api-'));
  const publicDir = path.join(tempRoot, 'public');
  await fs.mkdir(publicDir, { recursive: true });
  await fs.writeFile(path.join(publicDir, 'index.html'), '<!doctype html><div id="app">draw-to-life</div>');

  const apps = [];
  function buildApp(overrides = {}, env = {}, options = {}) {
    const storageDir = overrides.storageDir ?? path.join(tempRoot, `storage-${apps.length + 1}`);
    const baseEnv = {
      NODE_ENV: 'test',
      STORAGE_DIR: storageDir,
      MODELS_DIR: MODELS_DIR,
      PUBLIC_DIR: publicDir,
      OPENROUTER_API_KEY: '',
      OPENROUTER_REDRAW_MODEL: '',
      ...env,
    };
    const config = loadConfig(baseEnv, {
      storageDir,
      modelsDir: MODELS_DIR,
      publicDir,
      jobAutoStart: true,
      rateLimitEnabled: false,
      ...overrides,
    });
    const instance = createApp(config, { logger: SILENT_LOGGER, ...options });
    apps.push(instance);
    return { ...instance, config };
  }

  const main = buildApp();

  try {
    await t.test('health, security headers and SPA fallback', async () => {
      const res = await request(main.app).get('/api/health');
      assert.equal(res.status, 200);
      assert.equal(res.body.ok, true);
      assert.equal(res.body.name, 'draw-to-life');
      assert.equal(res.body.version, '0.3.0');
      assert.deepEqual(res.body.capabilities, { redraw: false, redrawModel: null, cutout: true });
      assert.deepEqual(res.body.limits, {
        recentDefault: 12,
        recentMax: 24,
        maxUploadBytes: MAX_UPLOAD_BYTES,
        markerCount: 4096,
        themes: ['ember', 'tide', 'verdant', 'void'],
        stats: { hpMin: 80, hpMax: 130, atkMin: 12, atkMax: 21 },
      });
      assert.equal(res.headers['x-powered-by'], undefined);
      assert.equal(res.headers['x-content-type-options'], 'nosniff');
      assert.equal(res.headers['cross-origin-resource-policy'], 'same-origin');
      assert.match(res.headers['content-security-policy'], /default-src 'self'/);
      assert.match(res.headers['content-security-policy'], /script-src 'self' 'wasm-unsafe-eval'/);
      assert.match(res.headers['content-security-policy'], /img-src 'self' data: blob:/);

      const spa = await request(main.app).get('/cards/anything/print').set('Accept', 'text/html');
      assert.equal(spa.status, 200);
      assert.match(spa.text, /draw-to-life/);
      assert.equal(spa.headers['cache-control'], 'no-cache');

      const unknownApi = await request(main.app).get('/api/does-not-exist');
      assert.equal(unknownApi.status, 404);
      assert.equal(unknownApi.body.error.code, 'NOT_FOUND');
      assert.equal(unknownApi.headers['content-type'], 'application/json; charset=utf-8');

      const badJson = await request(main.app).post('/api/cards').set('Content-Type', 'application/json').send('{not json');
      assert.equal(badJson.status, 400);
      assert.equal(badJson.body.error.code, 'INVALID_JSON');
    });

    await t.test('SPA returns 503 text when the client build is missing', async () => {
      const missingPublicDir = path.join(tempRoot, 'missing-public');
      const missing = buildApp({ publicDir: missingPublicDir }, { PUBLIC_DIR: missingPublicDir });
      const res = await request(missing.app).get('/');
      assert.equal(res.status, 503);
      assert.match(res.text, /Client build not found/);
    });

    let firstUploadId;
    await t.test('upload validation, EXIF stripping and sanitisation', async () => {
      const missing = await request(main.app).post('/api/uploads');
      assert.equal(missing.status, 400);
      assert.equal(missing.body.error.code, 'FILE_REQUIRED');

      const wrongType = await uploadImage(main.app, Buffer.from('hello'), 'note.txt', 'text/plain');
      assert.equal(wrongType.status, 400);
      assert.equal(wrongType.body.error.code, 'UNSUPPORTED_FILE_TYPE');

      const invalid = await uploadImage(main.app, Buffer.from('not really a png'), 'broken.png', 'image/png');
      assert.equal(invalid.status, 400);
      assert.equal(invalid.body.error.code, 'INVALID_IMAGE');

      const huge = await uploadImage(main.app, Buffer.alloc(MAX_UPLOAD_BYTES + 1, 1), 'huge.png', 'image/png');
      assert.equal(huge.status, 413);
      assert.equal(huge.body.error.code, 'FILE_TOO_LARGE');

      // JPEG with EXIF metadata and oversized dimensions.
      const jpeg = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: '#dc2626' } })
        .jpeg()
        .withMetadata({ exif: { IFD0: { Copyright: 'Test Owner', ImageDescription: 'private note' } } })
        .toBuffer();
      assert.ok((await sharp(jpeg).metadata()).exif, 'fixture really contains EXIF');
      const jpegRes = await uploadImage(main.app, jpeg, 'photo.jpg', 'image/jpeg');
      assert.equal(jpegRes.status, 201, JSON.stringify(jpegRes.body));
      assert.match(jpegRes.body.id, HEX24);
      assert.equal(jpegRes.body.width, 2048);
      assert.equal(jpegRes.body.height, 1024);
      assert.equal(jpegRes.body.previewUrl, `/api/uploads/${jpegRes.body.id}/original`);
      assert.equal(jpegRes.body.mime, undefined, 'internal paths/mime are not exposed');
      assert.equal(JSON.stringify(jpegRes.body).includes('storage'), false);

      const original = await getBinary(main.app, jpegRes.body.previewUrl);
      assert.equal(original.status, 200);
      assert.equal(original.headers['content-type'], 'image/jpeg');
      assert.equal(original.headers['cache-control'], 'private, max-age=3600');
      const originalMeta = await sharp(original.body).metadata();
      assert.equal(originalMeta.width, 2048);
      assert.equal(originalMeta.height, 1024);
      assert.equal(originalMeta.exif, undefined, 'EXIF/GPS metadata must be stripped');
      assert.equal(original.body.includes(Buffer.from('private note')), false);

      // Transparent PNG keeps its alpha channel.
      const sticker = await sharp({ create: { width: 160, height: 120, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
        .composite([{ input: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><circle cx="80" cy="60" r="30" fill="#22c55e"/></svg>') }])
        .png()
        .toBuffer();
      const stickerRes = await uploadImage(main.app, sticker, 'sticker.png', 'image/png');
      assert.equal(stickerRes.status, 201);
      const stickerOriginal = await getBinary(main.app, stickerRes.body.previewUrl);
      assert.equal(stickerOriginal.headers['content-type'], 'image/png');
      const stickerMeta = await sharp(stickerOriginal.body).metadata();
      assert.equal(stickerMeta.format, 'png');
      assert.equal(stickerMeta.hasAlpha, true);

      assert.equal((await request(main.app).get('/api/uploads/not-an-id/original')).status, 404);
      assert.equal((await request(main.app).get(`/api/uploads/${'0'.repeat(24)}/original`)).status, 404);

      const drawing = await uploadImage(main.app, await makeDrawingPng());
      assert.equal(drawing.status, 201);
      firstUploadId = drawing.body.id;
    });

    let firstJob;
    await t.test('cutout job runs, produces a transparent PNG and is reused', async () => {
      const started = await request(main.app).post(`/api/uploads/${firstUploadId}/cutout`);
      assert.equal(started.status, 202, JSON.stringify(started.body));
      assert.match(started.body.id, HEX24);
      assert.equal(started.body.uploadId, firstUploadId);
      assert.equal(started.body.type, 'cutout');
      assert.ok(['queued', 'running'].includes(started.body.status));
      assert.equal(started.body.resultUrl, null);

      await main.services.jobService.waitForIdle();
      const jobRes = await request(main.app).get(`/api/jobs/${started.body.id}`);
      assert.equal(jobRes.status, 200);
      assert.equal(jobRes.body.status, 'done');
      assert.equal(jobRes.body.resultUrl, `/api/jobs/${started.body.id}/result`);
      assert.equal(jobRes.body.error, null);
      firstJob = jobRes.body;

      const result = await getBinary(main.app, firstJob.resultUrl);
      assert.equal(result.status, 200);
      assert.equal(result.headers['content-type'], 'image/png');
      assert.equal(result.headers['cache-control'], 'private, max-age=300');
      const meta = await sharp(result.body).metadata();
      assert.equal(meta.format, 'png');
      assert.equal(meta.width, 320);
      assert.equal(meta.height, 240);
      assert.equal(meta.hasAlpha, true);
      const { data, info } = await sharp(result.body).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      const alphaAt = (x, y) => data[(y * info.width + x) * 4 + 3];
      assert.ok(alphaAt(2, 2) < 16, 'background corner is transparent');
      assert.ok(alphaAt(160, 120) > 240, 'character centre is opaque');

      const reused = await request(main.app).post(`/api/uploads/${firstUploadId}/cutout`);
      assert.equal(reused.status, 200);
      assert.equal(reused.body.id, firstJob.id);
      assert.equal(reused.body.status, 'done');
      assert.equal(reused.body.resultUrl, firstJob.resultUrl);
      assert.equal(main.services.db.prepare('SELECT COUNT(*) AS count FROM jobs').get().count, 1);

      assert.equal((await request(main.app).get('/api/jobs/bad-id')).status, 404);
      assert.equal((await request(main.app).get(`/api/jobs/${'0'.repeat(24)}`)).status, 404);
      assert.equal((await request(main.app).post('/api/uploads/bad-id/cutout')).status, 404);
      assert.equal((await request(main.app).post(`/api/uploads/${'0'.repeat(24)}/cutout`)).status, 404);
      assert.equal((await request(main.app).post(`/api/uploads/${firstUploadId}/redraw`)).body.error.code, 'REDRAW_NOT_CONFIGURED');
    });

    let firstCard;
    await t.test('card creation renders all assets, stats and marker', async () => {
      const created = await request(main.app).post('/api/cards').send({
        uploadId: firstUploadId,
        jobId: firstJob.id,
        name: 'มังกรเพลิงทดสอบ',
        flavor: 'ผู้พิทักษ์เปลวเพลิงจากดาวเหนือ',
        theme: 'ember',
      });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      firstCard = created.body;
      assert.match(firstCard.id, HEX12);
      assert.equal(firstCard.name, 'มังกรเพลิงทดสอบ');
      assert.equal(firstCard.flavor, 'ผู้พิทักษ์เปลวเพลิงจากดาวเหนือ');
      assert.equal(firstCard.theme, 'ember');
      assert.equal(firstCard.source, 'cutout');
      assert.ok(Number.isInteger(firstCard.markerId) && firstCard.markerId >= 0 && firstCard.markerId <= 4095);
      assert.ok(firstCard.hp >= 80 && firstCard.hp <= 130 && firstCard.hp % 10 === 0);
      assert.ok(firstCard.atk >= 12 && firstCard.atk <= 21);
      assert.equal(firstCard.urls.card, `/api/cards/${firstCard.id}/image`);
      assert.equal(firstCard.urls.art, `/api/cards/${firstCard.id}/art`);
      assert.equal(firstCard.urls.thumb, `/api/cards/${firstCard.id}/thumb`);
      assert.equal(firstCard.urls.character, `/api/cards/${firstCard.id}/character`);
      assert.equal(firstCard.urls.print, `/api/cards/${firstCard.id}/print`);
      assert.equal(firstCard.urls.marker, `/api/markers/${firstCard.markerId}/image`);
      assert.equal(firstCard.urls.page, `/cards/${firstCard.id}`);
      assert.equal(firstCard.urls.printPage, `/cards/${firstCard.id}/print`);
      assert.ok(firstCard.createdAt);

      // Deterministic stats from the card id.
      assert.equal(firstCard.hp, 80 + (Number.parseInt(firstCard.id.slice(0, 2), 16) % 6) * 10);
      assert.equal(firstCard.atk, 12 + (Number.parseInt(firstCard.id.slice(2, 4), 16) % 10));

      const fetched = await request(main.app).get(`/api/cards/${firstCard.id}`);
      assert.equal(fetched.status, 200);
      assert.deepEqual(fetched.body, firstCard);

      const expectations = [
        ['card', 'image/png', 1500, 2100],
        ['art', 'image/png', null, null],
        ['thumb', 'image/webp', 450, 630],
        ['character', 'image/webp', null, null],
        ['print', 'image/png', 2480, 3508],
      ];
      for (const [kind, mime, width, height] of expectations) {
        const res = await getBinary(main.app, firstCard.urls[kind]);
        assert.equal(res.status, 200, kind);
        assert.equal(res.headers['content-type'], mime, kind);
        assert.equal(res.headers['cache-control'], 'public, max-age=31536000, immutable', kind);
        const meta = await sharp(res.body).metadata();
        assert.equal(meta.format, mime === 'image/png' ? 'png' : 'webp', kind);
        if (width !== null) {
          assert.equal(meta.width, width, kind);
          assert.equal(meta.height, height, kind);
        }
      }
      const art = await getBinary(main.app, firstCard.urls.art);
      assert.equal(art.headers['content-type'], 'image/png');
      const artMeta = await sharp(art.body).metadata();
      assert.equal(artMeta.format, 'png');
      assert.equal(artMeta.hasAlpha, true);
      assert.ok(artMeta.width <= 1200 && artMeta.height <= 1200);
      const character = await getBinary(main.app, firstCard.urls.character);
      assert.equal(character.headers['content-type'], 'image/webp');
      const characterMeta = await sharp(character.body).metadata();
      assert.equal(characterMeta.format, 'webp');
      assert.ok(characterMeta.width <= 480 && characterMeta.height <= 480);
      assert.equal(characterMeta.hasAlpha, true);

      const marker = await getBinary(main.app, firstCard.urls.marker);
      assert.equal(marker.status, 200);
      assert.equal(marker.headers['content-type'], 'image/png');
      assert.equal(marker.headers['cache-control'], 'public, max-age=31536000, immutable');
      const markerMeta = await sharp(marker.body).metadata();
      assert.equal(markerMeta.width, 1024);
      assert.equal(markerMeta.height, 1024);

      assert.equal((await request(main.app).get('/api/cards/not-a-card')).status, 404);
      assert.equal((await request(main.app).get(`/api/cards/${'0'.repeat(12)}`)).status, 404);
      assert.equal((await request(main.app).get(`/api/cards/${firstCard.id}/unknown`)).status, 404);
      assert.equal((await request(main.app).get(`/api/cards/${'0'.repeat(12)}/image`)).status, 404);

      const duplicate = await request(main.app).post('/api/cards').send({
        uploadId: firstUploadId,
        jobId: firstJob.id,
        name: 'การ์ดซ้ำ',
        theme: 'void',
      });
      assert.equal(duplicate.status, 409);
      assert.equal(duplicate.body.error.code, 'CARD_ALREADY_CREATED');
      assert.equal(duplicate.body.error.details.cardId, firstCard.id);
    });

    await t.test('card creation validation and missing resources', async () => {
      const base = { uploadId: firstUploadId, jobId: firstJob.id, name: 'Valid', flavor: '', theme: 'tide' };
      const cases = [
        [{ ...base, theme: 'fire' }, 400, 'VALIDATION_ERROR'],
        [{ ...base, name: '' }, 400, 'VALIDATION_ERROR'],
        [{ ...base, name: '   ' }, 400, 'VALIDATION_ERROR'],
        [{ ...base, name: 'x'.repeat(41) }, 400, 'VALIDATION_ERROR'],
        [{ ...base, flavor: 'x'.repeat(201) }, 400, 'VALIDATION_ERROR'],
        [{ ...base, uploadId: undefined }, 400, 'VALIDATION_ERROR'],
        [{ ...base, uploadId: 'a'.repeat(24) }, 404, 'UPLOAD_NOT_FOUND'],
        [{ ...base, jobId: 'b'.repeat(24) }, 404, 'JOB_NOT_FOUND'],
        [{ ...base, jobId: 'invalid' }, 404, 'JOB_NOT_FOUND'],
      ];
      for (const [payload, status, code] of cases) {
        const res = await request(main.app).post('/api/cards').send(payload);
        assert.equal(res.status, status, JSON.stringify(payload));
        assert.equal(res.body.error.code, code, JSON.stringify(payload));
      }

      // A job that belongs to a different upload is rejected.
      const secondUpload = await uploadImage(main.app, await makeDrawingPng({ color: '#dc2626' }));
      assert.equal(secondUpload.status, 201);
      const mismatch = await request(main.app).post('/api/cards').send({ ...base, uploadId: secondUpload.body.id });
      assert.equal(mismatch.status, 400);
      assert.equal(mismatch.body.error.code, 'INVALID_JOB');
    });

    await t.test('recent feed ordering, limit validation/clamping, listing and markers', async () => {
      const second = await createCardFromUpload(main.app, main.services, await makeDrawingPng({ color: '#16a34a', background: { r: 240, g: 240, b: 240 } }), {
        name: 'วารีพิทักษ์',
        flavor: 'เจ้าแห่งสายน้ำ',
        theme: 'tide',
      });
      assert.equal(second.cardRes.status, 201, JSON.stringify(second.cardRes.body));
      const secondCard = second.cardRes.body;
      assert.notEqual(secondCard.id, firstCard.id);
      assert.notEqual(secondCard.markerId, firstCard.markerId);

      const defaultRecent = await request(main.app).get('/api/characters/recent');
      assert.equal(defaultRecent.status, 200);
      assert.equal(defaultRecent.body.limit, 12);
      assert.equal(defaultRecent.body.defaultLimit, 12);
      assert.equal(defaultRecent.body.maxLimit, 24);
      assert.deepEqual(
        defaultRecent.body.items.map((item) => item.id),
        [secondCard.id, firstCard.id],
        'newest card comes first',
      );
      assert.ok(defaultRecent.body.items.every((item) => item.urls.character && item.urls.thumb && item.urls.card));

      for (const limit of ['24', '999']) {
        const res = await request(main.app).get(`/api/characters/recent?limit=${limit}`);
        assert.equal(res.status, 200);
        assert.equal(res.body.limit, 24);
        assert.equal(res.body.items.length, 2);
      }
      const limited = await request(main.app).get('/api/characters/recent?limit=1');
      assert.equal(limited.body.limit, 1);
      assert.deepEqual(limited.body.items.map((item) => item.id), [secondCard.id]);

      for (const bad of ['0', '-1', 'abc', '1.5', '1e2']) {
        const res = await request(main.app).get(`/api/characters/recent?limit=${bad}`);
        assert.equal(res.status, 400, `limit=${bad}`);
        assert.equal(res.body.error.code, 'INVALID_LIMIT');
      }

      const list = await request(main.app).get('/api/cards?limit=1&offset=1');
      assert.equal(list.status, 200);
      assert.equal(list.body.total, 2);
      assert.equal(list.body.limit, 1);
      assert.equal(list.body.offset, 1);
      assert.deepEqual(list.body.items.map((item) => item.id), [firstCard.id]);
      const listAll = await request(main.app).get('/api/cards?limit=999');
      assert.equal(listAll.body.limit, 48);
      assert.equal(listAll.body.items.length, 2);
      assert.equal((await request(main.app).get('/api/cards?offset=-1')).body.error.code, 'INVALID_OFFSET');
      assert.equal((await request(main.app).get('/api/cards?offset=abc')).body.error.code, 'INVALID_OFFSET');

      const markerInfo = await request(main.app).get(`/api/markers/${firstCard.markerId}`);
      assert.equal(markerInfo.status, 200);
      assert.equal(markerInfo.body.markerId, firstCard.markerId);
      assert.deepEqual(markerInfo.body.card, firstCard);

      const unusedMarkerId = firstCard.markerId === 0 && secondCard.markerId === 1 ? 2 : 0;
      const unused = await request(main.app).get(`/api/markers/${unusedMarkerId}`);
      assert.equal(unused.status, 200);
      assert.equal(unused.body.markerId, unusedMarkerId);
      assert.equal(unused.body.card, null);

      for (const bad of ['4096', '-1', 'abc', '1.5']) {
        const res = await request(main.app).get(`/api/markers/${bad}`);
        assert.equal(res.status, 400, `marker ${bad}`);
        assert.equal(res.body.error.code, 'INVALID_MARKER_ID');
        const imageRes = await request(main.app).get(`/api/markers/${bad}/image`);
        assert.equal(imageRes.status, 400);
      }
    });

    await t.test('concurrent card creation from the same artwork returns 409 for the loser', async () => {
      const upload = await uploadImage(main.app, await makeDrawingPng({ color: '#f97316', background: { r: 238, g: 232, b: 220 } }));
      assert.equal(upload.status, 201);
      const cutout = await request(main.app).post(`/api/uploads/${upload.body.id}/cutout`);
      assert.ok([200, 202].includes(cutout.status));
      await main.services.jobService.waitForIdle();
      const job = await request(main.app).get(`/api/jobs/${cutout.body.id}`);
      assert.equal(job.body.status, 'done');
      const payload = { uploadId: upload.body.id, jobId: job.body.id, name: 'Race Card', flavor: '', theme: 'tide' };
      const [a, b] = await Promise.all([
        request(main.app).post('/api/cards').send(payload),
        request(main.app).post('/api/cards').send(payload),
      ]);
      assert.deepEqual([a.status, b.status].sort((x, y) => x - y), [201, 409]);
      const winner = a.status === 201 ? a.body : b.body;
      const loser = a.status === 201 ? b.body : a.body;
      assert.equal(loser.error.code, 'CARD_ALREADY_CREATED');
      assert.equal(loser.error.details.cardId, winner.id);
      assert.equal((await request(main.app).get(`/api/cards/${winner.id}`)).status, 200);
    });

    await t.test('recent feed limits are configurable via environment', async () => {
      const custom = buildApp({}, { RECENT_DEFAULT_LIMIT: '6', RECENT_MAX_LIMIT: '18' });
      const health = await request(custom.app).get('/api/health');
      assert.equal(health.body.limits.recentDefault, 6);
      assert.equal(health.body.limits.recentMax, 18);
      const byDefault = await request(custom.app).get('/api/characters/recent');
      assert.equal(byDefault.status, 200);
      assert.equal(byDefault.body.limit, 6);
      assert.equal(byDefault.body.defaultLimit, 6);
      assert.equal(byDefault.body.maxLimit, 18);
      const clamped = await request(custom.app).get('/api/characters/recent?limit=99');
      assert.equal(clamped.body.limit, 18);
    });

    await t.test('redraw is rejected when not configured', async () => {
      const res = await request(main.app).post(`/api/uploads/${firstUploadId}/redraw`);
      assert.equal(res.status, 503);
      assert.equal(res.body.error.code, 'REDRAW_NOT_CONFIGURED');
    });

    await t.test('jobs stay queued when autoStart is disabled and report not-ready states', async () => {
      const queuedApp = buildApp({ jobAutoStart: false });
      const upload = await uploadImage(queuedApp.app, await makeDrawingPng());
      assert.equal(upload.status, 201);
      const started = await request(queuedApp.app).post(`/api/uploads/${upload.body.id}/cutout`);
      assert.equal(started.status, 202);
      assert.equal(started.body.status, 'queued');

      await new Promise((resolve) => setTimeout(resolve, 30));
      const stillQueued = await request(queuedApp.app).get(`/api/jobs/${started.body.id}`);
      assert.equal(stillQueued.body.status, 'queued');
      assert.equal(stillQueued.body.resultUrl, null);

      const result = await request(queuedApp.app).get(`/api/jobs/${started.body.id}/result`);
      assert.equal(result.status, 409);
      assert.equal(result.body.error.code, 'JOB_NOT_READY');

      const cardAttempt = await request(queuedApp.app).post('/api/cards').send({
        uploadId: upload.body.id,
        jobId: started.body.id,
        name: 'Too Early',
        theme: 'verdant',
      });
      assert.equal(cardAttempt.status, 409);
      assert.equal(cardAttempt.body.error.code, 'JOB_NOT_READY');

      // Requesting again while queued reuses the same queued job.
      const reused = await request(queuedApp.app).post(`/api/uploads/${upload.body.id}/cutout`);
      assert.equal(reused.status, 202);
      assert.equal(reused.body.id, started.body.id);

      // Manually drain the queue, then the same job can be used to create a card.
      queuedApp.services.jobService.enqueue(started.body.id);
      await queuedApp.services.jobService.waitForIdle();
      const done = await request(queuedApp.app).get(`/api/jobs/${started.body.id}`);
      assert.equal(done.body.status, 'done');
      const cardRes = await request(queuedApp.app).post('/api/cards').send({
        uploadId: upload.body.id,
        jobId: started.body.id,
        name: 'Queued Card',
        theme: 'verdant',
      });
      assert.equal(cardRes.status, 201);
      assert.equal(cardRes.body.source, 'cutout');
    });

    await t.test('redraw job works end-to-end with a fake OpenRouter API', async () => {
      const generated = await makeDrawingPng({ width: 300, height: 300, background: { r: 255, g: 255, b: 255 }, color: '#9333ea' });
      const modelEntry = {
        id: 'test/redraw-model',
        architecture: { output_modalities: ['image', 'text'], input_modalities: ['text', 'image'] },
        supported_parameters: { input_references: { type: 'range', min: 0, max: 4 } },
      };
      const calls = [];
      const fetchImpl = async (url, options = {}) => {
        const href = String(url);
        calls.push({ href, options });
        if (href === 'https://openrouter.test/api/v1/images/models') {
          return new Response(JSON.stringify({ data: [modelEntry] }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (href === 'https://openrouter.test/api/v1/images') {
          assert.equal(options.method, 'POST');
          assert.equal(options.headers.Authorization, 'Bearer test-secret-key');
          const body = JSON.parse(options.body);
          assert.equal(body.model, 'test/redraw-model');
          assert.equal(body.aspect_ratio, '1:1');
          assert.equal(body.response_format, 'b64_json');
          assert.match(body.input_references[0].image_url, /^data:image\/png;base64,/);
          return new Response(JSON.stringify({ data: [{ b64_json: generated.toString('base64') }] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        throw new Error(`Unexpected fetch URL in test: ${href}`);
      };
      const redrawApp = buildApp(
        {
          openrouterApiKey: 'test-secret-key',
          openrouterRedrawModel: 'test/redraw-model',
          openrouterBaseUrl: 'https://openrouter.test/api/v1',
        },
        {},
        { fetchImpl },
      );

      const health = await request(redrawApp.app).get('/api/health');
      assert.deepEqual(health.body.capabilities, { redraw: true, redrawModel: 'test/redraw-model', cutout: true });
      assert.equal(JSON.stringify(health.body).includes('test-secret-key'), false, 'API key is never exposed');

      const upload = await uploadImage(redrawApp.app, await makeDrawingPng());
      assert.equal(upload.status, 201);
      const started = await request(redrawApp.app).post(`/api/uploads/${upload.body.id}/redraw`);
      assert.equal(started.status, 202, JSON.stringify(started.body));
      assert.equal(started.body.type, 'redraw');
      await redrawApp.services.jobService.waitForIdle();

      const job = await request(redrawApp.app).get(`/api/jobs/${started.body.id}`);
      assert.equal(job.body.status, 'done', JSON.stringify(job.body));
      assert.equal(job.body.resultUrl, `/api/jobs/${started.body.id}/result`);
      assert.equal(calls.filter((call) => call.href.endsWith('/images')).length, 1);
      assert.equal(calls.filter((call) => call.href.endsWith('/images/models')).length, 1);

      const result = await getBinary(redrawApp.app, job.body.resultUrl);
      assert.equal(result.status, 200);
      assert.equal(result.headers['content-type'], 'image/png');
      const meta = await sharp(result.body).metadata();
      assert.equal(meta.width, 300);
      assert.equal(meta.height, 300);
      assert.equal(meta.hasAlpha, true);
      const { data, info } = await sharp(result.body).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      assert.ok(data[(2 * info.width + 2) * 4 + 3] < 16, 'generated white background is cut out locally');
      assert.ok(data[(150 * info.width + 150) * 4 + 3] > 240, 'generated character stays opaque');

      const cardRes = await request(redrawApp.app).post('/api/cards').send({
        uploadId: upload.body.id,
        jobId: job.body.id,
        name: 'AI Redrawn Hero',
        flavor: '',
        theme: 'void',
      });
      assert.equal(cardRes.status, 201, JSON.stringify(cardRes.body));
      assert.equal(cardRes.body.source, 'redraw');
      assert.equal(cardRes.body.name, 'AI Redrawn Hero');

      // A finished job is reused instead of calling OpenRouter again.
      const reused = await request(redrawApp.app).post(`/api/uploads/${upload.body.id}/redraw`);
      assert.equal(reused.status, 200);
      assert.equal(reused.body.id, job.body.id);
      assert.equal(calls.filter((call) => call.href.endsWith('/images')).length, 1);
    });

    await t.test('a slow redraw does not block cutout jobs', async () => {
      const generated = await makeDrawingPng({ width: 200, height: 200, background: { r: 255, g: 255, b: 255 }, color: '#0ea5e9' });
      const modelEntry = {
        id: 'test/redraw-model',
        architecture: { output_modalities: ['image'], input_modalities: ['text', 'image'] },
      };
      let releaseRedraw;
      const gate = new Promise((resolve) => {
        releaseRedraw = resolve;
      });
      let markStarted;
      const started = new Promise((resolve) => {
        markStarted = resolve;
      });
      const fetchImpl = async (url) => {
        const href = String(url);
        if (href === 'https://openrouter.test/api/v1/images/models') {
          return new Response(JSON.stringify({ data: [modelEntry] }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (href === 'https://openrouter.test/api/v1/images') {
          markStarted();
          await gate;
          return new Response(JSON.stringify({ data: [{ b64_json: generated.toString('base64') }] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        throw new Error(`Unexpected fetch URL in test: ${href}`);
      };
      const app = buildApp(
        {
          openrouterApiKey: 'test-secret-key',
          openrouterRedrawModel: 'test/redraw-model',
          openrouterBaseUrl: 'https://openrouter.test/api/v1',
        },
        {},
        { fetchImpl },
      );

      const redrawUpload = await uploadImage(app.app, await makeDrawingPng());
      assert.equal(redrawUpload.status, 201);
      const redrawReq = await request(app.app).post(`/api/uploads/${redrawUpload.body.id}/redraw`);
      assert.equal(redrawReq.status, 202);
      await started;

      const cutoutUpload = await uploadImage(app.app, await makeDrawingPng({ color: '#16a34a' }));
      assert.equal(cutoutUpload.status, 201);
      const cutoutReq = await request(app.app).post(`/api/uploads/${cutoutUpload.body.id}/cutout`);
      assert.equal(cutoutReq.status, 202);

      const cutoutFinished = await waitFor(async () => {
        const res = await request(app.app).get(`/api/jobs/${cutoutReq.body.id}`);
        return res.body.status === 'done';
      }, 3000);
      assert.equal(cutoutFinished, true, 'cutout completes while redraw is still waiting');
      assert.equal((await request(app.app).get(`/api/jobs/${redrawReq.body.id}`)).body.status, 'running');

      releaseRedraw();
      await app.services.jobService.waitForIdle();
      assert.equal((await request(app.app).get(`/api/jobs/${redrawReq.body.id}`)).body.status, 'done');
    });

    await t.test('write endpoints are rate limited when enabled', async () => {
      const limited = buildApp({ jobAutoStart: false, rateLimitEnabled: true, rateLimitMax: 2 });
      const upload = await uploadImage(limited.app, await makeDrawingPng());
      assert.equal(upload.status, 201);
      const first = await request(limited.app).post(`/api/uploads/${upload.body.id}/cutout`);
      assert.equal(first.status, 202);
      const second = await request(limited.app).post(`/api/uploads/${upload.body.id}/cutout`);
      assert.equal(second.status, 429);
      assert.equal(second.body.error.code, 'RATE_LIMITED');
      // Reads are not rate limited.
      assert.equal((await request(limited.app).get('/api/health')).status, 200);
    });
  } finally {
    for (const instance of apps) {
      try {
        await instance.services.jobService.waitForIdle();
      } catch {
        // ignore
      }
      instance.close();
    }
    await waitFor(async () => {
      try {
        await fs.rm(tempRoot, { recursive: true, force: true });
        return true;
      } catch {
        return false;
      }
    });
  }
});
