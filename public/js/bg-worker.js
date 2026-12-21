// Client-side background removal worker. Loads transformers.js from a pinned
// CDN inside a module worker, downloads/caches the ISNet ONNX model in the
// browser Cache API, and returns raw RGBA pixels to the upload page. The page
// falls back to uploading the original image (server-side ML/heuristic) if
// anything here fails.
const TRANSFORMERS_ESM = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/+esm';
const MODEL_ID = 'xrds/isnet-general-onnx-int8';
const MODEL_DTYPE = 'q8';
const MODEL_CACHE_DIR = 'transformers-cache';

let segmenterPromise = null;

async function getSegmenter() {
  if (!segmenterPromise) {
    segmenterPromise = (async () => {
      const { pipeline, env } = await import(TRANSFORMERS_ESM);
      env.allowLocalModels = false;
      env.allowRemoteModels = true;
      env.useBrowserCache = true;
      env.cacheDir = MODEL_CACHE_DIR;
      return pipeline('background-removal', MODEL_ID, {
        dtype: MODEL_DTYPE,
        device: 'wasm',
      });
    })().catch((error) => {
      segmenterPromise = null;
      throw error;
    });
  }
  return segmenterPromise;
}

self.addEventListener('message', async (event) => {
  const { id, buffer, mime } = event.data ?? {};
  if (id === undefined || !buffer) return;
  try {
    const imageBlob = new Blob([buffer], { type: mime || 'image/png' });
    const segmenter = await getSegmenter();
    const output = await segmenter(imageBlob);
    if (!output?.data || output.channels !== 4) {
      throw new Error('Background removal returned an unexpected image.');
    }
    const pixels = new Uint8ClampedArray(output.data);
    self.postMessage(
      { id, ok: true, width: output.width, height: output.height, data: pixels.buffer },
      [pixels.buffer],
    );
  } catch (error) {
    self.postMessage({ id, ok: false, error: error?.message ?? String(error) });
  }
});
