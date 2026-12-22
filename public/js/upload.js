const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg']);
const POLL_INTERVAL_MS = 1500;
// ~30 minutes at 1.5 s: covers waiting behind the capped build queue as well as
// unusually slow compiles without leaving the user on a spinner forever.
const MAX_POLL_ATTEMPTS = 1200;
// First mobile run downloads the quantized model (~44 MB); later runs use the
// browser Cache API. Fall back to server-side processing after this wait.
const CLIENT_ML_TIMEOUT_MS = 120_000;
const CLIENT_TRANSPARENCY_ALPHA_MAX = 250;
const CLIENT_TRANSPARENCY_MIN_FRACTION = 0.01;
const PROCESSING_DETAIL = 'Removing the background, generating a unique marker, and compiling the AR target. This usually takes 20–60 seconds.';

const elements = {
  form: document.getElementById('upload-form'),
  dropzone: document.getElementById('dropzone'),
  input: document.getElementById('drawing-input'),
  preview: document.getElementById('preview'),
  previewImage: document.getElementById('preview-image'),
  fileMeta: document.getElementById('file-meta'),
  error: document.getElementById('upload-error'),
  submit: document.getElementById('upload-submit'),
  progressPanel: document.getElementById('progress-panel'),
  progressTitle: document.getElementById('progress-title'),
  progressDetail: document.getElementById('progress-detail'),
  resultPanel: document.getElementById('result-panel'),
  cardPreview: document.getElementById('card-preview'),
  cardDownload: document.getElementById('card-download'),
  openAr: document.getElementById('open-ar'),
  animateButton: document.getElementById('animate-button'),
  animationStatus: document.getElementById('animation-status'),
  animationError: document.getElementById('animation-error'),
  animationConsent: document.getElementById('animation-consent'),
  startOver: document.getElementById('start-over'),
};

let selectedFile = null;
let previewUrl = null;
let pollTimer = null;
let pollAttempts = 0;
let currentExperienceId = null;
let animationPollTimer = null;
let runtimeConfig = { aiAnimationEnabled: false };

// --- Client-side background removal (best effort) ----------------------------
// Disabled in the default heuristic-first mode; the server config endpoint
// enables it when BACKGROUND_REMOVAL is auto or ml.
let clientMlEnabled = false;
const clientConfigReady = fetch('/api/config', { cache: 'no-store' })
  .then((response) => (response.ok ? response.json() : null))
  .then((config) => {
    clientMlEnabled = Boolean(config?.clientBackgroundRemoval);
    runtimeConfig = { aiAnimationEnabled: Boolean(config?.aiAnimationEnabled) };
  })
  .catch(() => {});
let bgWorker = null;
let bgRequestId = 1;
const bgPending = new Map();

function failPendingBackgroundRequests(message) {
  for (const pending of bgPending.values()) {
    clearTimeout(pending.timer);
    pending.reject(new Error(message));
  }
  bgPending.clear();
  if (bgWorker) bgWorker.terminate();
  bgWorker = null;
}

function getBackgroundWorker() {
  if (bgWorker) return bgWorker;
  bgWorker = new Worker('/js/bg-worker.js', { type: 'module' });
  bgWorker.addEventListener('message', (event) => {
    const pending = bgPending.get(event.data?.id);
    if (!pending) return;
    bgPending.delete(event.data.id);
    clearTimeout(pending.timer);
    if (event.data.ok) pending.resolve(event.data);
    else pending.reject(new Error(event.data.error || 'Background removal failed.'));
  });
  bgWorker.addEventListener('error', (event) => {
    console.warn('Background worker failed', event.message);
    failPendingBackgroundRequests(event.message || 'Background worker failed.');
  });
  return bgWorker;
}

