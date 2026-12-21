import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMigrations } from '../src/db/migrate.js';
import { IN_MEMORY_DATABASE, openDatabase } from '../src/db/sqlite.js';

const EXPECTED_TABLES = ['assets', 'characters', 'cards', 'jobs', 'templates', 'schema_migrations'];

function seedCharacter(db) {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO assets (id, purpose, mime, byte_size, storage_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run('asset-1', 'original', 'image/png', 10, 'drawings/asset-1.png', now);
  db.prepare(
    `INSERT INTO characters (id, owner_token_hash, status, original_asset_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run('character-1', 'hash', 'draft', 'asset-1', now, now);
  return { id: 'character-1', now };
}

test('migrations create the schema and can be applied repeatedly', () => {
  const db = openDatabase(IN_MEMORY_DATABASE);

  assert.deepEqual(applyMigrations(db), [1, 2]);
  assert.deepEqual(applyMigrations(db), []);

  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()
    .map((row) => row.name);
  for (const table of EXPECTED_TABLES) {
    assert.ok(tables.includes(table), `expected table ${table}`);
  }

  db.close();
});

test('a marker id can only be used by one card per dictionary', () => {
  const db = openDatabase(IN_MEMORY_DATABASE);
  applyMigrations(db);
  const { id: characterId, now } = seedCharacter(db);

  const insertCard = db.prepare(
    `INSERT INTO cards (id, character_id, template_id, marker_dictionary, marker_id, marker_size_mm, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  insertCard.run('card-1', characterId, 'default', 'ARUCO_MIP_36h12', 7, 36, 'draft', now);
  assert.throws(
    () => insertCard.run('card-2', characterId, 'default', 'ARUCO_MIP_36h12', 7, 36, 'draft', now),
    /UNIQUE constraint failed/,
  );

  // The same numeric id in another dictionary is a different marker.
  insertCard.run('card-3', characterId, 'default', 'ARUCO', 7, 36, 'draft', now);

  db.close();
});

test('published characters are ordered deterministically for the Home feed', () => {
  const db = openDatabase(IN_MEMORY_DATABASE);
  applyMigrations(db);
  const { now } = seedCharacter(db);

  const insertCharacter = db.prepare(
    `INSERT INTO characters (id, owner_token_hash, status, visibility, original_asset_id, published_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  insertCharacter.run('c-older', 'hash', 'published', 'published', 'asset-1', '2026-01-01T00:00:00.000Z', now, now);
  insertCharacter.run('c-newer', 'hash', 'published', 'published', 'asset-1', '2026-02-01T00:00:00.000Z', now, now);
  insertCharacter.run('c-private', 'hash', 'published', 'private', 'asset-1', '2026-03-01T00:00:00.000Z', now, now);

  const rows = db
    .prepare(
      `SELECT id FROM characters
       WHERE visibility = 'published' AND status = 'published' AND deleted_at IS NULL
       ORDER BY published_at DESC, id DESC`,
    )
    .all()
    .map((row) => row.id);

  assert.deepEqual(rows, ['c-newer', 'c-older']);

  db.close();
});
