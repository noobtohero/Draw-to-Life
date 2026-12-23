import sharp from 'sharp';
import { CARD_SPEC, PRINT_SPEC } from '../../config.js';
import { buildCardSvg } from './card.js';
import { loadFont, textGroup } from './text.js';

/**
 * Normalises character art: adds alpha, trims transparent borders, limits size to CARD_SPEC.artMaxEdge.
 * Returns a PNG buffer plus its dimensions and a data URI for SVG embedding.
 */
export async function normalizeArt(inputBuffer) {
  let pipeline = sharp(inputBuffer, { failOn: 'error' }).ensureAlpha();
  try {
    pipeline = sharp(await pipeline.png().toBuffer()).trim({ threshold: 8 });
  } catch {
    // Fully uniform images cannot be trimmed; keep the original pixels.
    pipeline = sharp(inputBuffer, { failOn: 'error' }).ensureAlpha();
  }
  const { data, info } = await pipeline
    .resize({
      width: CARD_SPEC.artMaxEdge,
      height: CARD_SPEC.artMaxEdge,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .png({ compressionLevel: 9 })
    .toBuffer({ resolveWithObject: true });

  const alphaStats = await sharp(data).stats();
  const alphaChannel = alphaStats.channels[3];
  if (!alphaChannel || alphaChannel.max === 0) {
    throw new Error('Artwork is fully transparent');
  }

  return {
    buffer: data,
    width: info.width,
    height: info.height,
    dataUri: `data:image/png;base64,${data.toString('base64')}`,
  };
}

export async function renderCardPng(card) {
  const svg = buildCardSvg(card);
  return sharp(Buffer.from(svg))
    .png({ compressionLevel: 9 })
    .withMetadata({ density: CARD_SPEC.dpi })
    .toBuffer();
}

export async function renderThumb(cardPngBuffer) {
  return sharp(cardPngBuffer)
    .resize(CARD_SPEC.thumbWidth, CARD_SPEC.thumbHeight, { fit: 'cover' })
    .webp({ quality: 84 })
    .toBuffer();
}

/** Small transparent character image for the home galaxy and HUDs. */
export async function renderCharacter(artBuffer) {
  return sharp(artBuffer)
    .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 86 })
    .toBuffer();
}

export async function renderPrintSheet(cardPngBuffer, { name }) {
  const { pageWidth: PW, pageHeight: PH, cardWidth: CW, cardHeight: CH } = PRINT_SPEC;
  const cardX = Math.round((PW - CW) / 2);
  const cardY = Math.round((PH - CH) / 2);
  const markGap = 26;
  const markLen = 46;
  const markColor = '#9ca3af';
  const marks = [];
  for (const [x, y, dx, dy] of [
    [cardX, cardY, -1, -1],
    [cardX + CW, cardY, 1, -1],
    [cardX, cardY + CH, -1, 1],
    [cardX + CW, cardY + CH, 1, 1],
  ]) {
    marks.push(`<line x1="${x + dx * markGap}" y1="${y}" x2="${x + dx * (markGap + markLen)}" y2="${y}" stroke="${markColor}" stroke-width="3"/>`);
    marks.push(`<line x1="${x}" y1="${y + dy * markGap}" x2="${x}" y2="${y + dy * (markGap + markLen)}" stroke="${markColor}" stroke-width="3"/>`);
  }

  const header = textGroup('DRAW TO LIFE', {
    x: PW / 2,
    y: 250,
    size: 84,
    latinFont: 'cinzel',
    weight: 700,
    align: 'center',
    fill: '#111827',
  });
  const subtitle = textGroup('การ์ดสะสม AR • พิมพ์ที่ขนาดจริง 100%', {
    x: PW / 2,
    y: 336,
    size: 44,
    thaiFont: 'kanitSemiBold',
    latinFont: 'cinzel',
    weight: 700,
    align: 'center',
    fill: '#4b5563',
  });
  const nameLine = textGroup(name, {
    x: PW / 2,
    y: cardY - 70,
    size: 64,
    thaiFont: 'kanitBold',
    latinFont: 'cinzel',
    weight: 700,
    align: 'center',
    fill: '#111827',
    maxWidth: 2000,
    minSize: 40,
  });
  const footer = textGroup('ขนาดการ์ด 2.5 × 3.5 นิ้ว (63.5 × 88.9 มม.) • A4 @ 300 DPI', {
    x: PW / 2,
    y: cardY + CH + 120,
    size: 38,
    thaiFont: 'kanitRegular',
    latinFont: 'cinzel',
    weight: 400,
    align: 'center',
    fill: '#6b7280',
  });

  const overlay = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${PW}" height="${PH}" viewBox="0 0 ${PW} ${PH}">${marks.join('')}${header}${subtitle}${nameLine}${footer}</svg>`,
  );

  return sharp({ create: { width: PW, height: PH, channels: 3, background: '#ffffff' } })
    .composite([
      { input: cardPngBuffer, left: cardX, top: cardY },
      { input: overlay, left: 0, top: 0 },
    ])
    .png({ compressionLevel: 9 })
    .withMetadata({ density: PRINT_SPEC.dpi })
    .toBuffer();
}

export async function renderMarkerPng(svgString, size = 1024) {
  return sharp(Buffer.from(svgString))
    .resize(size, size, { fit: 'contain', background: '#ffffff' })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

export { loadFont };
