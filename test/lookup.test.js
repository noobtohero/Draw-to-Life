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
const sharp = (await import('sharp')).default;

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

async function createPublishedCard(baseUrl, displayName) {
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

  const card = await (
    await fetch(`${baseUrl}/api/characters/${uploaded.characterId}/cards`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ displayName }),
    })
  ).json();

  await fetch(`${baseUrl}/api/characters/${uploaded.characterId}/publish`, { method: 'POST', headers });

  return { card, characterId: uploaded.characterId, headers };
}

test('the player can look up published cards by their marker id', async () => {
  await withServer(async (baseUrl) => {
    const { card } = await createPublishedCard(baseUrl, 'มังกรน้อย');

    const response = await fetch(`${baseUrl}/api/cards/lookup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ markerIds: [card.markerId] }),
    });

    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.cards.length, 1);
    assert.equal(body.cards[0].markerId, card.markerId);
    assert.equal(body.cards[0].displayName, 'มังกรน้อย');
    assert.equal(body.cards[0].imageUrl, `/api/characters/${body.cards[0].characterId}/image/cutout`);
  });
});

test('cards of unpublished characters stay invisible to the player', async () => {
  await withServer(async (baseUrl) => {
    const { card } = await createPublishedCard(baseUrl, 'ก่อนเผยแพร่');
    // A second card that is never published.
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
    const privateCard = await (
      await fetch(`${baseUrl}/api/characters/${uploaded.characterId}/cards`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      })
    ).json();

    const response = await fetch(`${baseUrl}/api/cards/lookup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ markerIds: [privateCard.markerId] }),
    });

    const body = await response.json();
    assert.equal(body.cards.length, 0);
    assert.notEqual(card.markerId, privateCard.markerId);
  });
});

test('the published character image is public while the original stays private', async () => {
  await withServer(async (baseUrl) => {
    const { characterId } = await createPublishedCard(baseUrl, 'สาธารณะ');

    const cutout = await fetch(`${baseUrl}/api/characters/${characterId}/image/cutout`);
    assert.equal(cutout.status, 200);

    const original = await fetch(`${baseUrl}/api/characters/${characterId}/image/original`);
    assert.equal(original.status, 401);
  });
});

test('the lookup rejects an oversized request', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/cards/lookup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ markerIds: Array.from({ length: 40 }, (_, index) => index) }),
    });

    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, 'too_many_marker_ids');
  });
});
