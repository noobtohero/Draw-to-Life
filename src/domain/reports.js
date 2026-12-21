export const REPORT_STATUS = Object.freeze({
  open: 'open',
  resolved: 'resolved',
  dismissed: 'dismissed',
});

export function createReport(db, { id, characterId, reason, details, now }) {
  db.prepare(
    `INSERT INTO reports (id, character_id, reason, details, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, characterId, reason, details ?? null, REPORT_STATUS.open, now, now);
  return getReport(db, id);
}

export function getReport(db, id) {
  return db.prepare('SELECT * FROM reports WHERE id = ?').get(id) ?? null;
}

export function listReports(db, status) {
  if (status) {
    return db
      .prepare('SELECT * FROM reports WHERE status = ? ORDER BY created_at DESC')
      .all(status);
  }
  return db.prepare('SELECT * FROM reports ORDER BY created_at DESC').all();
}

export function updateReportStatus(db, id, status, now) {
  db.prepare('UPDATE reports SET status = ?, updated_at = ? WHERE id = ?').run(status, now, id);
  return getReport(db, id);
}
