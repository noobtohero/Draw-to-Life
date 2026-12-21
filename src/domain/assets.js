export function insertAsset(db, asset) {
  db.prepare(
    `INSERT INTO assets (id, purpose, mime, byte_size, width, height, storage_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    asset.id,
    asset.purpose,
    asset.mime,
    asset.byteSize,
    asset.width ?? null,
    asset.height ?? null,
    asset.storageKey,
    asset.createdAt,
  );
  return asset;
}

export function getAsset(db, id) {
  return db.prepare('SELECT * FROM assets WHERE id = ?').get(id) ?? null;
}
