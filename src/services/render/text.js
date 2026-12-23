import path from 'node:path';
import * as fontkit from 'fontkit';
import { ROOT_DIR } from '../../config.js';

const FONT_DIR = path.join(ROOT_DIR, 'assets', 'fonts');

const FONT_FILES = Object.freeze({
  kanitRegular: 'Kanit-Regular.ttf',
  kanitSemiBold: 'Kanit-SemiBold.ttf',
  kanitBold: 'Kanit-Bold.ttf',
  kanitBlack: 'Kanit-Black.ttf',
  cinzel: 'Cinzel-Variable.ttf',
});

const fontCache = new Map();

/** Loads a bundled OFL font, applying a variation axis for variable fonts. */
export function loadFont(key, { weight } = {}) {
  const file = FONT_FILES[key];
  if (!file) throw new Error(`Unknown font: ${key}`);
  const cacheKey = weight ? `${key}:${weight}` : key;
  const cached = fontCache.get(cacheKey);
  if (cached) return cached;

  let font = fontkit.openSync(path.join(FONT_DIR, file));
  if (weight && typeof font.getVariation === 'function') {
    font = font.getVariation({ wght: weight });
  }
  fontCache.set(cacheKey, font);
  return font;
}

export function containsThai(text) {
  return /[\u0E00-\u0E7F]/.test(text);
}

export function fontForText(text, { thai = 'kanitBold', latin = 'cinzel', weight = 700 } = {}) {
  if (containsThai(text)) {
    return { font: loadFont(thai), script: 'thai', language: 'th' };
  }
  return { font: loadFont(latin, { weight }), script: 'latn', language: 'en' };
}

const segmenters = new Map();
function graphemes(text, locale) {
  let segmenter = segmenters.get(locale);
  if (!segmenter) {
    segmenter = new Intl.Segmenter(locale, { granularity: 'grapheme' });
    segmenters.set(locale, segmenter);
  }
  return Array.from(segmenter.segment(text), (part) => part.segment);
}

export function measureText(font, text, { size, script = 'latn', language = 'en', features = [] }) {
  const run = font.layout(text, features, script, language);
  const scale = size / font.unitsPerEm;
  let width = 0;
  for (const position of run.positions) width += position.xAdvance;
  return width * scale;
}

/**
 * Converts text to SVG path markup positioned relative to (0, 0) = left end of the baseline.
 * Glyph outlines come from fontkit so Thai combining marks and GPOS positioning render correctly in librsvg.
 */
export function textPathMarkup(font, text, { size, script = 'latn', language = 'en', features = [] }) {
  const run = font.layout(text, features, script, language);
  const scale = size / font.unitsPerEm;
  const parts = [];
  let penX = 0;
  for (let i = 0; i < run.glyphs.length; i++) {
    const glyph = run.glyphs[i];
    const position = run.positions[i];
    const d = glyph.path.toSVG();
    if (d) {
      const tx = penX + position.xOffset * scale;
      const ty = -position.yOffset * scale;
      parts.push(`<path d="${d}" transform="translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${scale.toFixed(5)} ${(-scale).toFixed(5)})"/>`);
    }
    penX += position.xAdvance * scale;
  }
  return { markup: parts.join(''), width: penX };
}

