import { AR } from './aruco.js';

/**
 * Creates a detector for one ArUco dictionary.
 *
 * The detector is stateful, so a single instance is reused for the whole
 * session instead of allocating one per frame.
 */
export function createDetector(dictionaryName) {
  return new AR.Detector({ dictionaryName });
}

/**
 * Detects the markers inside one frame.
 *
 * `imageData` is expected in the RGBA format of a canvas, which is what the
 * detector consumes directly.
 */
export function detectMarkers(detector, imageData) {
  const markers = detector.detect(imageData);
  return markers.map((marker) => ({
    id: marker.id,
    corners: marker.corners,
    hammingDistance: marker.hammingDistance,
  }));
}
