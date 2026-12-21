import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cameraToScene,
  distanceBetween,
  fromReferenceFrame,
  midpoint,
  multiplyRotationVector,
  toReferenceFrame,
} from '../web/src/play/geometry.js';

const IDENTITY = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

test('a rotation matrix transforms a vector', () => {
  const rotation = [
    [0, -1, 0],
    [1, 0, 0],
    [0, 0, 1],
  ];
  assert.deepEqual(multiplyRotationVector(rotation, [1, 0, 0]), [0, 1, 0]);
});

test('a camera position becomes a reference frame position', () => {
  const referencePose = { rotation: IDENTITY, translation: [10, 20, 300] };
  assert.deepEqual(toReferenceFrame(referencePose, [10, 20, 340]), [0, 0, 40]);
});

test('the reference frame conversion can be reversed', () => {
  const referencePose = {
    rotation: [
      [0, -1, 0],
      [1, 0, 0],
      [0, 0, 1],
    ],
    translation: [5, -12, 250],
  };
  const cameraPoint = [30, 8, 280];
  const referencePoint = toReferenceFrame(referencePose, cameraPoint);
  const restored = fromReferenceFrame(referencePose, referencePoint);

  assert.ok(Math.abs(restored[0] - cameraPoint[0]) < 1e-9);
  assert.ok(Math.abs(restored[1] - cameraPoint[1]) < 1e-9);
  assert.ok(Math.abs(restored[2] - cameraPoint[2]) < 1e-9);
});

test('distances and midpoints are computed in millimetres', () => {
  assert.equal(distanceBetween([0, 0, 0], [3, 4, 0]), 5);
  assert.deepEqual(midpoint([0, 0, 0], [10, 20, 30]), [5, 10, 15]);
});

test('the camera frame is converted into the scene frame', () => {
  assert.deepEqual(cameraToScene([1, 2, 300]), [1, -2, -300]);
});
