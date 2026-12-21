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
const { detectMarkerIds } = await import('../src/services/marker.js');
const sharp = (await import('sharp')).default;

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

async function createReadyCharacter(baseUrl) {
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

  return { characterId: uploaded.characterId, ownerToken: uploaded.ownerToken, headers };
}

test('a card is created with a unique marker id and a printable image', async () => {
  await withServer(async (baseUrl) => {
    const { characterId, headers } = await createReadyCharacter(baseUrl);

    const response = await fetch(`${baseUrl}/api/characters/${characterId}/cards`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ displayName: 'มังกรน้อย' }),
    });
    assert.equal(response.status, 201);

    const card = await response.json();
    assert.equal(card.markerDictionary, 'ARUCO_MIP_36h12');
    assert.ok(card.markerId >= 0 && card.markerId < 250);
    assert.equal(card.printUrl, `/api/cards/${card.cardId}/print.png`);

    const print = await fetch(`${baseUrl}${card.printUrl}`, { headers });
    assert.equal(print.status, 200);
    const printBuffer = Buffer.from(await print.arrayBuffer());
    assert.equal(printBuffer.subarray(1, 4).toString('ascii'), 'PNG');

    const metadata = await sharp(printBuffer).metadata();
    // A6 portrait at 300 DPI.
    assert.equal(metadata.width, 1240);
    assert.equal(metadata.height, 1748);
  });
});

test('every card gets its own marker id', async () => {
  await withServer(async (baseUrl) => {
    const { characterId, headers } = await createReadyCharacter(baseUrl);

    const createCard = async () => {
      const response = await fetch(`${baseUrl}/api/characters/${characterId}/cards`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(response.status, 201);
      return (await response.json()).markerId;
    };

    const first = await createCard();
    const second = await createCard();
    assert.notEqual(first, second);
  });
});

test('the marker printed on the card can be read back', async () => {
  await withServer(async (baseUrl) => {
    const { characterId, headers } = await createReadyCharacter(baseUrl);

    const card = await (
      await fetch(`${baseUrl}/api/characters/${characterId}/cards`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      })
    ).json();

    const print = await fetch(`${baseUrl}${card.printUrl}`, { headers });
    const printBuffer = Buffer.from(await print.arrayBuffer());
    const detected = await detectMarkerIds(printBuffer);

    assert.ok(
      detected.some((marker) => marker.id === card.markerId),
      `expected marker ${card.markerId} on the card, got ${JSON.stringify(detected)}`,
    );
  });
});

test('a card cannot be created before the cutout is ready', async () => {
  await withServer(async (baseUrl) => {
    const form = new FormData();
    form.append('drawing', new Blob([await createDrawingPng()], { type: 'image/png' }), 'drawing.png');
    const uploaded = await (await fetch(`${baseUrl}/api/uploads`, { method: 'POST', body: form })).json();

    const response = await fetch(`${baseUrl}/api/characters/${uploaded.characterId}/cards`, {
      method: 'POST',
      headers: { 'x-owner-token': uploaded.ownerToken, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });

    assert.equal(response.status, 409);
    assert.equal((await response.json()).error.code, 'cutout_not_ready');
  });
});
