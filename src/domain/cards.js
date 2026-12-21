import { MarkerError } from '../services/marker.js';

export const CARD_STATUS = Object.freeze({
  draft: 'draft',
  ready: 'ready',
  published: 'published',
});

export function getCard(db, id) {
  return db.prepare('SELECT * FROM cards WHERE id = ?').get(id) ?? null;
}

export function listCardsForCharacter(db, characterId) {
  return db.prepare('SELECT * FROM cards WHERE character_id = ? ORDER BY created_at ASC').all(characterId);
}

export function insertCard(db, card) {
  db.prepare(
    `INSERT INTO cards (id, character_id, template_id, marker_dictionary, marker_id, marker_size_mm, print_asset_id, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    card.id,
    card.characterId,
    card.templateId,
    card.markerDictionary,
    card.markerId,
    card.markerSizeMm,
    card.printAssetId ?? null,
    card.status,
    card.createdAt,
  );
  return getCard(db, card.id);
}

export function updateCard(db, id, fields) {
  const allowed = new Set(['print_asset_id', 'status']);
  const entries = Object.entries(fields).filter(([column]) => allowed.has(column));
  if (entries.length === 0) return getCard(db, id);

  const assignments = entries.map(([column]) => `${column} = ?`).join(', ');
  const values = entries.map(([, value]) => value);
  db.prepare(`UPDATE cards SET ${assignments} WHERE id = ?`).run(...values, id);
  return getCard(db, id);
}

/**
 * Reserves the lowest unused marker id of a dictionary.
 *
 * Marker ids are a finite resource, so the caller gets an explicit error once
 * every id of the dictionary is in use.
 */
export function allocateMarkerId(db, { dictionary, capacity }) {
  const used = new Set(
    db
      .prepare('SELECT marker_id FROM cards WHERE marker_dictionary = ?')
      .all(dictionary)
      .map((row) => row.marker_id),
  );

  for (let markerId = 0; markerId < capacity; markerId += 1) {
    if (!used.has(markerId)) return markerId;
  }

  throw new MarkerError(
    'marker_ids_exhausted',
    `Every marker id of the dictionary "${dictionary}" is in use.`,
  );
}
