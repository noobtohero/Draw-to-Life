import { DatabaseSync } from 'node:sqlite';

const MIGRATIONS = [
  {
    version: 1,
    sql: `
      CREATE TABLE uploads (
        id TEXT PRIMARY KEY,
        original_path TEXT NOT NULL,
        mime TEXT NOT NULL,
        width INTEGER NOT NULL,
        height INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE jobs (
        id TEXT PRIMARY KEY,
        upload_id TEXT NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
        type TEXT NOT NULL CHECK (type IN ('cutout', 'redraw')),
        status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'done', 'failed')),
        result_path TEXT,
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX jobs_upload_type_idx ON jobs (upload_id, type, status);

      CREATE TABLE cards (
        id TEXT PRIMARY KEY,
        upload_id TEXT REFERENCES uploads(id) ON DELETE SET NULL,
        job_id TEXT UNIQUE REFERENCES jobs(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        flavor TEXT NOT NULL DEFAULT '',
        theme TEXT NOT NULL,
        hp INTEGER NOT NULL,
        atk INTEGER NOT NULL,
        marker_id INTEGER NOT NULL UNIQUE,
        source TEXT NOT NULL CHECK (source IN ('cutout', 'redraw')),
        art_path TEXT NOT NULL,
        card_path TEXT NOT NULL,
        thumb_path TEXT NOT NULL,
        print_path TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX cards_created_at_idx ON cards (created_at DESC);
    `,
  },
  {
    version: 2,
    sql: `ALTER TABLE cards ADD COLUMN char_path TEXT NOT NULL DEFAULT '';`,
  },
];

export function openDatabase(databasePath) {
  const db = new DatabaseSync(databasePath);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  migrate(db);
  return db;
}

function migrate(db) {
  const current = db.prepare('PRAGMA user_version').get().user_version;
  for (const migration of MIGRATIONS) {
    if (migration.version <= current) continue;
    db.exec('BEGIN');
    try {
      db.exec(migration.sql);
      db.exec(`PRAGMA user_version = ${migration.version}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}
