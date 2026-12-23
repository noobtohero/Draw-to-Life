import assert from 'node:assert/strict';
import test from 'node:test';
import { createRedrawClient, RedrawError, REDRAW_PROMPT } from '../src/services/redraw.js';

const BASE_URL = 'https://openrouter.test/api/v1';
const MODEL = 'test/image-model';
const API_KEY = 'test-key-not-real';
const MODEL_ENTRY = {
  id: MODEL,
  architecture: { output_modalities: ['image', 'text'], input_modalities: ['text', 'image'] },
  supported_parameters: { input_references: { type: 'range', min: 0, max: 4 } },
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
}

function makeClient(fetchImpl, overrides = {}) {
  return createRedrawClient({
    apiKey: API_KEY,
    model: MODEL,
    baseUrl: `${BASE_URL}/`,
    timeoutMs: 5000,
    fetchImpl,
    ...overrides,
  });
}

function makeFakeApi({ imagePayload, imageStatus = 200, firstImageError = null, modelEntry = MODEL_ENTRY } = {}) {
  const calls = [];
  let postCount = 0;
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url) === `${BASE_URL}/images/models`) {
      return jsonResponse({ data: modelEntry ? [modelEntry] : [] });
    }
    if (String(url) === `${BASE_URL}/images`) {
      postCount++;
      if (firstImageError && postCount === 1) return new Response(firstImageError.body, { status: firstImageError.status });
      return jsonResponse(imagePayload, imageStatus);
    }
    if (String(url).startsWith('https://cdn.test/')) {
      return new Response(Buffer.from([9, 8, 7]), { status: 200, headers: { 'content-length': '3' } });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };
  return { fetchImpl, calls };
}

test('redraw client reports configuration state without exposing the API key', () => {
  const client = makeClient(fetch);
  assert.equal(client.isConfigured(), true);
  assert.deepEqual(client.describe(), { configured: true, model: MODEL });
  assert.equal(JSON.stringify(client.describe()).includes(API_KEY), false);

  const missingKey = makeClient(fetch, { apiKey: '' });
  assert.equal(missingKey.isConfigured(), false);
  assert.deepEqual(missingKey.describe(), { configured: false, model: MODEL });

  const missingModel = makeClient(fetch, { model: '' });
  assert.equal(missingModel.isConfigured(), false);
});

test('redraw rejects calls when API key or model is missing', async () => {
  for (const overrides of [{ apiKey: '' }, { model: '' }]) {
    const client = makeClient(async () => assert.fail('should not call fetch'), overrides);
    await assert.rejects(
      () => client.redraw({ imageBuffer: Buffer.from('img'), mime: 'image/png' }),
      (error) => error instanceof RedrawError && error.code === 'REDRAW_NOT_CONFIGURED',
    );
  }
});

test('redraw validates model capabilities and caches the model list', async () => {
  const input = { imageBuffer: Buffer.from('hello'), mime: 'image/png' };
  const imagePayload = { data: [{ b64_json: Buffer.from('generated').toString('base64') }] };

  {
    const { fetchImpl, calls } = makeFakeApi({ imagePayload, modelEntry: null });
    const client = makeClient(fetchImpl);
    await assert.rejects(() => client.redraw(input), (error) => error.code === 'MODEL_NOT_AVAILABLE');
    assert.equal(calls.filter((call) => call.url.endsWith('/images')).length, 0);
  }
  {
    const { fetchImpl } = makeFakeApi({
      imagePayload,
      modelEntry: { id: MODEL, architecture: { output_modalities: ['text'], input_modalities: ['image'] } },
    });
    await assert.rejects(() => makeClient(fetchImpl).redraw(input), (error) => error.code === 'MODEL_NOT_IMAGE');
  }
  {
    const { fetchImpl } = makeFakeApi({
      imagePayload,
      modelEntry: { id: MODEL, architecture: { output_modalities: ['image'], input_modalities: ['text'] } },
    });
    await assert.rejects(() => makeClient(fetchImpl).redraw(input), (error) => error.code === 'MODEL_NO_REFERENCE_INPUT');
  }

  // Valid model: the capability list is fetched once and reused for the second redraw.
  const { fetchImpl, calls } = makeFakeApi({ imagePayload });
  const client = makeClient(fetchImpl);
  await client.redraw(input);
  await client.redraw(input);
  assert.equal(calls.filter((call) => call.url.endsWith('/images/models')).length, 1);
  assert.equal(calls.filter((call) => call.url.endsWith('/images')).length, 2);
});

