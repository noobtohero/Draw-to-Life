import { readFile } from 'node:fs/promises';
import { getAsset, insertAsset } from '../domain/assets.js';
import { CHARACTER_STATUS, updateCharacter } from '../domain/characters.js';
import {
  cropRgba,
  encodePng,
  findOpaqueBounds,
  removePaperBackground,
} from './background-removal.js';
import { TRANSPARENT_ALPHA_MAX, TRANSPARENT_MIN_FRACTION } from './upload.js';
import { assetAbsolutePath, assetRelativePath, createAssetId } from './assets.js';
import { loadSharp } from './sharp-loader.js';
import { writeAssetFile } from './storage.js';

export const PREVIEW_MAX_DIMENSION = 512;

export class PreparationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PreparationError';
    this.code = code;
  }
}

function hasTransparentPixels(rgba) {
  let transparent = 0;
  for (let index = 3; index < rgba.length; index += 4) {
    if (rgba[index] < TRANSPARENT_ALPHA_MAX) transparent += 1;
  }
  return transparent / (rgba.length / 4) >= TRANSPARENT_MIN_FRACTION;
}

async function storeAsset({ db, purpose, buffer, width, height }) {
  const id = createAssetId();
  const storageKey = assetRelativePath(purpose, id, 'png');
  writeAssetFile(storageKey, buffer);
  insertAsset(db, {
    id,
    purpose,
    mime: 'image/png',
    byteSize: buffer.length,
    width,
    height,
    storageKey,
    createdAt: new Date().toISOString(),
  });
  return { id, storageKey };
}

/**
 * Produces the transparent character image for a character.
 *
 * Drawings that already contain transparency are trimmed and used as-is;
 * opaque drawings get the deterministic paper-background removal. The stored
 * original is never modified.
 */
export async function prepareCharacterCutout({ db, character, sourceAsset }) {
  const sharp = await loadSharp();
  const sourcePath = assetAbsolutePath(sourceAsset.storage_key);
  const buffer = await readFile(sourcePath);
  const { data, info } = await sharp(buffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;

  let cutout;
  if (hasTransparentPixels(data)) {
    const bounds = findOpaqueBounds(data, width, height);
    if (!bounds) {
      throw new PreparationError('empty_drawing', 'The drawing appears to be empty.');
    }
    cutout = cropRgba(data, width, height, bounds);
  } else {
    cutout = removePaperBackground(data, width, height);
    if (cutout.removedAll) {
      throw new PreparationError(
        'empty_drawing',
        'The drawing could not be separated from its background. Try a photo with more contrast.',
      );
    }
  }

  const png = await encodePng(cutout.data, cutout.width, cutout.height);
  const cutoutAsset = await storeAsset({
    db,
    purpose: 'cutout',
    buffer: png,
    width: cutout.width,
    height: cutout.height,
  });

  const previewBuffer = await sharp(png)
    .resize({
      width: PREVIEW_MAX_DIMENSION,
      height: PREVIEW_MAX_DIMENSION,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .png()
    .toBuffer();
  const previewAsset = await storeAsset({
    db,
    purpose: 'preview',
    buffer: previewBuffer,
    width: cutout.width,
    height: cutout.height,
  });

  updateCharacter(db, character.id, {
    cutout_asset_id: cutoutAsset.id,
    preview_asset_id: previewAsset.id,
    status: CHARACTER_STATUS.ready,
    updated_at: new Date().toISOString(),
  });

  return cutoutAsset.id;
}
