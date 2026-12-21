import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Creates an isolated storage directory so tests never touch the repository. */
export function createTempStorageDir() {
  return mkdtempSync(path.join(os.tmpdir(), 'draw-to-life-test-'));
}

/** Waits until `check` returns a truthy value or the timeout expires. */
export async function waitFor(check, { timeoutMs = 10_000, intervalMs = 25 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error('Timed out while waiting for the expected state');
}
