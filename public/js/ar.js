import * as THREE from 'three';
import { MindARThree } from 'mindar-image-three';
import { createCharacterAnimator } from './animation.js';
import {
  computeBillboardYaw,
  computeStandingPlacement,
  smoothYaw,
} from './ar-placement.js';

// --- Placement constants (anchor space: marker width = 1 unit) ---------------
const CHARACTER_WIDTH_FRACTION = 0.72; // character width relative to marker width
const CHARACTER_MAX_HEIGHT_FRACTION = 0.88; // never taller than this share of marker height
const FEET_MARGIN_FRACTION = 0.03; // gap between marker bottom and character feet
// Marker-space -Z points out of the printed card toward the camera, so this
// lifts the standing base slightly off the card surface.
const CHARACTER_Z_OFFSET = -0.001;
const BILLBOARD_RESPONSE_RATE = 10; // yaw smoothing speed (higher = snappier)

// --- Tap gesture constants ----------------------------------------------------
const TAP_MAX_MOVE_PX = 12;
const TAP_MAX_DURATION_MS = 400;

const SCANNING_TEXT = 'Point your camera at the marker card';
const LOST_TEXT = 'Card lost — point the camera back at the marker';

const elements = {
  container: document.getElementById('ar-container'),
  overlay: document.getElementById('overlay'),
  loading: document.getElementById('panel-loading'),
  intro: document.getElementById('panel-intro'),
  error: document.getElementById('panel-error'),
  errorTitle: document.getElementById('error-title'),
  errorMessage: document.getElementById('error-message'),
  startButton: document.getElementById('start-button'),
  retryButton: document.getElementById('retry-button'),
  cardLink: document.getElementById('card-link'),
  scanningHint: document.getElementById('hint-scanning'),
  scanningText: document.getElementById('hint-scanning-text'),
  trackingHint: document.getElementById('hint-tracking'),
};

let config = null;
let texture = null;
let animationFrames = null;
let animationFrameDurationMs = 180;
let animationSize = null;
let lastAnimationFrameIndex = -1;
let mindarThree = null;
let character = null;
let characterPivot = null;
let placement = null;
let characterHeight = 0;
let animator = null;
let state = 'loading';
let tapStart = null;
let billboardYaw = 0;
let hasBillboardYaw = false;

function setState(nextState, options = {}) {
  state = nextState;
  elements.overlay.dataset.state = nextState;
  elements.loading.hidden = nextState !== 'loading';
  elements.intro.hidden = nextState !== 'intro';
  elements.error.hidden = nextState !== 'error';
  elements.scanningHint.hidden = nextState !== 'scanning' && nextState !== 'lost';
  elements.trackingHint.hidden = nextState !== 'tracking';

  if (nextState === 'scanning' || nextState === 'lost') {
    elements.scanningText.textContent = nextState === 'lost' ? LOST_TEXT : SCANNING_TEXT;
  }
  if (nextState === 'error') {
    elements.errorTitle.textContent = options.title ?? "Couldn't open the experience";
    elements.errorMessage.textContent = options.message ?? 'Something went wrong.';
  }
}

function describeCameraError(error) {
  if (!window.isSecureContext) {
    return 'This page must be opened over HTTPS (or localhost) before the browser allows camera access.';
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    return 'This browser does not support camera access. Try a recent version of Safari or Chrome.';
  }
  switch (error?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera permission was denied. Allow camera access for this site in your browser settings, then tap Try again.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No camera was found on this device.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'The camera is already in use by another app. Close it and tap Try again.';
    case 'OverconstrainedError':
      return 'This device has no camera mode that fits the experience.';
    default:
      return 'The camera could not be started. Check that no other app is using it, then tap Try again.';
  }
}

// MindAR swallows the getUserMedia rejection and rejects with no error, which
// would hide whether permission was denied or no camera exists. Wrap the call
// just for the duration of start() to capture the original error.
async function startWithCameraErrorPassthrough(mindar) {
  const mediaDevices = navigator.mediaDevices;
  const canWrap = Boolean(mediaDevices) && typeof mediaDevices.getUserMedia === 'function';
  let cameraError = null;
  let originalGetUserMedia = null;
  let wrapped = false;
  let hadOwnProperty = false;

  if (canWrap) {
    originalGetUserMedia = mediaDevices.getUserMedia;
    hadOwnProperty = Object.prototype.hasOwnProperty.call(mediaDevices, 'getUserMedia');
    try {
      mediaDevices.getUserMedia = async (...args) => {
        try {
          return await originalGetUserMedia.apply(mediaDevices, args);
        } catch (error) {
          cameraError = error;
          throw error;
        }
      };
      wrapped = true;
    } catch {
      wrapped = false;
    }
  }

  try {
    await mindar.start();
  } catch (error) {
    throw cameraError ?? error;
  } finally {
    if (wrapped) {
      try {
        if (hadOwnProperty) mediaDevices.getUserMedia = originalGetUserMedia;
        else delete mediaDevices.getUserMedia;
      } catch {
        // Restoring the native method failed; the wrapper still delegates correctly.
      }
    }
  }
}

