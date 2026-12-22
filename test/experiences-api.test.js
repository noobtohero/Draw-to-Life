import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { createApp } from '../server.js';
import {
  MARKER_CHARACTER,
  MARKER_SOURCE,
  MARKER_TARGET,
  MAX_UPLOAD_BYTES,
} from '../src/config.js';
import { experiencePaths, updateExperience } from '../src/experience-store.js';

const sampleDrawing = await readFile(new URL('../assets/drawings/sample-dino.png', import.meta.url));
const createdIds = new Set();
let server;
let baseUrl;
let enqueued;

async function removeExperience(id) {
  for (const filePath of Object.values(experiencePaths(id))) {
    await rm(filePath, { force: true }).catch(() => {});
  }
}

async function completeExperience(id, targetAspect = 1200 / 800) {
  const paths = experiencePaths(id);
  for (const directory of [paths.marker, paths.character, paths.target].map((p) => path.dirname(p))) {
    await mkdir(directory, { recursive: true });
  }
  await writeFile(paths.marker, await readFile(MARKER_SOURCE));
  await writeFile(paths.character, await readFile(MARKER_CHARACTER));
  await writeFile(paths.target, await readFile(MARKER_TARGET));
  await updateExperience(id, { status: 'ready', error: null, targetAspect });
}

function drawingForm({ buffer = sampleDrawing, type = 'image/png', sourceKind = 'paper', includeFile = true } = {}) {
  const form = new FormData();
  if (includeFile) form.append('drawing', new Blob([buffer], { type }), 'drawing.png');
  if (sourceKind !== undefined) form.append('sourceKind', sourceKind);
  return form;
}

async function postExperience(form) {
  const response = await fetch(`${baseUrl}/api/experiences`, { method: 'POST', body: form });
  const body = await response.json().catch(() => ({}));
  return { response, body };
}

