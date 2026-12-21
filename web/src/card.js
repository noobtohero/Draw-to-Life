import { fetchImageObjectUrl, getJson, setText } from './shared/api.js';
import { readOwnerToken } from './shared/owner-token.js';

const statusElement = document.querySelector('#status');
const cardImage = document.querySelector('#card-image');
const downloadLink = document.querySelector('#download');
const playLink = document.querySelector('#play');

function currentCardId() {
  const match = window.location.pathname.match(/^\/cards\/([a-f0-9]+)/);
  return match ? match[1] : null;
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
  } catch (error) {
    setText(statusElement, `เปิดการ์ดไม่ได้: ${error.message}`);
  }
}

loadCard();
