// Composes the printable trading-card style PNG: a title bar, the real processed
// character art window, the unique marker at its exact compiled aspect ratio,
// and a QR/text box outside the marker region.
import sharp from 'sharp';
import { CARD_DPI, CARD_LAYOUT_MM } from './config.js';
import { createQrPng } from './qr-service.js';

export const CARD_TITLE = 'DRAW TO LIFE';
export const CARD_QR_CAPTION = 'Scan to launch the AR experience';
export const CARD_INSTRUCTIONS = 'Allow the camera, then point it at the picture above. Keep the card flat and fully visible.';
export const CARD_FOOTER = 'WEBAR CREATURE · TAP TO JUMP';

const MM_PER_INCH = 25.4;
const FONT_SERIF = 'Georgia, DejaVu Serif, Times New Roman, serif';
const FONT_SANS = 'Arial, Helvetica, DejaVu Sans, sans-serif';
// Average glyph advance of a sans-serif face relative to font size, used to
// wrap instruction text inside the parchment text box.
const AVERAGE_GLYPH_ADVANCE = 0.52;
const LINE_HEIGHT_RATIO = 1.35;

const CARD_COLORS = Object.freeze({
  paper: '#ffffff',
  ink: '#102427',
  muted: '#4f4430',
  frameStroke: '#3b2a12',
  frameLight: '#f8e9bb',
  titleText: '#fff4d6',
  footer: '#7a5719',
  markerPanel: '#0b2025',
  markerStroke: '#c89d4f',
  qrBorder: '#b08a45',
  goldLight: '#f3dc9e',
  goldMid: '#c79d4e',
  goldDark: '#90692c',
  artTop: '#1b5a58',
  artBottom: '#0b2531',
  artGlow: '#e9c46a',
  parchmentTop: '#fbf3dc',
  parchmentBottom: '#e7d19a',
});

