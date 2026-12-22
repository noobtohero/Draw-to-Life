import * as THREE from 'three';
import { cameraToScene, fromReferenceFrame } from './geometry.js';

// The character is a bit taller than the marker, so it reads as a small figure
// standing on the card.
export const CHARACTER_HEIGHT_MM = 70;

export function verticalFovDegrees(frameHeight, focalLength) {
  return (2 * Math.atan(frameHeight / (2 * focalLength)) * 180) / Math.PI;
}

/**
 * Three.js scene that draws the characters on top of the camera image.
 *
 * The scene works in millimetres, which matches the unit the pose solver
 * returns, and the camera matches the approximation the solver assumes.
 */
export function createScene({ canvas, frameWidth, frameHeight, focalLength }) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(frameWidth, frameHeight, false);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    verticalFovDegrees(frameHeight, focalLength),
    frameWidth / frameHeight,
    1,
    100000,
  );

  const textures = new Map();
  const sprites = new Map();

  function getTexture(url) {
    if (!textures.has(url)) {
      const texture = new THREE.TextureLoader().load(url);
      texture.colorSpace = THREE.SRGBColorSpace;
      textures.set(url, texture);
    }
    return textures.get(url);
  }

  function ensureSprite(actor) {
    let sprite = sprites.get(actor.markerId);
    if (!sprite) {
      sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ transparent: true, depthTest: false, opacity: 0 }),
      );
      sprite.renderOrder = 1;
      scene.add(sprite);
      sprites.set(actor.markerId, sprite);
    }
    return sprite;
  }

  function setActorImage(actor, imageUrl) {
    const sprite = ensureSprite(actor);
    if (sprite.material.map?.userData?.url === imageUrl) return;

    const texture = new THREE.TextureLoader().load(imageUrl, (loadedTexture) => {
      const image = loadedTexture.image;
      const aspectRatio = image?.width && image?.height ? image.width / image.height : 1;
      const height = CHARACTER_HEIGHT_MM;
      sprite.scale.set(height * aspectRatio, height, 1);
      loadedTexture.needsUpdate = true;
    });
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.userData.url = imageUrl;
    sprite.material.map = texture;
    sprite.material.needsUpdate = true;
  }

  function updateActors(actors, { referencePose }) {
    for (const actor of actors) {
      const sprite = ensureSprite(actor);
      const cameraPosition = fromReferenceFrame(referencePose, [
        actor.trackedPosition[0] + actor.offset[0],
        actor.trackedPosition[1] + actor.offset[1],
        actor.trackedPosition[2] + actor.offset[2],
      ]);
      const scenePosition = cameraToScene(cameraPosition);
      sprite.position.set(scenePosition[0], scenePosition[1], scenePosition[2]);
    }
  }

  function removeActor(markerId) {
    const sprite = sprites.get(markerId);
    if (!sprite) return;
    scene.remove(sprite);
    sprite.material.map?.dispose?.();
    sprite.material.dispose();
    sprites.delete(markerId);
  }

  function setOpacity(markerId, opacity) {
    const sprite = sprites.get(markerId);
    if (sprite) sprite.material.opacity = opacity;
  }

  function render() {
    renderer.render(scene, camera);
  }

  /** Follows a changed frame size, for example after a camera rotation. */
  function setFrameSize(width, height) {
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  return {
    scene,
    camera,
    renderer,
    getTexture,
    setActorImage,
    updateActors,
    removeActor,
    setOpacity,
    setFrameSize,
    render,
    dispose() {
      for (const markerId of [...sprites.keys()]) removeActor(markerId);
      renderer.dispose();
    },
  };
}
