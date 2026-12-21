// Composes the printable trading-card PNG: a themed frame and title bar, one
// unified illustration window (the actual compiled character + secret marker
// target artwork), and a parchment QR/text box below it.
import sharp from 'sharp';
import { CARD_DPI, CARD_LAYOUT_MM } from './config.js';
import { createQrPng } from './qr-service.js';
import { DEFAULT_THEME, mixHex, resolveTheme } from './theme-service.js';

export const CARD_TITLE = 'DRAW TO LIFE';
export const CARD_QR_CAPTION = 'Scan to launch the AR experience';
export const CARD_FLAVOR = 'Bring your drawing to life. Tap the creature to make it jump.';
export const CARD_INSTRUCTIONS = 'Scan the QR, allow camera, then hold the card flat and fully visible.';
export const CARD_FOOTER = 'WEBAR CREATURE · TAP TO JUMP';

const MM_PER_INCH = 25.4;
const FONT_SERIF = 'Georgia, DejaVu Serif, Times New Roman, serif';
const FONT_SANS = 'Arial, Helvetica, DejaVu Sans, sans-serif';
// Average glyph advance of a sans-serif face relative to font size, used to
// wrap text inside the parchment box.
const AVERAGE_GLYPH_ADVANCE = 0.52;
const INSTRUCTION_LINE_HEIGHT_RATIO = 1.28;
const FLAVOR_LINE_HEIGHT_RATIO = 1.3;

const CARD_COLORS = Object.freeze({
  paper: '#ffffff',
  ink: '#102427',
  muted: '#4f4430',
  frameStroke: '#3b2a12',
  frameLight: '#fff3cf',
  titleText: '#fff4d6',
  panelInk: '#0b2025',
  goldMid: '#c79d4e',
  parchmentTop: '#fbf3dc',
  parchmentBottom: '#e7d19a',
  flavor: '#4a3b22',
  qrBorder: '#b08a45',
  divider: '#c5a768',
});

const mmToPx = (mm) => Math.round((mm / MM_PER_INCH) * CARD_DPI);

