import * as THREE from 'three';
import { MindARThree } from 'mindar-image-three';
import { createCharacterAnimator } from './animation.js';

// --- Placement constants (anchor space: marker width = 1 unit) ---------------
const CHARACTER_WIDTH_FRACTION = 0.72; // character width relative to marker width
const CHARACTER_MAX_HEIGHT_FRACTION = 0.88; // never taller than this share of marker height
const FEET_MARGIN_FRACTION = 0.03; // gap between marker bottom and character feet
const CHARACTER_Z_OFFSET = 0.001; // lift the plane off the marker plane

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
let mindarThree = null;
let character = null;
let baseY = 0;
let characterHeight = 0;
let animator = null;
let state = 'loading';
let tapStart = null;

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
  animator = null;
  tapStart = null;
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

    let width = CHARACTER_WIDTH_FRACTION;
    let height = width / texture.image.width * texture.image.height;
    const maxHeight = CHARACTER_MAX_HEIGHT_FRACTION * markerHeight;
    if (height > maxHeight) {
      height = maxHeight;
      width = height * (texture.image.width / texture.image.height);
    }

    const geometry = new THREE.PlaneGeometry(width, height);
    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      alphaTest: 0.02,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    character = new THREE.Mesh(geometry, material);
    characterHeight = height;
    baseY = -markerHeight / 2 + height / 2 + FEET_MARGIN_FRACTION * markerHeight;
    character.position.set(0, baseY, CHARACTER_Z_OFFSET);
    character.visible = false;
    anchor.group.add(character);

    animator = createCharacterAnimator();

    anchor.onTargetFound = () => {
      character.visible = true;
      animator.reset();
      setState('tracking');
    };
    anchor.onTargetLost = () => {
      character.visible = false;
      setState('lost');
    };

    await startWithCameraErrorPassthrough(mindarThree);
    setState('scanning');

    let lastFrameTime = null;
    renderer.setAnimationLoop((time) => {
      const dt = lastFrameTime === null ? 0 : (time - lastFrameTime) / 1000;
      lastFrameTime = time;
      if (character.visible) {
        animator.update(dt);
        const pose = animator.getPose();
        character.position.y = baseY + pose.offsetY * characterHeight;
        character.scale.set(pose.scaleX, pose.scaleY, 1);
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
