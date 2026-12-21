import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

// SQLite waits this long for a lock before failing, so concurrent requests on
// the single Plesk instance fail with a readable error instead of "database is
// locked" spam.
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
