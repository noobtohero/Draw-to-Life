// Generates high-feature tracking markers: the Phase 1 predefined marker and
// one unique marker per uploaded drawing experience. The design mixes features
// at several scales (large blocks, medium motifs, small confetti) so MindAR's
// multi-scale corner detector has plenty to latch onto. Output is deterministic:
// same seed + label -> same PNG -> same compiled target.
import { createHash } from 'node:crypto';
import sharp from 'sharp';

export const MARKER_WIDTH = 1200;
export const MARKER_HEIGHT = 800;
export const DEFAULT_MARKER_SEED = 0x0d1a0a5;
export const DEFAULT_MARKER_LABEL = 'MARKER 01';

const PALETTE = [
  '#1d3557', '#2a9d8f', '#e76f51', '#e9c46a', '#6d597a',
  '#b56576', '#457b9d', '#264653', '#d1495b', '#3d405b',
  '#f4a261', '#81b29a', '#ffffff', '#111111',
];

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

function escapeXml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function createMarkerSvg({
  width = MARKER_WIDTH,
  height = MARKER_HEIGHT,
  seed = DEFAULT_MARKER_SEED,
  label = DEFAULT_MARKER_LABEL,
} = {}) {
  const rand = mulberry32(seed);
  const range = (min, max) => min + rand() * (max - min);
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const round = (n) => Math.round(n * 10) / 10;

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

  const parts = [];

  // Base + outer frame (frame edges give strong long-range features).
  parts.push(`<rect width="${width}" height="${height}" fill="#f2e8cf"/>`);
  parts.push(`<rect x="6" y="6" width="${width - 12}" height="${height - 12}" fill="none" stroke="#111111" stroke-width="12"/>`);

  // Layer 1: large muted blocks for coarse-scale features.
  for (let i = 0; i < 14; i += 1) {
    const w = range(150, 340);
    const h = range(110, 260);
    const x = range(20, width - w - 20);
    const y = range(20, height - h - 20);
    const color = pick(PALETTE);
    const opacity = round(range(0.35, 0.8) * 100) / 100;
    parts.push(`<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" fill="${color}" opacity="${opacity}" transform="rotate(${Math.round(range(-18, 18))} ${round(x + w / 2)} ${round(y + h / 2)})"/>`);
  }

  // Layer 2: medium motifs and striped bars on a jittered grid (mid-scale features).
  const cell = 104;
  for (let gy = 0; gy < height / cell; gy += 1) {
    for (let gx = 0; gx < width / cell; gx += 1) {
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
    parts.push(motif(range(30, width - 30), range(30, height - 30), size));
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
  parts.push(emblem(width - 26, 26, true, false));
  parts.push(emblem(26, height - 26, false, true));
  parts.push(emblem(width - 26, height - 26, true, true));

  const titleBandX = Math.round(width * 0.2);
  const titleBandW = Math.round(width * 0.6);
  parts.push(`<g transform="rotate(-4 ${width / 2} ${height / 2})">
    <rect x="${titleBandX}" y="338" width="${titleBandW}" height="124" fill="#111111"/>
    <rect x="${titleBandX + 12}" y="350" width="${titleBandW - 24}" height="100" fill="none" stroke="#e9c46a" stroke-width="6"/>
    <text x="${width / 2}" y="424" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="900" font-size="66" letter-spacing="4" fill="#f2e8cf">DRAW TO LIFE</text>
  </g>`);
  parts.push(`<g transform="translate(${width / 2} 608)">
    <rect x="-230" y="-42" width="460" height="84" fill="#2a9d8f"/>
    <text x="0" y="22" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="900" font-size="54" letter-spacing="4" fill="#111111">${escapeXml(label)}</text>
  </g>`);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${parts.join('')}</svg>`;
}

export async function createMarkerPng(options = {}) {
  const svg = createMarkerSvg(options);
  return sharp(Buffer.from(svg)).png().toBuffer();
}

// Deterministic 32-bit marker seed derived from the opaque experience ID.
export function markerSeedFromId(id) {
  return createHash('sha256').update(id).digest().readUInt32BE(0);
}

export function markerLabelFromId(id) {
  return `CARD ${id.slice(0, 6).toUpperCase()}`;
}
