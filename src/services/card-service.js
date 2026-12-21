import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { AR_MARKER_DICTIONARY, AR_MARKER_SIZE_MM } from '../config.js';
import { CARD_STATUS, allocateMarkerId, insertCard } from '../domain/cards.js';
import { getAsset, insertAsset } from '../domain/assets.js';
import { updateCharacter } from '../domain/characters.js';
import { CARD_DPI, renderCardPng } from './card-render.js';
import { markerCapacity, renderMarkerPng, validateMarker } from './marker.js';
import { assetAbsolutePath, assetRelativePath, createAssetId } from './assets.js';
import { writeAssetFile } from './storage.js';

export const DEFAULT_TEMPLATE_ID = 'collectible-classic';

function newId() {
  return randomUUID().replace(/-/g, '');
}

/**
 * Creates a printable card for a character.
 *
 * The marker is rendered, read back with the detector and only used when the
 * expected id is recognised, so an unreadable marker can never be printed.
 */
export async function createCardForCharacter({
  db,
  character,
  displayName,
  markerSizeMm = AR_MARKER_SIZE_MM,
  playUrl,
}) {
  const cutoutAssetId = character.cutout_asset_id;
  if (!cutoutAssetId) {
    const error = new Error('The character has no cutout yet.');
    error.code = 'cutout_not_ready';
    error.status = 409;
    throw error;
  }

  const cutoutAsset = getAsset(db, cutoutAssetId);
  if (!cutoutAsset) {
    const error = new Error('The character image is missing.');
    error.code = 'cutout_not_found';
    error.status = 409;
    throw error;
  }

  const capacity = markerCapacity(AR_MARKER_DICTIONARY);
  const markerId = allocateMarkerId(db, { dictionary: AR_MARKER_DICTIONARY, capacity });

  const { png: markerPng } = await validateMarker(markerId, {
    dpi: CARD_DPI,
    sizeMm: markerSizeMm,
    dictionaryName: AR_MARKER_DICTIONARY,
  });

  const cutoutPng = await readFile(assetAbsolutePath(cutoutAsset.storage_key));
  const cardPng = await renderCardPng({
    characterName: displayName ?? character.display_name,
    cardId: character.id,
    cutoutPng,
    markerPng,
    markerSizeMm,
    playUrl,
  });

  const printAssetId = createAssetId();
  const storageKey = assetRelativePath('print', printAssetId, 'png');
  writeAssetFile(storageKey, cardPng);
  insertAsset(db, {
    id: printAssetId,
    purpose: 'print',
    mime: 'image/png',
    byteSize: cardPng.length,
    width: null,
    height: null,
    storageKey,
    createdAt: new Date().toISOString(),
  });

  const now = new Date().toISOString();
  const card = insertCard(db, {
    id: newId(),
    characterId: character.id,
    templateId: DEFAULT_TEMPLATE_ID,
    markerDictionary: AR_MARKER_DICTIONARY,
    markerId,
    markerSizeMm,
    printAssetId,
    status: CARD_STATUS.ready,
    createdAt: now,
  });

  if (displayName) {
    updateCharacter(db, character.id, { display_name: displayName, updated_at: now });
  }

  return card;
}

export { renderMarkerPng };
