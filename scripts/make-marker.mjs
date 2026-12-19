// Generates the predefined Phase 1 tracking marker.
// The design mixes features at several scales (large blocks, medium motifs,
// small confetti) so MindAR's multi-scale corner detector has plenty to latch
// onto. Output is deterministic: same seed -> same image -> same compiled target.
import sharp from 'sharp';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { MARKER_SOURCE, MARKER_SOURCE_DIR } from '../src/config.js';

const WIDTH = 1200;
const HEIGHT = 800;
const SEED = 0x0d1a0a5;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = mulberry32(SEED);
const range = (min, max) => min + rand() * (max - min);
const pick = (list) => list[Math.floor(rand() * list.length)];
const round = (n) => Math.round(n * 10) / 10;

const PALETTE = [
  '#1d3557', '#2a9d8f', '#e76f51', '#e9c46a', '#6d597a',
  '#b56576', '#457b9d', '#264653', '#d1495b', '#3d405b',
  '#f4a261', '#81b29a', '#ffffff', '#111111',
];

function motif(cx, cy, size) {
  const color = pick(PALETTE);
  const rot = Math.round(range(0, 90));
  const kind = Math.floor(rand() * 6);
  const s = round(size);
  const half = round(s / 2);
  switch (kind) {
    case 0: // rotated square
      return `<rect x="${round(-half)}" y="${round(-half)}" width="${s}" height="${s}" fill="${color}" transform="translate(${round(cx)} ${round(cy)}) rotate(${rot})"/>`;
    case 1: // triangle
      return `<polygon points="0,${round(-half)} ${half},${half} ${-half},${half}" fill="${color}" transform="translate(${round(cx)} ${round(cy)}) rotate(${rot})"/>`;
    case 2: // half disc
      return `<path d="M ${-half} 0 A ${half} ${half} 0 0 1 ${half} 0 Z" fill="${color}" transform="translate(${round(cx)} ${round(cy)}) rotate(${rot})"/>`;
    case 3: // ring
      return `<circle cx="${round(cx)}" cy="${round(cy)}" r="${half}" fill="none" stroke="${color}" stroke-width="${round(s / 4)}"/>`;
    case 4: // cross
      return `<path d="M ${-half} 0 H ${half} M 0 ${-half} V ${half}" stroke="${color}" stroke-width="${round(s / 5)}" fill="none" transform="translate(${round(cx)} ${round(cy)}) rotate(${rot})"/>`;
    default: // filled circle
      return `<circle cx="${round(cx)}" cy="${round(cy)}" r="${half}" fill="${color}"/>`;
  }
}

function stripes(x, y, w, h) {
  const color = pick(PALETTE);
  const count = 3 + Math.floor(rand() * 4);
  const lines = [];
  for (let i = 0; i < count; i += 1) {
    const offset = round(((i + 0.5) / count) * w);
    lines.push(`<path d="M ${round(x + offset)} ${round(y)} V ${round(y + h)}" stroke="${color}" stroke-width="${round(w / (count * 2.4))}"/>`);
  }
  return lines.join('');
}

function buildSvg() {
  const parts = [];

  // Base + outer frame (frame edges give strong long-range features).
  parts.push(`<rect width="${WIDTH}" height="${HEIGHT}" fill="#f2e8cf"/>`);
  parts.push(`<rect x="6" y="6" width="${WIDTH - 12}" height="${HEIGHT - 12}" fill="none" stroke="#111111" stroke-width="12"/>`);

  // Layer 1: large muted blocks for coarse-scale features.
  for (let i = 0; i < 14; i += 1) {
    const w = range(150, 340);
    const h = range(110, 260);
    const x = range(20, WIDTH - w - 20);
    const y = range(20, HEIGHT - h - 20);
    const color = pick(PALETTE);
    const opacity = round(range(0.35, 0.8) * 100) / 100;
    parts.push(`<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" fill="${color}" opacity="${opacity}" transform="rotate(${Math.round(range(-18, 18))} ${round(x + w / 2)} ${round(y + h / 2)})"/>`);
  }

  // Layer 2: medium motifs and striped bars on a jittered grid (mid-scale features).
  const cell = 104;
  for (let gy = 0; gy < HEIGHT / cell; gy += 1) {
    for (let gx = 0; gx < WIDTH / cell; gx += 1) {
      if (rand() < 0.28) continue;
      const cx = gx * cell + cell / 2 + range(-22, 22);
      const cy = gy * cell + cell / 2 + range(-22, 22);
      if (rand() < 0.22) {
        parts.push(stripes(cx - 30, cy - 22, 60, 44));
      } else {
        parts.push(motif(cx, cy, range(34, 58)));
      }
    }
  }

  // Layer 3: small dense confetti (fine-scale features for close-up tracking).
  for (let i = 0; i < 220; i += 1) {
    const size = range(10, 24);
    parts.push(motif(range(30, WIDTH - 30), range(30, HEIGHT - 30), size));
  }

  // Layer 4: high-contrast corner emblems and a bold title band.
  const emblem = (x, y, flipX, flipY) => {
    const tx = flipX ? -1 : 1;
    const ty = flipY ? -1 : 1;
    return `<g transform="translate(${x} ${y}) scale(${tx} ${ty})">
      <rect x="0" y="0" width="92" height="92" fill="#111111"/>
      <rect x="14" y="14" width="64" height="64" fill="#f2e8cf"/>
      <polygon points="46,22 70,68 22,68" fill="#e76f51"/>
      <circle cx="46" cy="52" r="10" fill="#1d3557"/>
    </g>`;
  };
  parts.push(emblem(26, 26, false, false));
  parts.push(emblem(WIDTH - 26, 26, true, false));
  parts.push(emblem(26, HEIGHT - 26, false, true));
  parts.push(emblem(WIDTH - 26, HEIGHT - 26, true, true));

  parts.push(`<g transform="rotate(-4 600 400)">
    <rect x="240" y="338" width="720" height="124" fill="#111111"/>
    <rect x="252" y="350" width="696" height="100" fill="none" stroke="#e9c46a" stroke-width="6"/>
    <text x="600" y="424" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="900" font-size="66" letter-spacing="4" fill="#f2e8cf">DRAW TO LIFE</text>
  </g>`);
  parts.push(`<g transform="translate(600 608)">
    <rect x="-230" y="-42" width="460" height="84" fill="#2a9d8f"/>
    <text x="0" y="22" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="900" font-size="54" letter-spacing="4" fill="#111111">MARKER 01</text>
  </g>`);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">${parts.join('')}</svg>`;
}

const svg = buildSvg();
await mkdir(MARKER_SOURCE_DIR, { recursive: true });
await sharp(Buffer.from(svg)).png().toFile(MARKER_SOURCE);
console.log(`Marker written: ${path.relative(process.cwd(), MARKER_SOURCE)} (${WIDTH}x${HEIGHT})`);
