import { POS } from './aruco.js';

/**
 * Creates a pose estimator for a marker of a known physical size.
 *
 * The focal length is an approximation: the browser does not expose the camera
 * intrinsics, so the width of the processed frame is used as the focal length,
 * which is what the reference implementation of the library assumes.
 */
export function createPoseEstimator({ modelSizeMm, focalLength }) {
  return new POS.Posit(modelSizeMm, focalLength);
}

/**
 * Estimates the pose of a marker.
 *
 * The corners must be given in the order the library uses (top left, top
 * right, bottom right, bottom left) and are centred on the frame, because the
 * pose solver works on centred coordinates.
 */
export function estimatePose(estimator, corners, { width, height }) {
  const centered = corners.map((corner) => ({
    x: corner.x - width / 2,
    y: corner.y - height / 2,
  }));
  const pose = estimator.pose(centered);

  return {
    rotation: pose.bestRotation,
    translation: pose.bestTranslation,
    error: pose.bestError,
  };
}
