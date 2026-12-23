import { OPENROUTER_CAPABILITY_TTL_MS, REDRAW_MAX_DOWNLOAD_BYTES } from '../config.js';

export class RedrawError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'RedrawError';
    this.code = code;
  }
}

export const REDRAW_PROMPT = [
  'Redraw the character from the uploaded drawing as a polished, professional collectible card game illustration in a vibrant cosmic fantasy style.',
  'Preserve the character’s recognizable identity: its silhouette, proportions, colours, facial features, accessories and the key details that make it unique, but refine them with clean linework, rich shading, glowing accents and dramatic rim lighting.',
  'Show the whole character in full body, centred, facing the viewer with a charming heroic pose.',
  'Isolate the character on a completely plain, solid pure white background (#ffffff). No scenery, no ground texture, no cast shadow, no text, no letters, no border, no card frame, no logo, no watermark.',
  'Square composition, character fills most of the frame, crisp high detail, suitable for automatic background removal.',
].join(' ');

function summarizeProviderError(status, bodyText) {
  let detail = '';
  try {
    const parsed = JSON.parse(bodyText);
    detail = parsed?.error?.message || parsed?.message || '';
  } catch {
    detail = bodyText;
  }
  detail = String(detail).replace(/\s+/g, ' ').trim().slice(0, 300);
  return detail ? `OpenRouter request failed (${status}): ${detail}` : `OpenRouter request failed (${status})`;
}

/**
 * OpenRouter Image API client (POST /api/v1/images).
 * The API key stays server-side; the model is configured via OPENROUTER_REDRAW_MODEL.
 */
export function createRedrawClient({ apiKey, model, baseUrl, timeoutMs, fetchImpl = fetch }) {
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  let capabilityCache = null; // { expiresAt, model }

  function isConfigured() {
    return Boolean(apiKey && model);
  }

  function describe() {
    return { configured: isConfigured(), model: model || null };
  }

  function assertConfigured() {
    if (!apiKey) {
      throw new RedrawError('REDRAW_NOT_CONFIGURED', 'OPENROUTER_API_KEY is not configured on the server');
    }
    if (!model) {
      throw new RedrawError('REDRAW_NOT_CONFIGURED', 'OPENROUTER_REDRAW_MODEL is not configured on the server');
    }
  }

  async function loadModelCapabilities() {
    if (capabilityCache && capabilityCache.expiresAt > Date.now()) return capabilityCache.model;
    let response;
    try {
      response = await fetchImpl(`${normalizedBase}/images/models`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(Math.min(timeoutMs, 30_000)),
      });
    } catch (error) {
      throw new RedrawError('REDRAW_UNAVAILABLE', `Could not reach OpenRouter: ${error.message}`);
    }
    if (!response.ok) {
      throw new RedrawError('REDRAW_UNAVAILABLE', `Could not load OpenRouter image models (${response.status})`);
    }
    const payload = await response.json();
    const list = Array.isArray(payload?.data) ? payload.data : [];
    const entry = list.find((item) => item.id === model) || null;
    capabilityCache = { expiresAt: Date.now() + OPENROUTER_CAPABILITY_TTL_MS, model: entry };
    return entry;
  }

  function validateCapabilities(entry) {
    if (!entry) {
      throw new RedrawError('MODEL_NOT_AVAILABLE', `Image model "${model}" is not listed by OpenRouter`);
    }
    const outputModalities = entry.architecture?.output_modalities ?? entry.output_modalities?.map((item) => item.type) ?? [];
    if (!outputModalities.includes('image')) {
      throw new RedrawError('MODEL_NOT_IMAGE', `Model "${model}" does not produce images`);
    }
    const references = entry.supported_parameters?.input_references;
    const inputModalities = entry.architecture?.input_modalities ?? entry.input_modalities?.map((item) => item.type) ?? [];
    const maxReferences = typeof references === 'object' && references !== null ? (references.max ?? 0) : 0;
    const supportsReferences = maxReferences > 0 || inputModalities.includes('image');
    if (!supportsReferences) {
      throw new RedrawError('MODEL_NO_REFERENCE_INPUT', `Model "${model}" does not accept reference images for redraw`);
    }
  }

  async function extractImage(payload) {
    const list = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload?.images) ? payload.images : [];
    const item = list[0];
    if (!item) throw new RedrawError('REDRAW_EMPTY_RESPONSE', 'OpenRouter returned no image');

    const base64 = item.b64_json ?? item.base64 ?? item.image_base64;
    if (typeof base64 === 'string' && base64.length > 0) {
      return Buffer.from(base64, 'base64');
    }
    const url = typeof item.url === 'string' ? item.url : typeof item.image_url?.url === 'string' ? item.image_url.url : null;
    if (!url) throw new RedrawError('REDRAW_EMPTY_RESPONSE', 'OpenRouter returned an image entry without data');

    let download;
    try {
      download = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      throw new RedrawError('REDRAW_DOWNLOAD_FAILED', `Could not download generated image: ${error.message}`);
    }
    if (!download.ok) {
      throw new RedrawError('REDRAW_DOWNLOAD_FAILED', `Could not download generated image (${download.status})`);
    }
    const contentLength = Number(download.headers.get('content-length') ?? 0);
    if (contentLength > REDRAW_MAX_DOWNLOAD_BYTES) {
      throw new RedrawError('REDRAW_DOWNLOAD_FAILED', 'Generated image is too large');
    }
    const bytes = Buffer.from(await download.arrayBuffer());
    if (bytes.length > REDRAW_MAX_DOWNLOAD_BYTES) {
      throw new RedrawError('REDRAW_DOWNLOAD_FAILED', 'Generated image is too large');
    }
    return bytes;
  }

  /**
   * Sends the uploaded drawing as a reference image and returns generated image bytes.
   * @param {{ imageBuffer: Buffer, mime: string, prompt?: string }} input
   */
  async function redraw({ imageBuffer, mime = 'image/png', prompt = REDRAW_PROMPT }) {
    assertConfigured();
    const entry = await loadModelCapabilities();
    validateCapabilities(entry);

    const body = {
      model,
      prompt,
      input_references: [{ image_url: `data:${mime};base64,${imageBuffer.toString('base64')}` }],
      aspect_ratio: '1:1',
      response_format: 'b64_json',
    };
    const headers = {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };

    let response = await sendRequest(headers, body);
    if (response.status === 400) {
      const firstBody = await response.text();
      if (/response_format|b64_json/i.test(firstBody)) {
        response = await sendRequest(headers, { ...body, response_format: 'url' });
      } else {
        throw new RedrawError('REDRAW_FAILED', summarizeProviderError(response.status, firstBody));
      }
    }
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new RedrawError('REDRAW_FAILED', summarizeProviderError(response.status, text));
    }

    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new RedrawError('REDRAW_FAILED', 'OpenRouter returned an invalid JSON response');
    }
    const image = await extractImage(payload);
    if (!image || image.length === 0) throw new RedrawError('REDRAW_EMPTY_RESPONSE', 'OpenRouter returned an empty image');
    return { imageBuffer: image };
  }

  async function sendRequest(headers, body) {
    try {
      return await fetchImpl(`${normalizedBase}/images`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const reason = error?.name === 'TimeoutError' ? 'request timed out' : error.message;
      throw new RedrawError('REDRAW_FAILED', `OpenRouter request failed: ${reason}`);
    }
  }

  return { isConfigured, describe, redraw, loadModelCapabilities };
}
