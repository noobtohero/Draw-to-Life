export const CHARACTER_STATUS = Object.freeze({
  draft: 'draft',
  processing: 'processing',
  ready: 'ready',
  failed: 'failed',
  published: 'published',
  deleted: 'deleted',
});

export const CHARACTER_VISIBILITY = Object.freeze({
  private: 'private',
  published: 'published',
  hidden: 'hidden',
});

export function createCharacter(db, { id, ownerTokenHash, originalAssetId, now }) {
  db.prepare(
    `INSERT INTO characters (id, owner_token_hash, status, visibility, original_asset_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, ownerTokenHash, CHARACTER_STATUS.draft, CHARACTER_VISIBILITY.private, originalAssetId, now, now);
  return getCharacter(db, id);
}

export function getCharacter(db, id) {
  return db.prepare('SELECT * FROM characters WHERE id = ?').get(id) ?? null;
}

const UPDATABLE_COLUMNS = new Set([
  'display_name',
  'status',
  'visibility',
  'cutout_asset_id',
  'preview_asset_id',
  'published_at',
  'updated_at',
  'deleted_at',
]);

export function updateCharacter(db, id, fields) {
  const entries = Object.entries(fields).filter(([column]) => UPDATABLE_COLUMNS.has(column));
  if (entries.length === 0) return getCharacter(db, id);

  const assignments = entries.map(([column]) => `${column} = ?`).join(', ');
  const values = entries.map(([, value]) => value);
  db.prepare(`UPDATE characters SET ${assignments} WHERE id = ?`).run(...values, id);
  return getCharacter(db, id);
}

export function publishCharacter(db, id, now) {
  return updateCharacter(db, id, {
    status: CHARACTER_STATUS.published,
    visibility: CHARACTER_VISIBILITY.published,
    published_at: now,
    updated_at: now,
  });
}

export function softDeleteCharacter(db, id, now) {
  return updateCharacter(db, id, {
    status: CHARACTER_STATUS.deleted,
    deleted_at: now,
    updated_at: now,
  });
}

/**
 * Newest published characters first, with the ID as a deterministic tiebreaker.
 *
 * Drafts, private, hidden and deleted characters are never returned.
 */
export function listRecentPublishedCharacters(db, limit) {
  return db
    .prepare(
      `SELECT id, display_name, preview_asset_id, published_at
       FROM characters
       WHERE visibility = 'published' AND status = 'published' AND deleted_at IS NULL
       ORDER BY published_at DESC, id DESC
       LIMIT ?`,
    )
    .all(limit);
}
