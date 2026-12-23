import { MARKER_SPEC } from '../config.js';
import { markerSvg, assertMarkerId } from './marker.js';
import { renderMarkerPng } from './render/index.js';

const CACHE_LIMIT = 512;

export function createMarkerService({ cardService }) {
  const pngCache = new Map();

  async function getMarkerPng(markerId) {
    assertMarkerId(markerId);
    const cached = pngCache.get(markerId);
    if (cached) return cached;
    const svg = markerSvg(markerId, { quietZone: MARKER_SPEC.imageQuietZone * 1000 });
    const png = await renderMarkerPng(svg, MARKER_SPEC.imageSize);
    if (pngCache.size >= CACHE_LIMIT) pngCache.clear();
    pngCache.set(markerId, png);
    return png;
  }

  function getMarkerInfo(markerId) {
    assertMarkerId(markerId);
    return { markerId, card: cardService.getCardByMarker(markerId) };
  }

  return { getMarkerPng, getMarkerInfo };
}
