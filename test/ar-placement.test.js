import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBillboardYaw,
  computeStandingPlacement,
  shortestAngleDelta,
  smoothYaw,
} from '../public/js/ar-placement.js';

test('standing placement fits the character width and anchors feet on the card', () => {
  const placement = computeStandingPlacement({
    markerHeight: 1 / 1.5,
    textureWidth: 900,
    textureHeight: 700,
    widthFraction: 0.72,
    maxHeightFraction: 0.88,
    feetMarginFraction: 0.03,
    zOffset: 0.001,
  });
  assert.ok(Math.abs(placement.width - 0.72) < 1e-9);
  assert.ok(Math.abs(placement.height - (0.72 / 900) * 700) < 1e-9);
  assert.ok(Math.abs(placement.meshLocalY - placement.height / 2) < 1e-9);
  assert.ok(Math.abs(placement.pivot.y - (-(1 / 1.5) / 2 + 0.03 / 1.5)) < 1e-9);
  assert.equal(placement.pivot.z, 0.001);

  const tall = computeStandingPlacement({
    markerHeight: 1 / 1.5,
    textureWidth: 200,
    textureHeight: 400,
    widthFraction: 0.9,
    maxHeightFraction: 0.88,
    feetMarginFraction: 0.03,
    zOffset: 0.001,
  });
  assert.ok(Math.abs(tall.height - 0.88 / 1.5) < 1e-9);
  assert.ok(Math.abs(tall.width - tall.height * 0.5) < 1e-9);
  assert.throws(
    () => computeStandingPlacement({
      markerHeight: 0,
      textureWidth: 100,
      textureHeight: 100,
      widthFraction: 0.7,
      maxHeightFraction: 0.8,
      feetMarginFraction: 0.03,
      zOffset: 0,
    }),
    /Invalid placement/,
  );
});

test('billboard yaw faces the camera around the marker normal', () => {
  const pivot = { x: 0, y: -0.3, z: 0 };
  const forwardYaw = computeBillboardYaw({ camera: { x: 0, y: -1, z: 0.5 }, pivot });
  assert.ok(Math.abs(Math.abs(forwardYaw) - Math.PI) < 1e-9);

  const rightCamera = { x: 1, y: 0, z: 0.5 };
  const yaw = computeBillboardYaw({ camera: rightCamera, pivot });
  const normal = { x: -Math.sin(yaw), y: Math.cos(yaw) };
  const dir = { x: rightCamera.x - pivot.x, y: rightCamera.y - pivot.y };
  const length = Math.hypot(dir.x, dir.y);
  assert.ok(Math.abs(normal.x - dir.x / length) < 1e-9);
  assert.ok(Math.abs(normal.y - dir.y / length) < 1e-9);

  assert.equal(
    computeBillboardYaw({ camera: { x: 0, y: -0.3, z: 1 }, pivot, fallbackYaw: 1.25 }),
    1.25,
  );
});

test('smoothYaw takes the shortest path across the angle wrap boundary', () => {
  const delta = shortestAngleDelta(3, -3);
  assert.ok(delta > 0 && delta < 0.5);
  const next = smoothYaw(3, -3, 0.1, 10);
  const expectedStep = (1 - Math.exp(-1)) * delta;
  assert.ok(Math.abs(shortestAngleDelta(3, next) - expectedStep) < 1e-9);
  assert.equal(smoothYaw(1, 2, 0), 1);
});
