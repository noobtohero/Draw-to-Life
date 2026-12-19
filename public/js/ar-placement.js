// Pure placement math for the AR character standing upright on the card.
// Marker space: marker width = 1, marker plane = XY, marker normal/up = +Z.
// The card is expected to lie flat on a table/floor, so +Z points up from it.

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

/**
 * Yaw around the marker normal so the standing character faces the camera.
 * The standing rig tilts the character -90 degrees about X: its local up maps
 * to marker -Z (out of the card when the card lies flat) and its front normal
 * maps to marker (0, +1, 0). After yaw around Z the normal is
 * (-sin(yaw), cos(yaw), 0), aimed at the camera's horizontal projection.
 * Returns fallbackYaw when the camera is directly overhead.
 */
export function computeBillboardYaw({ camera, pivot, fallbackYaw = 0, minHorizontalDistance = 1e-4 }) {
  const dx = camera.x - pivot.x;
  const dy = camera.y - pivot.y;
  if (Math.hypot(dx, dy) < minHorizontalDistance) return fallbackYaw;
  return Math.atan2(-dx, dy);
}

export function shortestAngleDelta(from, to) {
  const raw = to - from;
  return Math.atan2(Math.sin(raw), Math.cos(raw));
}

export function smoothYaw(current, target, dt, responseRate = 10) {
  if (!(dt > 0)) return current;
  const delta = shortestAngleDelta(current, target);
  const alpha = 1 - Math.exp(-responseRate * dt);
  const next = current + delta * alpha;
  return Math.atan2(Math.sin(next), Math.cos(next));
}
