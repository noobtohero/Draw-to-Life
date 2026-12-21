export const JOB_STATUS = Object.freeze({
  queued: 'queued',
  running: 'running',
  done: 'done',
  failed: 'failed',
});

export const JOB_TYPE = Object.freeze({
  backgroundRemoval: 'background_removal',
});

export function createJob(db, { id, type, characterId, inputAssetId, now }) {
  db.prepare(
    `INSERT INTO jobs (id, type, character_id, status, attempts, input_asset_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, 0, ?, ?, ?)`,
  ).run(id, type, characterId ?? null, JOB_STATUS.queued, inputAssetId ?? null, now, now);
  return getJob(db, id);
}

export function getJob(db, id) {
  return db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) ?? null;
}

const UPDATABLE_COLUMNS = new Set([
  'status',
  'attempts',
  'error_code',
  'error_message',
  'output_asset_id',
  'updated_at',
]);

export function updateJob(db, id, fields) {
  const entries = Object.entries(fields).filter(([column]) => UPDATABLE_COLUMNS.has(column));
  if (entries.length === 0) return getJob(db, id);

  const assignments = entries.map(([column]) => `${column} = ?`).join(', ');
  const values = entries.map(([, value]) => value);
  db.prepare(`UPDATE jobs SET ${assignments} WHERE id = ?`).run(...values, id);
  return getJob(db, id);
}

export function listJobsByStatus(db, status) {
  return db.prepare('SELECT * FROM jobs WHERE status = ? ORDER BY created_at ASC').all(status);
}
