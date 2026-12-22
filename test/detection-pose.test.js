import test from 'node:test';
import assert from 'node:assert/strict';
import { createDetector, detectMarkers } from '../web/src/play/detector.js';
import { createPoseEstimator, estimatePose } from '../web/src/play/pose.js';
import { renderMarkerPng } from '../src/services/marker.js';
import sharp from 'sharp';

const PRINT_DPI = 300;
const FRAME_WIDTH = 640;
const FRAME_HEIGHT = 480;
const MARKER_SIZE_MM = 36;

/** Builds a frame that contains the marker on a white background. */
async function createFrameWithMarker(markerId) {
  const markerPng = await renderMarkerPng({ markerId, dpi: PRINT_DPI, sizeMm: MARKER_SIZE_MM });
  const marker = await sharp(markerPng).resize(160, 160, { fit: 'fill' }).png().toBuffer();

  return sharp({
    create: {
      width: FRAME_WIDTH,
      height: FRAME_HEIGHT,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 1 },
    },
  })
    .composite([{ input: marker, left: 240, top: 160 }])
    .png()
    .toBuffer();
}

async function toImageData(framePng) {
  const { data, info } = await sharp(framePng).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8ClampedArray(data) };
}

test('the detector returns corners that the pose solver understands', async () => {
  const frame = await toImageData(await createFrameWithMarker(5));
  const detector = createDetector('ARUCO_MIP_36h12');
  const markers = detectMarkers(detector, frame);

  const marker = markers.find((candidate) => candidate.id === 5);
  assert.ok(marker, `expected marker 5, got ${JSON.stringify(markers.map((m) => m.id))}`);
  assert.equal(marker.corners.length, 4);
  for (const corner of marker.corners) {
    assert.equal(typeof corner.x, 'number');
    assert.equal(typeof corner.y, 'number');
    assert.ok(Number.isFinite(corner.x) && Number.isFinite(corner.y));
  }
});

test('a detected marker produces a usable pose', async () => {
  const frame = await toImageData(await createFrameWithMarker(5));
  const detector = createDetector('ARUCO_MIP_36h12');
  const [marker] = detectMarkers(detector, frame);

  const estimator = createPoseEstimator({
    modelSizeMm: MARKER_SIZE_MM,
    focalLength: FRAME_WIDTH,
  });
  const pose = estimatePose(estimator, marker.corners, {
    width: FRAME_WIDTH,
    height: FRAME_HEIGHT,
  });
  assert.ok(Number.isFinite(pose.translation[2]), 'the distance to the marker must be a number');
  assert.ok(pose.translation[2] > 0, 'the marker must be in front of the camera');
  assert.ok(pose.error >= 0);
});
