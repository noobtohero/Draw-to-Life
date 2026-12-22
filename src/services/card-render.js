import { AR_MARKER_SIZE_MM, PUBLIC_BASE_URL } from '../config.js';
import { markerFootprintCells, markerSquareCells } from './marker.js';
import { loadSharp } from './sharp-loader.js';

export const CARD_DPI = 300;
export const MILLIMETRES_PER_INCH = 25.4;

// A6 portrait card: artwork on top, the machine-readable marker in its own
// reserved area at the bottom left.
export const CARD_LAYOUT_MM = Object.freeze({
  width: 105,
  height: 148,
  margin: 4,
  titleHeight: 12,
  artworkHeight: 78,
  artworkPadding: 3,
});

export function mmToPixels(millimetres, dpi = CARD_DPI) {
  return Math.round((millimetres * dpi) / MILLIMETRES_PER_INCH);
}

/**
 * Physical size of the printed marker including its quiet zone.
 *
 * The quiet zone is part of the printed footprint even though it is not part of
 * the marker square itself.
 */
export function markerFootprintMm(markerSizeMm = AR_MARKER_SIZE_MM) {
  return (markerSizeMm / markerSquareCells()) * markerFootprintCells();
}

/**
 * Renders a text layer with libvips/Pango.
 *
 * Text rendering depends on the fonts installed on the host, so it is
 * optional: when the host cannot render text, the card is printed without it
 * instead of failing.
 */
async function renderTextLayer(text, { width, height, fontSize = 44 }) {
  try {
    const sharp = await loadSharp();
    return await sharp({
      text: {
        text,
        font: `sans-serif ${fontSize}`,
        width,
        height,
        // Transparent background, black glyphs, so the text can be placed on
        // the white card without a filled box behind it.
        rgba: true,
      },
    })
      .png()
      .toBuffer();
  } catch (error) {
    console.warn('Text layer could not be rendered on this host:', error.message);
    return null;
  }
}

/**
 * Builds the printable card.
 *
 * The marker is pasted unmodified and keeps its quiet zone, because a
 * decorative overlay or a cropped border would make it unreadable.
 */
export async function renderCardPng({
  characterName,
  cardId,
  cutoutPng,
  markerPng,
  markerSizeMm = AR_MARKER_SIZE_MM,
  playUrl,
}) {
  const sharp = await loadSharp();
  const canvasWidth = mmToPixels(CARD_LAYOUT_MM.width);
  const canvasHeight = mmToPixels(CARD_LAYOUT_MM.height);
  const layers = [];

  const artworkBox = {
    left: mmToPixels(CARD_LAYOUT_MM.margin),
    top: mmToPixels(CARD_LAYOUT_MM.margin + CARD_LAYOUT_MM.titleHeight),
    width: mmToPixels(CARD_LAYOUT_MM.width - CARD_LAYOUT_MM.margin * 2),
    height: mmToPixels(CARD_LAYOUT_MM.artworkHeight),
  };

  if (cutoutPng) {
    const artwork = await sharp(cutoutPng)
      .resize({
        width: artworkBox.width - mmToPixels(CARD_LAYOUT_MM.artworkPadding * 2),
        height: artworkBox.height - mmToPixels(CARD_LAYOUT_MM.artworkPadding * 2),
        fit: 'inside',
        withoutEnlargement: true,
      })
      .png()
      .toBuffer();
    const metadata = await sharp(artwork).metadata();
    layers.push({
      input: artwork,
      left: artworkBox.left + Math.round((artworkBox.width - metadata.width) / 2),
      top: artworkBox.top + Math.round((artworkBox.height - metadata.height) / 2),
    });
  }

  const footprintMm = markerFootprintMm(markerSizeMm);
  const footprintPixels = mmToPixels(footprintMm);
  const marker = await sharp(markerPng).resize(footprintPixels, footprintPixels, { fit: 'fill' }).png().toBuffer();
  layers.push({
    input: marker,
    left: mmToPixels(CARD_LAYOUT_MM.margin),
    top: canvasHeight - mmToPixels(CARD_LAYOUT_MM.margin + footprintMm),
  });

  const title = (characterName ?? '').trim();
  if (title) {
    const titleLayer = await renderTextLayer(title, {
      width: artworkBox.width,
      height: mmToPixels(CARD_LAYOUT_MM.titleHeight),
      fontSize: 34,
    });
    if (titleLayer) {
      layers.push({ input: titleLayer, left: artworkBox.left, top: mmToPixels(CARD_LAYOUT_MM.margin) });
    }
  }

  const infoWidth = mmToPixels(
    CARD_LAYOUT_MM.width - CARD_LAYOUT_MM.margin * 2 - footprintMm - CARD_LAYOUT_MM.margin,
  );
  const infoLines = [cardId ? `ID ${cardId.slice(0, 8)}` : null, playUrl ?? PUBLIC_BASE_URL]
    .filter(Boolean)
    .map((line) => `${line}`)
    .join('\n');
  const infoLayer = await renderTextLayer(infoLines, {
    width: infoWidth,
    height: mmToPixels(footprintMm),
    fontSize: 22,
  });
  if (infoLayer) {
    layers.push({
      input: infoLayer,
      left: mmToPixels(CARD_LAYOUT_MM.margin + footprintMm + CARD_LAYOUT_MM.margin),
      top: canvasHeight - mmToPixels(CARD_LAYOUT_MM.margin + footprintMm),
    });
  }

  return sharp({
    create: {
      width: canvasWidth,
      height: canvasHeight,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 1 },
    },
  })
    .composite(layers)
    .png()
    .toBuffer();
}
