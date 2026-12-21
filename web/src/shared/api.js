export async function getJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { Accept: 'application/json', ...(options.headers ?? {}) },
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(body?.error?.message ?? `Request failed with status ${response.status}`);
    error.code = body?.error?.code;
    error.status = response.status;
    throw error;
  }
  return body;
}

export function ownerHeaders(token) {
  return { 'x-owner-token': token };
}

/** Fetches an image with authentication headers and returns an object URL. */
export async function fetchImageObjectUrl(url, token) {
  const response = await fetch(url, { headers: ownerHeaders(token) });
  if (!response.ok) {
    throw new Error(`Image request failed with status ${response.status}`);
  }
  return URL.createObjectURL(await response.blob());
}

export function setText(element, text) {
  if (element) element.textContent = text;
}
