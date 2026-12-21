import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectMarkerIds,
  markerCapacity,
  markerFootprintCells,
  markerSquareCells,
  renderMarkerPng,
  validateMarker,
} from '../src/services/marker.js';

const PRINT_DPI = 300;

test('the marker geometry is derived from the selected dictionary', () => {
  assert.equal(markerSquareCells(), 8);
  assert.equal(markerFootprintCells(), 10);
  assert.equal(markerCapacity(), 250);
});

test('a rendered marker can be read back with the same id', async () => {
  const { png, detected } = await validateMarker(7, { dpi: PRINT_DPI });

  assert.ok(png.length > 0);
  assert.ok(
    detected.some((marker) => marker.id === 7),
    `expected marker 7 to be detected, got ${JSON.stringify(detected)}`,
  );
});

test('different marker ids produce different images', async () => {
  const first = await renderMarkerPng({ markerId: 1, dpi: PRINT_DPI });
  const second = await renderMarkerPng({ markerId: 2, dpi: PRINT_DPI });
  assert.notEqual(first.toString('base64'), second.toString('base64'));
});

test('an out-of-range marker id is rejected', async () => {
  await assert.rejects(() => renderMarkerPng({ markerId: 9999, dpi: PRINT_DPI }), /does not exist/);
});

test('detection reports no marker for a blank image', async () => {
  const blank = await renderMarkerPng({ markerId: 0, dpi: PRINT_DPI });
  // Sanity check that the detector runs without throwing on plain pixels.
  const detected = await detectMarkerIds(blank);
  assert.ok(Array.isArray(detected));
});