function setupTapDetection() {
  const raycaster = new THREE.Raycaster();

  // MindAR mounts a full-screen CSS3D layer over the WebGL canvas. It is
  // pointer-transparent (see style.css), so taps land on the canvas and bubble
  // to the persistent stage container instead of being swallowed by that layer.
  elements.container.addEventListener('pointerdown', (event) => {
    if (state !== 'tracking' || !mindarThree) return;
    if (!event.isPrimary) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const canvas = mindarThree.renderer.domElement;
    if (event.target !== canvas) return;
    tapStart = { id: event.pointerId, x: event.clientX, y: event.clientY, time: performance.now() };
  });

  const endTap = (event) => {
    if (!tapStart || event.pointerId !== tapStart.id) return;
    const start = tapStart;
    tapStart = null;
    if (state !== 'tracking' || !character || !mindarThree) return;

    const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
    const elapsed = performance.now() - start.time;
    if (event.type !== 'pointerup' || moved > TAP_MAX_MOVE_PX || elapsed > TAP_MAX_DURATION_MS) return;

    const canvas = mindarThree.renderer.domElement;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const pointer = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(pointer, mindarThree.camera);
    if (raycaster.intersectObject(character, false).length > 0) {
      animator?.triggerJump();
    }
  };
  window.addEventListener('pointerup', endTap);
  window.addEventListener('pointercancel', () => { tapStart = null; });
}

function teardownExperience() {
  if (!mindarThree) return;
  try {
    mindarThree.renderer.setAnimationLoop(null);
    mindarThree.stop();
  } catch {
    // Stopping a partially started controller can throw; clearing the container below is enough.
  }
  elements.container.replaceChildren();
  mindarThree = null;
  character = null;
  characterPivot = null;
  placement = null;
  animator = null;
  tapStart = null;
  billboardYaw = 0;
  hasBillboardYaw = false;
  lastAnimationFrameIndex = -1;
}

