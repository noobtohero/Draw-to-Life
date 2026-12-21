import test from 'node:test';
import assert from 'node:assert/strict';
import { AR } from '../web/src/vendor/aruco/aruco.js';
import { POS } from '../web/src/vendor/aruco/posit1.js';
import { renderMarkerPng } from '../src/services/marker.js';
import sharp from 'sharp';

const PRINT_DPI = 300;

test('the vendored ArUco library exposes the detector and the pose solver', () => {
  assert.equal(typeof AR.Detector, 'function');
  assert.equal(typeof AR.Dictionary, 'function');
  assert.equal(typeof POS.Posit, 'function');
});

test('the vendored library detects the marker that the server renders', async () => {
  const markerPng = await renderMarkerPng({ markerId: 21, dpi: PRINT_DPI });
  const { data, info } = await sharp(markerPng).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

  const margin = Math.round(Math.min(info.width, info.height) * 0.25);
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

  const detector = new AR.Detector({ dictionaryName: 'ARUCO_MIP_36h12' });
  const markers = detector.detect({
    width: info.width + margin * 2,
    height: info.height + margin * 2,
    data: new Uint8ClampedArray(padded),
  });

  assert.ok(
    markers.some((marker) => marker.id === 21),
    `expected marker 21, got ${JSON.stringify(markers.map((marker) => marker.id))}`,
  );
});
