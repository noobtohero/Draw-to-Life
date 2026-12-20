import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeStandingBasis,
  computeStandingPlacement,
  worldUpFromDeviceOrientation,
} from '../public/js/ar-placement.js';

function assertClose(actual, expected, epsilon = 1e-9) {
  assert.ok(Math.abs(actual - expected) < epsilon, `${actual} should be close to ${expected}`);
}

function assertUnit(vector) {
  assertClose(Math.hypot(vector.x, vector.y, vector.z), 1);
}

function assertRightHandedBasis(basis) {
  assertUnit(basis.right);
  assertUnit(basis.up);
  assertUnit(basis.front);
  assertClose(basis.right.x * basis.up.x + basis.right.y * basis.up.y + basis.right.z * basis.up.z, 0);
  assertClose(basis.right.x * basis.front.x + basis.right.y * basis.front.y + basis.right.z * basis.front.z, 0);
  assertClose(basis.up.x * basis.front.x + basis.up.y * basis.front.y + basis.up.z * basis.front.z, 0);
  const cross = {
    x: basis.right.y * basis.up.z - basis.right.z * basis.up.y,
    y: basis.right.z * basis.up.x - basis.right.x * basis.up.z,
    z: basis.right.x * basis.up.y - basis.right.y * basis.up.x,
  };
  assertClose(cross.x, basis.front.x);
  assertClose(cross.y, basis.front.y);
  assertClose(cross.z, basis.front.z);
}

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

test('standing basis keeps the flat-card tabletop pose', () => {
  const basis = computeStandingBasis({
    up: { x: 0, y: 0, z: 1 },
    toCamera: { x: 0, y: 1, z: 0.5 },
  });
  assertRightHandedBasis(basis);
  assert.deepEqual(basis.up, { x: 0, y: 0, z: 1 });
  assertClose(basis.front.x, 0);
  assertClose(basis.front.y, 1);
  assertClose(basis.front.z, 0);
  assertClose(basis.right.x, -1);
  assertClose(basis.right.y, 0);
  assertClose(basis.right.z, 0);

  const sideBasis = computeStandingBasis({
    up: { x: 0, y: 0, z: 1 },
    toCamera: { x: 1, y: 1, z: 0.5 },
  });
  assertRightHandedBasis(sideBasis);
  assertClose(sideBasis.front.x, Math.SQRT1_2);
  assertClose(sideBasis.front.y, Math.SQRT1_2);
  assertClose(sideBasis.right.x, -Math.SQRT1_2);
  assertClose(sideBasis.right.y, Math.SQRT1_2);
});

test('standing basis keeps an upright card vertical and facing the camera', () => {
  const basis = computeStandingBasis({
    up: { x: 0, y: 1, z: 0 },
    toCamera: { x: 0, y: 0, z: 1 },
  });
  assertRightHandedBasis(basis);
  assert.deepEqual(basis.up, { x: 0, y: 1, z: 0 });
  assert.deepEqual(basis.front, { x: 0, y: 0, z: 1 });
  assert.deepEqual(basis.right, { x: 1, y: 0, z: 0 });

  const tiltedCard = computeStandingBasis({
    up: { x: 0, y: Math.SQRT1_2, z: Math.SQRT1_2 },
    toCamera: { x: 0, y: 0.4, z: 1 },
  });
  assertRightHandedBasis(tiltedCard);
  assertClose(tiltedCard.up.y, Math.SQRT1_2);
  assertClose(tiltedCard.up.z, Math.SQRT1_2);
  assert.ok(
    tiltedCard.front.x * 0 + tiltedCard.front.y * 0.4 + tiltedCard.front.z * 1 > 0,
    'front should point toward the camera',
  );
});

test('standing basis handles an overhead camera without producing NaNs', () => {
  const basis = computeStandingBasis({
    up: { x: 0, y: 0, z: 1 },
    toCamera: { x: 0, y: 0, z: 2 },
    fallbackFront: { x: 1, y: 0, z: 0 },
  });
  assertRightHandedBasis(basis);
  assert.deepEqual(basis.front, { x: 1, y: 0, z: 0 });

  const deterministic = computeStandingBasis({
    up: { x: 0, y: 1, z: 0 },
    toCamera: { x: 0, y: 2, z: 0 },
  });
  assertRightHandedBasis(deterministic);

  assert.equal(computeStandingBasis({ up: { x: 0, y: 0, z: 0 }, toCamera: { x: 0, y: 0, z: 1 } }), null);
});

test('device orientation converts gravity to camera-local world up', () => {
  const tests = [
    // Flat on a table, screen up: world up is out of the screen (+Z).
    { orientation: { beta: 0, gamma: 0, screenAngle: 0 }, expected: { x: 0, y: 0, z: 1 } },
    // Upright portrait: world up is the top of the screen (+Y).
    { orientation: { beta: 90, gamma: 0, screenAngle: 0 }, expected: { x: 0, y: 1, z: 0 } },
    // Upright upside-down portrait: world up is screen down (-Y).
    { orientation: { beta: -90, gamma: 0, screenAngle: 0 }, expected: { x: 0, y: -1, z: 0 } },
    // Upright landscape with the device rotated clockwise: screen up stays +Y.
    { orientation: { beta: 0, gamma: 90, screenAngle: -90 }, expected: { x: 0, y: 1, z: 0 } },
    // Upright landscape with the device rotated counter-clockwise: screen up stays +Y.
    { orientation: { beta: 0, gamma: -90, screenAngle: 90 }, expected: { x: 0, y: 1, z: 0 } },
    // Tilted halfway down toward a table: world up leans out of the screen and up.
    {
      orientation: { beta: 45, gamma: 0, screenAngle: 0 },
      expected: { x: 0, y: Math.SQRT1_2, z: Math.SQRT1_2 },
    },
    // Screen-up gravity is unaffected by rotating the phone flat (screen angle only spins x/y).
    { orientation: { beta: 0, gamma: 0, screenAngle: 90 }, expected: { x: 0, y: 0, z: 1 } },
  ];

  for (const { orientation, expected } of tests) {
    const actual = worldUpFromDeviceOrientation(orientation);
    assert.ok(actual, `should convert ${JSON.stringify(orientation)}`);
    assertUnit(actual);
    assertClose(actual.x, expected.x, 1e-9);
    assertClose(actual.y, expected.y, 1e-9);
    assertClose(actual.z, expected.z, 1e-9);
  }

  assert.equal(worldUpFromDeviceOrientation({ beta: null, gamma: 0, screenAngle: 0 }), null);
  assert.equal(worldUpFromDeviceOrientation({ beta: 0, gamma: undefined, screenAngle: 0 }), null);
  assert.equal(worldUpFromDeviceOrientation({ beta: 0, gamma: 0, screenAngle: Number.NaN }), null);
  assert.equal(worldUpFromDeviceOrientation(), null);
});
