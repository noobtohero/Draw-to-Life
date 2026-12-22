import { getJson, setText } from '../shared/api.js';
import { createPlayer } from './player.js';

const startButton = document.querySelector('#start-camera');
const videoElement = document.querySelector('#camera');
const overlayCanvas = document.querySelector('#overlay');
const statusElement = document.querySelector('#status');
const errorElement = document.querySelector('#error');
const resetButton = document.querySelector('#reset');

let player = null;

function showError(message) {
  setText(errorElement, message ?? '');
}

function showStatus(message) {
  setText(statusElement, message ?? '');
}

function stopCamera() {
  player?.stop();
  player = null;
  for (const track of videoElement.srcObject?.getTracks?.() ?? []) track.stop();
  videoElement.srcObject = null;
}

async function start() {
  showError('');
  startButton.disabled = true;

  try {
    const config = await getJson('/api/play/config');

    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    videoElement.srcObject = stream;
    await videoElement.play();

    player = createPlayer({
      videoElement,
      canvas: overlayCanvas,
      config,
      onStatus: showStatus,
      onError: showError,
    });
    await player.start();
  } catch (error) {
    showStatus('');
    showError(
      error.name === 'NotAllowedError'
        ? 'ไม่ได้รับสิทธิ์ใช้กล้อง — กรุณาอนุญาตกล้องแล้วลองใหม่'
        : `เปิดกล้องไม่สำเร็จ: ${error.message}`,
    );
    startButton.disabled = false;
  }
}

startButton?.addEventListener('click', () => {
  void start();
});

resetButton?.addEventListener('click', () => {
  player?.reset();
});

window.addEventListener('pagehide', () => {
  stopCamera();
});

// A hidden tab does not need the camera frames; the loop is paused so the
// phone can save battery, and it continues as soon as the page is visible.
document.addEventListener('visibilitychange', () => {
  player?.setPaused(document.visibilityState !== 'visible');
});
