import assert from 'node:assert/strict';
import test from 'node:test';
import { MARKER_SPEC } from '../src/config.js';
import {
  assertMarkerId,
  encodeMarkerBits,
  isValidMarkerId,
  markerMatrix,
  markerSvg,
} from '../src/services/marker.js';

const GENERATOR = [1, 0, 0, 1, 0, 1, 1, 0, 1, 1, 1];

/** Independent polynomial long division: data * x^10 divided by the BCH generator must have zero remainder. */
function polynomialRemainder(codeword) {
  const work = Array.from(codeword);
  for (let i = work.length - 1; i >= 10; i--) {
    if (!work[i]) continue;
    for (let j = 0; j <= 10; j++) {
      work[i - 10 + j] ^= GENERATOR[j];
    }
  }
  return work.slice(0, 10);
}

test('marker id validation only accepts 0..4095 integers', () => {
  assert.equal(isValidMarkerId(0), true);
  assert.equal(isValidMarkerId(4095), true);
  assert.equal(isValidMarkerId(-1), false);
  assert.equal(isValidMarkerId(4096), false);
  assert.equal(isValidMarkerId(1.5), false);
  assert.equal(isValidMarkerId('12'), false);
  assert.throws(() => assertMarkerId(4096), /between 0 and 4095/);
});

test('BCH(22,12,5) codewords are valid and encode the marker id LSB first', () => {
  for (const id of [0, 1, 2, 5, 42, 255, 1024, 2048, 4095]) {
    const bits = encodeMarkerBits(id);
    assert.equal(bits.length, 22);
    assert.deepEqual(polynomialRemainder(bits), new Array(10).fill(0), `remainder for ${id}`);
    for (let i = 0; i < 12; i++) {
      assert.equal(bits[10 + i], (id >> i) & 1, `data bit ${i} for ${id}`);
    }
  }
});

test('codeword parity bits match canonical reference values', () => {
  assert.equal(Array.from(encodeMarkerBits(0)).join(''), '0000000000000000000000');
  assert.equal(Array.from(encodeMarkerBits(1)).join(''), '1001011011100000000000');
  assert.equal(Array.from(encodeMarkerBits(255)).join(''), '1000110001111111110000');
  assert.equal(Array.from(encodeMarkerBits(4095)).join(''), '0010110101111111111111');
});

test('markerMatrix places orientation cells and data bits in the 5x5 grid', () => {
  for (const id of [0, 1, 42, 1024, 4095]) {
    const matrix = markerMatrix(id);
    const bits = encodeMarkerBits(id);
    assert.equal(matrix.length, 5);
    assert.ok(matrix.every((row) => row.length === 5));
    assert.equal(matrix[0][0], 1);
    assert.equal(matrix[4][0], 1);
    assert.equal(matrix[4][4], 0);

    let bitIndex = 0;
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col < 5; col++) {
        if ((row === 0 && col === 0) || (row === 4 && col === 0) || (row === 4 && col === 4)) continue;
        assert.equal(matrix[row][col], bits[21 - bitIndex], `cell ${row},${col} for ${id}`);
        bitIndex++;
      }
    }
    assert.equal(bitIndex, 22);
  }
});

test('all 4096 markers are unique and every id round-trips through the matrix', () => {
  const seen = new Set();
  for (let id = 0; id < MARKER_SPEC.count; id++) {
    const matrix = markerMatrix(id);
    // The first 12 non-orientation cells in row-major order hold bits[21..10], i.e. the id MSB first.
    let recovered = 0;
    let dataCells = 0;
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col < 5; col++) {
        if ((row === 0 && col === 0) || (row === 4 && col === 0) || (row === 4 && col === 4)) continue;
        if (dataCells < 12) recovered = (recovered << 1) | matrix[row][col];
        dataCells++;
      }
    }
    assert.equal(dataCells, 22);
    assert.equal(recovered, id);
    const key = matrix.map((row) => row.join('')).join('');
    assert.equal(seen.has(key), false, `duplicate matrix for ${id}`);
    seen.add(key);
  }
  assert.equal(seen.size, 4096);
});

test('markerSvg draws the black square, data cells and optional quiet zone', () => {
  const svg = markerSvg(1, { quietZone: 150 });
  assert.match(svg, /viewBox="-150 -150 1300 1300"/);
  assert.match(svg, /width="1300" height="1300"/);
  assert.match(svg, /<rect x="0" y="0" width="1000" height="1000" fill="#000"\/>/);
  assert.match(svg, /<rect x="250" y="250" width="500" height="500" fill="#fff"\/>/);
  const matrix = markerMatrix(1);
  const expectedBlackCells = matrix.flat().filter(Boolean).length;
  const drawnCells = svg.match(/<rect x="\d+" y="\d+" width="100" height="100" fill="#000"\/>/g) ?? [];
  assert.equal(drawnCells.length, expectedBlackCells);
});
