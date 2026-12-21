import { getJson, setText } from '../shared/api.js';
import { createActor, updateActors } from './actors.js';
import { createDetector, detectMarkers } from './detector.js';
import { distanceBetween, midpoint, toReferenceFrame } from './geometry.js';
import { createPoseEstimator, estimatePose } from './pose.js';

const GREET_DISTANCE_MM = 60;
const REFERENCE_LOSS_GRACE_MS = 1500;
const LOOKUP_DEBOUNCE_MS = 400;
const DETECT_INTERVAL_MS = 100;

const startButton = document.querySelector('#start-camera');
const videoElement = document.querySelector('#camera');
const overlayCanvas = document.querySelector('#overlay');
const statusElement = document.querySelector('#status');
const errorElement = document.querySelector('#error');
const resetButton = document.querySelector('#reset');

let config = null;
let detector = null;
let estimator = null;
let scene = null;
let detectionCanvas = null;
let detectionContext = null;
let frameWidth = 0;
let frameHeight = 0;
let running = false;
let paused = false;
let animationFrameId = null;
let lastFrameTime = 0;
let lastDetectTime = 0;
let lastLookupTime = 0;
let lastSeenTime = 0;
let referenceMarkerId = null;
let referencePose = null;
let trackedMarkers = new Map();
const actors = new Map();
const cardCache = new Map();

function showError(message) {
  setText(errorElement, message ?? '');
}

function showStatus(message) {
  setText(statusElement, message ?? '');
}

function stopCamera() {
  running = false;
  if (animationFrameId) cancelAnimationFrame(animationFrameId);
  animationFrameId = null;
  for (const track of videoElement.srcObject?.getTracks?.() ?? []) track.stop();
  videoElement.srcObject = null;
}

/** Picks the marker that defines the tabletop frame. */
function chooseReference(markers) {
  if (markers.length === 0) return null;
  if (referenceMarkerId && markers.has(referenceMarkerId)) return referenceMarkerId;

  let best = null;
  for (const marker of markers.values()) {
    if (!best || marker.pose.error < best.pose.error) best = marker;
  }
  return best?.id ?? null;
}

async function lookupCards(markerIds) {
  if (markerIds.length === 0) return;
  try {
    const { cards } = await getJson('/api/cards/lookup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ markerIds }),
    });
    for (const card of cards) {
      cardCache.set(card.markerId, card);
    }
  } catch (error) {
    showError(`ค้นหาการ์ดไม่สำเร็จ: ${error.message}`);
  }
}

function syncActors() {
  for (const [markerId, actor] of actors) {
    if (!trackedMarkers.has(markerId)) {
      scene.removeActor(markerId);
      actors.delete(markerId);
    }
  }

  // Only the best tracked markers become characters, so a phone with little
  // memory does not have to render more than the configured maximum.
  const allowedMarkers = [...trackedMarkers.values()]
    .sort((first, second) => first.pose.error - second.pose.error)
    .slice(0, config.maxActiveCharacters);

  for (const marker of allowedMarkers) {
    const markerId = marker.id;
    const card = cardCache.get(markerId);
    if (!card) continue;

    let actor = actors.get(markerId);
    if (!actor) {
      actor = createActor({
        markerId,
        characterId: card.characterId,
        displayName: card.displayName,
        trackedPosition: [0, 0, 0],
      });
      actors.set(markerId, actor);
      scene.setActorImage(actor, card.imageUrl);
    }
    actor.trackedPosition = marker.referencePosition;
  }
}

function updateTracking(markers, now) {
  if (markers.size > 0) {
    lastSeenTime = now;
  }

  if (!referencePose && now - lastSeenTime > REFERENCE_LOSS_GRACE_MS) {
    showStatus('ยังไม่เห็นมาร์กเกอร์ — วางการ์ดไว้ในกรอบกล้อง');
    for (const actor of actors.values()) scene.setOpacity(actor.markerId, 0);
    return;
  }

  for (const actor of actors.values()) {
    scene.setOpacity(actor.markerId, 1);
  }

  showStatus(
    actors.size >= 2
      ? 'พบตัวละครแล้ว กำลังเดินมาทักทายกัน'
      : 'พบมาร์กเกอร์แล้ว วางการ์ดใบที่สองเพิ่ม',
  );
}

