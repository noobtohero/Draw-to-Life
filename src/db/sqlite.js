import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

// `node:sqlite` is a built-in module since Node.js 22.5. It is loaded through
// `createRequire` instead of a dynamic import, because a top-level await in
// the module graph would break `require()` of this ES module (for example when
// the hosting platform loads `server.js` directly). Its absence is not fatal:
// the server then starts without a database and the API routes report that the
// database is unavailable.
const require = createRequire(import.meta.url);

let DatabaseSync = null;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch {
  DatabaseSync = null;
}

export const BUSY_TIMEOUT_MS = 5000;

export const IN_MEMORY_DATABASE = ':memory:';

export function isSqliteAvailable() {
  return DatabaseSync !== null;
}

export function openDatabase(filePath) {
  if (!DatabaseSync) {
    throw new Error(
      'The database driver is unavailable. This application requires Node.js 22.5 or newer (node:sqlite).',
    );
  }

  if (filePath !== IN_MEMORY_DATABASE) {
    mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  }
  const db = new DatabaseSync(filePath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};`);
  return db;
}
