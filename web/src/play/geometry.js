/**
 * Geometry helpers for the AR player.
 *
 * All functions are pure so the placement maths can be unit tested without a
 * browser or a camera.
 */

/** Multiplies a 3x3 rotation matrix with a 3D vector. */
export function multiplyRotationVector(rotation, vector) {
  return [
    rotation[0][0] * vector[0] + rotation[0][1] * vector[1] + rotation[0][2] * vector[2],
    rotation[1][0] * vector[0] + rotation[1][1] * vector[1] + rotation[1][2] * vector[2],
    rotation[2][0] * vector[0] + rotation[2][1] * vector[1] + rotation[2][2] * vector[2],
  ];
}

/** Multiplies the transpose of a rotation matrix with a 3D vector. */
export function multiplyTransposedRotationVector(rotation, vector) {
  return [
    rotation[0][0] * vector[0] + rotation[1][0] * vector[1] + rotation[2][0] * vector[2],
    rotation[0][1] * vector[0] + rotation[1][1] * vector[1] + rotation[2][1] * vector[2],
    rotation[0][2] * vector[0] + rotation[1][2] * vector[1] + rotation[2][2] * vector[2],
  ];
}

/**
 * Converts a camera-space position into the frame of the reference marker.
 *
 * The reference marker defines the tabletop: its plane is the table and its
 * normal points away from it.
 */
export function toReferenceFrame(referencePose, cameraPoint) {
  const relative = [
    cameraPoint[0] - referencePose.translation[0],
    cameraPoint[1] - referencePose.translation[1],
    cameraPoint[2] - referencePose.translation[2],
  ];
  return multiplyTransposedRotationVector(referencePose.rotation, relative);
}

/** Converts a position of the reference frame back into camera space. */
export function fromReferenceFrame(referencePose, referencePoint) {
  const rotated = multiplyRotationVector(referencePose.rotation, referencePoint);
  return [
    rotated[0] + referencePose.translation[0],
    rotated[1] + referencePose.translation[1],
    rotated[2] + referencePose.translation[2],
  ];
}

export function distanceBetween(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** Converts a computer-vision camera position into the Three.js coordinate system. */
export function cameraToScene(point) {
  return [point[0], -point[1], -point[2]];
}

/** Midpoint of two positions. */
export function midpoint(a, b) {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
}
