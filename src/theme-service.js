// Extracts a deterministic color theme from a processed character PNG so the
// generated tracking artwork and trading card frame match the user's drawing.
// Only opaque pixels contribute; grayscale/empty art falls back to the default.
import sharp from 'sharp';

export const DEFAULT_THEME = Object.freeze({
  accent: '#2a9d8f',
  accentLight: '#8ed6c8',
  accentDark: '#124b46',
  secondary: '#e76f51',
});

const SAMPLE_MAX_DIMENSION = 96;
const ALPHA_OPAQUE_THRESHOLD = 128;
const MIN_CHROMA_SATURATION = 0.18;
const MIN_LIGHTNESS = 0.12;
const MAX_LIGHTNESS = 0.92;
const SECONDARY_MIN_HUE_DISTANCE = 25;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function parseHex(hex) {
  const value = String(hex).replace('#', '');
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ];
}

function toHex(r, g, b) {
  return `#${[r, g, b].map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('')}`;
}

function rgbToHsl(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0));
  else if (max === gn) h = ((bn - rn) / d + 2);
  else h = ((rn - gn) / d + 4);
  return { h: h * 60, s, l };
}

function hslToRgb(h, s, l) {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

export function mixHex(colorA, colorB, weightB = 0.5) {
  const [ar, ag, ab] = parseHex(colorA);
  const [br, bg, bb] = parseHex(colorB);
  const w = clamp(weightB, 0, 1);
  return toHex(ar + (br - ar) * w, ag + (bg - ag) * w, ab + (bb - ab) * w);
}

export function resolveTheme(theme) {
  const source = theme && typeof theme === 'object' ? theme : {};
  return {
    accent: source.accent ?? DEFAULT_THEME.accent,
    accentLight: source.accentLight ?? DEFAULT_THEME.accentLight,
    accentDark: source.accentDark ?? DEFAULT_THEME.accentDark,
    secondary: source.secondary ?? DEFAULT_THEME.secondary,
  };
}

function themedColor(hue, saturation, lightness) {
  const [r, g, b] = hslToRgb(hue, saturation, lightness);
  return toHex(r, g, b);
}

/**
 * @param {Buffer} characterPng processed transparent character image
 * @returns {Promise<{accent: string, accentLight: string, accentDark: string, secondary: string}>}
 */
export async function extractThemeFromCharacter(characterPng) {
  let pixels;
  try {
    pixels = await sharp(characterPng)
      .ensureAlpha()
      .resize({ width: SAMPLE_MAX_DIMENSION, height: SAMPLE_MAX_DIMENSION, fit: 'inside', withoutEnlargement: true })
      .raw()
      .toBuffer({ resolveWithObject: true });
  } catch {
    return { ...DEFAULT_THEME };
  }
  const { data, info } = pixels;
  const bins = new Map();
  let opaqueCount = 0;
  for (let i = 0; i < info.width * info.height; i += 1) {
    const offset = i * 4;
    if (data[offset + 3] < ALPHA_OPAQUE_THRESHOLD) continue;
    opaqueCount += 1;
    const r = data[offset];
    const g = data[offset + 1];
    const b = data[offset + 2];
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    let bin = bins.get(key);
    if (!bin) {
      bin = { r: 0, g: 0, b: 0, count: 0 };
      bins.set(key, bin);
    }
    bin.r += r;
    bin.g += g;
    bin.b += b;
    bin.count += 1;
  }
  if (opaqueCount === 0) return { ...DEFAULT_THEME };

  const candidates = [];
  for (const bin of bins.values()) {
    const r = bin.r / bin.count;
    const g = bin.g / bin.count;
    const b = bin.b / bin.count;
    const hsl = rgbToHsl(r, g, b);
    if (hsl.s < MIN_CHROMA_SATURATION || hsl.l < MIN_LIGHTNESS || hsl.l > MAX_LIGHTNESS) continue;
    // Favor colors that are common, saturated and mid-toned.
    const score = bin.count * (0.35 + hsl.s) * (1 - Math.abs(hsl.l - 0.5) * 0.85);
    candidates.push({ ...hsl, score, share: bin.count / opaqueCount });
  }
  if (candidates.length === 0) return { ...DEFAULT_THEME };
  candidates.sort((a, b) => b.score - a.score);

  const accentCandidate = candidates[0];
  const accentSat = clamp(accentCandidate.s, 0.5, 0.78);
  const accentLightness = clamp(accentCandidate.l, 0.38, 0.52);
  const accent = themedColor(accentCandidate.h, accentSat, accentLightness);
  const accentLight = themedColor(accentCandidate.h, clamp(accentSat * 0.72, 0.35, 0.65), 0.78);
  const accentDark = themedColor(accentCandidate.h, clamp(accentSat * 0.85, 0.38, 0.68), 0.2);

  const secondaryCandidate = candidates.find((candidate) => {
    const distance = Math.abs(((candidate.h - accentCandidate.h + 540) % 360) - 180);
    return distance >= SECONDARY_MIN_HUE_DISTANCE;
  });
  const secondary = secondaryCandidate
    ? themedColor(secondaryCandidate.h, clamp(secondaryCandidate.s, 0.5, 0.78), clamp(secondaryCandidate.l, 0.52, 0.62))
    : DEFAULT_THEME.secondary;

  return { accent, accentLight, accentDark, secondary };
}
