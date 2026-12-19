// Generates the predefined Phase 1 target artwork: the processed sample
// character blended into the themed tracking marker.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { MARKER_CHARACTER, MARKER_SOURCE, MARKER_SOURCE_DIR } from '../src/config.js';
import { createTargetArtworkPng, MARKER_HEIGHT, MARKER_WIDTH } from '../src/marker-service.js';
import { extractThemeFromCharacter } from '../src/theme-service.js';

const characterImage = await readFile(MARKER_CHARACTER);
const theme = await extractThemeFromCharacter(characterImage);
const png = await createTargetArtworkPng({ characterImage, theme });
await mkdir(MARKER_SOURCE_DIR, { recursive: true });
await writeFile(MARKER_SOURCE, png);
console.log(`Marker written: ${path.relative(process.cwd(), MARKER_SOURCE)} (${MARKER_WIDTH}x${MARKER_HEIGHT})`);
