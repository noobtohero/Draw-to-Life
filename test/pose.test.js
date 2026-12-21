import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { POS } = require('js-aruco2/src/posit1.js');

const MODEL_SIZE_MM = 36;
const FOCAL_LENGTH = 500;

/**
 * Projects the corners of a marker that faces the camera and checks the pose
 * the solver returns.
 *
 * This pins down the coordinate convention the player relies on: the returned
 * translation is the camera position of the marker centre in millimetres and
 * the rotation maps the marker coordinates into the camera frame.
 */
function projectMarker(cameraPosition) {
  const half = MODEL_SIZE_MM / 2;
  const objectPoints = [
    [-half, half, 0],
    [half, half, 0],
    [half, -half, 0],
    [-half, -half, 0],
  ];

  return objectPoints.map(([x, y, z]) => ({
    x: (FOCAL_LENGTH * x) / (cameraPosition[2] + z),
    y: (FOCAL_LENGTH * y) / (cameraPosition[2] + z),
  }));
}

test('the pose solver returns the marker centre in camera coordinates', () => {
  const cameraPosition = [0, 0, 300];
  const estimator = new POS.Posit(MODEL_SIZE_MM, FOCAL_LENGTH);
  const pose = estimator.pose(projectMarker(cameraPosition));

  assert.ok(pose.bestError < 0.001, `expected a sub-pixel error, got ${pose.bestError}`);
  assert.ok(Math.abs(pose.bestTranslation[0] - cameraPosition[0]) < 0.001);
  assert.ok(Math.abs(pose.bestTranslation[1] - cameraPosition[1]) < 0.001);
  assert.ok(Math.abs(pose.bestTranslation[2] - cameraPosition[2]) < 0.001);
});

test('the rotation is the identity for a marker facing the camera', () => {
  const estimator = new POS.Posit(MODEL_SIZE_MM, FOCAL_LENGTH);
  const pose = estimator.pose(projectMarker([0, 0, 300]));

  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      const expected = row === column ? 1 : 0;
      assert.ok(Math.abs(pose.bestRotation[row][column] - expected) < 0.001);
    }
  }
});

test('a rotated marker is reported with its position and rotation', () => {
  const angle = (25 * Math.PI) / 180;
  const rotation = [
    [Math.cos(angle), 0, Math.sin(angle)],
    [0, 1, 0],
    [-Math.sin(angle), 0, Math.cos(angle)],
  ];
  const translation = [40, -15, 250];

  const half = MODEL_SIZE_MM / 2;
  const objectPoints = [
    [-half, half, 0],
    [half, half, 0],
    [half, -half, 0],
    [-half, -half, 0],
  ];

  const imagePoints = objectPoints.map(([x, y, z]) => {
    const X = rotation[0][0] * x + rotation[0][1] * y + rotation[0][2] * z + translation[0];
    const Y = rotation[1][0] * x + rotation[1][1] * y + rotation[1][2] * z + translation[1];
    const Z = rotation[2][0] * x + rotation[2][1] * y + rotation[2][2] * z + translation[2];
    return { x: (FOCAL_LENGTH * X) / Z, y: (FOCAL_LENGTH * Y) / Z };
  });

  const estimator = new POS.Posit(MODEL_SIZE_MM, FOCAL_LENGTH);
  const pose = estimator.pose(imagePoints);

  assert.ok(pose.bestError < 0.5, `expected a small pixel error, got ${pose.bestError}`);
  assert.ok(Math.abs(pose.bestTranslation[0] - 40) < 1);
  assert.ok(Math.abs(pose.bestTranslation[1] + 15) < 1);
  assert.ok(Math.abs(pose.bestTranslation[2] - 250) < 1);

  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      assert.ok(
        Math.abs(pose.bestRotation[row][column] - rotation[row][column]) < 0.02,
        `rotation[${row}][${column}] was ${pose.bestRotation[row][column]}`,
      );
    }
  }
});
