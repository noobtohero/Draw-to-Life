import { PUBLIC_BASE_URL } from '../config.js';

/**
 * Resolves the public origin of the current request.
 *
 * The configured base URL wins; otherwise the origin is derived from the
 * request, so links stay correct on tunnels, LAN addresses and the deployed
 * domain.
 */
export function resolvePublicBaseUrl(req) {
  if (PUBLIC_BASE_URL) return PUBLIC_BASE_URL;
  const host = req.get('host');
  return host ? `${req.protocol}://${host}` : '';
}

export function resolvePlayUrl(req) {
  const base = resolvePublicBaseUrl(req);
  return base ? `${base}/play` : '/play';
}
