import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { once } from 'node:events';
import { createTempStorageDir, waitFor } from './helpers.js';

const storageDir = createTempStorageDir();
process.env.STORAGE_DIR = storageDir;
process.env.DATABASE_PATH = path.join(storageDir, 'app.db');

const { createApp, createServices } = await import('../src/app.js');
const { applyMigrations } = await import('../src/db/migrate.js');
const { IN_MEMORY_DATABASE, openDatabase } = await import('../src/db/sqlite.js');
const { encodePng } = await import('../src/services/background-removal.js');

const IMAGE_SIZE = 200;

function createDrawingPng() {
  const rgba = Buffer.alloc(IMAGE_SIZE * IMAGE_SIZE * 4);
  for (let y = 0; y < IMAGE_SIZE; y += 1) {
    for (let x = 0; x < IMAGE_SIZE; x += 1) {
      const offset = (y * IMAGE_SIZE + x) * 4;
      const inside = x >= 60 && x < 140 && y >= 60 && y < 140;
      rgba[offset] = inside ? 30 : 250;
      rgba[offset + 1] = inside ? 30 : 250;
      rgba[offset + 2] = inside ? 30 : 245;
      rgba[offset + 3] = 255;
    }
  }
  return encodePng(rgba, IMAGE_SIZE, IMAGE_SIZE);
}

async function withServer(run) {
  const db = openDatabase(IN_MEMORY_DATABASE);
  applyMigrations(db);
  const services = createServices({ db });
  const app = createApp({
    db,
    jobRunner: services.jobRunner,
    uploadRateLimiter: services.uploadRateLimiter,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    server.close();
    db.close();
  }
}

async function uploadDrawing(baseUrl) {
  const form = new FormData();
  form.append('drawing', new Blob([await createDrawingPng()], { type: 'image/png' }), 'drawing.png');
  const response = await fetch(`${baseUrl}/api/uploads`, { method: 'POST', body: form });
  return response;
}

test('uploads of unsupported file types are rejected', async () => {
  await withServer(async (baseUrl) => {
    const form = new FormData();
    form.append('drawing', new Blob(['not an image'], { type: 'text/plain' }), 'note.txt');
    const response = await fetch(`${baseUrl}/api/uploads`, { method: 'POST', body: form });

    assert.equal(response.status, 422);
    assert.equal((await response.json()).error.code, 'unsupported_media_type');
  });
});

test('an uploaded drawing becomes a character that only its owner can read', async () => {
  await withServer(async (baseUrl) => {
    const response = await uploadDrawing(baseUrl);
    assert.equal(response.status, 201);

    const { characterId, ownerToken, status } = await response.json();
    assert.equal(status, 'draft');
    assert.ok(ownerToken);

    const withoutToken = await fetch(`${baseUrl}/api/characters/${characterId}`);
    assert.equal(withoutToken.status, 401);

    const withWrongToken = await fetch(`${baseUrl}/api/characters/${characterId}`, {
      headers: { 'x-owner-token': 'wrong-token' },
    });
    assert.equal(withWrongToken.status, 403);

    const withToken = await fetch(`${baseUrl}/api/characters/${characterId}`, {
      headers: { 'x-owner-token': ownerToken },
    });
    assert.equal(withToken.status, 200);
    const character = await withToken.json();
    assert.equal(character.id, characterId);
    assert.equal(character.hasCutout, false);
  });
});

test('background removal turns the drawing into a transparent cutout', async () => {
  await withServer(async (baseUrl) => {
    const { characterId, ownerToken } = await (await uploadDrawing(baseUrl)).json();
    const headers = { 'x-owner-token': ownerToken };

    const start = await fetch(`${baseUrl}/api/characters/${characterId}/background-removal`, {
      method: 'POST',
      headers,
    });
    assert.equal(start.status, 202);
    const { jobId } = await start.json();

    const job = await waitFor(async () => {
      const response = await fetch(`${baseUrl}/api/jobs/${jobId}`, { headers });
      const body = await response.json();
      return body.status === 'done' || body.status === 'failed' ? body : null;
    });

    assert.equal(job.status, 'done', job.errorMessage ?? '');

    const character = await (
      await fetch(`${baseUrl}/api/characters/${characterId}`, { headers })
    ).json();
    assert.equal(character.status, 'ready');
    assert.equal(character.hasCutout, true);

    const cutout = await fetch(`${baseUrl}/api/characters/${characterId}/image/cutout`, { headers });
    assert.equal(cutout.status, 200);
    assert.equal(cutout.headers.get('content-type'), 'image/png');
  });
});