test.before(async () => {
  enqueued = [];
  const app = createApp({ enqueueBuild: (id) => { enqueued.push(id); } });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test.afterEach(async () => {
  for (const id of createdIds) await removeExperience(id);
  createdIds.clear();
});

test('upload returns 202, exposes status, then ready config and per-origin card', async () => {
  const { response, body } = await postExperience(drawingForm());
  assert.equal(response.status, 202);
  assert.match(body.id, /^[a-f0-9]{16}$/);
  assert.equal(body.status, 'uploaded');
  assert.equal(body.statusUrl, `/api/experiences/${body.id}`);
  createdIds.add(body.id);
  assert.deepEqual(enqueued, [body.id]);

  const pending = await fetch(`${baseUrl}${body.statusUrl}`).then((r) => r.json());
  assert.equal(pending.status, 'uploaded');
  assert.equal(pending.arUrl, undefined);
  assert.equal(pending.cardUrl, undefined);

  const arWhilePending = await fetch(`${baseUrl}/api/ar/${body.id}`);
  assert.equal(arWhilePending.status, 409);
  assert.match((await arWhilePending.json()).error, /still being prepared/);

  const cardWhilePending = await fetch(`${baseUrl}/api/experiences/${body.id}/card`);
  assert.equal(cardWhilePending.status, 409);
  assert.match((await cardWhilePending.json()).error, /not ready/i);

  const page = await fetch(`${baseUrl}/ar/${body.id}`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Start camera/);

  await completeExperience(body.id);

  const status = await fetch(`${baseUrl}${body.statusUrl}`).then((r) => r.json());
  assert.equal(status.status, 'ready');
  assert.equal(status.arUrl, `/ar/${body.id}`);
  assert.equal(status.cardUrl, `/api/experiences/${body.id}/card`);
  assert.equal(status.targetAspect, 1.5);

  const arConfigResponse = await fetch(`${baseUrl}/api/ar/${body.id}`);
  assert.equal(arConfigResponse.status, 200);
  const arConfig = await arConfigResponse.json();
  assert.deepEqual(arConfig, {
    id: body.id,
    targetSrc: `/media/targets/${body.id}.mind`,
    characterSrc: `/media/characters/${body.id}.png`,
    cardUrl: `/api/experiences/${body.id}/card`,
    targetAspect: 1.5,
  });

  for (const assetPath of [arConfig.targetSrc, arConfig.characterSrc]) {
    const asset = await fetch(`${baseUrl}${assetPath}`);
    assert.equal(asset.status, 200, `${assetPath} should be served`);
  }

  const catalog = await fetch(`${baseUrl}/api/ar/catalog`).then((r) => r.json());
  const catalogEntry = catalog.entries.find((entry) => entry.id === body.id);
  assert.ok(catalogEntry, 'ready experience should appear in the shared scanner catalog');
  assert.equal(catalogEntry.characterSrc, `/media/characters/${body.id}.png`);
  assert.equal(catalogEntry.cardUrl, `/api/experiences/${body.id}/card`);
  assert.equal(catalogEntry.targetAspect, 1.5);
  assert.notEqual(catalogEntry.targetIndex, catalog.entries.find((entry) => entry.id === 'marker').targetIndex);
  const catalogTarget = await fetch(`${baseUrl}${catalog.targetSrc}`);
  assert.equal(catalogTarget.status, 200);

  const cardLocal = await fetch(`${baseUrl}/api/experiences/${body.id}/card`);
  assert.equal(cardLocal.status, 200);
  assert.match(cardLocal.headers.get('content-type') ?? '', /image\/png/);
  assert.match(cardLocal.headers.get('content-disposition') ?? '', new RegExp(`draw-to-life-${body.id}\\.png`));
  const localBytes = Buffer.from(await cardLocal.arrayBuffer());
  assert.deepEqual(Array.from(localBytes.subarray(0, 4)), [0x89, 0x50, 0x4e, 0x47]);

  const cardProxied = await fetch(`${baseUrl}/api/experiences/${body.id}/card`, {
    headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'ar.example.test' },
  });
  assert.equal(cardProxied.status, 200);
  const proxiedBytes = Buffer.from(await cardProxied.arrayBuffer());
  assert.ok(!localBytes.equals(proxiedBytes), 'card QR should depend on the requesting origin');
});

test('upload validation rejects missing, unsupported and oversized files', async () => {
  const before = enqueued.length;
  const missing = await postExperience(drawingForm({ includeFile: false }));
  assert.equal(missing.response.status, 422);
  assert.match(missing.body.error, /No drawing file/);

  const garbage = await postExperience(drawingForm({ buffer: Buffer.from('not an image') }));
  assert.equal(garbage.response.status, 422);
  assert.match(garbage.body.error, /not a readable PNG or JPEG/);

  const webp = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#ff0000' } })
    .webp().toBuffer();
  const unsupported = await postExperience(drawingForm({ buffer: webp, type: 'image/webp' }));
  assert.equal(unsupported.response.status, 422);
  assert.match(unsupported.body.error, /Unsupported image type/);

  const badKind = await postExperience(drawingForm({ sourceKind: 'magic' }));
  assert.equal(badKind.response.status, 422);
  assert.match(badKind.body.error, /Unknown background option/);

  const oversized = await postExperience(drawingForm({ buffer: Buffer.alloc(MAX_UPLOAD_BYTES + 1, 1) }));
  assert.equal(oversized.response.status, 413);
  assert.match(oversized.body.error, /too large/);

  assert.equal(enqueued.length, before, 'rejected uploads must not enqueue builds');
});

test('failed preparation is reported by status, card and AR endpoints', async () => {
  const { response, body } = await postExperience(drawingForm());
  assert.equal(response.status, 202);
  createdIds.add(body.id);

  const message = 'No drawing was detected on the paper. Try a darker drawing or a more even photo.';
  await updateExperience(body.id, { status: 'failed', error: message });

  const statusResponse = await fetch(`${baseUrl}/api/experiences/${body.id}`);
  assert.equal(statusResponse.status, 200);
  const statusBody = await statusResponse.json();
  assert.equal(statusBody.status, 'failed');
  assert.equal(statusBody.error, message);
  assert.equal(statusBody.arUrl, undefined);
  assert.equal(statusBody.cardUrl, undefined);

  const arConfig = await fetch(`${baseUrl}/api/ar/${body.id}`);
  assert.equal(arConfig.status, 409);
  assert.equal((await arConfig.json()).error, message);

  const card = await fetch(`${baseUrl}/api/experiences/${body.id}/card`);
  assert.equal(card.status, 409);
  assert.equal((await card.json()).error, message);
});

test('unknown and malformed experience ids return 404', async () => {
  const unknownId = '0'.repeat(16);
  for (const pathName of [
    `/api/experiences/${unknownId}`,
    `/api/experiences/${unknownId}/card`,
    `/api/ar/${unknownId}`,
    `/ar/${unknownId}`,
    '/api/experiences/not-an-id',
    '/api/ar/not-an-id',
  ]) {
    const response = await fetch(`${baseUrl}${pathName}`);
    assert.equal(response.status, 404, `${pathName} should be 404`);
  }
});

test('upload and sample pages are served with heuristic-first runtime config', async () => {
  const config = await fetch(`${baseUrl}/api/config`).then((response) => response.json());
  assert.equal(config.backgroundRemoval, 'heuristic');
  assert.equal(config.clientBackgroundRemoval, false);
  assert.equal(typeof config.aiAnimationEnabled, 'boolean');

  const uploadPage = await fetch(`${baseUrl}/upload`);
  assert.equal(uploadPage.status, 200);
  const html = await uploadPage.text();
  assert.match(html, /id="upload-form"/);
  assert.doesNotMatch(html, /name="sourceKind"/);
  assert.match(html, /id="animate-button"/);

  const uploadScript = await fetch(`${baseUrl}/js/upload.js`);
  assert.equal(uploadScript.status, 200);

  const worker = await fetch(`${baseUrl}/js/bg-worker.js`);
  assert.equal(worker.status, 200);
  assert.match(await worker.text(), /background-removal/);

  const landing = await fetch(`${baseUrl}/`);
  assert.match(await landing.text(), /href="\/upload"/);
});

test('upload requests are rate limited per client', async () => {
  const limitedApp = createApp({ enqueueBuild: () => {} });
  let limitedServer;
  await new Promise((resolve) => {
    limitedServer = limitedApp.listen(0, '127.0.0.1', resolve);
  });
  const limitedBase = `http://127.0.0.1:${limitedServer.address().port}`;
  try {
    const form = new FormData();
    form.append('sourceKind', 'paper');
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const response = await fetch(`${limitedBase}/api/experiences`, { method: 'POST', body: form });
      assert.equal(response.status, 422, `request ${attempt + 1} should pass the limiter`);
    }
    const blocked = await fetch(`${limitedBase}/api/experiences`, { method: 'POST', body: form });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
    assert.match((await blocked.json()).error, /Too many uploads/);
  } finally {
    await new Promise((resolve) => limitedServer.close(resolve));
  }
});
