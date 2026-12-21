import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assetAbsolutePath } from './assets.js';

// Uploaded originals are immutable: every derived file (cutout, preview, print)
// is written next to it under its own asset ID.
export function writeAssetFile(relativePath, buffer) {
  const absolutePath = assetAbsolutePath(relativePath);
  mkdirSync(path.dirname(absolutePath), { recursive: true });
  writeFileSync(absolutePath, buffer);
  return { absolutePath, relativePath };
}
