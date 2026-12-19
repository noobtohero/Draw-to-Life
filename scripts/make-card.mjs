// Builds the printable PNG card (A6 portrait, 300 DPI) for the Phase 1 marker.
// Usage: npm run make-card -- --url https://your-tunnel.example/ar/marker
import path from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import {
  CARD_DPI,
  MARKER_CARD,
  MARKER_CHARACTER,
  MARKER_ID,
  MARKER_SOURCE,
  PORT,
  PUBLIC_BASE_URL,
} from '../src/config.js';
import { renderCardPng } from '../src/card-service.js';

function parseArgs(argv) {
  const args = {
    url: `${PUBLIC_BASE_URL ?? `http://localhost:${PORT}`}/ar/${MARKER_ID}`,
    target: MARKER_SOURCE,
    character: MARKER_CHARACTER,
    output: MARKER_CARD,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key === '--url' && value) { args.url = value; i += 1; }
    else if (key === '--target' && value) { args.target = path.resolve(value); i += 1; }
    else if (key === '--character' && value) { args.character = path.resolve(value); i += 1; }
    else if (key === '--output' && value) { args.output = path.resolve(value); i += 1; }
    else throw new Error(`Unknown or incomplete argument: ${key}`);
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
let parsedUrl;
try {
  parsedUrl = new URL(args.url);
} catch {
  throw new Error(`Invalid launch URL: ${args.url}`);
}
if (parsedUrl.protocol !== 'https:' && parsedUrl.hostname !== 'localhost') {
  console.warn(`Warning: ${parsedUrl.origin} is not HTTPS; phone camera access will be blocked.`);
}

const targetImage = await readFile(args.target);
const characterImage = await readFile(args.character);
const { width, height } = await sharp(targetImage).metadata();
const card = await renderCardPng({
  targetImage,
  targetWidth: width,
  targetHeight: height,
  qrText: args.url,
  characterImage,
});

await mkdir(path.dirname(args.output), { recursive: true });
await writeFile(args.output, card);

const metadata = await sharp(card).metadata();
console.log(`Card written: ${path.relative(process.cwd(), args.output)} (${metadata.width}x${metadata.height}px @ ${CARD_DPI} DPI)`);
console.log(`Launch URL in QR: ${args.url}`);
console.log('Print at 100% scale on A6 (or fit-to-page on A6 paper); do not crop the marker.');
