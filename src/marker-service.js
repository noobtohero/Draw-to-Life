// Generates themed tracking artwork: a deterministic high-feature secret-marker
// pattern with the processed character blended into a single target image. The
// same combined image is compiled by MindAR and printed on the card, so the
// drawing and tracking marker are literally one illustration. Output is
// deterministic: same seed + label + theme + character -> same PNG.
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { DEFAULT_THEME, resolveTheme } from './theme-service.js';

export const MARKER_WIDTH = 1200;
export const MARKER_HEIGHT = 800;
export const DEFAULT_MARKER_SEED = 0x0d1a0a5;
export const DEFAULT_MARKER_LABEL = 'MARKER 01';

const PAPER = '#f4ecd8';
const INK = '#111820';
const CREAM = '#fff4d6';
const WHITE = '#ffffff';

function themedPalette(theme) {
  return [
    theme.accentDark, theme.accent, theme.accentLight, theme.secondary,
    theme.accentDark, theme.accent, CREAM, INK, WHITE,
  ];
}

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

export function createMarkerPatternSvg({
  width = MARKER_WIDTH,
  height = MARKER_HEIGHT,
  seed = DEFAULT_MARKER_SEED,
  label = DEFAULT_MARKER_LABEL,
  theme = DEFAULT_THEME,
} = {}) {
  const resolvedTheme = resolveTheme(theme);
  const palette = themedPalette(resolvedTheme);
  const rand = mulberry32(seed);
  const range = (min, max) => min + rand() * (max - min);
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const round = (n) => Math.round(n * 10) / 10;

  function motif(cx, cy, size) {
    const color = pick(palette);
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
    const color = pick(palette);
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
  parts.push(`<rect width="${width}" height="${height}" fill="${PAPER}"/>`);
  parts.push(`<rect x="6" y="6" width="${width - 12}" height="${height - 12}" fill="none" stroke="${INK}" stroke-width="12"/>`);
  parts.push(`<rect x="26" y="26" width="${width - 52}" height="${height - 52}" fill="none" stroke="${resolvedTheme.accentLight}" stroke-width="5" opacity="0.9"/>`);

  // Layer 1: large muted blocks for coarse-scale features.
  for (let i = 0; i < 16; i += 1) {
    const w = range(140, 320);
    const h = range(100, 240);
    const x = range(24, width - w - 24);
    const y = range(24, height - h - 24);
    const color = pick(palette);
    const opacity = round(range(0.35, 0.78) * 100) / 100;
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
  for (let i = 0; i < 240; i += 1) {
    const size = range(10, 24);
    parts.push(motif(range(30, width - 30), range(30, height - 30), size));
  }

  // Layer 4: themed corner emblems and title/label ribbons.
  const emblemSize = Math.round(Math.min(width, height) * 0.115);
  const emblem = (x, y, flipX, flipY) => {
    const tx = flipX ? -1 : 1;
    const ty = flipY ? -1 : 1;
    const pad = Math.round(emblemSize * 0.15);
    const inner = emblemSize - pad * 2;
    return `<g transform="translate(${x} ${y}) scale(${tx} ${ty})">
      <rect x="0" y="0" width="${emblemSize}" height="${emblemSize}" fill="${INK}"/>
      <rect x="${pad}" y="${pad}" width="${inner}" height="${inner}" fill="${CREAM}"/>
      <polygon points="${emblemSize * 0.5},${emblemSize * 0.24} ${emblemSize * 0.76},${emblemSize * 0.74} ${emblemSize * 0.24},${emblemSize * 0.74}" fill="${resolvedTheme.secondary}"/>
      <circle cx="${emblemSize * 0.5}" cy="${emblemSize * 0.57}" r="${emblemSize * 0.11}" fill="${resolvedTheme.accentDark}"/>
    </g>`;
  };
  const edge = Math.round(Math.min(width, height) * 0.03);
  parts.push(emblem(edge, edge, false, false));
  parts.push(emblem(width - edge, edge, true, false));
  parts.push(emblem(edge, height - edge, false, true));
  parts.push(emblem(width - edge, height - edge, true, true));

  const ribbonW = Math.round(width * 0.39);
  const ribbonH = Math.round(height * 0.082);
  const topRibbonY = Math.round(height * 0.055);
  parts.push(`<g transform="translate(${width / 2} ${topRibbonY})">
    <rect x="${-ribbonW / 2}" y="${-ribbonH / 2}" width="${ribbonW}" height="${ribbonH}" rx="${Math.round(ribbonH * 0.18)}" fill="${resolvedTheme.accentDark}" stroke="${resolvedTheme.accentLight}" stroke-width="4"/>
    <text x="0" y="${Math.round(ribbonH * 0.25)}" text-anchor="middle" font-family="Georgia, DejaVu Serif, Times New Roman, serif" font-weight="700" font-size="${Math.round(ribbonH * 0.58)}" letter-spacing="3" fill="${CREAM}">DRAW TO LIFE</text>
  </g>`);
  const labelRibbonW = Math.round(width * 0.4);
  const labelRibbonH = Math.round(height * 0.088);
  const labelY = Math.round(height * 0.925);
  parts.push(`<g transform="translate(${width / 2} ${labelY})">
    <rect x="${-labelRibbonW / 2}" y="${-labelRibbonH / 2}" width="${labelRibbonW}" height="${labelRibbonH}" rx="${Math.round(labelRibbonH * 0.18)}" fill="${INK}" stroke="${resolvedTheme.secondary}" stroke-width="5"/>
    <text x="0" y="${Math.round(labelRibbonH * 0.24)}" text-anchor="middle" font-family="Arial, Helvetica, DejaVu Sans, sans-serif" font-weight="900" font-size="${Math.round(labelRibbonH * 0.52)}" letter-spacing="3" fill="${CREAM}">${escapeXml(label)}</text>
  </g>`);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${parts.join('')}</svg>`;
}

export async function createMarkerPatternPng(options = {}) {
  const svg = createMarkerPatternSvg(options);
  return sharp(Buffer.from(svg)).png().toBuffer();
}

function createGlowOverlaySvg(width, height, theme) {
  const cx = width / 2;
  const cy = Math.round(height * 0.495);
  const haloRx = Math.round(width * 0.36);
  const haloRy = Math.round(height * 0.34);
  const ringRx = Math.round(width * 0.405);
  const ringRy = Math.round(height * 0.375);
  const innerRx = Math.round(width * 0.34);
  const innerRy = Math.round(height * 0.315);
  const stroke = Math.max(3, Math.round(width / 200));
  const dash = Math.round(width / 45);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
      <radialGradient id="halo" cx="50%" cy="50%" r="50%">
        <stop offset="0" stop-color="${CREAM}" stop-opacity="0.86"/>
        <stop offset="0.58" stop-color="${CREAM}" stop-opacity="0.42"/>
        <stop offset="1" stop-color="${CREAM}" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <ellipse cx="${cx}" cy="${cy}" rx="${haloRx}" ry="${haloRy}" fill="url(#halo)"/>
    <ellipse cx="${cx}" cy="${cy}" rx="${ringRx}" ry="${ringRy}" fill="none" stroke="${theme.accentLight}" stroke-width="${stroke * 2}" stroke-dasharray="${dash} ${Math.round(dash * 0.65)}" opacity="0.9"/>
    <ellipse cx="${cx}" cy="${cy}" rx="${innerRx}" ry="${innerRy}" fill="none" stroke="${theme.secondary}" stroke-width="${stroke}" stroke-dasharray="${Math.round(dash * 0.45)} ${Math.round(dash * 0.55)}" opacity="0.85"/>
  </svg>`;
}

/**
 * Composes the themed pattern and processed character into one target artwork.
 * Returns the pattern alone when no character image is supplied.
 */
export async function composeTargetArtwork({
  width = MARKER_WIDTH,
  height = MARKER_HEIGHT,
  patternImage,
  characterImage = null,
  theme = DEFAULT_THEME,
} = {}) {
  const resolvedTheme = resolveTheme(theme);
  if (!characterImage) return sharp(patternImage).png().toBuffer();

  const box = {
    x: Math.round(width * 0.09),
    y: Math.round(height * 0.125),
    width: Math.round(width * 0.82),
    height: Math.round(height * 0.74),
  };
  const maxWidth = Math.round(width * 0.633);
  const maxHeight = Math.round(height * 0.675);
  const character = await sharp(characterImage)
    .rotate()
    .ensureAlpha()
    .resize({ width: maxWidth, height: maxHeight, fit: 'inside', withoutEnlargement: true })
    .png()
    .toBuffer({ resolveWithObject: true });
  const charLeft = Math.round(box.x + (box.width - character.info.width) / 2);
  const charTop = Math.round(box.y + (box.height - character.info.height) / 2);

  const glowPng = await sharp(Buffer.from(createGlowOverlaySvg(width, height, resolvedTheme))).png().toBuffer();
  return sharp(patternImage)
    .composite([
      { input: glowPng, left: 0, top: 0 },
      { input: character.data, left: charLeft, top: charTop },
    ])
    .png()
    .toBuffer();
}

export async function createTargetArtworkPng({
  width = MARKER_WIDTH,
  height = MARKER_HEIGHT,
  seed = DEFAULT_MARKER_SEED,
  label = DEFAULT_MARKER_LABEL,
  theme = DEFAULT_THEME,
  characterImage = null,
} = {}) {
  const resolvedTheme = resolveTheme(theme);
  const patternImage = await createMarkerPatternPng({ width, height, seed, label, theme: resolvedTheme });
  return composeTargetArtwork({
    width,
    height,
    patternImage,
    characterImage,
    theme: resolvedTheme,
  });
}

// Deterministic 32-bit marker seed derived from the opaque experience ID.
export function markerSeedFromId(id) {
  return createHash('sha256').update(id).digest().readUInt32BE(0);
}

export function markerLabelFromId(id) {
  return `CARD ${id.slice(0, 6).toUpperCase()}`;
}
