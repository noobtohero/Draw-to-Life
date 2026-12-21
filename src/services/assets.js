import { createHash, randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';
import { STORAGE_DIR } from '../config.js';

export const ASSET_PURPOSES = Object.freeze(['original', 'cutout', 'preview', 'print']);

// Asset IDs appear in URLs, so they must not be guessable or sequential.
export function createAssetId() {
  return randomUUID().replace(/-/g, '');
}

// The owner token is shown to the creator exactly once; only its hash is
// stored, so a database leak cannot be used to edit other people's work.
export function createOwnerToken() {
  return randomBytes(32).toString('base64url');
}

export function hashOwnerToken(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

export function assetRelativePath(purpose, assetId, extension) {
  return path.join('assets', purpose, `${assetId}.${extension}`);
}

export function assetAbsolutePath(relativePath) {
  return path.join(STORAGE_DIR, relativePath);
}