function removeBackgroundInBrowser(file) {
  return new Promise((resolve, reject) => {
    const id = bgRequestId;
    bgRequestId += 1;
    // Keep the service responsive if the CDN or model download stalls.
    const timer = setTimeout(() => {
      bgPending.delete(id);
      reject(new Error('On-device background removal timed out.'));
    }, CLIENT_ML_TIMEOUT_MS);
    bgPending.set(id, { resolve, reject, timer });
    void file.arrayBuffer().then((buffer) => {
      getBackgroundWorker().postMessage({ id, buffer, mime: file.type }, [buffer]);
    }).catch((error) => {
      const pending = bgPending.get(id);
      if (!pending) return;
      clearTimeout(pending.timer);
      bgPending.delete(id);
      reject(error);
    });
  });
}

async function rgbaToPngBlob(width, height, buffer) {
  const pixels = new Uint8ClampedArray(buffer);
  const imageData = new ImageData(pixels, width, height);
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext('2d').putImageData(imageData, 0, 0);
    return canvas.convertToBlob({ type: 'image/png' });
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').putImageData(imageData, 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Could not encode the transparent PNG.'));
    }, 'image/png');
  });
}

async function fileHasUsefulTransparency(file) {
  if (file.type === 'image/jpeg') return false;
  if (typeof createImageBitmap !== 'function') return false;
  const bitmap = await createImageBitmap(file);
  try {
    const maxSide = 512;
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    let data;
    const canvas = typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(width, height)
      : Object.assign(document.createElement('canvas'), { width, height });
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, width, height);
    data = ctx.getImageData(0, 0, width, height).data;
    let transparent = 0;
    const pixelCount = width * height;
    for (let i = 0; i < pixelCount; i += 1) {
      if (data[i * 4 + 3] < CLIENT_TRANSPARENCY_ALPHA_MAX) transparent += 1;
    }
    return transparent / pixelCount >= CLIENT_TRANSPARENCY_MIN_FRACTION;
  } finally {
    bitmap.close?.();
  }
}

async function removeBackgroundOnClient(file, onStage) {
  await clientConfigReady;
  if (!clientMlEnabled) return file;
  if (typeof Worker === 'undefined' || typeof WebAssembly === 'undefined') return file;
  try {
    if (await fileHasUsefulTransparency(file)) return file;
  } catch (error) {
    console.warn('Could not inspect transparency; trying on-device removal anyway.', error);
  }
  onStage?.();
  try {
    const result = await removeBackgroundInBrowser(file);
    const blob = await rgbaToPngBlob(result.width, result.height, result.data);
    if (blob.size > MAX_UPLOAD_BYTES) return file;
    return new File([blob], 'drawing.png', { type: 'image/png' });
  } catch (error) {
    // Server-side ML + paper heuristic still handle the original upload.
    console.warn('On-device background removal failed; uploading original.', error);
    return file;
  }
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function clearError() {
  elements.error.hidden = true;
  elements.error.textContent = '';
}

function showError(message) {
  elements.error.textContent = message;
  elements.error.hidden = false;
}

function clearPreview() {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  elements.previewImage.removeAttribute('src');
  elements.preview.hidden = true;
  elements.fileMeta.hidden = true;
  elements.fileMeta.textContent = '';
}

function clearAnimationPoll() {
  if (animationPollTimer) clearTimeout(animationPollTimer);
  animationPollTimer = null;
}

function applyAnimationState(animation = {}) {
  elements.animateButton.hidden = true;
  elements.animateButton.disabled = false;
  elements.animateButton.textContent = 'Create AI animation';
  elements.animationStatus.hidden = true;
  elements.animationStatus.textContent = '';
  elements.animationError.hidden = true;
  elements.animationError.textContent = '';
  elements.animationConsent.hidden = true;
  if (!currentExperienceId || !runtimeConfig.aiAnimationEnabled) return;
  elements.animationConsent.hidden = false;
  const status = animation.status ?? 'idle';
  if (status === 'queued' || status === 'generating') {
    elements.animationStatus.hidden = false;
    elements.animationStatus.textContent = 'Creating AI idle animation… This can take up to a minute.';
    elements.animateButton.hidden = false;
    elements.animateButton.disabled = true;
    elements.animateButton.textContent = 'Creating AI animation…';
  } else if (status === 'ready') {
    elements.animationStatus.hidden = false;
    elements.animationStatus.textContent = 'AI idle animation is ready. Open AR on this device to see it.';
  } else if (status === 'failed') {
    elements.animationError.hidden = false;
    elements.animationError.textContent = animation.error || 'Could not create AI animation. Please try again.';
    elements.animateButton.hidden = false;
    elements.animateButton.textContent = 'Try AI animation again';
  } else {
    elements.animateButton.hidden = false;
    elements.animateButton.textContent = 'Create AI animation';
  }
}

function startAnimationPolling(id) {
  clearAnimationPoll();
  void pollAnimation(id);
}

async function pollAnimation(id) {
  try {
    const response = await fetch(`/api/experiences/${encodeURIComponent(id)}/animation`, { cache: 'no-store' });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(body.error ?? `Could not check AI animation (HTTP ${response.status}).`);
    }
    if (currentExperienceId !== id) return;
    applyAnimationState(body);
    if (body.status === 'queued' || body.status === 'generating') {
      animationPollTimer = setTimeout(() => { void pollAnimation(id); }, POLL_INTERVAL_MS);
    }
  } catch (error) {
    if (currentExperienceId !== id) return;
    applyAnimationState({ status: 'failed', error: error?.message ?? 'Could not check AI animation status.' });
  }
}

