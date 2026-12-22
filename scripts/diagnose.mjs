/**
 * Checks whether the server can run on this host.
 *
 * Run it in the application root on the hosting server:
 *
 *   node scripts/diagnose.mjs
 *
 * It reports the Node version, the availability of the native dependencies,
 * the write permissions of the storage directory and whether the application
 * can actually start and answer a request.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const PROJECT_ROOT = path.resolve(import.meta.dirname, '..');
const DIAGNOSTIC_PORT = 3987;

const results = [];

async function report(name, run) {
  try {
    results.push({ name, ok: true, detail: await run() });
  } catch (error) {
    results.push({ name, ok: false, detail: error.message });
  }
}

await report('Node.js version', () => {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 5)) {
    throw new Error(`${process.version} is too old, the database needs Node.js 22.5 or newer`);
  }
  if (major === 22 && minor < 12) {
    return `${process.version} (require() of ES modules is not supported before 22.12)`;
  }
  return process.version;
});

await report('node:sqlite', () => {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(':memory:');
  db.close();
  return 'available';
});

await report('sharp', () => {
  const sharp = require('sharp');
  return `available (${sharp.versions.vips})`;
});

await report('js-aruco2', () => {
  const { AR } = require('js-aruco2');
  return `available (${Object.keys(AR.DICTIONARIES).length} dictionaries)`;
});

await report('storage directory', () => {
  const storageDir = path.join(PROJECT_ROOT, 'storage');
  mkdirSync(storageDir, { recursive: true });
  const probe = path.join(storageDir, '.diagnose-probe');
  writeFileSync(probe, 'ok');
  rmSync(probe);
  return `writable (${storageDir})`;
});

await report('application start', () => {
  const child = spawn(process.execPath, ['server.cjs'], {
    cwd: PROJECT_ROOT,
    env: { ...process.env, PORT: String(DIAGNOSTIC_PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let output = '';
  child.stdout.on('data', (chunk) => {
    output += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    output += chunk.toString();
  });

  return new Promise((resolve, reject) => {
    const deadline = Date.now() + 30_000;
    const poll = async () => {
      if (child.exitCode !== null) {
        reject(new Error(`the server exited with code ${child.exitCode}: ${output.trim()}`));
        return;
      }
      try {
        const response = await fetch(`http://127.0.0.1:${DIAGNOSTIC_PORT}/api/health`);
        const body = await response.json();
        child.kill();
        resolve(`started, /api/health reports ${JSON.stringify(body)}`);
        return;
      } catch {
        if (Date.now() > deadline) {
          child.kill();
          reject(new Error(`the server did not answer within 30 s: ${output.trim()}`));
          return;
        }
        setTimeout(poll, 500);
      }
    };
    void poll();
  });
});

for (const result of results) {
  console.log(`${result.ok ? 'OK  ' : 'FAIL'} ${result.name}: ${result.detail}`);
}

const failed = results.filter((result) => !result.ok);
console.log('');
console.log(
  failed.length === 0
    ? 'Everything looks good — the application should start on this host.'
    : `${failed.length} check(s) failed. The output above belongs in the hosting error log.`,
);
process.exit(failed.length === 0 ? 0 : 1);
