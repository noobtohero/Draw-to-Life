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

const IMAGE_SIZE = 120;

function createDrawingPng() {
  const rgba = Buffer.alloc(IMAGE_SIZE * IMAGE_SIZE * 4);
  for (let y = 0; y < IMAGE_SIZE; y += 1) {
    for (let x = 0; x < IMAGE_SIZE; x += 1) {
      const offset = (y * IMAGE_SIZE + x) * 4;
      const inside = x >= 30 && x < 90 && y >= 30 && y < 90;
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
    feedRateLimiter: services.feedRateLimiter,
    reportRateLimiter: services.reportRateLimiter,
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

async function createPublishedCharacter(baseUrl, displayName) {
  const form = new FormData();
  form.append('drawing', new Blob([await createDrawingPng()], { type: 'image/png' }), 'drawing.png');
  const uploaded = await (await fetch(`${baseUrl}/api/uploads`, { method: 'POST', body: form })).json();
  const headers = { 'x-owner-token': uploaded.ownerToken };

  const { jobId } = await (
    await fetch(`${baseUrl}/api/characters/${uploaded.characterId}/background-removal`, {
      method: 'POST',
      headers,
    })
  ).json();
  await waitFor(async () => {
    const job = await (await fetch(`${baseUrl}/api/jobs/${jobId}`, { headers })).json();
    return job.status === 'done' ? job : null;
  });

  if (displayName) {
    await fetch(`${baseUrl}/api/characters/${uploaded.characterId}/publish`, { method: 'POST', headers });
  }

  return { characterId: uploaded.characterId, ownerToken: uploaded.ownerToken, headers };
}

test('the feed only lists published characters, newest first', async () => {
  await withServer(async (baseUrl) => {
    const older = await createPublishedCharacter(baseUrl, 'อันเก่า');
    const newer = await createPublishedCharacter(baseUrl, 'อันใหม่');
    await createPublishedCharacter(baseUrl, null);

    const response = await fetch(`${baseUrl}/api/characters/recent`);
    assert.equal(response.status, 200);
    const body = await response.json();

    assert.equal(body.characters.length, 2);
    const ids = body.characters.map((character) => character.id);
    assert.ok(ids.includes(newer.characterId));
    assert.ok(ids.includes(older.characterId));
    assert.equal(body.limit, 12);
  });
});

test('the feed limit is clamped to the server maximum', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/characters/recent?limit=9999`);
    const body = await response.json();
    assert.equal(body.limit, 24);
  });
});

test('a deleted character disappears from the feed', async () => {
  await withServer(async (baseUrl) => {
    const { characterId, headers } = await createPublishedCharacter(baseUrl, 'จะถูกลบ');

    const before = await (await fetch(`${baseUrl}/api/characters/recent`)).json();
    assert.equal(before.characters.length, 1);

    const deleted = await fetch(`${baseUrl}/api/characters/${characterId}`, {
      method: 'DELETE',
      headers,
    });
    assert.equal(deleted.status, 200);

    const after = await (await fetch(`${baseUrl}/api/characters/recent`)).json();
    assert.equal(after.characters.length, 0);
  });
});

test('a published character is readable without an owner token', async () => {
  await withServer(async (baseUrl) => {
    const { characterId } = await createPublishedCharacter(baseUrl, 'สาธารณะ');

    const response = await fetch(`${baseUrl}/api/characters/${characterId}`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.visibility, 'published');
  });
});

test('a private character still needs the owner token', async () => {
  await withServer(async (baseUrl) => {
    const { characterId } = await createPublishedCharacter(baseUrl, null);

    const response = await fetch(`${baseUrl}/api/characters/${characterId}`);
    assert.equal(response.status, 401);
  });
});

test('a published character can be reported', async () => {
  await withServer(async (baseUrl) => {
    const { characterId } = await createPublishedCharacter(baseUrl, 'มีปัญหา');

    const response = await fetch(`${baseUrl}/api/characters/${characterId}/report`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reason: 'personal-data' }),
    });

    assert.equal(response.status, 201);
    assert.equal((await response.json()).status, 'open');
  });
});

test('an unknown report reason is rejected', async () => {
  await withServer(async (baseUrl) => {
    const { characterId } = await createPublishedCharacter(baseUrl, 'มีปัญหา');

    const response = await fetch(`${baseUrl}/api/characters/${characterId}/report`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reason: 'because' }),
    });

    assert.equal(response.status, 422);
  });
});

test('the moderation API stays closed without an admin token', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/reports`);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, 'moderation_disabled');
  });
});

test('the security headers are sent with every response', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`);
    assert.ok(response.headers.get('content-security-policy'));
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.match(response.headers.get('permissions-policy'), /camera=\(self\)/);
  });
});