function wrapText(text, maxCharsPerLine) {
  const words = text.split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (candidate.length > maxCharsPerLine && line) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function escapeXml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function computeCardLayout(targetImageWidth, targetImageHeight) {
  if (!(targetImageWidth > 0) || !(targetImageHeight > 0)) {
    throw new Error('Target image dimensions must be positive');
  }
  const cardWidth = mmToPx(CARD_LAYOUT_MM.width);
  const cardHeight = mmToPx(CARD_LAYOUT_MM.height);
  const margin = mmToPx(CARD_LAYOUT_MM.margin);
  const contentInset = mmToPx(CARD_LAYOUT_MM.contentInset);
  const contentWidth = cardWidth - contentInset * 2;
  const gap = mmToPx(CARD_LAYOUT_MM.gap);
  const frame = {
    x: margin,
    y: margin,
    width: cardWidth - margin * 2,
    height: cardHeight - margin * 2,
    radius: mmToPx(CARD_LAYOUT_MM.cornerRadius),
  };

  const title = {
    x: contentInset,
    y: contentInset,
    width: contentWidth,
    height: mmToPx(CARD_LAYOUT_MM.titleHeight),
    radius: mmToPx(2.2),
    textX: contentInset + mmToPx(4.2),
    baselineY: contentInset + Math.round(mmToPx(CARD_LAYOUT_MM.titleHeight) * 0.68),
    fontSize: mmToPx(5.2),
    badgeCx: contentInset + contentWidth - mmToPx(7.2),
    badgeCy: contentInset + Math.round(mmToPx(CARD_LAYOUT_MM.titleHeight) / 2),
    badgeRadius: mmToPx(3.4),
    badgeFontSize: mmToPx(3.0),
  };

  // One unified illustration window holds the compiled target artwork.
  const targetWidth = mmToPx(CARD_LAYOUT_MM.targetWidth);
  const targetHeight = Math.round((targetWidth * targetImageHeight) / targetImageWidth);
  const targetX = Math.round((cardWidth - targetWidth) / 2);
  const targetY = title.y + title.height + gap;
  const target = {
    x: targetX,
    y: targetY,
    width: targetWidth,
    height: targetHeight,
    radius: mmToPx(2.5),
  };

  const bottomY = targetY + targetHeight + gap;
  const bottomLimit = frame.y + frame.height - mmToPx(3);
  const bottomHeight = bottomLimit - bottomY;
  if (bottomHeight < mmToPx(CARD_LAYOUT_MM.bottomMinHeight)) {
    throw new Error('Card layout overflow: target is too tall for the page');
  }
  const bottom = {
    x: contentInset,
    y: bottomY,
    width: contentWidth,
    height: bottomHeight,
    radius: mmToPx(2.8),
  };

  const qrSize = mmToPx(CARD_LAYOUT_MM.qrSize);
  const qrX = bottom.x + mmToPx(5);
  const qrY = bottom.y + Math.round((bottom.height - qrSize) / 2);
  const qr = {
    x: qrX,
    y: qrY,
    size: qrSize,
    frameX: qrX - mmToPx(1),
    frameY: qrY - mmToPx(1),
    frameSize: qrSize + mmToPx(2),
  };
  const textX = qr.frameX + qr.frameSize + mmToPx(4);
  const textRight = bottom.x + bottom.width - mmToPx(5);
  const textWidth = textRight - textX;

  const captionFontSize = mmToPx(2.75);
  const flavorFontSize = mmToPx(2.15);
  const flavorLineHeight = Math.round(flavorFontSize * FLAVOR_LINE_HEIGHT_RATIO);
  const instructionFontSize = mmToPx(2.0);
  const instructionLineHeight = Math.round(instructionFontSize * INSTRUCTION_LINE_HEIGHT_RATIO);
  const caption = {
    x: textX,
    y: bottom.y + mmToPx(11),
    fontSize: captionFontSize,
    bottomLimit: bottom.y + mmToPx(16),
  };
  const flavor = {
    x: textX,
    firstY: bottom.y + mmToPx(20.5),
    lineHeight: flavorLineHeight,
    fontSize: flavorFontSize,
    maxCharsPerLine: Math.floor(textWidth / (flavorFontSize * AVERAGE_GLYPH_ADVANCE)),
    bottomLimit: bottom.y + mmToPx(32),
  };
  const instructions = {
    x: textX,
    firstY: bottom.y + mmToPx(37),
    lineHeight: instructionLineHeight,
    fontSize: instructionFontSize,
    maxCharsPerLine: Math.floor(textWidth / (instructionFontSize * AVERAGE_GLYPH_ADVANCE)),
    bottomLimit: bottom.y + mmToPx(47.5),
  };
  const divider = {
    x1: textX,
    x2: textRight,
    y: bottom.y + bottom.height - mmToPx(11.5),
  };
  const footer = {
    x: textX,
    y: bottom.y + bottom.height - mmToPx(5.2),
    fontSize: mmToPx(1.9),
  };

  if (targetX < 0 || targetX + targetWidth > cardWidth) {
    throw new Error('Card layout overflow: target is wider than the card');
  }
  if (bottom.y + bottom.height > frame.y + frame.height) {
    throw new Error('Card layout overflow: content does not fit the card height');
  }
  if (textWidth < mmToPx(30) || divider.y <= instructions.firstY) {
    throw new Error('Card layout overflow: text area does not fit the card');
  }

  return {
    dpi: CARD_DPI,
    cardWidth,
    cardHeight,
    margin,
    frame,
    title,
    target,
    bottom,
    qr,
    caption,
    flavor,
    instructions,
    divider,
    footer,
  };
}

/**
 * Renders the printable trading card. `targetImage` is the unified artwork
 * (character blended with the secret tracking marker) that was compiled into
 * the MindAR target; it is printed with its exact aspect ratio.
 */
export async function renderCardPng({
  targetImage,
  targetWidth,
  targetHeight,
  qrText,
  theme = DEFAULT_THEME,
}) {
  const resolvedTheme = resolveTheme(theme);
  const layout = computeCardLayout(targetWidth, targetHeight);
  const { frame, title, target, bottom, qr, caption, flavor, instructions, divider, footer } = layout;

  const targetPng = await sharp(targetImage)
    .resize({ width: target.width, height: target.height, fit: 'contain', background: '#ffffff' })
    .png()
    .toBuffer();
  const qrPng = await createQrPng(qrText, qr.size);

  const flavorLines = wrapText(CARD_FLAVOR, flavor.maxCharsPerLine);
  const instructionLines = wrapText(CARD_INSTRUCTIONS, instructions.maxCharsPerLine);
  const lastFlavorY = flavor.firstY + (flavorLines.length - 1) * flavor.lineHeight;
  const lastInstructionY = instructions.firstY + (instructionLines.length - 1) * instructions.lineHeight;
  if (lastFlavorY > flavor.bottomLimit || lastInstructionY > instructions.bottomLimit) {
    throw new Error('Card layout overflow: text does not fit the card');
  }

  const borderWidth = Math.max(2, Math.round(mmToPx(0.45)));
  const lineWidth = Math.max(1, Math.round(mmToPx(0.22)));
  const artBorder = Math.max(2, Math.round(mmToPx(0.55)));
  const badgeTextBaseline = title.badgeCy + Math.round(title.badgeFontSize * 0.35);
  const titleEnd = mixHex(resolvedTheme.accentDark, '#071416', 0.45);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.cardWidth}" height="${layout.cardHeight}" viewBox="0 0 ${layout.cardWidth} ${layout.cardHeight}">
    <defs>
      <linearGradient id="frameGradient" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="${resolvedTheme.accentLight}"/>
        <stop offset="0.5" stop-color="${resolvedTheme.accent}"/>
        <stop offset="1" stop-color="${resolvedTheme.accentDark}"/>
      </linearGradient>
      <linearGradient id="titleGradient" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${resolvedTheme.accent}"/>
        <stop offset="1" stop-color="${titleEnd}"/>
      </linearGradient>
      <radialGradient id="badgeGradient" cx="35%" cy="30%" r="75%">
        <stop offset="0" stop-color="#fff0bd"/>
        <stop offset="1" stop-color="${resolvedTheme.secondary}"/>
      </radialGradient>
      <linearGradient id="parchmentGradient" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${CARD_COLORS.parchmentTop}"/>
        <stop offset="1" stop-color="${CARD_COLORS.parchmentBottom}"/>
      </linearGradient>
      <clipPath id="artClip">
        <rect x="${target.x}" y="${target.y}" width="${target.width}" height="${target.height}" rx="${target.radius}"/>
      </clipPath>
    </defs>

    <rect width="${layout.cardWidth}" height="${layout.cardHeight}" fill="${CARD_COLORS.paper}"/>
    <rect x="${frame.x}" y="${frame.y}" width="${frame.width}" height="${frame.height}" rx="${frame.radius}" fill="url(#frameGradient)" stroke="${CARD_COLORS.frameStroke}" stroke-width="${borderWidth}"/>
    <rect x="${frame.x + mmToPx(1.3)}" y="${frame.y + mmToPx(1.3)}" width="${frame.width - mmToPx(2.6)}" height="${frame.height - mmToPx(2.6)}" rx="${Math.max(1, frame.radius - mmToPx(1))}" fill="none" stroke="${CARD_COLORS.frameLight}" stroke-width="${lineWidth}" opacity="0.8"/>

    <rect x="${title.x}" y="${title.y}" width="${title.width}" height="${title.height}" rx="${title.radius}" fill="url(#titleGradient)" stroke="${CARD_COLORS.frameStroke}" stroke-width="${lineWidth}"/>
    <rect x="${title.x + mmToPx(1)}" y="${title.y + mmToPx(1)}" width="${title.width - mmToPx(2)}" height="${title.height - mmToPx(2)}" rx="${Math.max(1, title.radius - mmToPx(0.6))}" fill="none" stroke="${CARD_COLORS.frameLight}" stroke-width="${lineWidth}" opacity="0.75"/>
    <text x="${title.textX}" y="${title.baselineY}" font-family="${FONT_SERIF}" font-weight="700" font-size="${title.fontSize}" letter-spacing="${Math.round(title.fontSize * 0.06)}" fill="${CARD_COLORS.titleText}">${escapeXml(CARD_TITLE)}</text>
    <circle cx="${title.badgeCx}" cy="${title.badgeCy}" r="${title.badgeRadius}" fill="url(#badgeGradient)" stroke="${CARD_COLORS.frameStroke}" stroke-width="${lineWidth}"/>
    <text x="${title.badgeCx}" y="${badgeTextBaseline}" text-anchor="middle" font-family="${FONT_SANS}" font-weight="900" font-size="${title.badgeFontSize}" fill="${CARD_COLORS.ink}">AR</text>

    <rect x="${target.x}" y="${target.y}" width="${target.width}" height="${target.height}" rx="${target.radius}" fill="${CARD_COLORS.panelInk}" stroke="${CARD_COLORS.frameStroke}" stroke-width="${artBorder}"/>
    <g clip-path="url(#artClip)">
      <image x="${target.x}" y="${target.y}" width="${target.width}" height="${target.height}" preserveAspectRatio="none" href="data:image/png;base64,${targetPng.toString('base64')}"/>
    </g>
    <rect x="${target.x}" y="${target.y}" width="${target.width}" height="${target.height}" rx="${target.radius}" fill="none" stroke="${CARD_COLORS.frameLight}" stroke-width="${lineWidth}" opacity="0.9"/>

    <rect x="${bottom.x}" y="${bottom.y}" width="${bottom.width}" height="${bottom.height}" rx="${bottom.radius}" fill="url(#parchmentGradient)" stroke="${CARD_COLORS.frameStroke}" stroke-width="${borderWidth}"/>
    <rect x="${bottom.x + mmToPx(0.9)}" y="${bottom.y + mmToPx(0.9)}" width="${bottom.width - mmToPx(1.8)}" height="${bottom.height - mmToPx(1.8)}" rx="${Math.max(1, bottom.radius - mmToPx(0.7))}" fill="none" stroke="${CARD_COLORS.qrBorder}" stroke-width="${lineWidth}" opacity="0.7"/>
    <rect x="${qr.frameX}" y="${qr.frameY}" width="${qr.frameSize}" height="${qr.frameSize}" rx="${mmToPx(1.2)}" fill="#ffffff" stroke="${CARD_COLORS.qrBorder}" stroke-width="${lineWidth}"/>
    <image x="${qr.x}" y="${qr.y}" width="${qr.size}" height="${qr.size}" href="data:image/png;base64,${qrPng.toString('base64')}"/>
    <text x="${caption.x}" y="${caption.y}" font-family="${FONT_SANS}" font-weight="800" font-size="${caption.fontSize}" fill="${CARD_COLORS.ink}">${escapeXml(CARD_QR_CAPTION)}</text>
    ${flavorLines.map((line, index) => `<text x="${flavor.x}" y="${flavor.firstY + index * flavor.lineHeight}" font-family="${FONT_SANS}" font-style="italic" font-size="${flavor.fontSize}" fill="${CARD_COLORS.flavor}">${escapeXml(line)}</text>`).join('')}
    ${instructionLines.map((line, index) => `<text x="${instructions.x}" y="${instructions.firstY + index * instructions.lineHeight}" font-family="${FONT_SANS}" font-size="${instructions.fontSize}" fill="${CARD_COLORS.muted}">${escapeXml(line)}</text>`).join('')}
    <line x1="${divider.x1}" y1="${divider.y}" x2="${divider.x2}" y2="${divider.y}" stroke="${CARD_COLORS.divider}" stroke-width="${lineWidth}"/>
    <text x="${footer.x}" y="${footer.y}" font-family="${FONT_SANS}" font-weight="800" font-size="${footer.fontSize}" letter-spacing="${mmToPx(0.15)}" fill="${titleEnd}">${escapeXml(CARD_FOOTER)}</text>
  </svg>`;

  return sharp(Buffer.from(svg))
    .png()
    .withMetadata({ density: CARD_DPI })
    .toBuffer();
}
