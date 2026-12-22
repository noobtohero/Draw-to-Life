// Minimal server-side OpenRouter client for the optional AI idle animation.
// The API key never leaves the server. Responses are size-bounded and errors
// are normalized so callers can map them to safe user-facing messages.
import {
  ANIMATION_MAX_RESPONSE_BYTES,
  ANIMATION_VISION_TIMEOUT_MS,
  ANIMATION_IMAGE_TIMEOUT_MS,
  OPENROUTER_API_URL,
  OPENROUTER_DATA_COLLECTION,
  OPENROUTER_IMAGE_MODEL,
  OPENROUTER_IMAGE_QUALITY,
  OPENROUTER_IMAGE_COMPLEXITY,
  OPENROUTER_VISION_MODEL,
  OPENROUTER_ZDR,
} from './config.js';

const ERROR_SNIPPET_LIMIT = 240;
const HTTP_REFERER = 'https://ar.noobtohero.com/';
const APP_TITLE = 'Draw to Life';

export class OpenRouterError extends Error {
  constructor(message, { status = 0, kind = 'openrouter' } = {}) {
    super(message);
    this.name = 'OpenRouterError';
    this.status = status;
    this.kind = kind;
  }
}

function endpoint(baseUrl, path) {
  return `${String(baseUrl).replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

function headersFor(apiKey) {
  return {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
    'HTTP-Referer': HTTP_REFERER,
    'X-Title': APP_TITLE,
  };
}

function errorDetailFromText(text) {
  if (!text) return '';
  try {
    const parsed = JSON.parse(text);
    const message = parsed?.error?.message ?? parsed?.message ?? '';
    return typeof message === 'string' ? message.slice(0, ERROR_SNIPPET_LIMIT) : '';
  } catch {
    return text.slice(0, ERROR_SNIPPET_LIMIT).replace(/\s+/g, ' ').trim();
  }
}

function kindForStatus(status) {
  if (status === 401 || status === 403) return 'auth';
  if (status === 402) return 'credits';
  if (status === 429) return 'rate_limit';
  return 'http';
}

async function fetchWithTimeout(fetchImpl, url, options, timeoutMs, maxBytes) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('OpenRouter timeout')), timeoutMs);
  try {
    const response = await fetchImpl(url, { ...options, signal: controller.signal });
    const declaredLength = Number(response.headers?.get?.('content-length'));
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new OpenRouterError('OpenRouter response is too large', { status: response.status, kind: 'too_large' });
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > maxBytes) {
      throw new OpenRouterError('OpenRouter response is too large', { status: response.status, kind: 'too_large' });
    }
    return { response, bytes };
  } catch (error) {
    if (error instanceof OpenRouterError) throw error;
    if (error?.name === 'AbortError' || controller.signal.aborted) {
      throw new OpenRouterError('OpenRouter request timed out', { kind: 'timeout' });
    }
    throw new OpenRouterError(`OpenRouter request failed: ${error?.message ?? error}`, { kind: 'network' });
  } finally {
    clearTimeout(timer);
  }
}

async function postOpenRouter({
  apiKey,
  baseUrl = OPENROUTER_API_URL,
  path,
  body,
  fetchImpl = fetch,
  timeoutMs,
  maxBytes = ANIMATION_MAX_RESPONSE_BYTES,
}) {
  if (!apiKey) {
    throw new OpenRouterError('OpenRouter is not configured', { kind: 'config' });
  }
  const { response, bytes } = await fetchWithTimeout(
    fetchImpl,
    endpoint(baseUrl, path),
    {
      method: 'POST',
      headers: headersFor(apiKey),
      body: JSON.stringify(body),
    },
    timeoutMs,
    maxBytes,
  );
  const text = bytes.toString('utf8');
  if (!response.ok) {
    const detail = errorDetailFromText(text);
    const suffix = detail ? `: ${detail}` : '';
    throw new OpenRouterError(
      `OpenRouter request failed (HTTP ${response.status})${suffix}`,
      { status: response.status, kind: kindForStatus(response.status) },
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new OpenRouterError('OpenRouter returned invalid JSON', { status: response.status, kind: 'invalid_response' });
  }
  return parsed;
}

function extractMessageText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : (part?.type === 'text' ? part.text ?? '' : '')))
      .join('\n')
      .trim();
  }
  return '';
}

const MOTION_PLANNER_SYSTEM_PROMPT = [
  'You plan short looping sprite animations for a single 2D drawing used as a WebAR character.',
  'Look at the character image and reply ONLY with one JSON object, no markdown:',
  '{"summary":"one short sentence about the character","imagePrompt":"detailed animation prompt"}',
  'The imagePrompt must describe ONE clear, small, in-place looping idle action of this exact character:',
  'same drawing style, line weight, colors, proportions and identity; anchored feet/base at the same position and scale in every frame;',
  'the action returns to the starting pose (for example one gentle squash-and-stretch breath with a small head nod or tail/ear/arm follow-through);',
  'movement clearly readable between frames, but no walking, jumping, spinning, traveling, zooming, cropping or camera movement;',
  'whole character centered and fully inside the frame with generous empty margin in every frame;',
  'flat 2D cartoon illustration matching the reference, transparent background that stays empty in every frame, no text, no border, no ground shadow, no extra objects.',
].join(' ');

const MOTION_PLANNER_USER_PROMPT = [
  'Inspect this processed character PNG and write an image-generation prompt for one short, clearly visible in-place idle loop.',
  'Keep the character faithful to the reference and choose one natural repeating motion that returns to its starting pose.',
  'Return only the JSON object: {"summary": "...", "imagePrompt": "..."}.',
].join(' ');

export async function requestAnimationBrief({
  characterPng,
  apiKey,
  model = OPENROUTER_VISION_MODEL,
  baseUrl = OPENROUTER_API_URL,
  fetchImpl = fetch,
  timeoutMs = ANIMATION_VISION_TIMEOUT_MS,
  maxBytes = ANIMATION_MAX_RESPONSE_BYTES,
}) {
  if (!Buffer.isBuffer(characterPng) || characterPng.length === 0) {
    throw new OpenRouterError('Character image is missing', { kind: 'config' });
  }
  const dataUrl = `data:image/png;base64,${characterPng.toString('base64')}`;
  const payload = await postOpenRouter({
    apiKey,
    baseUrl,
    path: 'chat/completions',
    fetchImpl,
    timeoutMs,
    maxBytes,
    body: {
      model,
      temperature: 0.4,
      max_tokens: 400,
      messages: [
        { role: 'system', content: MOTION_PLANNER_SYSTEM_PROMPT },
        {
          role: 'user',
          content: [
            { type: 'text', text: MOTION_PLANNER_USER_PROMPT },
            { type: 'image_url', image_url: { url: dataUrl } },
          ],
        },
      ],
    },
  });
  const content = extractMessageText(payload?.choices?.[0]?.message?.content);
  if (!content) {
    throw new OpenRouterError('Vision model returned no plan text', { kind: 'invalid_response' });
  }
  return { content, usage: payload.usage ?? null };
}

export async function requestAnimationGif({
  characterPng,
  prompt,
  apiKey,
  model = OPENROUTER_IMAGE_MODEL,
  quality = OPENROUTER_IMAGE_QUALITY,
  complexity = OPENROUTER_IMAGE_COMPLEXITY,
  aspectRatio = '1:1',
  frameSize = null,
  frameCount,
  frameDurationMs,
  dataCollection = OPENROUTER_DATA_COLLECTION,
  zdr = OPENROUTER_ZDR,
  baseUrl = OPENROUTER_API_URL,
  fetchImpl = fetch,
  timeoutMs = ANIMATION_IMAGE_TIMEOUT_MS,
  maxBytes = ANIMATION_MAX_RESPONSE_BYTES,
}) {
  if (!Buffer.isBuffer(characterPng) || characterPng.length === 0) {
    throw new OpenRouterError('Character image is missing', { kind: 'config' });
  }
  if (typeof prompt !== 'string' || prompt.trim().length === 0) {
    throw new OpenRouterError('Animation prompt is empty', { kind: 'invalid_request' });
  }
  if (!(frameCount >= 2) || !(frameDurationMs >= 20)) {
    throw new OpenRouterError('Invalid frame configuration', { kind: 'invalid_request' });
  }
  const dataUrl = `data:image/png;base64,${characterPng.toString('base64')}`;
  const provider = {};
  if (dataCollection) provider.data_collection = dataCollection;
  if (zdr) provider.zdr = true;
  if (complexity) provider.options = { openai: { complexity } };
  // For GIF output OpenAI expects an explicit per-frame pixel size (both edges
  // multiples of 16); ratio presets do not work on all GIF routes.
  const sizing = frameSize ? { size: frameSize } : { aspect_ratio: aspectRatio };
  const payload = await postOpenRouter({
    apiKey,
    baseUrl,
    path: 'images',
    fetchImpl,
    timeoutMs,
    maxBytes,
    body: {
      model,
      prompt,
      input_references: [{ type: 'image_url', image_url: { url: dataUrl } }],
      output_format: 'gif',
      frame_count: frameCount,
      frame_duration_ms: frameDurationMs,
      background: 'transparent',
      ...sizing,
      quality,
      ...(Object.keys(provider).length > 0 ? { provider } : {}),
    },
  });
  const item = Array.isArray(payload?.data) ? payload.data[0] : null;
  if (!item) {
    throw new OpenRouterError('Image model returned no image', { kind: 'invalid_response' });
  }
  let gifBuffer;
  if (typeof item.b64_json === 'string' && item.b64_json.length > 0) {
    gifBuffer = Buffer.from(item.b64_json, 'base64');
  } else if (typeof item.url === 'string' && /^https?:\/\//i.test(item.url)) {
    const media = await fetchWithTimeout(fetchImpl, item.url, { method: 'GET' }, timeoutMs, maxBytes);
    if (!media.response.ok) {
      throw new OpenRouterError('Could not download generated image', { status: media.response.status, kind: 'network' });
    }
    gifBuffer = media.bytes;
  } else {
    throw new OpenRouterError('Image model returned no image bytes', { kind: 'invalid_response' });
  }
  if (gifBuffer.length === 0 || gifBuffer.length > maxBytes) {
    throw new OpenRouterError('Generated animation size is invalid', { kind: 'invalid_response' });
  }
  return {
    gifBuffer,
    mediaType: typeof item.media_type === 'string' ? item.media_type : 'image/gif',
    usage: payload.usage ?? null,
  };
}
