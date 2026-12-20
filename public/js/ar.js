import * as THREE from 'three';
import { MindARThree } from 'mindar-image-three';
import { createCharacterAnimator } from './animation.js';
import {
  computeStandingBasis,
  computeStandingPlacement,
  worldUpFromDeviceOrientation,
} from './ar-placement.js';

// --- Placement constants (anchor space: marker width = 1 unit) ---------------
const CHARACTER_WIDTH_FRACTION = 0.72; // character width relative to marker width
const CHARACTER_MAX_HEIGHT_FRACTION = 0.88; // never taller than this share of marker height
const FEET_MARGIN_FRACTION = 0.03; // gap between marker bottom and character feet
// Marker-space +Z points out of the printed card toward the camera, so this
// lifts the standing base slightly off the card surface.
const CHARACTER_Z_OFFSET = 0.001;
// Smoothing speed for the world-up/facing orientation of the character rig.
const ORIENTATION_RESPONSE_RATE = 12;
// Camera-local up used when device orientation is unavailable or denied.
const SCREEN_UP = Object.freeze({ x: 0, y: 1, z: 0 });

// --- Tap gesture constants ----------------------------------------------------
const TAP_MAX_MOVE_PX = 12;
const TAP_MAX_DURATION_MS = 400;
const DEFAULT_ANIMATION_FRAME_DURATION_MS = 180;
const DEFAULT_ANIMATION_FPS = 8;

const isCatalogMode = document.body.dataset.mode === 'catalog';
const SCANNING_TEXT = isCatalogMode
  ? 'Point your camera at a Draw to Life card'
  : 'Point your camera at the marker card';
const LOST_TEXT = isCatalogMode
  ? 'Card lost — point the camera back at the card'
  : 'Card lost — point the camera back at the marker';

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
let preloadedAssets = null;
let texture = null;
let animationFrames = null;
let animationFrameDurationMs = DEFAULT_ANIMATION_FRAME_DURATION_MS;
let animationSize = null;
let lastAnimationFrameIndex = -1;
let mindarThree = null;
let character = null;
let characterPivot = null;
let characterRig = null;
let activeAnchor = null;
let currentAnchor = null;
let activeAssetToken = 0;
let placement = null;
let characterHeight = 0;
let animator = null;
let state = 'loading';
let tapStart = null;
let gravityTracker = null;
let hasRigOrientation = false;
const lastFront = new THREE.Vector3(0, 1, 0);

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

// window.orientation reports the viewport rotation with positive angles
// counter-clockwise (matching the DeviceOrientation gravity transform), while
// screen.orientation.angle has had browser inconsistencies in landscape.
function getScreenOrientationAngle() {
  const legacyAngle = window.orientation;
  if (typeof legacyAngle === 'number' && Number.isFinite(legacyAngle)) return legacyAngle;
  const angle = window.screen?.orientation?.angle;
  if (typeof angle === 'number' && Number.isFinite(angle)) {
    return angle > 180 ? angle - 360 : angle;
  }
  return 0;
}

// Must be called synchronously from the click gesture on iOS 13+.
function requestOrientationPermission() {
  const OrientationEvent = window.DeviceOrientationEvent;
  if (!OrientationEvent) return Promise.resolve('unsupported');
  if (typeof OrientationEvent.requestPermission !== 'function') return Promise.resolve('granted');
  try {
    return OrientationEvent.requestPermission()
      .then((result) => (result === 'granted' ? 'granted' : 'denied'))
      .catch(() => 'denied');
  } catch {
    return Promise.resolve('denied');
  }
}

function createGravityTracker() {
  let up = null;
  const onDeviceOrientation = (event) => {
    const next = worldUpFromDeviceOrientation({
      beta: event.beta,
      gamma: event.gamma,
      screenAngle: getScreenOrientationAngle(),
    });
    if (next) up = next;
  };
  window.addEventListener('deviceorientation', onDeviceOrientation);
  return {
    getUp: () => up,
    dispose: () => window.removeEventListener('deviceorientation', onDeviceOrientation),
  };
}

function disposeGravityTracker() {
  gravityTracker?.dispose();
  gravityTracker = null;
}

async function loadAssetBundle(descriptor) {
  const loadedTexture = await new THREE.TextureLoader().loadAsync(descriptor.characterSrc);
  loadedTexture.colorSpace = THREE.SRGBColorSpace;
  loadedTexture.minFilter = THREE.LinearFilter;

  let frames = null;
  let size = null;
  let duration = DEFAULT_ANIMATION_FRAME_DURATION_MS;
  if (Array.isArray(descriptor.animation?.frames) && descriptor.animation.frames.length > 1) {
    try {
      const loader = new THREE.TextureLoader();
      const loadedFrames = await Promise.all(
        descriptor.animation.frames.map((url) => loader.loadAsync(url)),
      );
      for (const frame of loadedFrames) {
        frame.colorSpace = THREE.SRGBColorSpace;
        frame.minFilter = THREE.LinearFilter;
      }
      frames = loadedFrames;
      duration = descriptor.animation.frameDurationMs
        ?? Math.round(1000 / (descriptor.animation.fps || DEFAULT_ANIMATION_FPS));
      size = {
        width: descriptor.animation.width,
        height: descriptor.animation.height,
      };
    } catch (error) {
      console.warn('AI animation frames could not be loaded; using the static character.', error);
    }
  }
  return {
    texture: loadedTexture,
    animationFrames: frames,
    animationFrameDurationMs: duration,
    animationSize: size,
  };
}

