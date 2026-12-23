// Pure quaternion/vector helpers for upright AR billboards.
// Quaternions are arrays [x, y, z, w]; vectors are arrays [x, y, z].

export const DEG2RAD = Math.PI / 180;

export function quatFromAxisAngle(axis, angle) {
  const length = Math.hypot(axis[0], axis[1], axis[2]) || 1;
  const half = angle / 2;
  const s = Math.sin(half) / length;
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(half)];
}

export function quatMultiply(a, b) {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function quatNormalize(q) {
  const length = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / length, q[1] / length, q[2] / length, q[3] / length];
}

export function quatInvert(q) {
  // For unit quaternions the inverse is the conjugate.
  return [-q[0], -q[1], -q[2], q[3]];
}

/** Rotates vector v by unit quaternion q (v' = q * v * q^-1). */
export function quatRotate(q, v) {
  const [x, y, z, w] = q;
  const [vx, vy, vz] = v;
  const tx = 2 * (y * vz - z * vy);
  const ty = 2 * (z * vx - x * vz);
  const tz = 2 * (x * vy - y * vx);
  return [vx + w * tx + (y * tz - z * ty), vy + w * ty + (z * tx - x * tz), vz + w * tz + (x * ty - y * tx)];
}

/** Quaternion for Three.js Euler order 'YXZ': q = qY(y) * qX(x) * qZ(z). */
export function quatFromEulerYXZ(x, y, z) {
  const c1 = Math.cos(x / 2);
  const c2 = Math.cos(y / 2);
  const c3 = Math.cos(z / 2);
  const s1 = Math.sin(x / 2);
  const s2 = Math.sin(y / 2);
  const s3 = Math.sin(z / 2);
  return [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 - s1 * s2 * c3,
    c1 * c2 * c3 + s1 * s2 * s3,
  ];
}

/**
 * Converts W3C deviceorientation angles (degrees) to the camera-to-world quaternion used by
 * Three.js DeviceOrientationControls (world Y is up, camera looks out of the back of the device).
 */
export function deviceOrientationToQuaternion({ alpha = 0, beta = 0, gamma = 0, screenAngle = 0 } = {}) {
  const euler = quatFromEulerYXZ(beta * DEG2RAD, alpha * DEG2RAD, -gamma * DEG2RAD);
  const backCamera = quatFromAxisAngle([1, 0, 0], -Math.PI / 2);
  const screen = quatFromAxisAngle([0, 0, 1], -screenAngle * DEG2RAD);
  return quatNormalize(quatMultiply(quatMultiply(euler, backCamera), screen));
}

/** World up (0, 1, 0) expressed in camera/GL space for a camera-to-world quaternion. */
export function worldUpInCamera(cameraToWorldQuat) {
  const up = quatRotate(quatInvert(cameraToWorldQuat), [0, 1, 0]);
  const length = Math.hypot(up[0], up[1], up[2]) || 1;
  return [up[0] / length, up[1] / length, up[2] / length];
}

/**
 * Fallback up vector when no gravity sensor is available: the card/marker's local up (-Y column)
 * in GL camera space. Works for a card held upright facing the camera.
 */
export function fallbackUpFromMarkerMatrix(matrix) {
  const x = -(matrix[4] ?? 0);
  const y = -(matrix[5] ?? 1);
  const z = -(matrix[6] ?? 0);
  const length = Math.hypot(x, y, z);
  if (length < 1e-6) return [0, -1, 0];
  return [x / length, y / length, z / length];
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(v) {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}

/**
 * Builds an upright billboard basis at markerPosCam:
 *  - local Y aligns with the projected gravity "up"
 *  - local Z (forward) points horizontally toward the camera/player
 *  - local X = up x forward
 */
export function billboardBasis(upCam, markerPosCam) {
  const up = normalize(upCam);
  const toCamera = normalize([-markerPosCam[0], -markerPosCam[1], -markerPosCam[2]]);

  let forward = normalize([
    toCamera[0] - up[0] * dot(toCamera, up),
    toCamera[1] - up[1] * dot(toCamera, up),
    toCamera[2] - up[2] * dot(toCamera, up),
  ]);
  if (!Number.isFinite(forward[0]) || Math.hypot(...forward) < 1e-4) {
    // Camera is looking straight along the up axis: pick any stable horizontal direction.
    const reference = Math.abs(up[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1];
    forward = normalize([
      reference[0] - up[0] * dot(reference, up),
      reference[1] - up[1] * dot(reference, up),
      reference[2] - up[2] * dot(reference, up),
    ]);
  }
  if (dot(forward, toCamera) < 0) {
    forward = [-forward[0], -forward[1], -forward[2]];
  }
  const right = normalize(cross(up, forward));
  const trueUp = normalize(cross(forward, right));
  return { right, up: trueUp, forward };
}

/** Converts a basis (columns right/up/forward) to a unit quaternion [x, y, z, w]. */
export function quatFromBasis({ right, up, forward }) {
  const m00 = right[0];
  const m01 = up[0];
  const m02 = forward[0];
  const m10 = right[1];
  const m11 = up[1];
  const m12 = forward[1];
  const m20 = right[2];
  const m21 = up[2];
  const m22 = forward[2];

  const trace = m00 + m11 + m22;
  let x;
  let y;
  let z;
  let w;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    w = 0.25 * s;
    x = (m21 - m12) / s;
    y = (m02 - m20) / s;
    z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    w = (m21 - m12) / s;
    x = 0.25 * s;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = 0.25 * s;
    z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = 0.25 * s;
  }
  return quatNormalize([x, y, z, w]);
}

export function billboardQuaternion(upCam, markerPosCam) {
  return quatFromBasis(billboardBasis(upCam, markerPosCam));
}
