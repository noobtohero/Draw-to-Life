import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { createApp } from '../server.js';
import {
  ANIMATIONS_DIR,
  MARKER_CHARACTER,
  MARKER_SOURCE,
  MARKER_TARGET,
} from '../src/config.js';
import {
  experiencePaths,
  saveExperience,
  updateExperience,
} from '../src/experience-store.js';

const createdIds = new Set();
let server;
let baseUrl;
let enqueued;

async function cleanupExperience(id) {
  for (const filePath of Object.values(experiencePaths(id))) {
    await rm(filePath, { force: true }).catch(() => {});
  }
  await rm(path.join(ANIMATIONS_DIR, id), { recursive: true, force: true }).catch(() => {});
}

async function createReadyExperience(id) {
  const now = new Date().toISOString();
  await saveExperience({
    id,
    status: 'ready',
    sourceKind: 'paper',
    createdAt: now,
    updatedAt: now,
    targetAspect: 1.5,
    error: null,
  });
  const paths = experiencePaths(id);
  for (const dir of [paths.marker, paths.character, paths.target].map((p) => path.dirname(p))) {
    await mkdir(dir, { recursive: true });
  }
  await writeFile(paths.marker, await readFile(MARKER_SOURCE));
  await writeFile(paths.character, await readFile(MARKER_CHARACTER));
  await writeFile(paths.target, await readFile(MARKER_TARGET));
  return id;
}

test.before(async () => {
  enqueued = [];
  const app = createApp({
    enqueueBuild: () => {},
    enqueueAnimation: (id) => { enqueued.push(id); },
    aiAnimationEnabled: true,
  });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  for (const id of createdIds) await cleanupExperience(id);
  await new Promise((resolve) => server.close(resolve));
});

test.afterEach(async () => {
  for (const id of createdIds) await cleanupExperience(id);
  createdIds.clear();
  enqueued.length = 0;
});

test('animation API queues an AI idle animation and exposes its status/manifest', async () => {
  const id = await createReadyExperience('aa11bb22cc33dd44');
  createdIds.add(id);

  const config = await fetch(`${baseUrl}/api/config`).then((r) => r.json());
  assert.equal(config.aiAnimationEnabled, true);

  const queued = await fetch(`${baseUrl}/api/experiences/${id}/animate`, { method: 'POST' });
  assert.equal(queued.status, 202);
  const queuedBody = await queued.json();
  assert.equal(queuedBody.status, 'queued');
  assert.deepEqual(enqueued, [id]);

  const second = await fetch(`${baseUrl}/api/experiences/${id}/animate`, { method: 'POST' });
  assert.equal(second.status, 202);
  assert.deepEqual(enqueued, [id], 'queued animation should not be enqueued twice');

  const pending = await fetch(`${baseUrl}/api/experiences/${id}/animation`).then((r) => r.json());
  assert.equal(pending.status, 'queued');

  const version = 1700000000123;
  const manifest = {
    version,
    frameCount: 2,
    fps: 5,
    frameDurationMs: 200,
    width: 64,
    height: 48,
    frames: ['frame-0.png', 'frame-1.png'],
    generatedAt: new Date().toISOString(),
  };
  await updateExperience(id, {
    animationStatus: 'ready',
    animationError: null,
    animation: manifest,
  });
  const animDir = path.join(ANIMATIONS_DIR, id);
  await mkdir(animDir, { recursive: true });
  const frame = await sharp({ create: { width: 32, height: 32, channels: 4, background: { r: 0, g: 200, b: 0, alpha: 0.5 } } })
    .png().toBuffer();
  await writeFile(path.join(animDir, 'frame-0.png'), frame);

  const ready = await fetch(`${baseUrl}/api/experiences/${id}/animation`).then((r) => r.json());
  assert.equal(ready.status, 'ready');
  assert.equal(ready.frameCount, 2);
  assert.equal(ready.fps, 5);
  assert.equal(ready.width, 64);
  assert.deepEqual(ready.frames, [
    `/media/animations/${id}/frame-0.png?v=${version}`,
    `/media/animations/${id}/frame-1.png?v=${version}`,
  ]);

  const status = await fetch(`${baseUrl}/api/experiences/${id}`).then((r) => r.json());
  assert.equal(status.animationStatus, 'ready');

  const arConfig = await fetch(`${baseUrl}/api/ar/${id}`).then((r) => r.json());
  assert.equal(arConfig.animation.frameCount, 2);
  assert.equal(arConfig.animation.frameDurationMs, 200);
  assert.equal(arConfig.animation.width, 64);
  assert.deepEqual(arConfig.animation.frames, ready.frames);

  const frameResponse = await fetch(`${baseUrl}/media/animations/${id}/frame-0.png`);
  assert.equal(frameResponse.status, 200);
  assert.match(frameResponse.headers.get('content-type') ?? '', /image\/png/);

  const again = await fetch(`${baseUrl}/api/experiences/${id}/animate`, { method: 'POST' });
  assert.equal(again.status, 409);
  assert.match((await again.json()).error, /already ready/);
});

test('failed AI animation is reported safely and can be retried', async () => {
  const id = await createReadyExperience('bb22cc33dd44ee55');
  createdIds.add(id);
  const message = 'AI animation service is temporarily unavailable. Please try again later.';
  await updateExperience(id, {
    animationStatus: 'failed',
    animationError: message,
  });

  const failed = await fetch(`${baseUrl}/api/experiences/${id}/animation`).then((r) => r.json());
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, message);

  const status = await fetch(`${baseUrl}/api/experiences/${id}`).then((r) => r.json());
  assert.equal(status.animationStatus, 'failed');
  assert.equal(status.animationError, message);

  const retry = await fetch(`${baseUrl}/api/experiences/${id}/animate`, { method: 'POST' });
  assert.equal(retry.status, 202);
  assert.deepEqual(enqueued, [id]);
});

test('animation endpoints reject unknown, not-ready and disabled cases', async () => {
  const unknownAnimate = await fetch(`${baseUrl}/api/experiences/ffffffffffffffff/animate`, { method: 'POST' });
  assert.equal(unknownAnimate.status, 404);

  const unknown = await fetch(`${baseUrl}/api/experiences/ffffffffffffffff/animation`);
  assert.equal(unknown.status, 404);

  const notReady = 'cc33dd44ee55ff66';
  const now = new Date().toISOString();
  await saveExperience({
    id: notReady,
    status: 'uploaded',
    sourceKind: 'paper',
    createdAt: now,
    updatedAt: now,
    targetAspect: null,
    error: null,
  });
  createdIds.add(notReady);
  const pendingResponse = await fetch(`${baseUrl}/api/experiences/${notReady}/animate`, { method: 'POST' });
  assert.equal(pendingResponse.status, 409);

  const disabledApp = createApp({
    enqueueBuild: () => {},
    enqueueAnimation: () => { throw new Error('should not enqueue'); },
    aiAnimationEnabled: false,
  });
  let disabledServer;
  await new Promise((resolve) => {
    disabledServer = disabledApp.listen(0, '127.0.0.1', resolve);
  });
  const disabledBase = `http://127.0.0.1:${disabledServer.address().port}`;
  try {
    const disabledConfig = await fetch(`${disabledBase}/api/config`).then((r) => r.json());
    assert.equal(disabledConfig.aiAnimationEnabled, false);
    const readyId = await createReadyExperience('dd44ee55ff660011');
    createdIds.add(readyId);
    const response = await fetch(`${disabledBase}/api/experiences/${readyId}/animate`, { method: 'POST' });
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /not configured/);
  } finally {
    await new Promise((resolve) => disabledServer.close(resolve));
  }
});