function resetForm() {
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = null;
  pollAttempts = 0;
  clearAnimationPoll();
  currentExperienceId = null;
  selectedFile = null;
  elements.input.value = '';
  clearPreview();
  clearError();
  elements.submit.disabled = true;
  elements.submit.textContent = 'Prepare my experience';
  elements.form.hidden = false;
  elements.progressPanel.hidden = true;
  elements.resultPanel.hidden = true;
}

function selectFile(file) {
  clearError();
  if (!file) {
    selectedFile = null;
    clearPreview();
    elements.submit.disabled = true;
    return;
  }
  if (!ALLOWED_TYPES.has(file.type)) {
    selectedFile = null;
    clearPreview();
    elements.submit.disabled = true;
    showError('Please choose a PNG or JPEG image.');
    return;
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    selectedFile = null;
    clearPreview();
    elements.submit.disabled = true;
    showError('That file is too large. The maximum upload size is 12 MB.');
    return;
  }

  selectedFile = file;
  clearPreview();
  previewUrl = URL.createObjectURL(file);
  elements.previewImage.src = previewUrl;
  elements.preview.hidden = false;
  elements.fileMeta.textContent = `${file.name} · ${formatBytes(file.size)}`;
  elements.fileMeta.hidden = false;
  elements.submit.disabled = false;
}

function showProgress(title = 'Preparing your experience…', detail = PROCESSING_DETAIL) {
  elements.form.hidden = true;
  elements.resultPanel.hidden = true;
  elements.progressTitle.textContent = title;
  elements.progressDetail.textContent = detail;
  elements.progressPanel.hidden = false;
}

function showPreparationError(message) {
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = null;
  pollAttempts = 0;
  clearAnimationPoll();
  currentExperienceId = null;
  elements.progressPanel.hidden = true;
  elements.resultPanel.hidden = true;
  elements.form.hidden = false;
  elements.submit.disabled = !selectedFile;
  elements.submit.textContent = 'Prepare my experience';
  showError(message || 'We could not prepare this drawing. Please try again.');
}

function showResult(experience) {
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = null;
  clearAnimationPoll();
  currentExperienceId = experience.id;
  elements.progressPanel.hidden = true;
  elements.form.hidden = true;
  const cacheBuster = `t=${Date.now()}`;
  elements.cardPreview.src = `${experience.cardUrl}?${cacheBuster}`;
  elements.cardDownload.href = experience.cardUrl;
  elements.openAr.href = experience.arUrl;
  elements.resultPanel.hidden = false;
  applyAnimationState();
  void clientConfigReady.then(() => {
    if (currentExperienceId !== experience.id) return;
    applyAnimationState({
      status: experience.animationStatus,
      error: experience.animationError,
    });
    if (experience.animationStatus === 'queued' || experience.animationStatus === 'generating') {
      startAnimationPolling(experience.id);
    }
  });
}

