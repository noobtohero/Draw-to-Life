import { randomUUID } from 'node:crypto';
import { getAsset, insertAsset } from '../domain/assets.js';
import { getCard } from '../domain/cards.js';
import { createCharacter, publishCharacter } from '../domain/characters.js';
import { assetRelativePath, createAssetId } from './assets.js';
import { createCardForCharacter } from './card-service.js';
import { prepareCharacterCutout } from './character-preparation.js';
import { loadSharp } from './sharp-loader.js';
import { writeAssetFile } from './storage.js';

// The simulated cards are marked with their own template so they can be found
// again after a restart.
export const SIMULATED_TEMPLATE_ID = 'simulated-demo';
export const SIMULATED_SLOT_COUNT = 2;

const DRAWING_SIZE = 400;

/**
 * Draws a simple character on a sheet of paper.
 *
 * The image is generated instead of uploaded, so the simulation never needs
 * personal data and always looks the same.
 */
async function createSyntheticDrawing(variant) {
  const sharp = await loadSharp();
  const rgba = Buffer.alloc(DRAWING_SIZE * DRAWING_SIZE * 4);
  const colors = [
    [220, 70, 40],
    [40, 120, 220],
  ][variant % 2];

  for (let y = 0; y < DRAWING_SIZE; y += 1) {
    for (let x = 0; x < DRAWING_SIZE; x += 1) {
      const offset = (y * DRAWING_SIZE + x) * 4;
      const head = Math.hypot(x - 200, y - 140) < 90;
      const body = x > 140 && x < 260 && y > 210 && y < 340;
      const inside = head || body;
      rgba[offset] = inside ? colors[0] : 250;
      rgba[offset + 1] = inside ? colors[1] : 250;
      rgba[offset + 2] = inside ? colors[2] : 244;
      rgba[offset + 3] = 255;
    }
  }

  return sharp(rgba, { raw: { width: DRAWING_SIZE, height: DRAWING_SIZE, channels: 4 } })
    .png()
    .toBuffer();
}

async function createSimulatedCharacter(db, index) {
  const now = new Date().toISOString();
  const drawing = await createSyntheticDrawing(index);

  const assetId = createAssetId();
  const storageKey = assetRelativePath('original', assetId, 'png');
  writeAssetFile(storageKey, drawing);
  insertAsset(db, {
    id: assetId,
    purpose: 'original',
    mime: 'image/png',
    byteSize: drawing.length,
    width: DRAWING_SIZE,
    height: DRAWING_SIZE,
    storageKey,
    createdAt: now,
  });

  const character = createCharacter(db, {
    id: randomUUID().replace(/-/g, ''),
    ownerTokenHash: randomUUID().replace(/-/g, ''),
    originalAssetId: assetId,
    now,
  });

  const sourceAsset = getAsset(db, assetId);
  await prepareCharacterCutout({ db, character, sourceAsset });

  const prepared = db.prepare('SELECT * FROM characters WHERE id = ?').get(character.id);
  const card = await createCardForCharacter({
    db,
    character: prepared,
    displayName: index === 0 ? 'มังกรจำลอง' : 'ยักษ์จำลอง',
  });

  db.prepare('UPDATE cards SET template_id = ? WHERE id = ?').run(SIMULATED_TEMPLATE_ID, card.id);
  publishCharacter(db, character.id, new Date().toISOString());

  return getCard(db, card.id);
}

/**
 * Makes sure the simulated cards exist and returns them.
 *
 * The cards are created with the regular production pipeline, so the
 * simulation uses exactly the same markers, images and metadata as a real
 * card. Concurrent requests share one seeding run, because two parallel
 * requests would otherwise create the same card twice.
 */
export async function ensureSimulatedCards(db) {
  if (!seedingPromise) {
    seedingPromise = seedSimulatedCards(db).finally(() => {
      seedingPromise = null;
    });
  }
  return seedingPromise;
}

let seedingPromise = null;

async function seedSimulatedCards(db) {
  const existing = db
    .prepare('SELECT * FROM cards WHERE template_id = ? ORDER BY created_at ASC')
    .all(SIMULATED_TEMPLATE_ID);

  const cards = [...existing];
  for (let index = cards.length; index < SIMULATED_SLOT_COUNT; index += 1) {
    cards.push(await createSimulatedCharacter(db, index));
  }
  return cards;
}
