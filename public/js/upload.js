const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg']);
const POLL_INTERVAL_MS = 1500;
// ~30 minutes at 1.5 s: covers waiting behind the capped build queue as well as
// unusually slow compiles without leaving the user on a spinner forever.
const MAX_POLL_ATTEMPTS = 1200;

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
  startOver: document.getElementById('start-over'),
};

let selectedFile = null;
let previewUrl = null;
let pollTimer = null;
let pollAttempts = 0;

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

function resetForm() {
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = null;
  pollAttempts = 0;
  selectedFile = null;
  elements.input.value = '';
  clearPreview();
  clearError();
  elements.submit.disabled = true;
  elements.submit.textContent = 'Prepare my experience';
  const paperOption = elements.form.querySelector('input[name="sourceKind"][value="paper"]');
  if (paperOption) paperOption.checked = true;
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

function showProgress() {
  elements.form.hidden = true;
  elements.resultPanel.hidden = true;
  elements.progressTitle.textContent = 'Preparing your experience…';
  elements.progressDetail.textContent = 'Removing the paper background, generating a unique marker, and compiling the AR target. This usually takes 20–60 seconds.';
  elements.progressPanel.hidden = false;
}

function showPreparationError(message) {
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = null;
  pollAttempts = 0;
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
  elements.progressPanel.hidden = true;
  elements.form.hidden = true;
  const cacheBuster = `t=${Date.now()}`;
  elements.cardPreview.src = `${experience.cardUrl}?${cacheBuster}`;
  elements.cardDownload.href = experience.cardUrl;
  elements.openAr.href = experience.arUrl;
  elements.resultPanel.hidden = false;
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
  elements.submit.textContent = 'Uploading…';

  const formData = new FormData();
  formData.append('drawing', selectedFile, selectedFile.name);
  const sourceKind = elements.form.querySelector('input[name="sourceKind"]:checked')?.value ?? 'paper';
  formData.append('sourceKind', sourceKind);

  try {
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
    elements.form.hidden = false;
    elements.submit.disabled = false;
    elements.submit.textContent = 'Prepare my experience';
    showError(error?.message ?? 'Upload failed. Please try again.');
  }
});

elements.startOver.addEventListener('click', resetForm);
