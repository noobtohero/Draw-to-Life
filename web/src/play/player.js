import { getJson } from '../shared/api.js';
import { CHARACTER_STATE, createActor, updateActors } from './actors.js';
import { createDetector, detectMarkers } from './detector.js';
import { midpoint, toReferenceFrame } from './geometry.js';
import { createPoseEstimator, estimatePose } from './pose.js';

const GREET_DISTANCE_MM = 60;
const REFERENCE_LOSS_GRACE_MS = 1500;
const LOOKUP_DEBOUNCE_MS = 400;
const DETECT_INTERVAL_MS = 100;

/**
 * The AR player.
 *
 * It works on any video source: the camera of the phone as well as the
 * generated stream of the simulated player. The whole detection, tracking and
 * animation pipeline lives here, so both entry points behave identically.
 */
export function createPlayer({ videoElement, canvas, config, onStatus = () => {}, onError = () => {} }) {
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

  /** Picks the marker that defines the tabletop frame. */
  function chooseReference(markers) {
    if (markers.size === 0) return null;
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
      onError(`ค้นหาการ์ดไม่สำเร็จ: ${error.message}`);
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
      onStatus('ยังไม่เห็นมาร์กเกอร์ — วางการ์ดไว้ในกรอบกล้อง');
      for (const actor of actors.values()) scene.setOpacity(actor.markerId, 0);
      return;
    }

    for (const actor of actors.values()) {
      scene.setOpacity(actor.markerId, 1);
    }

    const greeting = [...actors.values()].some(
      (actor) =>
        actor.state === CHARACTER_STATE.greeting || actor.state === CHARACTER_STATE.idleAtMeeting,
    );
    onStatus(
      actors.size >= 2
        ? greeting
          ? 'ตัวละครทักทายกันแล้ว'
          : 'พบตัวละครแล้ว กำลังเดินมาทักทายกัน'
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

    // The stream can change its size (for example when the camera rotates);
    // the detection frame follows the aspect ratio of the video.
    const expectedHeight = Math.round((config.detectFrameWidth * videoHeight) / videoWidth);
    if (expectedHeight !== frameHeight) {
      createDetectionCanvas(config.detectFrameWidth, expectedHeight);
      canvas.width = frameWidth;
      canvas.height = frameHeight;
      scene?.setFrameSize(frameWidth, frameHeight);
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

  /**
   * Waits until the video source reports its size.
   *
   * The size is needed to derive the aspect ratio of the detection frame; a
   * stream that has not reported its size yet would be squashed and the
   * markers would not be found.
   */
  async function waitForVideoSize(timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (videoElement.videoWidth && videoElement.videoHeight) return true;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return false;
  }

  /** Creates the detection canvas for the given frame size. */
  function createDetectionCanvas(width, height) {
    frameWidth = width;
    frameHeight = height;
    detectionCanvas = document.createElement('canvas');
    detectionCanvas.width = frameWidth;
    detectionCanvas.height = frameHeight;
    detectionContext = detectionCanvas.getContext('2d', { willReadFrequently: true });
  }

  async function start() {
    await waitForVideoSize();

    const videoWidth = videoElement.videoWidth || 1280;
    const videoHeight = videoElement.videoHeight || 720;
    createDetectionCanvas(config.detectFrameWidth, Math.round((config.detectFrameWidth * videoHeight) / videoWidth));

    canvas.width = frameWidth;
    canvas.height = frameHeight;

    detector = createDetector(config.markerDictionary);
    estimator = createPoseEstimator({
      modelSizeMm: config.markerSizeMm,
      focalLength: frameWidth,
    });
    // The renderer pulls in the whole 3D library, so it is only downloaded
    // when the player actually starts.
    const { createScene } = await import('./scene.js');
    scene = createScene({
      canvas,
      frameWidth,
      frameHeight,
      focalLength: frameWidth,
    });

    running = true;
    lastFrameTime = 0;
    lastSeenTime = performance.now();
    onStatus('กำลังมองหามาร์กเกอร์…');
    animationFrameId = requestAnimationFrame(processFrame);
  }

  function stop() {
    running = false;
    if (animationFrameId) cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
    scene?.dispose();
    scene = null;
  }

  function reset() {
    actors.clear();
    cardCache.clear();
    trackedMarkers = new Map();
    referenceMarkerId = null;
    referencePose = null;
    onStatus('เริ่มต้นใหม่แล้ว');
  }

  function setPaused(value) {
    paused = value;
    if (!paused) lastFrameTime = 0;
  }

  return {
    start,
    stop,
    reset,
    setPaused,
    get actorCount() {
      return actors.size;
    },
    get referenceMarkerId() {
      return referenceMarkerId;
    },
  };
}
