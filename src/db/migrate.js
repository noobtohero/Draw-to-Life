import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIGRATIONS_DIR = path.dirname(fileURLToPath(import.meta.url));

// Migrations are applied in ascending version order and recorded in
// `schema_migrations`, so restarting the server never re-applies them.
export const MIGRATIONS = Object.freeze([
  { version: 1, file: 'schema.sql' },
  { version: 2, file: 'schema-reports.sql' },
]);

export function applyMigrations(db, migrations = MIGRATIONS) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)',
  );
  const alreadyApplied = new Set(
    db.prepare('SELECT version FROM schema_migrations').all().map((row) => row.version),
  );

  const appliedNow = [];
  for (const migration of [...migrations].sort((a, b) => a.version - b.version)) {
    if (alreadyApplied.has(migration.version)) continue;
    const sql = readFileSync(path.join(MIGRATIONS_DIR, migration.file), 'utf8');
    db.exec('BEGIN');
    try {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
        migration.version,
        new Date().toISOString(),
      );
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw new Error(`Migration ${migration.version} (${migration.file}) failed: ${error.message}`);
    }
    appliedNow.push(migration.version);
  }
  return appliedNow;
}