/** Wraps text to a pixel width using grapheme clusters and break opportunities (spaces). */
export function wrapText(font, text, { size, maxWidth, maxLines = Infinity, script = 'latn', language = 'en', features = [] }) {
  const normalized = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!normalized) return [];

  const locale = script === 'thai' ? 'th' : 'en';
  const units = graphemes(normalized, locale);
  const lines = [];
  let line = '';
  let lastBreak = -1; // index in `line` where a space break opportunity exists

  const fits = (candidate) => measureText(font, candidate.trimEnd(), { size, script, language, features }) <= maxWidth;

  for (const unit of units) {
    const candidate = line + unit;
    if (fits(candidate)) {
      line = candidate;
      if (unit === ' ') lastBreak = line.length - 1;
      continue;
    }
    if (line.trim()) {
      if (unit === ' ') {
        lines.push(line.trimEnd());
        line = '';
        lastBreak = -1;
        continue;
      }
      if (lastBreak > 0 && script !== 'thai') {
        // Keep Latin words whole when possible.
        const carry = line.slice(lastBreak + 1);
        lines.push(line.slice(0, lastBreak).trimEnd());
        line = carry + unit;
        lastBreak = -1;
      } else {
        lines.push(line.trimEnd());
        line = unit === ' ' ? '' : unit;
        lastBreak = -1;
      }
    } else {
      line = unit === ' ' ? '' : unit;
    }
    // A single cluster wider than maxWidth: keep it on its own line rather than looping forever.
    if (!fits(line) && line.length > 1) {
      const chars = graphemes(line, locale);
      const head = chars.slice(0, -1).join('');
      const tail = chars.at(-1);
      if (head) lines.push(head);
      line = tail;
    }
  }
  if (line.trim()) lines.push(line.trimEnd());

  if (lines.length > maxLines) {
    const clipped = lines.slice(0, maxLines);
    const last = clipped[maxLines - 1];
    let withEllipsis = `${last}…`;
    while (withEllipsis.length > 1 && !fits(withEllipsis)) {
      const chars = graphemes(withEllipsis, locale);
      withEllipsis = `${chars.slice(0, -2).join('')}…`;
    }
    clipped[maxLines - 1] = withEllipsis;
    return clipped;
  }
  return lines;
}

/** Shrinks font size until the text fits on a single line. */
export function fitSingleLine(font, text, { size, minSize, maxWidth, script = 'latn', language = 'en', weight = 400 }) {
  let current = size;
  while (current > minSize) {
    const width = measureText(font, text, { size: current, script, language });
    if (width <= maxWidth) break;
    current -= Math.max(1, Math.round(current * 0.04));
  }
  return current;
}

/** Truncates a single line with an ellipsis when it still does not fit at minSize. */
export function ellipsizeToFit(font, text, { size, maxWidth, script = 'latn', language = 'en' }) {
  if (measureText(font, text, { size, script, language }) <= maxWidth) return text;
  const locale = script === 'thai' ? 'th' : 'en';
  const chars = graphemes(text, locale);
  let result = text;
  while (chars.length > 1) {
    chars.pop();
    result = `${chars.join('')}…`;
    if (measureText(font, result, { size, script, language }) <= maxWidth) return result;
  }
  return '…';
}

/**
 * Renders centered or left-aligned text as an SVG group. Baseline `y` is the text baseline.
 */
export function textGroup(text, { x, y, size, fontKey, weight, thaiFont = 'kanitBold', latinFont = 'cinzel', align = 'left', fill = '#fff', opacity = 1, letterSpacing = 0, maxWidth, minSize, singleLine = true, script, language, extra = '' }) {
  let font;
  let resolvedScript;
  let resolvedLanguage;
  if (script) {
    font = loadFont(fontKey ?? thaiFont, { weight });
    resolvedScript = script;
    resolvedLanguage = language ?? (script === 'thai' ? 'th' : 'en');
  } else {
    const picked = fontForText(text, { thai: thaiFont, latin: latinFont, weight });
    font = picked.font;
    resolvedScript = picked.script;
    resolvedLanguage = picked.language;
  }

  let fontSize = size;
  let content = text;
  if (maxWidth && singleLine) {
    if (minSize) {
      fontSize = fitSingleLine(font, text, { size, minSize, maxWidth, script: resolvedScript, language: resolvedLanguage });
    }
    content = ellipsizeToFit(font, text, { size: fontSize, maxWidth, script: resolvedScript, language: resolvedLanguage });
  }

  const { markup, width } = textPathMarkup(font, content, { size: fontSize, script: resolvedScript, language: resolvedLanguage });
  const offsetX = align === 'center' ? -width / 2 : align === 'right' ? -width : 0;
  const spacing = letterSpacing ? ` letter-spacing="${letterSpacing}"` : '';
  return `<g transform="translate(${x + offsetX} ${y})" fill="${fill}" opacity="${opacity}"${spacing} ${extra}>${markup}</g>`;
}
