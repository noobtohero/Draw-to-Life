import { fetchImageObjectUrl, getJson, ownerHeaders, setText } from './shared/api.js';
import { readOwnerToken } from './shared/owner-token.js';

const statusElement = document.querySelector('#status');
const cardImage = document.querySelector('#card-image');
const downloadLink = document.querySelector('#download');
const playLink = document.querySelector('#play');
const publishButton = document.querySelector('#publish');
const publishStatus = document.querySelector('#publish-status');

function currentCardId() {
  const match = window.location.pathname.match(/^\/cards\/([a-f0-9]+)/);
  return match ? match[1] : null;
}

async function publishCharacter(characterId, token) {
  setText(publishStatus, 'กำลังเผยแพร่…');
  try {
    await getJson(`/api/characters/${characterId}/publish`, {
      method: 'POST',
      headers: ownerHeaders(token),
    });
    setText(publishStatus, 'เผยแพร่แล้ว — ตัวละครจะปรากฏบนหน้าแรก');
    publishButton.disabled = true;
  } catch (error) {
    setText(publishStatus, `เผยแพร่ไม่สำเร็จ: ${error.message}`);
  }
}

async function loadCard() {
  const cardId = currentCardId();
  if (!cardId) {
    setText(statusElement, 'ไม่พบรหัสการ์ดในลิงก์');
    return;
  }

  const token = readOwnerToken(cardId);
  try {
    const card = await getJson(`/api/cards/${cardId}`, {
      headers: token ? { 'x-owner-token': token } : {},
    });
    setText(
      statusElement,
      `มาร์กเกอร์หมายเลข ${card.markerId} (${card.markerDictionary}) · ขนาด ${card.markerSizeMm} มม.`,
    );

    // The print image is behind the owner token, so it is loaded as a blob
    // instead of a plain link.
    const imageUrl = await fetchImageObjectUrl(card.printUrl, token);
    cardImage.src = imageUrl;
    downloadLink.href = imageUrl;
    playLink.href = '/play';

    if (token && card.characterId) {
      publishButton.disabled = false;
      publishButton.addEventListener('click', () => {
        void publishCharacter(card.characterId, token);
      });
    } else {
      setText(publishStatus, 'เผยแพร่ได้จากเครื่องที่สร้างการ์ด');
    }
  } catch (error) {
    setText(statusElement, `เปิดการ์ดไม่ได้: ${error.message}`);
  }
}

loadCard();
