import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { once } from 'node:events';
import { createTempStorageDir } from './helpers.js';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..');

// Phusion Passenger loads `server.cjs` with require(), so the ESM server must
// be started explicitly from that wrapper. This test guards against the
// server silently not listening in production.
test('the Passenger startup file starts the server', async () => {
  await withStartedServer(['server.cjs']);
});

// Some hosting setups load `server.js` directly with require(). That only
// works when the module graph has no top-level await and when the module
// starts the listener itself.
test('the server also starts when the ES module is required directly', async () => {
  await withStartedServer(['-e', "require('./server.js')"]);
});

async function withStartedServer(arguments_) {
  const storageDir = createTempStorageDir();
  const port = 3210;

  const child = spawn(process.execPath, arguments_, {
    cwd: PROJECT_ROOT,
    env: { ...process.env, PORT: String(port), STORAGE_DIR: storageDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      output += chunk.toString();
    });

    const deadline = Date.now() + 20_000;
    let response = null;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        throw new Error(`the server exited early with code ${child.exitCode}: ${output}`);
      }
      try {
        response = await fetch(`http://127.0.0.1:${port}/api/health`);
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }

    assert.ok(response, `the server did not start listening: ${output}`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.status, 'ok');
  } finally {
    child.kill();
    await once(child, 'exit');
  }
}
