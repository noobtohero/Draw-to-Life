// Composes the printable PNG card: the marker at the exact compiled aspect ratio
// plus a launch QR code placed outside the target region.
import sharp from 'sharp';
import { CARD_DPI, CARD_LAYOUT_MM } from './config.js';
import { createQrPng } from './qr-service.js';

export const CARD_TITLE = 'DRAW TO LIFE';
export const CARD_QR_CAPTION = 'Scan to launch the AR experience';
export const CARD_INSTRUCTIONS = 'Allow the camera, then point it at the picture above. Keep the card flat and fully visible.';

const MM_PER_INCH = 25.4;
const CARD_COLORS = Object.freeze({
  background: '#ffffff',
  ink: '#151515',
  muted: '#555555',
  rule: '#d9d9d9',
});
const FONT_FAMILY = 'Arial, Helvetica, sans-serif';
// Average glyph advance of a sans-serif face relative to font size, used to
// wrap instruction text inside the printable margins.
const AVERAGE_GLYPH_ADVANCE = 0.52;
const LINE_HEIGHT_RATIO = 1.45;

const mmToPx = (mm) => Math.round((mm / MM_PER_INCH) * CARD_DPI);

export function computeCardLayout(targetImageWidth, targetImageHeight) {
  if (!(targetImageWidth > 0) || !(targetImageHeight > 0)) {
    throw new Error('Target image dimensions must be positive');
  }
  const cardWidth = mmToPx(CARD_LAYOUT_MM.width);
  const cardHeight = mmToPx(CARD_LAYOUT_MM.height);
  const margin = mmToPx(CARD_LAYOUT_MM.margin);
  const titleHeight = mmToPx(12);

  const targetWidth = mmToPx(CARD_LAYOUT_MM.targetWidth);
  const targetHeight = Math.round((targetWidth * targetImageHeight) / targetImageWidth);
  const targetX = Math.round((cardWidth - targetWidth) / 2);
  const targetY = margin + titleHeight;

  const qrSize = mmToPx(CARD_LAYOUT_MM.qrSize);
  const ruleY = targetY + targetHeight + mmToPx(2);
  const qrY = targetY + targetHeight + mmToPx(CARD_LAYOUT_MM.gapBelowTarget);
  const qrX = Math.round((cardWidth - qrSize) / 2);

  const captionFontSize = mmToPx(3.4);
  const captionY = qrY + qrSize + mmToPx(6);
  const instructionFontSize = mmToPx(2.8);
  const instructionLineHeight = Math.round(instructionFontSize * LINE_HEIGHT_RATIO);
  const instructionFirstY = captionY + mmToPx(5.5);
  const contentBottom = cardHeight - margin;

  if (targetX < 0 || targetX + targetWidth > cardWidth) {
    throw new Error('Card layout overflow: target is wider than the card');
  }
  if (instructionFirstY + instructionLineHeight > contentBottom) {
    throw new Error('Card layout overflow: content does not fit the card height');
  }

  return {
    dpi: CARD_DPI,
    cardWidth,
    cardHeight,
    margin,
    title: { x: cardWidth / 2, y: margin + mmToPx(7), fontSize: mmToPx(7.5) },
    target: { x: targetX, y: targetY, width: targetWidth, height: targetHeight },
    rule: { y: ruleY },
    qr: { x: qrX, y: qrY, size: qrSize },
    caption: { x: cardWidth / 2, y: captionY, fontSize: captionFontSize },
    instructions: {
      x: cardWidth / 2,
      firstY: instructionFirstY,
      lineHeight: instructionLineHeight,
      fontSize: instructionFontSize,
      maxCharsPerLine: Math.floor((cardWidth - margin * 2) / (instructionFontSize * AVERAGE_GLYPH_ADVANCE)),
      bottomLimit: contentBottom,
    },
  };
}

function escapeXml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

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

/**
 * Renders the printable card. The target region is filled with the marker image
 * at its compiled aspect ratio; the QR code is rendered below, outside it.
 */
export async function renderCardPng({ targetImage, targetWidth, targetHeight, qrText }) {
  const layout = computeCardLayout(targetWidth, targetHeight);
  const { target, qr, title, caption, instructions } = layout;

  const targetPng = await sharp(targetImage)
    .resize({ width: target.width, height: target.height, fit: 'contain', background: '#ffffff' })
    .png()
    .toBuffer();
  const qrPng = await createQrPng(qrText, qr.size);

  const instructionLines = wrapText(CARD_INSTRUCTIONS, instructions.maxCharsPerLine);
  const lastInstructionY = instructions.firstY + (instructionLines.length - 1) * instructions.lineHeight;
  if (lastInstructionY > instructions.bottomLimit) {
    throw new Error('Card layout overflow: instruction text does not fit the card');
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.cardWidth}" height="${layout.cardHeight}" viewBox="0 0 ${layout.cardWidth} ${layout.cardHeight}">
    <rect width="${layout.cardWidth}" height="${layout.cardHeight}" fill="${CARD_COLORS.background}"/>
    <text x="${title.x}" y="${title.y}" text-anchor="middle" font-family="${FONT_FAMILY}" font-weight="900" font-size="${title.fontSize}" letter-spacing="${Math.round(title.fontSize * 0.08)}" fill="${CARD_COLORS.ink}">${escapeXml(CARD_TITLE)}</text>
    <image x="${target.x}" y="${target.y}" width="${target.width}" height="${target.height}" preserveAspectRatio="none" href="data:image/png;base64,${targetPng.toString('base64')}"/>
    <line x1="${layout.margin}" y1="${layout.rule.y}" x2="${layout.cardWidth - layout.margin}" y2="${layout.rule.y}" stroke="${CARD_COLORS.rule}" stroke-width="${Math.max(1, Math.round(layout.margin / 12))}"/>
    <image x="${qr.x}" y="${qr.y}" width="${qr.size}" height="${qr.size}" href="data:image/png;base64,${qrPng.toString('base64')}"/>
    <text x="${caption.x}" y="${caption.y}" text-anchor="middle" font-family="${FONT_FAMILY}" font-weight="700" font-size="${caption.fontSize}" fill="${CARD_COLORS.ink}">${escapeXml(CARD_QR_CAPTION)}</text>
    ${instructionLines.map((line, index) => `<text x="${instructions.x}" y="${instructions.firstY + index * instructions.lineHeight}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="${instructions.fontSize}" fill="${CARD_COLORS.muted}">${escapeXml(line)}</text>`).join('')}
  </svg>`;

  return sharp(Buffer.from(svg))
    .png()
    .withMetadata({ density: CARD_DPI })
    .toBuffer();
}
