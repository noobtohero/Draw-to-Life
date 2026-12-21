// Generates a stand-in "photo of a drawing": a marker-pen style dinosaur on cream
// paper with mild uneven lighting. It exists so the paper-removal pipeline has a
// realistic input out of the box; replace it with your own drawing any time.
import sharp from 'sharp';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { SAMPLE_DRAWING, SAMPLE_DRAWING_DIR } from '../src/config.js';

const WIDTH = 900;
const HEIGHT = 700;

const INK = '#232323';
const GREEN = '#6cbf6a';
const ORANGE = '#f4a261';

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <defs>
    <radialGradient id="paper" cx="42%" cy="38%" r="75%">
      <stop offset="0%" stop-color="#f5eeda"/>
      <stop offset="100%" stop-color="#ebe0c6"/>
    </radialGradient>
  </defs>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#paper)"/>

  <g stroke="${INK}" stroke-width="12" stroke-linejoin="round" stroke-linecap="round">
    <!-- back spikes (behind body) -->
    <g fill="${ORANGE}">
      <path d="M 330 300 L 352 236 L 382 292 Z"/>
      <path d="M 392 280 L 420 214 L 446 272 Z"/>
      <path d="M 456 268 L 486 208 L 508 264 Z"/>
      <path d="M 516 274 L 546 222 L 566 282 Z"/>
    </g>
    <!-- tail -->
    <path d="M 300 440 Q 190 452 132 348 Q 206 392 310 356 Z" fill="${GREEN}"/>
    <!-- legs (behind body) -->
    <rect x="352" y="470" width="88" height="132" rx="34" fill="${GREEN}"/>
    <rect x="486" y="470" width="88" height="132" rx="34" fill="${GREEN}"/>
    <!-- neck -->
    <path d="M 548 356 Q 580 236 628 186 L 716 232 Q 676 300 664 428 Z" fill="${GREEN}"/>
    <!-- body -->
    <ellipse cx="440" cy="408" rx="178" ry="122" fill="${GREEN}"/>
    <!-- belly patch -->
    <path d="M 330 468 Q 440 540 560 470 Q 500 512 440 512 Q 380 512 330 468 Z" fill="#a9dd9f" stroke-width="8"/>
    <!-- head -->
    <ellipse cx="704" cy="196" rx="96" ry="72" fill="${GREEN}"/>
    <!-- nostril -->
    <circle cx="764" cy="176" r="6" fill="${INK}" stroke="none"/>
    <!-- eye -->
    <circle cx="700" cy="170" r="26" fill="#ffffff" stroke-width="9"/>
    <circle cx="708" cy="172" r="10" fill="${INK}" stroke="none"/>
    <!-- smile -->
    <path d="M 716 224 Q 744 244 776 226" fill="none" stroke-width="9"/>
    <!-- toes -->
    <g fill="#ffffff" stroke-width="7">
      <circle cx="372" cy="596" r="12"/>
      <circle cx="420" cy="596" r="12"/>
      <circle cx="506" cy="596" r="12"/>
      <circle cx="554" cy="596" r="12"/>
    </g>
  </g>
</svg>`;

await mkdir(SAMPLE_DRAWING_DIR, { recursive: true });
await sharp(Buffer.from(svg)).png().toFile(SAMPLE_DRAWING);
console.log(`Sample drawing written: ${path.relative(process.cwd(), SAMPLE_DRAWING)} (${WIDTH}x${HEIGHT})`);
