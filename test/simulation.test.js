import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { once } from 'node:events';
import { createTempStorageDir } from './helpers.js';

const storageDir = createTempStorageDir();
process.env.STORAGE_DIR = storageDir;
process.env.DATABASE_PATH = path.join(storageDir, 'app.db');
process.env.SIMULATED_PLAYER_ENABLED = 'true';

const { createApp, createServices } = await import('../src/app.js');
const { applyMigrations } = await import('../src/db/migrate.js');
const { IN_MEMORY_DATABASE, openDatabase } = await import('../src/db/sqlite.js');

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

test('the player config announces the simulated player', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/play/config`);
    const body = await response.json();
    assert.equal(body.simulatedPlayerEnabled, true);
  });
});

test('the simulated cards are created with the production pipeline', async () => {
  await withServer(async (baseUrl) => {
    const [first, second] = await Promise.all([
      fetch(`${baseUrl}/api/play/simulated-cards/0`),
      fetch(`${baseUrl}/api/play/simulated-cards/1`),
    ]);

    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(first.headers.get('content-type'), 'image/png');

    const firstPng = Buffer.from(await first.arrayBuffer());
    const secondPng = Buffer.from(await second.arrayBuffer());
    assert.equal(firstPng.subarray(1, 4).toString('ascii'), 'PNG');
    assert.notEqual(firstPng.toString('base64'), secondPng.toString('base64'));
  });
});

test('the simulated characters are published and can be looked up', async () => {
  await withServer(async (baseUrl) => {
    await fetch(`${baseUrl}/api/play/simulated-cards/0`);
    await fetch(`${baseUrl}/api/play/simulated-cards/1`);

    const feed = await (await fetch(`${baseUrl}/api/characters/recent?limit=10`)).json();
    const simulated = feed.characters.filter((character) =>
      character.displayName?.includes('จำลอง'),
    );
    assert.equal(simulated.length, 2);

    const lookup = await (
      await fetch(`${baseUrl}/api/cards/lookup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ markerIds: [0, 1, 2, 3] }),
      })
    ).json();
    assert.ok(lookup.cards.length >= 2, 'the simulated cards must be visible to the player');
  });
});

test('an unknown simulation slot is rejected', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/play/simulated-cards/7`);
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error.code, 'unknown_slot');
  });
});