test('redraw sends the reference image and returns b64_json bytes', async () => {
  const imageBytes = Buffer.from('fake-generated-png-bytes');
  const { fetchImpl, calls } = makeFakeApi({ imagePayload: { data: [{ b64_json: imageBytes.toString('base64') }] } });
  const client = makeClient(fetchImpl);
  const input = { imageBuffer: Buffer.from('drawing-bytes'), mime: 'image/jpeg' };

  const result = await client.redraw(input);
  assert.deepEqual(result.imageBuffer, imageBytes);

  const post = calls.find((call) => call.url.endsWith('/images'));
  assert.equal(post.options.method, 'POST');
  assert.equal(post.options.headers.Authorization, `Bearer ${API_KEY}`);
  assert.equal(post.options.headers['Content-Type'], 'application/json');
  const body = JSON.parse(post.options.body);
  assert.equal(body.model, MODEL);
  assert.equal(body.prompt, REDRAW_PROMPT);
  assert.equal(body.aspect_ratio, '1:1');
  assert.equal(body.response_format, 'b64_json');
  assert.deepEqual(body.input_references, [
    { image_url: `data:image/jpeg;base64,${Buffer.from('drawing-bytes').toString('base64')}` },
  ]);
  // Never leak the server-side API key into the prompt or reference payload.
  assert.equal(post.options.body.includes(API_KEY), false);
});

test('redraw downloads url responses and rejects oversized downloads', async () => {
  const input = { imageBuffer: Buffer.from('x'), mime: 'image/png' };
  const { fetchImpl } = makeFakeApi({ imagePayload: { data: [{ url: 'https://cdn.test/out.png' }] } });
  const result = await makeClient(fetchImpl).redraw(input);
  assert.deepEqual(result.imageBuffer, Buffer.from([9, 8, 7]));

  const oversized = makeFakeApi({ imagePayload: { data: [{ url: 'https://cdn.test/big.png' }] } });
  const bigFetch = async (url, options) => {
    if (String(url) === 'https://cdn.test/big.png') {
      return new Response(Buffer.from([1, 2, 3]), { status: 200, headers: { 'content-length': String(25 * 1024 * 1024 + 1) } });
    }
    return oversized.fetchImpl(url, options);
  };
  await assert.rejects(() => makeClient(bigFetch).redraw(input), (error) => error.code === 'REDRAW_DOWNLOAD_FAILED');
});

test('redraw retries with response_format=url when b64_json is rejected', async () => {
  const { fetchImpl, calls } = makeFakeApi({
    firstImageError: { status: 400, body: JSON.stringify({ error: { message: 'response_format b64_json is not supported' } }) },
    imagePayload: { data: [{ url: 'https://cdn.test/fallback.png' }] },
  });
  const result = await makeClient(fetchImpl).redraw({ imageBuffer: Buffer.from('x'), mime: 'image/png' });
  assert.deepEqual(result.imageBuffer, Buffer.from([9, 8, 7]));
  const posts = calls.filter((call) => call.url.endsWith('/images'));
  assert.equal(posts.length, 2);
  assert.equal(JSON.parse(posts[0].options.body).response_format, 'b64_json');
  assert.equal(JSON.parse(posts[1].options.body).response_format, 'url');
});

test('redraw surfaces provider errors, invalid JSON and empty responses', async () => {
  const input = { imageBuffer: Buffer.from('x'), mime: 'image/png' };

  {
    const { fetchImpl, calls } = makeFakeApi({
      firstImageError: { status: 400, body: JSON.stringify({ error: { message: 'bad aspect ratio' } }) },
    });
    await assert.rejects(
      () => makeClient(fetchImpl).redraw(input),
      (error) => error.code === 'REDRAW_FAILED' && /OpenRouter request failed \(400\): bad aspect ratio/.test(error.message),
    );
    assert.equal(calls.filter((call) => call.url.endsWith('/images')).length, 1, 'no retry for unrelated 400s');
  }
  {
    const { fetchImpl } = makeFakeApi({ imagePayload: { data: [] } });
    await assert.rejects(() => makeClient(fetchImpl).redraw(input), (error) => error.code === 'REDRAW_EMPTY_RESPONSE');
  }
  {
    const { fetchImpl } = makeFakeApi({ imagePayload: { data: [{ b64_json: '' }] } });
    await assert.rejects(() => makeClient(fetchImpl).redraw(input), (error) => error.code === 'REDRAW_EMPTY_RESPONSE');
  }
  {
    const fetchImpl = async (url) => {
      if (String(url).endsWith('/images/models')) return jsonResponse({ data: [MODEL_ENTRY] });
      return new Response('not-json', { status: 200 });
    };
    await assert.rejects(() => makeClient(fetchImpl).redraw(input), (error) => error.code === 'REDRAW_FAILED' && /invalid JSON/.test(error.message));
  }
  {
    const fetchImpl = async (url) => {
      if (String(url).endsWith('/images/models')) return new Response('nope', { status: 502 });
      return jsonResponse({});
    };
    await assert.rejects(() => makeClient(fetchImpl).redraw(input), (error) => error.code === 'REDRAW_UNAVAILABLE');
  }
  {
    const fetchImpl = async (url) => {
      if (String(url).endsWith('/images/models')) return jsonResponse({ data: [MODEL_ENTRY] });
      throw Object.assign(new Error('network down'), { name: 'TypeError' });
    };
    await assert.rejects(
      () => makeClient(fetchImpl).redraw(input),
      (error) => error.code === 'REDRAW_FAILED' && /network down/.test(error.message),
    );
  }
});