function disposeAssetBundle(assets) {
  assets?.texture?.dispose();
  for (const frame of assets?.animationFrames ?? []) frame.dispose();
}

function unmountCharacter() {
  if (characterPivot?.parent) characterPivot.parent.remove(characterPivot);
  character?.geometry?.dispose();
  character?.material?.dispose();
  if (isCatalogMode) {
    disposeAssetBundle({ texture, animationFrames });
  }
  character = null;
  characterPivot = null;
  characterRig = null;
  activeAnchor = null;
  placement = null;
  characterHeight = 0;
  animator = null;
  texture = null;
  animationFrames = null;
  animationSize = null;
  hasRigOrientation = false;
  lastFront.set(0, 1, 0);
  lastAnimationFrameIndex = -1;
}

function mountCharacter(anchor, descriptor, assets, { visible }) {
  const markerHeight = 1 / descriptor.targetAspect;
  const sourceWidth = assets.animationSize?.width ?? assets.texture.image.width;
  const sourceHeight = assets.animationSize?.height ?? assets.texture.image.height;
  placement = computeStandingPlacement({
    markerHeight,
    textureWidth: sourceWidth,
    textureHeight: sourceHeight,
    widthFraction: CHARACTER_WIDTH_FRACTION,
    maxHeightFraction: CHARACTER_MAX_HEIGHT_FRACTION,
    feetMarginFraction: FEET_MARGIN_FRACTION,
    zOffset: CHARACTER_Z_OFFSET,
  });

  texture = assets.texture;
  animationFrames = assets.animationFrames;
  animationFrameDurationMs = assets.animationFrameDurationMs;
  animationSize = assets.animationSize;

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
  character.visible = visible;

  // Pivot at the feet on the card surface. The character rig's local +Y is
  // world up and its +Z front faces the camera; ar-placement computes that
  // basis each frame so flat, propped and upright cards all stand correctly.
  characterPivot = new THREE.Group();
  characterPivot.position.set(placement.pivot.x, placement.pivot.y, placement.pivot.z);
  characterRig = new THREE.Group();
  characterRig.add(character);
  characterPivot.add(characterRig);
  anchor.group.add(characterPivot);

  activeAnchor = anchor;
  animator = createCharacterAnimator();
  hasRigOrientation = false;
  lastFront.set(0, 1, 0);
  lastAnimationFrameIndex = -1;
}

function handleCatalogTargetFound(anchor, entry) {
  const token = ++activeAssetToken;
  if (currentAnchor && currentAnchor !== anchor) {
    unmountCharacter();
  }
  currentAnchor = anchor;
  loadAssetBundle(entry)
    .then((assets) => {
      if (token !== activeAssetToken || currentAnchor !== anchor) {
        disposeAssetBundle(assets);
        return;
      }
      mountCharacter(anchor, entry, assets, { visible: true });
      setState('tracking');
    })
    .catch((error) => {
      if (token !== activeAssetToken || currentAnchor !== anchor) return;
      console.error('Failed to load card experience', error);
      teardownExperience();
      setState('error', {
        title: "Couldn't load this card",
        message: 'Could not load the character for this card. Please try again.',
      });
    });
}

function handleCatalogTargetLost(anchor) {
  if (currentAnchor !== anchor) return;
  activeAssetToken += 1;
  currentAnchor = null;
  unmountCharacter();
  setState('lost');
}

function teardownExperience() {
  disposeGravityTracker();
  activeAssetToken += 1;
  currentAnchor = null;
  unmountCharacter();
  if (mindarThree) {
    try {
      mindarThree.renderer.setAnimationLoop(null);
      mindarThree.stop();
    } catch {
      // Stopping a partially started controller can throw; clearing the container below is enough.
    }
    elements.container.replaceChildren();
  }
  mindarThree = null;
  tapStart = null;
}

