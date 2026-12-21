import { fetchImageObjectUrl, getJson, ownerHeaders, setText } from './shared/api.js';
import { storeOwnerToken } from './shared/owner-token.js';

const inputElement = document.querySelector('#drawing-input');
const fileNameElement = document.querySelector('#file-name');
const statusElement = document.querySelector('#status');
const errorElement = document.querySelector('#error');
const removeBackgroundButton = document.querySelector('#remove-background');
const createCardButton = document.querySelector('#create-card');
const nameInput = document.querySelector('#character-name');
const cardStatusElement = document.querySelector('#card-status');
const originalImage = document.querySelector('#original-image');
const cutoutImage = document.querySelector('#cutout-image');

const JOB_POLL_INTERVAL_MS = 1000;

let session = null;

function showError(message) {
  setText(errorElement, message ?? '');
}

function showStatus(message) {
  setText(statusElement, message ?? '');
}

async function uploadDrawing(file) {
  showError('');
  showStatus('กำลังอัปโหลด…');
  removeBackgroundButton.disabled = true;
  createCardButton.disabled = true;

  const form = new FormData();
  form.append('drawing', file);

  try {
    const response = await fetch('/api/uploads', { method: 'POST', body: form });
    const body = await response.json();
    if (!response.ok) {
      throw new Error(body?.error?.message ?? 'อัปโหลดไม่สำเร็จ');
    }

    session = { characterId: body.characterId, ownerToken: body.ownerToken };
    showStatus('อัปโหลดสำเร็จ กำลังโหลดภาพตัวอย่าง…');
    originalImage.src = await fetchImageObjectUrl(
      `/api/characters/${session.characterId}/image/original`,
      session.ownerToken,
    );
    showStatus('อัปโหลดสำเร็จ — กด "ตัดพื้นหลัง" เพื่อเตรียมตัวละคร');
    removeBackgroundButton.disabled = false;
  } catch (error) {
    showStatus('');
    showError(error.message);
  }
}

async function waitForJob(jobId) {
  for (;;) {
    const job = await getJson(`/api/jobs/${jobId}`, { headers: ownerHeaders(session.ownerToken) });
    if (job.status === 'done') return job;
    if (job.status === 'failed') {
      throw new Error(job.errorMessage ?? 'การตัดพื้นหลังไม่สำเร็จ');
    }
    await new Promise((resolve) => setTimeout(resolve, JOB_POLL_INTERVAL_MS));
  }
}

async function removeBackground() {
  if (!session) return;
  showError('');
  showStatus('กำลังตัดพื้นหลัง…');
  removeBackgroundButton.disabled = true;

  try {
    const { jobId } = await getJson(`/api/characters/${session.characterId}/background-removal`, {
      method: 'POST',
      headers: ownerHeaders(session.ownerToken),
    });
    await waitForJob(jobId);
    cutoutImage.src = await fetchImageObjectUrl(
      `/api/characters/${session.characterId}/image/cutout`,
      session.ownerToken,
    );
    showStatus('ตัดพื้นหลังเสร็จแล้ว');
    createCardButton.disabled = false;
  } catch (error) {
    showStatus('');
    showError(error.message);
  } finally {
    removeBackgroundButton.disabled = false;
  }
}

async function createCard() {
  if (!session) return;
  showError('');
  setText(cardStatusElement, 'กำลังสร้างการ์ดและมาร์กเกอร์…');
  createCardButton.disabled = true;

  try {
    const card = await getJson(`/api/characters/${session.characterId}/cards`, {
      method: 'POST',
      headers: { ...ownerHeaders(session.ownerToken), 'content-type': 'application/json' },
      body: JSON.stringify({ displayName: nameInput?.value ?? '' }),
    });

    storeOwnerToken(card.cardId, session.ownerToken);
    setText(cardStatusElement, `สร้างการ์ดแล้ว (มาร์กเกอร์หมายเลข ${card.markerId})`);
    window.location.href = `/cards/${card.cardId}`;
  } catch (error) {
    setText(cardStatusElement, '');
    showError(error.message);
    createCardButton.disabled = false;
  }
}

inputElement?.addEventListener('change', () => {
  const file = inputElement.files?.[0];
  if (!file) return;
  fileNameElement.textContent = file.name;
  void uploadDrawing(file);
});

removeBackgroundButton?.addEventListener('click', () => {
  void removeBackground();
});

createCardButton?.addEventListener('click', () => {
  void createCard();
});