async function pollExperience(statusUrl) {
  try {
    const response = await fetch(statusUrl, { cache: 'no-store' });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(body.error ?? `Could not check preparation status (HTTP ${response.status}).`);
    }
    if (body.status === 'ready') {
      showResult(body);
      return;
    }
    if (body.status === 'failed') {
      showPreparationError(body.error ?? 'We could not prepare this drawing. Please try again.');
      return;
    }
    pollAttempts += 1;
    if (pollAttempts > MAX_POLL_ATTEMPTS) {
      throw new Error('Preparation is taking longer than expected. Please try again.');
    }
    elements.progressDetail.textContent = body.status === 'preparing'
      ? 'Building your marker target and character… This usually takes 20–60 seconds.'
      : 'Waiting in the preparation queue…';
    pollTimer = setTimeout(() => { void pollExperience(statusUrl); }, POLL_INTERVAL_MS);
  } catch (error) {
    showPreparationError(error?.message ?? 'Could not check preparation status. Please try again.');
  }
}

elements.input.addEventListener('change', () => {
  selectFile(elements.input.files?.[0] ?? null);
});

for (const eventName of ['dragenter', 'dragover']) {
  elements.dropzone.addEventListener(eventName, (event) => {
    event.preventDefault();
    elements.dropzone.classList.add('is-dragging');
  });
}
for (const eventName of ['dragleave', 'drop']) {
  elements.dropzone.addEventListener(eventName, (event) => {
    event.preventDefault();
    elements.dropzone.classList.remove('is-dragging');
  });
}
elements.dropzone.addEventListener('drop', (event) => {
  const file = event.dataTransfer?.files?.[0] ?? null;
  if (file) selectFile(file);
});

elements.form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!selectedFile) return;
  clearError();
  elements.submit.disabled = true;
  elements.submit.textContent = 'Processing…';

  try {
    const uploadFile = await removeBackgroundOnClient(selectedFile, () => {
      showProgress(
        'Removing the background…',
        'Processing on your device. The first time downloads the AI model (about 44 MB) into your browser cache; later drawings reuse it.',
      );
    });

    showProgress('Preparing your experience…', 'Uploading your drawing and starting preparation…');
    const formData = new FormData();
    formData.append('drawing', uploadFile, uploadFile.name);

    const response = await fetch('/api/experiences', { method: 'POST', body: formData });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(body.error ?? `Upload failed (HTTP ${response.status}).`);
    }
    pollAttempts = 0;
    showProgress();
    const statusUrl = body.statusUrl ?? `/api/experiences/${body.id}`;
    await pollExperience(statusUrl);
  } catch (error) {
    elements.progressPanel.hidden = true;
    elements.form.hidden = false;
    elements.submit.disabled = false;
    elements.submit.textContent = 'Prepare my experience';
    showError(error?.message ?? 'Upload failed. Please try again.');
  }
});

elements.startOver.addEventListener('click', resetForm);

elements.animateButton.addEventListener('click', async () => {
  if (!currentExperienceId) return;
  const id = currentExperienceId;
  clearAnimationPoll();
  elements.animateButton.disabled = true;
  elements.animateButton.textContent = 'Starting…';
  elements.animationError.hidden = true;
  try {
    const response = await fetch(`/api/experiences/${encodeURIComponent(id)}/animate`, { method: 'POST' });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(body.error ?? `Could not start AI animation (HTTP ${response.status}).`);
    }
    if (currentExperienceId !== id) return;
    applyAnimationState(body);
    startAnimationPolling(id);
  } catch (error) {
    if (currentExperienceId !== id) return;
    applyAnimationState({ status: 'failed', error: error?.message ?? 'Could not start AI animation.' });
  }
});