async function startCamera() {
  // Ask for orientation access while the click gesture is still active; this
  // resolves immediately on platforms without an explicit permission prompt.
  const orientationAccess = requestOrientationPermission();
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

    if (isCatalogMode) {
      for (const entry of config.entries) {
        const anchor = mindarThree.addAnchor(entry.targetIndex);
        anchor.onTargetFound = () => handleCatalogTargetFound(anchor, entry);
        anchor.onTargetLost = () => handleCatalogTargetLost(anchor);
      }
    } else {
      const anchor = mindarThree.addAnchor(0);
      mountCharacter(anchor, config, preloadedAssets, { visible: false });
      anchor.onTargetFound = () => {
        if (!character) return;
        character.visible = true;
        hasRigOrientation = false;
        lastFront.set(0, 1, 0);
        lastAnimationFrameIndex = -1;
        animator?.reset();
        setState('tracking');
      };
      anchor.onTargetLost = () => {
        if (character) character.visible = false;
        setState('lost');
      };
    }

    const orientationPermission = await orientationAccess;
    if (orientationPermission === 'granted') {
      gravityTracker = createGravityTracker();
    }
    await startWithCameraErrorPassthrough(mindarThree);
    setState('scanning');

    const cameraWorld = new THREE.Vector3();
    const cameraLocal = new THREE.Vector3();
    const cameraWorldQuaternion = new THREE.Quaternion();
    const anchorWorldInverse = new THREE.Matrix4();
    const upCamera = new THREE.Vector3();
    const upMarker = new THREE.Vector3();
    const toCamera = new THREE.Vector3();
    const pivotVector = new THREE.Vector3();
    const rightVector = new THREE.Vector3();
    const upVector = new THREE.Vector3();
    const frontVector = new THREE.Vector3();
    const targetMatrix = new THREE.Matrix4();
    const targetQuaternion = new THREE.Quaternion();
    let lastFrameTime = null;
    renderer.setAnimationLoop((time) => {
      const dt = lastFrameTime === null ? 0 : Math.max(0, (time - lastFrameTime) / 1000);
      lastFrameTime = time;
      if (character && character.visible && activeAnchor && placement && animator && characterRig) {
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
        // Jump/bob move along the rig's local Y (world up); squash/stretch
        // scale within the character plane.
        character.position.y = placement.meshLocalY + pose.offsetY * characterHeight;
        character.scale.set(pose.scaleX, pose.scaleY, 1);

        const anchorGroup = activeAnchor.group;
        anchorGroup.updateWorldMatrix(true, false);
        camera.updateWorldMatrix(true, false);
        camera.getWorldPosition(cameraWorld);
        camera.getWorldQuaternion(cameraWorldQuaternion);
        cameraLocal.copy(cameraWorld);
        anchorGroup.worldToLocal(cameraLocal);

        const gravityUp = gravityTracker?.getUp();
        if (gravityUp) {
          upCamera.set(gravityUp.x, gravityUp.y, gravityUp.z);
        } else {
          upCamera.set(SCREEN_UP.x, SCREEN_UP.y, SCREEN_UP.z);
        }
        upMarker
          .copy(upCamera)
          .applyQuaternion(cameraWorldQuaternion)
          .transformDirection(anchorWorldInverse.copy(anchorGroup.matrixWorld).invert());
        pivotVector.set(placement.pivot.x, placement.pivot.y, placement.pivot.z);
        toCamera.copy(cameraLocal).sub(pivotVector);

        const basis = computeStandingBasis({
          up: upMarker,
          toCamera,
          fallbackFront: lastFront,
        });
        if (basis) {
          rightVector.set(basis.right.x, basis.right.y, basis.right.z);
          upVector.set(basis.up.x, basis.up.y, basis.up.z);
          frontVector.set(basis.front.x, basis.front.y, basis.front.z);
          targetMatrix.makeBasis(rightVector, upVector, frontVector);
          targetQuaternion.setFromRotationMatrix(targetMatrix);
          if (!hasRigOrientation) {
            characterRig.quaternion.copy(targetQuaternion);
            hasRigOrientation = true;
          } else {
            const alpha = 1 - Math.exp(-ORIENTATION_RESPONSE_RATE * dt);
            characterRig.quaternion.slerp(targetQuaternion, alpha);
          }
          lastFront.copy(frontVector);
        }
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
    const response = await fetch(isCatalogMode ? '/api/ar/catalog' : `/api/ar/${encodeURIComponent(id)}`);
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error ?? `Experience not available (HTTP ${response.status})`);
    }
    config = await response.json();
    if (isCatalogMode) {
      if (!Array.isArray(config.entries) || config.entries.length === 0) {
        throw new Error('No cards are ready to scan yet.');
      }
      preloadedAssets = null;
      elements.cardLink.hidden = true;
    } else {
      elements.cardLink.href = config.cardUrl;
      elements.cardLink.hidden = false;
      preloadedAssets = await loadAssetBundle(config);
    }
    setState('intro');
  } catch (error) {
    console.error('Failed to load experience', error);
    setState('error', {
      title: isCatalogMode ? "Couldn't open the card scanner" : "Couldn't open the experience",
      message: error?.message ?? 'Could not load the experience.',
    });
  }
}

setupTapDetection();
elements.startButton.addEventListener('click', startCamera);
elements.retryButton.addEventListener('click', () => {
  if (config && (isCatalogMode || preloadedAssets)) {
    startCamera();
  } else {
    init();
  }
});

init();
