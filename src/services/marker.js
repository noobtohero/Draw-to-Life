import { MARKER_SPEC } from '../config.js';
import { badRequest } from '../lib/errors.js';

// BCH(22,12,5) generator polynomial used by ARToolkit matrix code 5x5_BCH_22_12_5.
// Bit layout and orientation cells were validated against canonical ARToolkit marker images.
const GENERATOR = Object.freeze([1, 0, 0, 1, 0, 1, 1, 0, 1, 1, 1]);
const DATA_BITS = 12;
const PARITY_BITS = 10;
const TOTAL_BITS = DATA_BITS + PARITY_BITS;

const GRID = 5;
const ORIENTATION_CELLS = new Map([
  ['0,0', 1],
  ['4,0', 1],
  ['4,4', 0],
]);

export function isValidMarkerId(id) {
  return Number.isInteger(id) && id >= MARKER_SPEC.minId && id <= MARKER_SPEC.maxId;
}

export function assertMarkerId(id) {
  if (!isValidMarkerId(id)) {
    throw badRequest('INVALID_MARKER_ID', `Marker id must be an integer between ${MARKER_SPEC.minId} and ${MARKER_SPEC.maxId}`);
  }
}

/** Returns the 22-bit BCH codeword (10 parity bits followed by 12 data bits, LSB first). */
export function encodeMarkerBits(id) {
  assertMarkerId(id);
  const codeword = new Uint8Array(TOTAL_BITS);
  const parity = codeword.subarray(0, PARITY_BITS);
  const data = codeword.subarray(PARITY_BITS, TOTAL_BITS);

  let remaining = id;
  for (let i = 0; i < DATA_BITS; i++) {
    data[i] = remaining & 1;
    remaining >>>= 1;
  }

  for (let i = DATA_BITS - 1; i >= 0; i--) {
    const feedback = data[i] ^ parity[PARITY_BITS - 1];
    for (let j = PARITY_BITS - 1; j > 0; j--) {
      parity[j] = GENERATOR[j] ? parity[j - 1] ^ feedback : parity[j - 1];
    }
    parity[0] = GENERATOR[0] & feedback;
  }
  return codeword;
}

/** Returns a 5x5 matrix of 0/1 cells for the marker, including orientation cells. */
export function markerMatrix(id) {
  const bits = encodeMarkerBits(id);
  const matrix = Array.from({ length: GRID }, () => Array(GRID).fill(0));
  let bitIndex = 0;
  for (let row = 0; row < GRID; row++) {
    for (let col = 0; col < GRID; col++) {
      const key = `${row},${col}`;
      if (ORIENTATION_CELLS.has(key)) {
        matrix[row][col] = ORIENTATION_CELLS.get(key);
      } else {
        matrix[row][col] = bits[TOTAL_BITS - 1 - bitIndex];
        bitIndex++;
      }
    }
  }
  return matrix;
}

/**
 * SVG for an ARToolkit 5x5 matrix marker.
 * The black square is 1000x1000 user units: outer 25% border, centre 50% data area (5x5 cells of 10%).
 * `quietZone` adds a white margin expressed in the same units around the black square.
 */
export function markerSvg(id, { quietZone = 0 } = {}) {
  const matrix = markerMatrix(id);
  const size = 1000;
  const total = size + quietZone * 2;
  const cells = [];
  for (let row = 0; row < GRID; row++) {
    for (let col = 0; col < GRID; col++) {
      if (!matrix[row][col]) continue;
      const x = 250 + col * 100;
      const y = 250 + row * 100;
      cells.push(`<rect x="${x}" y="${y}" width="100" height="100" fill="#000"/>`);
    }
  }
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="${total}" viewBox="${-quietZone} ${-quietZone} ${total} ${total}" shape-rendering="crispEdges">`,
    quietZone > 0 ? `<rect x="${-quietZone}" y="${-quietZone}" width="${total}" height="${total}" fill="#fff"/>` : '',
    `<rect x="0" y="0" width="${size}" height="${size}" fill="#000"/>`,
    `<rect x="250" y="250" width="500" height="500" fill="#fff"/>`,
    ...cells,
    '</svg>',
  ].join('');
}
