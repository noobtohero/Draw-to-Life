import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OpenRouterError,
  requestAnimationBrief,
  requestAnimationGif,
} from '../src/openrouter-client.js';

function jsonResponse(body, status = 200) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    arrayBuffer: async () => Buffer.from(text, 'utf8'),
  };
}

test('requestAnimationBrief sends the character image to OpenRouter chat completions', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return jsonResponse({
      choices: [{ message: { content: '{"summary":"A dino","imagePrompt":"Gentle idle sway of this green dinosaur."}' } }],
      usage: { total_tokens: 42 },
    });
  };
  const characterPng = Buffer.from('fake-png-bytes');
  const result = await requestAnimationBrief({
    characterPng,
    apiKey: 'test-key',
    model: 'vision/test-model',
    baseUrl: 'https://openrouter.example/api/v1',
    fetchImpl,
  });

  assert.match(result.content, /Gentle idle sway/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://openrouter.example/api/v1/chat/completions');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer test-key');
  const body = JSON.parse(calls[0].options.body);
  assert.equal(body.model, 'vision/test-model');
  const userContent = body.messages[1].content;
  assert.match(userContent[0].text, /in-place idle loop/);
  assert.equal(
    userContent[1].image_url.url,
    `data:image/png;base64,${characterPng.toString('base64')}`,
  );
});

test('requestAnimationGif requests a transparent GIF with input references', async () => {
  const calls = [];
  const gif = Buffer.from('GIF89a-fake-gif');
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return jsonResponse({
      data: [{ b64_json: gif.toString('base64'), media_type: 'image/gif' }],
      usage: { cost: 0.062 },
    });
  };
  const characterPng = Buffer.from('character-bytes');
  const result = await requestAnimationGif({
    characterPng,
    prompt: 'Idle sway animation',
    apiKey: 'test-key',
    model: 'image/test-model',
    frameCount: 8,
    frameDurationMs: 180,
    aspectRatio: '4:3',
    frameSize: '768x576',
    quality: 'low',
    complexity: 'high',
    dataCollection: 'deny',
    zdr: false,
    baseUrl: 'https://openrouter.example/api/v1',
    fetchImpl,
  });

  assert.ok(result.gifBuffer.equals(gif));
  assert.equal(result.usage.cost, 0.062);
  assert.equal(calls[0].url, 'https://openrouter.example/api/v1/images');
  const body = JSON.parse(calls[0].options.body);
  assert.equal(body.model, 'image/test-model');
  assert.equal(body.output_format, 'gif');
  assert.equal(body.frame_count, 8);
  assert.equal(body.frame_duration_ms, 180);
  assert.equal(body.background, 'transparent');
  assert.equal(body.size, '768x576');
  assert.equal(body.aspect_ratio, undefined);
  assert.equal(body.quality, 'low');
  assert.deepEqual(body.provider, {
    data_collection: 'deny',
    options: { openai: { complexity: 'high' } },
  });
  assert.equal(body.input_references[0].type, 'image_url');
  assert.match(body.input_references[0].image_url.url, /^data:image\/png;base64,/);
});

test('OpenRouter errors are normalized without leaking credentials', async () => {
  await assert.rejects(
    requestAnimationBrief({
      characterPng: Buffer.from('x'),
      apiKey: '',
      fetchImpl: async () => jsonResponse({}),
    }),
    (error) => error instanceof OpenRouterError && error.kind === 'config',
  );

  await assert.rejects(
    requestAnimationGif({
      characterPng: Buffer.from('x'),
      prompt: 'Idle sway animation',
      apiKey: 'secret-key',
      frameCount: 4,
      frameDurationMs: 200,
      fetchImpl: async () => jsonResponse({ error: { message: 'Insufficient credits' } }, 402),
    }),
    (error) => error instanceof OpenRouterError
      && error.status === 402
      && error.kind === 'credits'
      && !error.message.includes('secret-key'),
  );
});
