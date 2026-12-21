import { HttpError } from './error.js';

// Keep the in-memory counter table small: expired entries are dropped once the
// table grows past this size, which is enough for a single-instance deployment.
export const PRUNE_THRESHOLD = 1000;

export function clientKey(req) {
  return req.ip ?? req.socket?.remoteAddress ?? 'unknown';
}

/**
 * Fixed-window rate limiter keyed by client address.
 *
 * The window resets on the first request after it expires, so a client that
 * keeps sending requests can send at most `max` per window.
 */
export function createRateLimiter({ windowMs, max, keyFor = clientKey }) {
  const hits = new Map();

  function prune(now) {
    for (const [key, entry] of hits) {
      if (now >= entry.resetAt) hits.delete(key);
    }
  }

  return function rateLimit(req, res, next) {
    const key = keyFor(req);
    const now = Date.now();
    const entry = hits.get(key);

    if (!entry || now >= entry.resetAt) {
      if (hits.size >= PRUNE_THRESHOLD) prune(now);
      hits.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    entry.count += 1;
    if (entry.count > max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.set('Retry-After', String(retryAfterSeconds));
      next(new HttpError(429, 'rate_limited', 'Too many requests. Please try again later.'));
      return;
    }
    next();
  };
}