async function startCamera() {
  setState('loading');
  teardownExperience();

  try {
    mindarThree = new MindARThree({
      container: elements.container,
      imageTargetSrc: config.targetSrc,
      maxTrack: 1,
      // The page provides its own overlays and hints.
      uiLoading: 'no',
      uiScanning: 'no',
      uiError: 'no',
    });

    const { renderer, scene, camera } = mindarThree;
    // We do not use CSS3D anchors; the layered CSS3D root must not intercept taps.
    mindarThree.cssRenderer.domElement.style.pointerEvents = 'none';
    const anchor = mindarThree.addAnchor(0);
    const markerHeight = 1 / config.targetAspect;
    const sourceWidth = animationSize?.width ?? texture.image.width;
    const sourceHeight = animationSize?.height ?? texture.image.height;
    placement = computeStandingPlacement({
      markerHeight,
      textureWidth: sourceWidth,
      textureHeight: sourceHeight,
      widthFraction: CHARACTER_WIDTH_FRACTION,
      maxHeightFraction: CHARACTER_MAX_HEIGHT_FRACTION,
      feetMarginFraction: FEET_MARGIN_FRACTION,
      zOffset: CHARACTER_Z_OFFSET,
    });

    const geometry = new THREE.PlaneGeometry(placement.width, placement.height);
    const material = new THREE.MeshBasicMaterial({
      map: animationFrames?.[0] ?? texture,
      transparent: true,
      alphaTest: 0.02,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    character = new THREE.Mesh(geometry, material);
    characterHeight = placement.height;
    // Local Y is "up" inside the standing rig: feet at local y=0, head at height.
    character.position.set(0, placement.meshLocalY, 0);
    character.visible = false;

    // Card lies flat on a table: marker normal is vertical. In MindAR anchor
    // space -Z points out of the card (up), so tilting the character plane
    // -90deg about X makes its local +Y (head) point up and its front normal
    // face the camera's horizontal side. Yaw around Z keeps it facing camera.
    characterPivot = new THREE.Group();
    characterPivot.position.set(placement.pivot.x, placement.pivot.y, placement.pivot.z);
    const standingRig = new THREE.Group();
    standingRig.rotation.x = -Math.PI / 2;
    standingRig.add(character);
    characterPivot.add(standingRig);
    anchor.group.add(characterPivot);

    animator = createCharacterAnimator();

    anchor.onTargetFound = () => {
      character.visible = true;
      hasBillboardYaw = false;
      lastAnimationFrameIndex = -1;
      animator.reset();
      setState('tracking');
    };
    anchor.onTargetLost = () => {
      character.visible = false;
      setState('lost');
    };

    await startWithCameraErrorPassthrough(mindarThree);
    setState('scanning');

    const cameraWorld = new THREE.Vector3();
    const cameraLocal = new THREE.Vector3();
    let lastFrameTime = null;
    renderer.setAnimationLoop((time) => {
      const dt = lastFrameTime === null ? 0 : Math.max(0, (time - lastFrameTime) / 1000);
      lastFrameTime = time;
      if (character.visible) {
        if (animationFrames && animationFrames.length > 1) {
          const frameDuration = Math.max(1, animationFrameDurationMs);
          const frameIndex = Math.floor(time / frameDuration) % animationFrames.length;
          if (frameIndex !== lastAnimationFrameIndex) {
            character.material.map = animationFrames[frameIndex];
            lastAnimationFrameIndex = frameIndex;
          }
        }
        animator.update(dt);
        const pose = animator.getPose();
        // Jump/bob move along local Y (world up when the card lies flat);
        // squash/stretch scale within the character plane.
        character.position.y = placement.meshLocalY + pose.offsetY * characterHeight;
        character.scale.set(pose.scaleX, pose.scaleY, 1);

        anchor.group.updateWorldMatrix(true, false);
        camera.getWorldPosition(cameraWorld);
        cameraLocal.copy(cameraWorld);
        anchor.group.worldToLocal(cameraLocal);
        const targetYaw = computeBillboardYaw({
          camera: cameraLocal,
          pivot: placement.pivot,
          fallbackYaw: billboardYaw,
        });
        if (!hasBillboardYaw) {
          billboardYaw = targetYaw;
          hasBillboardYaw = true;
        } else {
          billboardYaw = smoothYaw(billboardYaw, targetYaw, dt, BILLBOARD_RESPONSE_RATE);
        }
        characterPivot.rotation.z = billboardYaw;
      }
      renderer.render(scene, camera);
    });
  } catch (error) {
    console.error('Failed to start AR experience', error);
    teardownExperience();
    setState('error', { title: 'Camera unavailable', message: describeCameraError(error) });
  }
}

async function init() {
  setState('loading');
  const id = decodeURIComponent(window.location.pathname.split('/').filter(Boolean).pop() ?? '');

  try {
    const response = await fetch(`/api/ar/${encodeURIComponent(id)}`);
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error ?? `Experience not available (HTTP ${response.status})`);
    }
    config = await response.json();
    elements.cardLink.href = config.cardUrl;
    elements.cardLink.hidden = false;

    const loadedTexture = await new THREE.TextureLoader().loadAsync(config.characterSrc);
    loadedTexture.colorSpace = THREE.SRGBColorSpace;
    loadedTexture.minFilter = THREE.LinearFilter;
    texture = loadedTexture;
    animationFrames = null;
    animationSize = null;
    lastAnimationFrameIndex = -1;
    if (Array.isArray(config.animation?.frames) && config.animation.frames.length > 1) {
      try {
        const loader = new THREE.TextureLoader();
        const frames = await Promise.all(config.animation.frames.map((url) => loader.loadAsync(url)));
        for (const frame of frames) {
          frame.colorSpace = THREE.SRGBColorSpace;
          frame.minFilter = THREE.LinearFilter;
        }
        animationFrames = frames;
        animationFrameDurationMs = config.animation.frameDurationMs
          ?? Math.round(1000 / (config.animation.fps || 8));
        animationSize = {
          width: config.animation.width,
          height: config.animation.height,
        };
      } catch (error) {
        console.warn('AI animation frames could not be loaded; using the static character.', error);
        animationFrames = null;
        animationSize = null;
      }
    }

    setState('intro');
  } catch (error) {
    console.error('Failed to load experience', error);
    setState('error', { title: "Couldn't open the experience", message: error?.message ?? 'Could not load the experience.' });
  }
}

setupTapDetection();
elements.startButton.addEventListener('click', startCamera);
elements.retryButton.addEventListener('click', () => {
  if (config && texture) {
    startCamera();
  } else {
    init();
  }
});

init();
