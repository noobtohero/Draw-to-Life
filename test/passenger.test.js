import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';

const require = createRequire(import.meta.url);

test('ESM server entry can be loaded synchronously by Passenger (no top-level await)', () => {
  const mod = require('../server.js');
  assert.equal(typeof mod.createApp, 'function');
  assert.equal(typeof mod.startServer, 'function');
});

test('CommonJS Passenger startup wrapper dynamically imports the ESM server', async () => {
  const source = await readFile(new URL('../server.cjs', import.meta.url), 'utf8');
  assert.match(source, /import\(['"]\.\/server\.js['"]\)/);
});
