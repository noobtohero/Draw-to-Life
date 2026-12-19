import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';

let server;
let baseUrl;

test.before(async () => {
  const app = createApp();
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test('health endpoint responds', async () => {
  const response = await fetch(`${baseUrl}/healthz`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
});

test('AR configuration exposes ready assets for the marker', async () => {
  const response = await fetch(`${baseUrl}/api/ar/marker`);
  assert.equal(response.status, 200);
  const config = await response.json();
  assert.equal(config.id, 'marker');
  assert.equal(config.targetSrc, '/media/targets/marker.mind');
  assert.equal(config.characterSrc, '/media/characters/dino.png');
  assert.equal(config.targetAspect, 1200 / 800);

  const target = await fetch(`${baseUrl}${config.targetSrc}`);
  assert.equal(target.status, 200);
  assert.ok((await target.arrayBuffer()).byteLength > 100_000);

  const character = await fetch(`${baseUrl}${config.characterSrc}`);
  assert.equal(character.status, 200);
  assert.match(character.headers.get('content-type') ?? '', /image\/png/);
});

test('unknown experiences and cards return 404', async () => {
  const ar = await fetch(`${baseUrl}/api/ar/does-not-exist`);
  assert.equal(ar.status, 404);
  assert.deepEqual(await ar.json(), { error: 'Unknown experience' });

  const page = await fetch(`${baseUrl}/ar/does-not-exist`);
  assert.equal(page.status, 404);

  const card = await fetch(`${baseUrl}/api/cards/does-not-exist`);
  assert.equal(card.status, 404);
});

test('AR page, landing page, vendor modules and card download are served', async () => {
  const arPage = await fetch(`${baseUrl}/ar/marker`);
  assert.equal(arPage.status, 200);
  const arHtml = await arPage.text();
  assert.match(arHtml, /importmap/);
  assert.match(arHtml, /Start camera/);

  const landing = await fetch(`${baseUrl}/`);
  assert.equal(landing.status, 200);
  assert.match(await landing.text(), /Draw to Life/);

  for (const path of [
    '/js/ar.js',
    '/js/animation.js',
    '/css/style.css',
    '/vendor/three/three.module.js',
    '/vendor/three-addons/renderers/CSS3DRenderer.js',
    '/vendor/mind-ar/mindar-image-three.prod.js',
  ]) {
    const response = await fetch(`${baseUrl}${path}`);
    assert.equal(response.status, 200, `${path} should be served`);
  }

  const card = await fetch(`${baseUrl}/api/cards/marker`);
  assert.equal(card.status, 200);
  assert.match(card.headers.get('content-type') ?? '', /image\/png/);
  assert.match(card.headers.get('content-disposition') ?? '', /marker-card\.png/);
  const bytes = new Uint8Array(await card.arrayBuffer());
  assert.deepEqual(Array.from(bytes.slice(0, 4)), [0x89, 0x50, 0x4e, 0x47], 'card should be a PNG');
});

test('downloaded card QR depends on the requesting origin and is cached per origin', async () => {
  const download = (headers) => fetch(`${baseUrl}/api/cards/marker`, { headers }).then(async (r) => {
    assert.equal(r.status, 200);
    return Buffer.from(await r.arrayBuffer());
  });

  const local = await download({});
  const sameAgain = await download({});
  assert.ok(local.equals(sameAgain), 'identical origin should reuse the cached card');

  // Simulate Plesk/tunnel forwarding: HTTPS origin on a public host.
  const proxied = await download({ 'x-forwarded-proto': 'https', 'x-forwarded-host': 'ar.example.test' });
  assert.ok(!local.equals(proxied), 'different origin must produce a card with a different QR');

  const proxiedAgain = await download({ 'x-forwarded-proto': 'https', 'x-forwarded-host': 'ar.example.test' });
  assert.ok(proxied.equals(proxiedAgain), 'same proxied origin should hit the per-origin cache');
});
