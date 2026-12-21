import { getJson, setText } from './shared/api.js';

const nameElement = document.querySelector('#character-name');
const statusElement = document.querySelector('#status');
const imageElement = document.querySelector('#character-image');
const reportButton = document.querySelector('#report-button');
const reportReason = document.querySelector('#report-reason');
const reportStatus = document.querySelector('#report-status');

function currentCharacterId() {
  const match = window.location.pathname.match(/^\/characters\/([a-f0-9]+)/);
  return match ? match[1] : null;
}

async function reportCharacter() {
  const characterId = currentCharacterId();
  if (!characterId) return;

  setText(reportStatus, 'กำลังส่งรายงาน…');
  try {
    await getJson(`/api/characters/${characterId}/report`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reason: reportReason?.value ?? 'other' }),
    });
    setText(reportStatus, 'ส่งรายงานแล้ว เราจะตรวจสอบในไม่ช้า');
  } catch (error) {
    setText(reportStatus, `ส่งรายงานไม่สำเร็จ: ${error.message}`);
  }
}

async function loadCharacter() {
  const characterId = currentCharacterId();
  if (!characterId) {
    setText(statusElement, 'ไม่พบรหัสตัวละครในลิงก์');
    return;
  }

  try {
    const character = await getJson(`/api/characters/${characterId}`);
    setText(nameElement, character.displayName ?? 'ไม่ระบุชื่อ');
    setText(
      statusElement,
      character.publishedAt
        ? `เผยแพร่เมื่อ ${new Date(character.publishedAt).toLocaleDateString('th-TH')}`
        : 'ตัวละครนี้ยังไม่ได้เผยแพร่',
    );
    if (character.images?.cutout) {
      imageElement.src = character.images.cutout;
    }
  } catch (error) {
    setText(statusElement, `เปิดตัวละครไม่ได้: ${error.message}`);
  }
}

reportButton?.addEventListener('click', () => {
  void reportCharacter();
});

loadCharacter();
