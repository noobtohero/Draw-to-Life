import { mkdirSync } from 'node:fs';
import path from 'node:path';

// `node:sqlite` is a built-in module since Node.js 22.5. It is imported
// dynamically so an outdated host produces a readable message instead of a
// "module not found" stack trace.
const { DatabaseSync } = await import('node:sqlite').catch(() => {
  throw new Error(
    'The database driver is unavailable. This application requires Node.js 22.5 or newer (node:sqlite).',
  );
});

export const BUSY_TIMEOUT_MS = 5000;

export const IN_MEMORY_DATABASE = ':memory:';

export function openDatabase(filePath) {
  if (filePath !== IN_MEMORY_DATABASE) {
    mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  }
  const db = new DatabaseSync(filePath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};`);
  return db;
}
