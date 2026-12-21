import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { errorHandler } from '../src/middleware/error.js';
import { createRateLimiter } from '../src/middleware/rate-limit.js';

async function withLimiter({ max }, run) {
  const app = express();
  app.use(createRateLimiter({ windowMs: 60_000, max, keyFor: () => 'test-client' }));
  app.get('/ping', (req, res) => res.json({ ok: true }));
  app.use(errorHandler);

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    server.close();
  }
}

test('requests beyond the limit are rejected with 429', async () => {
  await withLimiter({ max: 2 }, async (baseUrl) => {
    const first = await fetch(`${baseUrl}/ping`);
    const second = await fetch(`${baseUrl}/ping`);
    const third = await fetch(`${baseUrl}/ping`);

    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(third.status, 429);
    assert.ok(third.headers.get('retry-after'));
    assert.equal((await third.json()).error.code, 'rate_limited');
  });
});
