// Generates the predefined Phase 1 tracking marker.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { MARKER_SOURCE, MARKER_SOURCE_DIR } from '../src/config.js';
import { createMarkerPng, MARKER_HEIGHT, MARKER_WIDTH } from '../src/marker-service.js';

const png = await createMarkerPng();
await mkdir(MARKER_SOURCE_DIR, { recursive: true });
await writeFile(MARKER_SOURCE, png);
console.log(`Marker written: ${path.relative(process.cwd(), MARKER_SOURCE)} (${MARKER_WIDTH}x${MARKER_HEIGHT})`);
