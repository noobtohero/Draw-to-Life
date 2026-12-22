import { getJson, setText } from '../shared/api.js';
import { createPlayer } from './player.js';

const SIMULATION_WIDTH = 800;
const SIMULATION_HEIGHT = 600;
const CARD_WIDTH = 300;
const FRAMES_PER_SECOND = 30;

const startButton = document.querySelector('#start');
const resetButton = document.querySelector('#reset');
const sceneCanvas = document.querySelector('#scene');
const overlayCanvas = document.querySelector('#overlay');
const videoElement = document.querySelector('#source');
const statusElement = document.querySelector('#status');
const errorElement = document.querySelector('#error');

let player = null;
let animationFrameId = null;

/** Loads one simulated card image. */
function loadCardImage(slot) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`ไม่พบการ์ดจำลองหมายเลข ${slot}`));
    image.src = `/api/play/simulated-cards/${slot}`;
  });
}

/**
 * Draws the two cards on a table and lets them move slightly.
 *
 * The movement imitates a hand-held camera, so the tracking has to keep up
 * with a moving reference marker.
 */
function drawScene(images, timeSeconds) {
  const context = sceneCanvas.getContext('2d');
  context.fillStyle = '#e7e2d3';
  context.fillRect(0, 0, SIMULATION_WIDTH, SIMULATION_HEIGHT);

  const drift = Math.sin(timeSeconds / 2) * 18;
  const wobble = Math.cos(timeSeconds / 3) * 0.05;

  images.forEach((image, index) => {
    const ratio = image.height / image.width;
    const width = CARD_WIDTH;
    const height = width * ratio;
    const baseX = index === 0 ? 60 : SIMULATION_WIDTH - width - 60;
    const baseY = index === 0 ? 90 + drift : SIMULATION_HEIGHT - height - 60 - drift;
    const angle = index === 0 ? -0.06 + wobble : 0.05 - wobble;

    context.save();
    context.translate(baseX + width / 2, baseY + height / 2);
    context.rotate(angle);
    context.shadowColor = 'rgba(0, 0, 0, 0.25)';
    context.shadowBlur = 18;
    context.shadowOffsetY = 6;
    context.drawImage(image, -width / 2, -height / 2, width, height);
    context.restore();
  });
}

function animate(images, startedAt) {
  const render = (now) => {
    drawScene(images, (now - startedAt) / 1000);
    animationFrameId = requestAnimationFrame(render);
  };
  animationFrameId = requestAnimationFrame(render);
}

async function start() {
  setText(errorElement, '');
  startButton.disabled = true;

  try {
    const config = await getJson('/api/play/config');
    if (!config.simulatedPlayerEnabled) {
      throw new Error('โหมดจำลองถูกปิดใช้งาน (SIMULATED_PLAYER_ENABLED=false)');
    }

    const images = await Promise.all([loadCardImage(0), loadCardImage(1)]);

    drawScene(images, 0);
    const stream = sceneCanvas.captureStream(FRAMES_PER_SECOND);
    videoElement.srcObject = stream;
    await videoElement.play();

    player = createPlayer({
      videoElement,
      canvas: overlayCanvas,
      config,
      onStatus: (message) => setText(statusElement, message),
      onError: (message) => setText(errorElement, message),
    });
    await player.start();

    animate(images, performance.now());
    setText(statusElement, 'กำลังจำลองกล้อง…');
  } catch (error) {
    setText(statusElement, '');
    setText(errorElement, `เริ่มการจำลองไม่สำเร็จ: ${error.message}`);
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
  player?.stop();
  if (animationFrameId) cancelAnimationFrame(animationFrameId);
});
