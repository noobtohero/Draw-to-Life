// Pure placement and orientation math for the AR character.
// Marker space: marker width = 1, marker plane = XY, marker +Z points out of
// the printed card toward the camera. The card can lie flat, be propped up, or
// be held upright, so the character's world-up and facing are computed each
// frame instead of assuming a tabletop pose.

const DEG_TO_RAD = Math.PI / 180;
const MIN_VECTOR_LENGTH = 1e-9;
const MIN_FRONT_PROJECTION = 1e-6;

export function computeStandingPlacement({
  markerHeight,
  textureWidth,
  textureHeight,
  widthFraction,
  maxHeightFraction,
  feetMarginFraction,
  zOffset,
}) {
  if (!(markerHeight > 0) || !(textureWidth > 0) || !(textureHeight > 0)) {
    throw new Error('Invalid placement dimensions');
  }
  let width = widthFraction;
  let height = (width / textureWidth) * textureHeight;
  const maxHeight = maxHeightFraction * markerHeight;
  if (height > maxHeight) {
    height = maxHeight;
    width = height * (textureWidth / textureHeight);
  }
  const feetY = -markerHeight / 2 + feetMarginFraction * markerHeight;
  return {
    width,
    height,
    pivot: { x: 0, y: feetY, z: zOffset },
    meshLocalY: height / 2,
  };
}

function vectorLength(vector) {
  return Math.hypot(vector.x, vector.y, vector.z);
}

function normalizeVector(vector) {
  if (
    !vector ||
    !Number.isFinite(vector.x) ||
    !Number.isFinite(vector.y) ||
    !Number.isFinite(vector.z)
  ) {
    return null;
  }
  const length = vectorLength(vector);
  if (!(length > MIN_VECTOR_LENGTH)) return null;
  return { x: vector.x / length, y: vector.y / length, z: vector.z / length };
}

function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function projectOntoPlane(vector, normal) {
  const projection = dot(vector, normal);
  return {
    x: vector.x - normal.x * projection,
    y: vector.y - normal.y * projection,
    z: vector.z - normal.z * projection,
  };
}

function leastAlignedAxis(normal) {
  const absX = Math.abs(normal.x);
  const absY = Math.abs(normal.y);
  const absZ = Math.abs(normal.z);
  if (absX <= absY && absX <= absZ) return { x: 1, y: 0, z: 0 };
  if (absY <= absZ) return { x: 0, y: 1, z: 0 };
  return { x: 0, y: 0, z: 1 };
}

/**
 * Builds a right-handed basis for the character rig:
 *   +Y = world up, +Z = front facing the camera, +X = viewer's right.
 * When the camera lies along the up axis the projection is degenerate, so the
 * previous front direction (or a deterministic perpendicular axis) is used.
 */
export function computeStandingBasis({ up, toCamera, fallbackFront = null }) {
  const normalizedUp = normalizeVector(up);
  if (!normalizedUp) return null;

  let front = projectOntoPlane(toCamera ?? { x: 0, y: 0, z: 0 }, normalizedUp);
  if (vectorLength(front) < MIN_FRONT_PROJECTION && fallbackFront) {
    front = projectOntoPlane(fallbackFront, normalizedUp);
  }
  if (vectorLength(front) < MIN_FRONT_PROJECTION) {
    front = projectOntoPlane(leastAlignedAxis(normalizedUp), normalizedUp);
  }

  const normalizedFront = normalizeVector(front);
  if (!normalizedFront) return null;
  const right = normalizeVector(cross(normalizedUp, normalizedFront));
  if (!right) return null;

  return { right, up: normalizedUp, front: normalizedFront };
}

/**
 * Converts DeviceOrientation beta/gamma (degrees) into the world-up direction
 * in camera-local coordinates (+X right, +Y up on screen, +Z out of the screen).
 * `screenAngle` follows window.orientation: positive angles rotate the device
 * counter-clockwise from its natural orientation.
 */
export function worldUpFromDeviceOrientation({ beta, gamma, screenAngle = 0 } = {}) {
  if (
    !Number.isFinite(beta) ||
    !Number.isFinite(gamma) ||
    !Number.isFinite(screenAngle)
  ) {
    return null;
  }
  const betaRad = beta * DEG_TO_RAD;
  const gammaRad = gamma * DEG_TO_RAD;
  const screenRad = screenAngle * DEG_TO_RAD;
  const cosBeta = Math.cos(betaRad);
  const sinBeta = Math.sin(betaRad);
  const cosGamma = Math.cos(gammaRad);
  const sinGamma = Math.sin(gammaRad);

  // World up expressed in the hardware device frame for R = Rz(a) Rx(b) Ry(g).
  const deviceX = -sinGamma * cosBeta;
  const deviceY = sinBeta;
  const deviceZ = cosGamma * cosBeta;

  // Rotate the device-frame vector into the current visual screen frame.
  const cosScreen = Math.cos(screenRad);
  const sinScreen = Math.sin(screenRad);
  return normalizeVector({
    x: cosScreen * deviceX - sinScreen * deviceY,
    y: sinScreen * deviceX + cosScreen * deviceY,
    z: deviceZ,
  });
}
