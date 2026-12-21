import { createRequire } from 'node:module';
import { AR_MARKER_DICTIONARY, AR_MARKER_SIZE_MM } from '../config.js';
import { loadSharp } from './sharp-loader.js';

const require = createRequire(import.meta.url);

// The ArUco library is loaded lazily so the server can start even when the
// dependency is not installed yet; only marker rendering needs it.
let arucoLibrary = null;

function loadAruco() {
  if (!arucoLibrary) {
    arucoLibrary = require('js-aruco2');
  }
  return arucoLibrary;
}

/**
 * The ArUco marker grid.
 *
 * `js-aruco2` draws a black marker square with a one-cell black border and
 * white cells for the "1" bits, so the marker must be rasterised exactly the
 * same way for the detector to recognise it.
 */
export const MARKER_BORDER_CELLS = 1;
export const MARKER_QUIET_CELLS = 1;

export class MarkerError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'MarkerError';
    this.code = code;
  }
}

function getDictionary(dictionaryName = AR_MARKER_DICTIONARY) {
  let AR;
  try {
    ({ AR } = loadAruco());
  } catch (error) {
    throw new MarkerError(
      'marker_library_missing',
      'The ArUco marker library is not installed on this server.',
    );
  }
  try {
    return new AR.Dictionary(dictionaryName);
  } catch (error) {
    throw new MarkerError('unknown_dictionary', `Unknown marker dictionary "${dictionaryName}".`);
  }
}

/** Number of data cells per side of the marker. */
export function markerDataCells(dictionaryName = AR_MARKER_DICTIONARY) {
  const dictionary = getDictionary(dictionaryName);
  return Math.round(Math.sqrt(dictionary.nBits));
}

/** Cells per side of the printed marker square, including its black border. */
export function markerSquareCells(dictionaryName = AR_MARKER_DICTIONARY) {
  return markerDataCells(dictionaryName) + 2 * MARKER_BORDER_CELLS;
}

/** Cells per side including the white quiet zone around the marker. */
export function markerFootprintCells(dictionaryName = AR_MARKER_DICTIONARY) {
  return markerSquareCells(dictionaryName) + 2 * MARKER_QUIET_CELLS;
}

export function markerCapacity(dictionaryName = AR_MARKER_DICTIONARY) {
  return getDictionary(dictionaryName).codeList.length;
}

/**
 * Renders a marker as raw RGBA pixels.
 *
 * The marker square is `sizeMm` millimetres wide and is surrounded by a white
 * quiet zone of one cell, which the detector needs to find the marker border.
 */
export function renderMarkerPixels({
  markerId,
  dpi,
  sizeMm = AR_MARKER_SIZE_MM,
  dictionaryName = AR_MARKER_DICTIONARY,
}) {
  const dictionary = getDictionary(dictionaryName);
  const code = dictionary.codeList[markerId];
  if (code === undefined) {
    throw new MarkerError(
      'unknown_marker_id',
      `Marker id ${markerId} does not exist in dictionary "${dictionaryName}".`,
    );
  }

  const dataCells = markerDataCells(dictionaryName);
  const squareCells = markerSquareCells(dictionaryName);
  const footprintCells = markerFootprintCells(dictionaryName);

  // The printed edge length covers the marker square only; the quiet zone is
  // added on top of it.
  const millimetresPerCell = sizeMm / squareCells;
  const cellPixels = Math.max(1, Math.round((millimetresPerCell * dpi) / 25.4));
  const footprintPixels = footprintCells * cellPixels;

  const pixels = Buffer.alloc(footprintPixels * footprintPixels * 4, 255);
  const setPixel = (x, y, value) => {
    const offset = (y * footprintPixels + x) * 4;
    pixels[offset] = value;
    pixels[offset + 1] = value;
    pixels[offset + 2] = value;
    pixels[offset + 3] = 255;
  };

  const markerOrigin = MARKER_QUIET_CELLS * cellPixels;
  const markerSize = squareCells * cellPixels;

  // Black marker square.
  for (let y = 0; y < markerSize; y += 1) {
    for (let x = 0; x < markerSize; x += 1) {
      setPixel(markerOrigin + x, markerOrigin + y, 0);
    }
  }

  // White cells for the "1" bits of the code.
  const dataOrigin = markerOrigin + MARKER_BORDER_CELLS * cellPixels;
  for (let row = 0; row < dataCells; row += 1) {
    for (let column = 0; column < dataCells; column += 1) {
      if (code[row * dataCells + column] !== '1') continue;
      for (let y = 0; y < cellPixels; y += 1) {
        for (let x = 0; x < cellPixels; x += 1) {
          setPixel(dataOrigin + column * cellPixels + x, dataOrigin + row * cellPixels + y, 255);
        }
      }
    }
  }

  return { pixels, width: footprintPixels, height: footprintPixels, cellPixels };
}

/** Renders a marker as a PNG buffer. */
export async function renderMarkerPng(options) {
  const sharp = await loadSharp();
  const { pixels, width, height } = renderMarkerPixels(options);
  return sharp(pixels, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

/**
 * Detects the marker ids inside a PNG buffer.
 *
 * The image is padded with white margin before detection, because the detector
 * needs a plain border around the marker to find its contour.
 */
export async function detectMarkerIds(pngBuffer, dictionaryName = AR_MARKER_DICTIONARY) {
  const sharp = await loadSharp();
  const { data, info } = await sharp(pngBuffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const margin = Math.max(16, Math.round(Math.min(info.width, info.height) * 0.25));
  const padded = Buffer.alloc((info.width + margin * 2) * (info.height + margin * 2) * 4, 255);
  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      const source = (y * info.width + x) * 4;
      const target = ((y + margin) * (info.width + margin * 2) + x + margin) * 4;
      padded[target] = data[source];
      padded[target + 1] = data[source + 1];
      padded[target + 2] = data[source + 2];
      padded[target + 3] = 255;
    }
  }

  let Detector;
  try {
    ({ Detector } = loadAruco().AR);
  } catch (error) {
    throw new MarkerError(
      'marker_library_missing',
      'The ArUco marker library is not installed on this server.',
    );
  }
  const detector = new Detector({ dictionaryName });
  const markers = detector.detect({
    width: info.width + margin * 2,
    height: info.height + margin * 2,
    data: new Uint8ClampedArray(padded),
  });

  return markers.map((marker) => ({ id: marker.id, hammingDistance: marker.hammingDistance }));
}

/**
 * Verifies that a rendered marker can be read back with the expected id.
 *
 * This is the guard that keeps an unreadable marker from ever being published.
 */
export async function validateMarker(markerId, options) {
  const png = await renderMarkerPng({ ...options, markerId });
  const detected = await detectMarkerIds(png, options.dictionaryName);
  const match = detected.find((marker) => marker.id === markerId);
  if (!match) {
    throw new MarkerError(
      'marker_not_readable',
      `The rendered marker ${markerId} could not be read back from the image.`,
    );
  }
  return { png, detected };
}
