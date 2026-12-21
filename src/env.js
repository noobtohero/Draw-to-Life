// Environment readers shared by the configuration module.
//
// Every reader validates eagerly and throws a message that names the variable,
// so a misconfigured deployment fails at start-up instead of failing later in a
// request handler.

export function readString(name, fallback, env = process.env) {
  const raw = env[name];
  if (raw === undefined || raw === null) return fallback;
  const value = String(raw).trim();
  return value === '' ? fallback : value;
}

export function readInt(name, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER, env = process.env } = {}) {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number.parseInt(raw.trim(), 10);
  if (!Number.isInteger(value)) {
    throw new Error(`${name} must be an integer (received "${raw}")`);
  }
  if (value < min || value > max) {
    throw new Error(`${name} must be between ${min} and ${max} (received "${raw}")`);
  }
  return value;
}

export function readBool(name, fallback, { env = process.env } = {}) {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = raw.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(value)) return true;
  if (['0', 'false', 'no', 'off'].includes(value)) return false;
  throw new Error(`${name} must be a boolean value (received "${raw}")`);
}

export function readEnum(name, fallback, allowed, { env = process.env } = {}) {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = raw.trim();
  if (!allowed.includes(value)) {
    throw new Error(`${name} must be one of ${allowed.join(', ')} (received "${raw}")`);
  }
  return value;
}