function processFrame(now) {
  if (!running) return;

  // The browser already stops the animation frames of a hidden tab; the flag
  // makes sure no work happens between the last frame and the pause.
  if (paused) {
    animationFrameId = requestAnimationFrame(processFrame);
    return;
  }

  const deltaSeconds = lastFrameTime ? Math.min((now - lastFrameTime) / 1000, 0.1) : 0;
  lastFrameTime = now;

  const videoWidth = videoElement.videoWidth;
  const videoHeight = videoElement.videoHeight;
  if (!videoWidth || !videoHeight) {
    animationFrameId = requestAnimationFrame(processFrame);
    return;
  }

  detectionContext.drawImage(videoElement, 0, 0, frameWidth, frameHeight);

  if (now - lastDetectTime >= DETECT_INTERVAL_MS) {
    lastDetectTime = now;
    const imageData = detectionContext.getImageData(0, 0, frameWidth, frameHeight);
    const detected = detectMarkers(detector, imageData);

    trackedMarkers = new Map();
    for (const marker of detected) {
      try {
        const pose = estimatePose(estimator, marker.corners, { width: frameWidth, height: frameHeight });
        if (!Number.isFinite(pose.translation[2]) || pose.translation[2] <= 0) continue;
        trackedMarkers.set(marker.id, { id: marker.id, pose, referencePosition: [0, 0, 0] });
      } catch {
        // A marker with unusable corners is simply ignored for this frame.
      }
    }

    referenceMarkerId = chooseReference(trackedMarkers);
    const reference = trackedMarkers.get(referenceMarkerId);
    referencePose = reference?.pose ?? null;

    if (referencePose) {
      for (const marker of trackedMarkers.values()) {
        marker.referencePosition = toReferenceFrame(referencePose, marker.pose.translation);
      }
    }

    const markerIds = [...trackedMarkers.keys()];
    if (markerIds.length > 0 && now - lastLookupTime >= LOOKUP_DEBOUNCE_MS) {
      lastLookupTime = now;
      void lookupCards(markerIds);
    }
  }

  syncActors();

  const positions = [...actors.values()].map((actor) => actor.trackedPosition);
  const meetingPoint = positions.length >= 2 ? midpoint(positions[0], positions[1]) : null;
  updateActors([...actors.values()], {
    meetingPoint,
    greetDistanceMm: GREET_DISTANCE_MM,
    deltaSeconds,
  });

  if (referencePose) {
    scene.updateActors([...actors.values()], { referencePose });
  }
  scene.render();

  updateTracking(trackedMarkers, now);
  animationFrameId = requestAnimationFrame(processFrame);
}

async function start() {
  showError('');
  startButton.disabled = true;

  try {
    config = await getJson('/api/play/config');

    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    videoElement.srcObject = stream;
    await videoElement.play();

    const videoWidth = videoElement.videoWidth || 1280;
    const videoHeight = videoElement.videoHeight || 720;
    frameWidth = config.detectFrameWidth;
    frameHeight = Math.round((frameWidth * videoHeight) / videoWidth);

    detectionCanvas = document.createElement('canvas');
    detectionCanvas.width = frameWidth;
    detectionCanvas.height = frameHeight;
    detectionContext = detectionCanvas.getContext('2d', { willReadFrequently: true });

    overlayCanvas.width = frameWidth;
    overlayCanvas.height = frameHeight;

    detector = createDetector(config.markerDictionary);
    estimator = createPoseEstimator({
      modelSizeMm: config.markerSizeMm,
      focalLength: frameWidth,
    });
    // The renderer pulls in the whole 3D library, so it is only downloaded
    // when the camera actually starts.
    const { createScene } = await import('./scene.js');
    scene = createScene({
      canvas: overlayCanvas,
      frameWidth,
      frameHeight,
      focalLength: frameWidth,
    });

    running = true;
    lastFrameTime = 0;
    lastSeenTime = performance.now();
    showStatus('กำลังมองหามาร์กเกอร์…');
    animationFrameId = requestAnimationFrame(processFrame);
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

function reset() {
  actors.clear();
  cardCache.clear();
  trackedMarkers = new Map();
  referenceMarkerId = null;
  referencePose = null;
  showStatus('เริ่มต้นใหม่แล้ว');
}

startButton?.addEventListener('click', () => {
  void start();
});

resetButton?.addEventListener('click', () => {
  reset();
});

window.addEventListener('pagehide', () => {
  stopCamera();
});

// A hidden tab does not need the camera frames; the loop is paused so the
// phone can save battery, and it continues as soon as the page is visible.
document.addEventListener('visibilitychange', () => {
  paused = document.visibilityState !== 'visible';
  if (!paused) {
    lastFrameTime = 0;
  }
});
