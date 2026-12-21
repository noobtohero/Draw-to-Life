import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp, createServices } from '../src/app.js';
import { applyMigrations } from '../src/db/migrate.js';
import { IN_MEMORY_DATABASE, openDatabase } from '../src/db/sqlite.js';

const MISSING_BUILD_DIR = 'test/fixtures/does-not-exist';

async function withServer(run) {
  const db = openDatabase(IN_MEMORY_DATABASE);
  applyMigrations(db);
  const services = createServices({ db });
  const app = createApp({
    db,
    jobRunner: services.jobRunner,
    uploadRateLimiter: services.uploadRateLimiter,
    buildDir: MISSING_BUILD_DIR,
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

test('the health endpoint reports the database state', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.database, 'ok');
  });
});

test('the public config endpoint exposes only client-safe values', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/config`);
    assert.equal(response.status, 200);
    const body = await response.json();

    assert.equal(body.homeRecentCharactersLimit, 12);
    assert.equal(body.markerDictionary, 'ARUCO_MIP_36h12');
    assert.equal(body.aiAnimationEnabled, false);
    assert.equal(body.openRouterApiKey, undefined);
  });
});

test('unknown routes answer with a JSON error', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(response.status, 404);
    const body = await response.json();
    assert.equal(body.error.code, 'not_found');
  });
});

test('a missing frontend build is reported instead of crashing', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/`);
    assert.equal(response.status, 503);
    assert.match(await response.text(), /npm run build/);
  });
});

test('the app keeps serving when the database is unavailable', async () => {
  const app = createApp({ db: null, buildDir: MISSING_BUILD_DIR });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 503);
    const body = await health.json();
    assert.equal(body.status, 'degraded');
    assert.equal(body.database, 'error');

    const characters = await fetch(`${baseUrl}/api/characters/abc`);
    assert.equal(characters.status, 503);
    assert.equal((await characters.json()).error.code, 'database_unavailable');
  } finally {
    server.close();
  }
});