const mmToPx = (mm) => Math.round((mm / MM_PER_INCH) * CARD_DPI);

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

  // Title bar with the card name and an AR attribute badge.
  const title = {
    x: contentInset,
    y: contentInset,
    width: contentWidth,
    height: mmToPx(CARD_LAYOUT_MM.titleHeight),
    radius: mmToPx(2),
    textX: contentInset + mmToPx(4),
    baselineY: contentInset + Math.round(mmToPx(CARD_LAYOUT_MM.titleHeight) * 0.69),
    fontSize: mmToPx(4.6),
    badgeCx: contentInset + contentWidth - mmToPx(6.5),
    badgeCy: contentInset + Math.round(mmToPx(CARD_LAYOUT_MM.titleHeight) / 2),
    badgeRadius: mmToPx(2.9),
    badgeFontSize: mmToPx(2.5),
  };

  // Art window: the real processed drawing after background removal.
  const art = {
    x: contentInset,
    y: title.y + title.height + gap,
    width: contentWidth,
    height: mmToPx(CARD_LAYOUT_MM.artHeight),
    radius: mmToPx(2.5),
  };
  art.inner = {
    x: art.x + mmToPx(3),
    y: art.y + mmToPx(1.5),
    width: art.width - mmToPx(6),
    height: art.height - mmToPx(3),
  };

  // Tracking marker: exact compiled aspect ratio, centered under the art.
  const targetWidth = mmToPx(CARD_LAYOUT_MM.targetWidth);
  const targetHeight = Math.round((targetWidth * targetImageHeight) / targetImageWidth);
  const targetX = Math.round((cardWidth - targetWidth) / 2);
  const targetY = art.y + art.height + gap;
  const target = { x: targetX, y: targetY, width: targetWidth, height: targetHeight };
  const markerPanel = {
    x: contentInset,
    y: targetY - mmToPx(1),
    width: contentWidth,
    height: targetHeight + mmToPx(2),
    radius: mmToPx(2.5),
  };

  // Bottom parchment box: QR on the left, caption and instructions on the right.
  const bottom = {
    x: contentInset,
    y: targetY + targetHeight + gap,
    width: contentWidth,
    height: mmToPx(CARD_LAYOUT_MM.bottomHeight),
    radius: mmToPx(2.5),
  };
  const qrSize = mmToPx(CARD_LAYOUT_MM.qrSize);
  const qrX = bottom.x + mmToPx(3);
  const qrY = bottom.y + Math.round((bottom.height - qrSize) / 2);
  const qr = {
    x: qrX,
    y: qrY,
    size: qrSize,
    frameX: qrX - mmToPx(0.8),
    frameY: qrY - mmToPx(0.8),
    frameSize: qrSize + mmToPx(1.6),
  };
  const textX = qrX + qrSize + mmToPx(3);
  const textWidth = bottom.x + bottom.width - mmToPx(3) - textX;
  const captionFontSize = mmToPx(2.45);
  const instructionFontSize = mmToPx(2.0);
  const instructionLineHeight = Math.round(instructionFontSize * LINE_HEIGHT_RATIO);
  const caption = {
    x: textX,
    y: bottom.y + mmToPx(6.1),
    fontSize: captionFontSize,
  };
  const instructions = {
    x: textX,
    firstY: bottom.y + mmToPx(10.6),
    lineHeight: instructionLineHeight,
    fontSize: instructionFontSize,
    maxCharsPerLine: Math.floor(textWidth / (instructionFontSize * AVERAGE_GLYPH_ADVANCE)),
    bottomLimit: bottom.y + bottom.height - mmToPx(6.2),
  };
  const footer = {
    x: textX,
    y: bottom.y + bottom.height - mmToPx(4.2),
    fontSize: mmToPx(1.85),
  };

  if (targetX < 0 || targetX + targetWidth > cardWidth) {
    throw new Error('Card layout overflow: target is wider than the card');
  }
  if (bottom.y + bottom.height > frame.y + frame.height - mmToPx(1)) {
    throw new Error('Card layout overflow: content does not fit the card height');
  }
  if (markerPanel.x < frame.x || markerPanel.x + markerPanel.width > frame.x + frame.width) {
    throw new Error('Card layout overflow: marker panel is wider than the card');
  }

  return {
    dpi: CARD_DPI,
    cardWidth,
    cardHeight,
    margin,
    frame,
    title,
    art,
    target,
    markerPanel,
    bottom,
    qr,
    caption,
    instructions,
    footer,
    footerText: CARD_FOOTER,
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

function renderCharacterOrPlaceholder(characterDataUri, layout) {
  const { art } = layout;
  if (characterDataUri) {
    return `<image x="${art.inner.x}" y="${art.inner.y}" width="${art.inner.width}" height="${art.inner.height}" preserveAspectRatio="xMidYMid meet" href="${characterDataUri}"/>`;
  }
  const cx = art.x + art.width / 2;
  const cy = art.y + art.height / 2;
  return `<g opacity="0.55">
    <circle cx="${cx}" cy="${cy - mmToPx(2)}" r="${mmToPx(4)}" fill="#f3dc9e"/>
    <path d="M ${cx - mmToPx(6)} ${cy + mmToPx(7)} Q ${cx} ${cy - mmToPx(1)} ${cx + mmToPx(6)} ${cy + mmToPx(7)} Z" fill="#f3dc9e"/>
    <text x="${cx}" y="${art.y + art.height - mmToPx(2.2)}" text-anchor="middle" font-family="${FONT_SANS}" font-weight="700" font-size="${mmToPx(2.1)}" letter-spacing="${mmToPx(0.3)}" fill="#f3dc9e">YOUR CHARACTER</text>
  </g>`;
}

/**
 * Renders the printable card. The character art window contains the real
 * processed drawing (after background removal); the marker keeps its compiled
 * aspect ratio and the QR code sits below it.
 */
export async function renderCardPng({
  targetImage,
  targetWidth,
  targetHeight,
  qrText,
  characterImage = null,
}) {
  const layout = computeCardLayout(targetWidth, targetHeight);
  const { frame, title, art, target, markerPanel, bottom, qr, caption, instructions, footer } = layout;

  const targetPng = await sharp(targetImage)
    .resize({ width: target.width, height: target.height, fit: 'contain', background: '#ffffff' })
    .png()
    .toBuffer();
  let characterDataUri = null;
  if (characterImage) {
    const characterPng = await sharp(characterImage).png().toBuffer();
    characterDataUri = `data:image/png;base64,${characterPng.toString('base64')}`;
  }
  const qrPng = await createQrPng(qrText, qr.size);

  const instructionLines = wrapText(CARD_INSTRUCTIONS, instructions.maxCharsPerLine);
  const lastInstructionY = instructions.firstY + (instructionLines.length - 1) * instructions.lineHeight;
  if (lastInstructionY > instructions.bottomLimit) {
    throw new Error('Card layout overflow: instruction text does not fit the card');
  }

  const badgeTextBaseline = title.badgeCy + Math.round(title.badgeFontSize * 0.35);
  const borderWidth = Math.max(2, Math.round(mmToPx(0.45)));
  const lineWidth = Math.max(1, Math.round(mmToPx(0.22)));
  const artBorder = Math.max(2, Math.round(mmToPx(0.5)));
  const sparkle = (cx, cy, size, opacity) => {
    const s = Math.max(1, Math.round(size));
    return `<path d="M ${cx} ${cy - s} L ${cx + s * 0.33} ${cy - s * 0.33} L ${cx + s} ${cy} L ${cx + s * 0.33} ${cy + s * 0.33} L ${cx} ${cy + s} L ${cx - s * 0.33} ${cy + s * 0.33} L ${cx - s} ${cy} L ${cx - s * 0.33} ${cy - s * 0.33} Z" fill="#ffe9ad" opacity="${opacity}"/>`;
  };

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.cardWidth}" height="${layout.cardHeight}" viewBox="0 0 ${layout.cardWidth} ${layout.cardHeight}">
    <defs>
      <linearGradient id="frameGradient" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="${CARD_COLORS.goldLight}"/>
        <stop offset="0.45" stop-color="${CARD_COLORS.goldMid}"/>
        <stop offset="1" stop-color="${CARD_COLORS.goldDark}"/>
      </linearGradient>
      <linearGradient id="titleGradient" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#1d5a57"/>
        <stop offset="1" stop-color="#0b2a2d"/>
      </linearGradient>
      <radialGradient id="artGradient" cx="50%" cy="34%" r="82%">
        <stop offset="0" stop-color="${CARD_COLORS.artTop}"/>
        <stop offset="1" stop-color="${CARD_COLORS.artBottom}"/>
      </radialGradient>
      <linearGradient id="parchmentGradient" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${CARD_COLORS.parchmentTop}"/>
        <stop offset="1" stop-color="${CARD_COLORS.parchmentBottom}"/>
      </linearGradient>
      <radialGradient id="badgeGradient" cx="35%" cy="30%" r="75%">
        <stop offset="0" stop-color="#fff0bd"/>
        <stop offset="1" stop-color="${CARD_COLORS.goldMid}"/>
      </radialGradient>
      <clipPath id="artClip">
        <rect x="${art.x}" y="${art.y}" width="${art.width}" height="${art.height}" rx="${art.radius}"/>
      </clipPath>
    </defs>

    <rect width="${layout.cardWidth}" height="${layout.cardHeight}" fill="${CARD_COLORS.paper}"/>
    <rect x="${frame.x}" y="${frame.y}" width="${frame.width}" height="${frame.height}" rx="${frame.radius}" fill="url(#frameGradient)" stroke="${CARD_COLORS.frameStroke}" stroke-width="${borderWidth}"/>
    <rect x="${frame.x + mmToPx(1.3)}" y="${frame.y + mmToPx(1.3)}" width="${frame.width - mmToPx(2.6)}" height="${frame.height - mmToPx(2.6)}" rx="${Math.max(1, frame.radius - mmToPx(1))}" fill="none" stroke="${CARD_COLORS.frameLight}" stroke-width="${lineWidth}" opacity="0.85"/>

    <rect x="${title.x}" y="${title.y}" width="${title.width}" height="${title.height}" rx="${title.radius}" fill="url(#titleGradient)" stroke="${CARD_COLORS.goldLight}" stroke-width="${lineWidth}"/>
    <text x="${title.textX}" y="${title.baselineY}" font-family="${FONT_SERIF}" font-weight="700" font-size="${title.fontSize}" letter-spacing="${Math.round(title.fontSize * 0.06)}" fill="${CARD_COLORS.titleText}">${escapeXml(CARD_TITLE)}</text>
    <circle cx="${title.badgeCx}" cy="${title.badgeCy}" r="${title.badgeRadius}" fill="url(#badgeGradient)" stroke="${CARD_COLORS.frameStroke}" stroke-width="${lineWidth}"/>
    <text x="${title.badgeCx}" y="${badgeTextBaseline}" text-anchor="middle" font-family="${FONT_SANS}" font-weight="900" font-size="${title.badgeFontSize}" fill="${CARD_COLORS.ink}">AR</text>

    <rect x="${art.x}" y="${art.y}" width="${art.width}" height="${art.height}" rx="${art.radius}" fill="${CARD_COLORS.artBottom}" stroke="${CARD_COLORS.frameStroke}" stroke-width="${artBorder}"/>
    <g clip-path="url(#artClip)">
      <rect x="${art.x}" y="${art.y}" width="${art.width}" height="${art.height}" fill="url(#artGradient)"/>
      <circle cx="${art.x + art.width * 0.78}" cy="${art.y + art.height * 0.22}" r="${Math.round(art.height * 0.55)}" fill="${CARD_COLORS.artGlow}" opacity="0.10"/>
      <circle cx="${art.x + art.width * 0.16}" cy="${art.y + art.height * 0.86}" r="${Math.round(art.height * 0.42)}" fill="#7ee0d2" opacity="0.10"/>
      <path d="M ${art.x + art.width * 0.5} ${art.y + art.height} L ${art.x + art.width * 0.16} ${art.y} L ${art.x + art.width * 0.34} ${art.y} Z" fill="#ffffff" opacity="0.05"/>
      <path d="M ${art.x + art.width * 0.5} ${art.y + art.height} L ${art.x + art.width * 0.68} ${art.y} L ${art.x + art.width * 0.86} ${art.y} Z" fill="#ffffff" opacity="0.05"/>
      ${sparkle(Math.round(art.x + art.width * 0.08), Math.round(art.y + art.height * 0.2), Math.round(art.height * 0.04), 0.55)}
      ${sparkle(Math.round(art.x + art.width * 0.9), Math.round(art.y + art.height * 0.68), Math.round(art.height * 0.032), 0.45)}
      ${sparkle(Math.round(art.x + art.width * 0.83), Math.round(art.y + art.height * 0.16), Math.round(art.height * 0.022), 0.5)}
      ${renderCharacterOrPlaceholder(characterDataUri, layout)}
      <rect x="${art.x}" y="${art.y}" width="${art.width}" height="${mmToPx(1.2)}" fill="#ffffff" opacity="0.12"/>
    </g>
    <rect x="${art.x}" y="${art.y}" width="${art.width}" height="${art.height}" rx="${art.radius}" fill="none" stroke="${CARD_COLORS.goldLight}" stroke-width="${lineWidth}"/>

    <rect x="${markerPanel.x}" y="${markerPanel.y}" width="${markerPanel.width}" height="${markerPanel.height}" rx="${markerPanel.radius}" fill="${CARD_COLORS.markerPanel}" stroke="${CARD_COLORS.markerStroke}" stroke-width="${borderWidth}"/>
    <rect x="${markerPanel.x + mmToPx(0.7)}" y="${markerPanel.y + mmToPx(0.7)}" width="${markerPanel.width - mmToPx(1.4)}" height="${markerPanel.height - mmToPx(1.4)}" rx="${Math.max(1, markerPanel.radius - mmToPx(0.7))}" fill="none" stroke="${CARD_COLORS.goldLight}" stroke-width="${lineWidth}" opacity="0.55"/>
    <image x="${target.x}" y="${target.y}" width="${target.width}" height="${target.height}" preserveAspectRatio="none" href="data:image/png;base64,${targetPng.toString('base64')}"/>

    <rect x="${bottom.x}" y="${bottom.y}" width="${bottom.width}" height="${bottom.height}" rx="${bottom.radius}" fill="url(#parchmentGradient)" stroke="${CARD_COLORS.frameStroke}" stroke-width="${borderWidth}"/>
    <rect x="${bottom.x + mmToPx(0.9)}" y="${bottom.y + mmToPx(0.9)}" width="${bottom.width - mmToPx(1.8)}" height="${bottom.height - mmToPx(1.8)}" rx="${Math.max(1, bottom.radius - mmToPx(0.7))}" fill="none" stroke="${CARD_COLORS.markerStroke}" stroke-width="${lineWidth}" opacity="0.65"/>
    <rect x="${qr.frameX}" y="${qr.frameY}" width="${qr.frameSize}" height="${qr.frameSize}" rx="${mmToPx(1.2)}" fill="#ffffff" stroke="${CARD_COLORS.qrBorder}" stroke-width="${lineWidth}"/>
    <image x="${qr.x}" y="${qr.y}" width="${qr.size}" height="${qr.size}" href="data:image/png;base64,${qrPng.toString('base64')}"/>
    <text x="${caption.x}" y="${caption.y}" font-family="${FONT_SANS}" font-weight="800" font-size="${caption.fontSize}" fill="${CARD_COLORS.ink}">${escapeXml(CARD_QR_CAPTION)}</text>
    ${instructionLines.map((line, index) => `<text x="${instructions.x}" y="${instructions.firstY + index * instructions.lineHeight}" font-family="${FONT_SANS}" font-size="${instructions.fontSize}" fill="${CARD_COLORS.muted}">${escapeXml(line)}</text>`).join('')}
    <text x="${footer.x}" y="${footer.y}" font-family="${FONT_SANS}" font-weight="800" font-size="${footer.fontSize}" letter-spacing="${mmToPx(0.18)}" fill="${CARD_COLORS.footer}">${escapeXml(layout.footerText)}</text>
  </svg>`;

  return sharp(Buffer.from(svg))
    .png()
    .withMetadata({ density: CARD_DPI })
    .toBuffer();
}
