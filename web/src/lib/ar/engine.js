import * as THREE from 'three';
import { ArToolkitContext } from '@ar-js-org/ar.js/three.js/build/ar-threex.mjs';
import { BattleEngine } from './battle.js';
import { billboardQuaternion, fallbackUpFromMarkerMatrix, worldUpInCamera } from './orientation.js';

// Card marker width is 1 AR unit (~100mm). Character stands ~155mm tall above the card.
const CHAR_HEIGHT = 1.55;
const CHAR_LIFT = 0.06;
const HP_BAR_Y_OFFSET = 0.16;
const HP_BAR_WIDTH = 1.02;
const CAMERA_WIDTH = 640;
const CAMERA_HEIGHT = 480;
const AR_MARKER_TYPE_MATRIX = 1;
const STATE_EMIT_INTERVAL_MS = 100;
const DEMO_DEFAULT_LOSS_MS = 6500;

const DEMO_BASE_POSITIONS = [
  [-0.95, -0.25, -3.4],
  [0.95, -0.25, -3.4],
  [0.0, -0.5, -4.5],
];

function createParticleTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.35, 'rgba(255,255,255,0.8)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createDamageTexture(text, color) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.font = '900 86px Kanit, "Noto Sans Thai", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 14;
  ctx.strokeStyle = 'rgba(10, 4, 20, 0.92)';
  ctx.strokeText(text, 128, 68);
  ctx.fillStyle = color;
  ctx.fillText(text, 128, 68);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function buildDemoProjection() {
  // Intrinsics from the bundled camera_para.dat (640x480).
  const fx = 609.365;
  const fy = 606.521;
  const cx = 323.448;
  const cy = 237.607;
  const near = 0.1;
  const far = 1000;
  const matrix = new THREE.Matrix4();
  matrix.set(
    (2 * fx) / CAMERA_WIDTH,
    0,
    1 - (2 * cx) / CAMERA_WIDTH,
    0,
    0,
    (2 * fy) / CAMERA_HEIGHT,
    (2 * cy) / CAMERA_HEIGHT - 1,
    0,
    0,
    0,
    -(far + near) / (far - near),
    (-2 * far * near) / (far - near),
    0,
    0,
    -1,
    0,
  );
  return matrix;
}

function hpColor(ratio) {
  if (ratio > 0.5) return 0x4ade80;
  if (ratio > 0.25) return 0xfacc15;
  return 0xf87171;
}

/**
 * AR scan engine: camera/AR.js marker tracking + upright billboards + deterministic auto-battle.
 * The Three.js camera stays at the origin with an identity world matrix; marker poses from
 * AR.js (GL modelView matrices) are used directly as object transforms in camera space.
 */
export function createArEngine({
  stageEl,
  videoEl = null,
  mode = 'camera',
  cameraParamUrl = '/ar/camera_para.dat',
  resolveCard,
  onState = null,
  onEvent = null,
  demoCards = [],
  debug = false,
}) {
  let renderer = null;
  let scene = null;
  let camera = null;
  let arContext = null;
  let resizeObserver = null;
  let rafId = 0;
  let running = false;
  let disposed = false;
  let lastFrameTime = 0;
  let fpsSmoothed = 60;
  let lastStateEmit = 0;
  let lastStateJson = '';
  let previousBattleState = 'waiting';

  const battle = new BattleEngine();
  const entities = new Map(); // markerId string -> entity
  const pendingFetches = new Set();
  const missingMarkers = new Set(); // markers that resolved to no card
  const effects = [];
  const textureLoader = new THREE.TextureLoader();
  let particleTexture = null;

  // Device orientation (camera -> world) smoothing.
  let sensorQuat = null;
  let sensorTarget = null;
  let sensorStatus = mode === 'demo' ? 'fallback' : 'pending';

  // Demo mode state.
  const demo = {
    markers: [],
    cardByMarker: new Map(),
    simulatedLossUntil: new Map(),
    startedAt: 0,
  };

  function emit(event) {
    onEvent?.(event);
  }

  // ---------- Card / entity management ----------

  function resolveCardForMarker(markerId) {
    if (mode === 'demo') {
      return Promise.resolve(demo.cardByMarker.get(String(markerId)) ?? null);
    }
    return Promise.resolve(resolveCard ? resolveCard(markerId) : null);
  }

  function ensureEntity(markerId) {
    const key = String(markerId);
    if (entities.has(key) || pendingFetches.has(key) || missingMarkers.has(key)) return;
    pendingFetches.add(key);
    resolveCardForMarker(markerId)
      .then((card) => {
        pendingFetches.delete(key);
        if (disposed || entities.has(key)) return;
        if (!card) {
          missingMarkers.add(key);
          return;
        }
        createEntity(markerId, card);
      })
      .catch((error) => {
        pendingFetches.delete(key);
        console.warn('[ar] could not resolve card for marker', markerId, error);
      });
  }

  function createEntity(markerId, card) {
    const key = String(markerId);
    const root = new THREE.Group();
    root.visible = false;
    scene.add(root);

    const textureUrl = card.urls?.art || card.urls?.character;
    const texture = textureLoader.load(textureUrl, (loaded) => {
      const img = loaded.image;
      if (img?.width && img?.height) {
        const aspect = img.width / img.height;
        entity.aspect = aspect;
        entity.mesh.scale.set(CHAR_HEIGHT * aspect, CHAR_HEIGHT, 1);
        entity.baseScale.set(CHAR_HEIGHT * aspect, CHAR_HEIGHT, 1);
      }
    });
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(4, renderer?.capabilities?.getMaxAnisotropy?.() ?? 1);

    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      alphaTest: 0.02,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
    mesh.position.set(0, CHAR_HEIGHT / 2 + CHAR_LIFT, 0);
    mesh.scale.set(CHAR_HEIGHT, CHAR_HEIGHT, 1);
    mesh.renderOrder = 2;
    root.add(mesh);

    // Billboard-space HP bar.
    const barGroup = new THREE.Group();
    barGroup.position.set(0, CHAR_HEIGHT + CHAR_LIFT + HP_BAR_Y_OFFSET, 0.01);
    const barBgGeo = new THREE.PlaneGeometry(HP_BAR_WIDTH + 0.1, 0.15);
    const barBgMat = new THREE.MeshBasicMaterial({
      color: 0x0b0618,
      transparent: true,
      opacity: 0.82,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const barBg = new THREE.Mesh(barBgGeo, barBgMat);
    barBg.renderOrder = 3;
    const barFillGeo = new THREE.PlaneGeometry(1, 1);
    barFillGeo.translate(0.5, 0, 0);
    const barFillMat = new THREE.MeshBasicMaterial({
      color: 0x4ade80,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const barFill = new THREE.Mesh(barFillGeo, barFillMat);
    barFill.position.set(-HP_BAR_WIDTH / 2, 0, 0.002);
    barFill.scale.set(HP_BAR_WIDTH, 0.085, 1);
    barFill.renderOrder = 4;
    barGroup.add(barBg, barFill);
    root.add(barGroup);

    const entity = {
      id: key,
      markerId: Number(markerId),
      card,
      root,
      mesh,
      material,
      texture,
      barGroup,
      barFill,
      barFillMat,
      barBg,
      barBgMat,
      baseScale: new THREE.Vector3(CHAR_HEIGHT, CHAR_HEIGHT, 1),
      aspect: 1,
      position: new THREE.Vector3(),
      targetPosition: new THREE.Vector3(),
      quaternion: new THREE.Quaternion(),
      targetQuaternion: new THREE.Quaternion(),
      fallbackUp: new THREE.Vector3(0, 1, 0),
      hasPose: false,
      lastSeen: 0,
      flashUntil: 0,
      attackPulseUntil: 0,
      faintStart: null,
      tracked: true,
      wasAddedToBattle: false,
    };
    entities.set(key, entity);

    const now = performance.now();
    battle.addEntity({
      id: key,
      name: card.name,
      hp: card.hp,
      atk: card.atk,
      now,
      tracked: true,
    });
    entity.wasAddedToBattle = true;
    updateHpBar(entity);
    emit({ type: 'entityAdded', id: key, card });
    return entity;
  }

  function disposeEntity(key) {
    const entity = entities.get(key);
    if (!entity) return;
    entities.delete(key);
    scene?.remove(entity.root);
    entity.mesh.geometry.dispose();
    entity.material.dispose();
    entity.texture.dispose();
    entity.barFill.geometry.dispose();
    entity.barFillMat.dispose();
    entity.barBg.geometry.dispose();
    entity.barBgMat.dispose();
  }

  function updateHpBar(entity) {
    const battleEntity = battle.entities.get(entity.id);
    if (!battleEntity) return;
    const ratio = battleEntity.maxHp > 0 ? Math.max(0, Math.min(1, battleEntity.hp / battleEntity.maxHp)) : 0;
    entity.barFill.scale.x = Math.max(0.0001, HP_BAR_WIDTH * ratio);
    entity.barFillMat.color.setHex(hpColor(ratio));
    entity.barGroup.visible = battleEntity.alive && entity.tracked;
  }

  // ---------- Marker detections ----------

  function handleDetection(markerId, matrix, now) {
    const key = String(markerId);
    ensureEntity(markerId);
    const entity = entities.get(key);
    if (!entity) return;
    const px = matrix[12];
    const py = matrix[13];
    const pz = matrix[14];
    if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz) || pz > -0.25) return;

    entity.targetPosition.set(px, py, pz);
    const fallbackUp = fallbackUpFromMarkerMatrix(matrix);
    entity.fallbackUp.set(fallbackUp[0], fallbackUp[1], fallbackUp[2]);
    if (!entity.hasPose) {
      entity.position.copy(entity.targetPosition);
      entity.quaternion.copy(computeBillboard(entity, entity.targetPosition));
      entity.targetQuaternion.copy(entity.quaternion);
      entity.hasPose = true;
    }
    entity.lastSeen = now;
    battle.markSeen(key, now);
  }

  function currentUp(entity) {
    if (sensorStatus === 'active' && sensorQuat) {
      return worldUpInCamera([sensorQuat.x, sensorQuat.y, sensorQuat.z, sensorQuat.w]);
    }
    return [entity.fallbackUp.x, entity.fallbackUp.y, entity.fallbackUp.z];
  }

  function computeBillboard(entity, position) {
    const q = billboardQuaternion(currentUp(entity), [position.x, position.y, position.z]);
    return new THREE.Quaternion(q[0], q[1], q[2], q[3]);
  }

  function onGetMarker(event) {
    const data = event?.data;
    if (!data || data.type !== AR_MARKER_TYPE_MATRIX) return;
    const markerId = data.marker?.idMatrix;
    if (markerId == null || markerId < 0) return;
    if ((data.marker?.cfMatrix ?? 1) < 0.5) return;
    handleDetection(markerId, data.matrix, performance.now());
  }

  // ---------- AR.js / demo initialisation ----------

  async function initAr() {
    arContext = new ArToolkitContext({
      cameraParametersUrl: cameraParamUrl,
      detectionMode: 'mono_and_matrix',
      matrixCodeType: '5x5_BCH_22_12_5',
      labelingMode: 'black_region',
      patternRatio: 0.5,
      canvasWidth: CAMERA_WIDTH,
      canvasHeight: CAMERA_HEIGHT,
      maxDetectionRate: 30,
      imageSmoothingEnabled: true,
    });

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('AR system did not initialize in time')), 20_000);
      try {
        arContext.init(() => {
          clearTimeout(timer);
          resolve();
        });
      } catch (error) {
        clearTimeout(timer);
        reject(error);
      }
    });

    if (disposed) return;
    arContext.arController.addEventListener('getMarker', onGetMarker);
    const projection = arContext.getProjectionMatrix();
    camera.projectionMatrix.copy(projection);
    camera.projectionMatrixInverse.copy(projection).invert();
  }

  function setupDemoMarkers() {
    demo.markers = [];
    demo.cardByMarker.clear();
    demo.startedAt = performance.now();
    const cards = Array.isArray(demoCards) ? demoCards.slice(0, DEMO_BASE_POSITIONS.length) : [];
    cards.forEach((card, index) => {
      const key = String(card.markerId);
      demo.cardByMarker.set(key, card);
      const base = DEMO_BASE_POSITIONS[index];
      demo.markers.push({
        markerId: card.markerId,
        base: new THREE.Vector3(base[0], base[1], base[2]),
        phase: index * 2.1 + 0.7,
      });
    });
  }

  function feedDemoDetections(now) {
    if (demo.markers.length === 0) return;
    const t = (now - demo.startedAt) / 1000;
    for (const marker of demo.markers) {
      const key = String(marker.markerId);
      const lossUntil = demo.simulatedLossUntil.get(key) ?? 0;
      if (now < lossUntil) continue;
      const matrix = new Float64Array(16);
      matrix[0] = 1;
      matrix[5] = -1;
      matrix[10] = -1;
      matrix[15] = 1;
      matrix[12] = marker.base.x + Math.sin(t * 0.55 + marker.phase) * 0.16;
      matrix[13] = marker.base.y + Math.sin(t * 0.9 + marker.phase * 1.7) * 0.06;
      matrix[14] = marker.base.z + Math.cos(t * 0.45 + marker.phase) * 0.14;
      handleDetection(marker.markerId, matrix, now);
    }
  }

  // ---------- Effects ----------

  function spawnBurst(position, { color = 0xffd166, count = 12, speed = 1.5, life = 0.55, size = 0.14 } = {}) {
    if (!particleTexture || !scene) return;
    for (let i = 0; i < count; i++) {
      const material = new THREE.SpriteMaterial({
        map: particleTexture,
        color,
        transparent: true,
        opacity: 1,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      const sprite = new THREE.Sprite(material);
      sprite.position.copy(position);
      const scale = size * (0.65 + Math.random() * 0.8);
      sprite.scale.setScalar(scale);
      sprite.renderOrder = 8;
      const angle = Math.random() * Math.PI * 2;
      const elevation = (Math.random() - 0.25) * Math.PI;
      const velocity = new THREE.Vector3(
        Math.cos(angle) * Math.cos(elevation) * speed * (0.5 + Math.random()),
        Math.sin(elevation) * speed * (0.5 + Math.random()) + 0.6,
        Math.sin(angle) * Math.cos(elevation) * speed * 0.5,
      );
      scene.add(sprite);
      effects.push({ type: 'particle', sprite, material, velocity, life: 0, maxLife: life * (0.7 + Math.random() * 0.6) });
    }
  }

  function spawnDamageNumber(position, text, color = '#ffffff') {
    if (!scene) return;
    const texture = createDamageTexture(text, color);
    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.position.copy(position);
    sprite.scale.set(0.66, 0.33, 1);
    sprite.renderOrder = 9;
    scene.add(sprite);
    effects.push({
      type: 'number',
      sprite,
      material,
      texture,
      velocity: new THREE.Vector3((Math.random() - 0.5) * 0.15, 0.62, 0),
      life: 0,
      maxLife: 0.9,
    });
  }

  function entityCenter(entity) {
    return new THREE.Vector3(entity.position.x, entity.position.y + CHAR_LIFT + CHAR_HEIGHT * 0.55, entity.position.z);
  }

  function entityHead(entity) {
    return new THREE.Vector3(entity.position.x, entity.position.y + CHAR_LIFT + CHAR_HEIGHT * 1.02, entity.position.z);
  }

  function updateEffects(dt) {
    for (let i = effects.length - 1; i >= 0; i--) {
      const effect = effects[i];
      effect.life += dt;
      const t = effect.life / effect.maxLife;
      if (t >= 1) {
        scene.remove(effect.sprite);
        effect.material.dispose();
        if (effect.texture) effect.texture.dispose();
        effects.splice(i, 1);
        continue;
      }
      if (effect.type === 'particle') {
        effect.velocity.y -= 1.6 * dt;
        effect.velocity.multiplyScalar(Math.max(0, 1 - 1.8 * dt));
        effect.sprite.position.addScaledVector(effect.velocity, dt);
        effect.material.opacity = 1 - t * t;
      } else {
        effect.velocity.multiplyScalar(Math.max(0, 1 - 1.6 * dt));
        effect.sprite.position.addScaledVector(effect.velocity, dt);
        effect.material.opacity = 1 - t * t;
        const grow = 1 + t * 0.18;
        effect.sprite.scale.set(0.66 * grow, 0.33 * grow, 1);
      }
    }
  }

  // ---------- Battle event handling ----------

  function processBattleEvents(events, now) {
    for (const event of events) {
      switch (event.type) {
        case 'markerLost': {
          const entity = entities.get(event.id);
          if (entity) updateHpBar(entity);
          emit({ type: 'markerLost', id: event.id, removeAt: event.removeAt });
          break;
        }
        case 'markerResumed': {
          const entity = entities.get(event.id);
          if (entity) updateHpBar(entity);
          emit({ type: 'markerResumed', id: event.id });
          break;
        }
        case 'entityRemoved': {
          const entity = entities.get(event.id);
          const card = entity?.card ?? null;
          disposeEntity(event.id);
          emit({ type: 'entityRemoved', id: event.id, card });
          break;
        }
        case 'attack': {
          const target = entities.get(event.targetId);
          if (target) {
            target.flashUntil = now + 240;
            spawnBurst(entityCenter(target), { color: 0xffb347, count: 9, speed: 1.4, life: 0.42, size: 0.11 });
            spawnDamageNumber(entityHead(target), `-${event.damage}`, '#ffe0a3');
            updateHpBar(target);
          }
          const attacker = entities.get(event.attackerId);
          if (attacker) attacker.attackPulseUntil = now + 170;
          emit({ type: 'attack', ...event });
          break;
        }
        case 'faint': {
          const entity = entities.get(event.id);
          if (entity) {
            entity.faintStart = now;
            entity.barGroup.visible = false;
            spawnBurst(entityCenter(entity), { color: 0xc4b5fd, count: 16, speed: 1.8, life: 0.7, size: 0.13 });
          }
          emit({ type: 'faint', id: event.id });
          break;
        }
        case 'victory': {
          const winner = entities.get(event.winnerId);
          if (winner) {
            spawnBurst(entityCenter(winner), { color: 0xffd166, count: 30, speed: 2.4, life: 1.1, size: 0.16 });
            spawnBurst(entityHead(winner), { color: 0xf472b6, count: 18, speed: 1.9, life: 0.9, size: 0.12 });
          }
          emit({ type: 'victory', winnerId: event.winnerId, winnerName: event.winnerName });
          break;
        }
        case 'restart': {
          for (const entity of entities.values()) {
            entity.faintStart = null;
            entity.flashUntil = 0;
            entity.attackPulseUntil = 0;
            entity.material.opacity = 1;
            entity.mesh.rotation.z = 0;
            entity.mesh.position.set(0, CHAR_HEIGHT / 2 + CHAR_LIFT, 0);
            entity.mesh.scale.copy(entity.baseScale);
            entity.mesh.visible = true;
            updateHpBar(entity);
          }
          emit({ type: 'restart' });
          break;
        }
        case 'entityAdded':
          break;
        default:
          break;
      }
    }
  }

  // ---------- Frame loop ----------

  function updateSensor(dt) {
    if (sensorTarget && sensorQuat) {
      const factor = 1 - Math.exp(-dt * 8);
      sensorQuat.slerp(sensorTarget, factor);
      if (sensorStatus !== 'active') sensorStatus = 'active';
    }
  }

  function updateEntities(now, dt) {
    const positionFactor = 1 - Math.exp(-dt * 14);
    const rotationFactor = 1 - Math.exp(-dt * 10);

    for (const entity of entities.values()) {
      const battleEntity = battle.entities.get(entity.id);
      if (!battleEntity) {
        entity.root.visible = false;
        continue;
      }
      entity.tracked = battleEntity.tracked;

      if (entity.hasPose) {
        entity.position.lerp(entity.targetPosition, positionFactor);
        entity.targetQuaternion.copy(computeBillboard(entity, entity.targetPosition));
        entity.quaternion.slerp(entity.targetQuaternion, rotationFactor);
        entity.root.position.copy(entity.position);
        entity.root.quaternion.copy(entity.quaternion);
      }

      // Visibility: hidden while the marker is lost or after fainting.
      const visible = entity.hasPose && battleEntity.tracked && (battleEntity.alive || entity.faintStart !== null);
      entity.root.visible = visible;

      // Faint animation: shrink/tilt/fade then hide.
      if (!battleEntity.alive && entity.faintStart !== null) {
        const t = Math.min(1, (now - entity.faintStart) / 520);
        entity.material.opacity = 1 - t;
        entity.mesh.rotation.z = t * 0.9;
        entity.mesh.position.y = CHAR_HEIGHT / 2 + CHAR_LIFT - t * 0.28;
        entity.mesh.scale.set(entity.baseScale.x * (1 - t * 0.25), entity.baseScale.y * (1 - t * 0.25), 1);
        if (t >= 1) {
          entity.mesh.visible = false;
          entity.root.visible = false;
        }
      } else if (battleEntity.alive) {
        entity.mesh.visible = true;
        entity.material.opacity = 1;
      }

      // Hit flash and attack pulse on the character mesh.
      const flash = entity.flashUntil > now ? (entity.flashUntil - now) / 240 : 0;
      const pulse = entity.attackPulseUntil > now ? (entity.attackPulseUntil - now) / 170 : 0;
      const boost = 1 + pulse * 0.07 + flash * 0.05;
      if (battleEntity.alive) {
        entity.mesh.scale.set(entity.baseScale.x * boost, entity.baseScale.y * boost, 1);
      }
      entity.material.color.setRGB(1, 1 - flash * 0.62, 1 - flash * 0.62);

      updateHpBar(entity);
    }
  }

  function buildState(now) {
    const snapshot = battle.getSnapshot(now);
    const payload = {
      mode,
      battleState: snapshot.state,
      winnerId: snapshot.winnerId,
      entities: snapshot.entities.map((item) => {
        const entity = entities.get(item.id);
        return {
          ...item,
          cardId: entity?.card?.id ?? null,
          theme: entity?.card?.theme ?? 'void',
        };
      }),
      sensor: sensorStatus,
      fps: Math.round(fpsSmoothed),
      debug: {
        mode,
        sensor: sensorStatus,
        sensorQuat: sensorQuat ? [sensorQuat.x, sensorQuat.y, sensorQuat.z, sensorQuat.w].map((v) => +v.toFixed(3)) : null,
        markers: [...entities.values()].map((entity) => ({
          markerId: entity.markerId,
          tracked: entity.tracked,
          distance: +entity.position.length().toFixed(2),
          pos: [entity.position.x, entity.position.y, entity.position.z].map((v) => +v.toFixed(2)),
          up: currentUp(entity).map((v) => +v.toFixed(2)),
        })),
        fps: Math.round(fpsSmoothed),
      },
    };
    return payload;
  }

  function emitState(now, force = false) {
    if (!onState) return;
    if (!force && now - lastStateEmit < STATE_EMIT_INTERVAL_MS) return;
    lastStateEmit = now;
    const payload = buildState(now);
    const json = JSON.stringify(payload);
    if (force || json !== lastStateJson) {
      lastStateJson = json;
      onState(payload);
    }
  }

  function frame(now) {
    if (!running) return;
    rafId = requestAnimationFrame(frame);
    const rawDt = lastFrameTime ? now - lastFrameTime : 16;
    lastFrameTime = now;
    const dtMs = Math.max(1, Math.min(rawDt, 100));
    const dt = dtMs / 1000;
    fpsSmoothed = fpsSmoothed * 0.92 + (1000 / dtMs) * 0.08;

    try {
      if (mode === 'camera' && arContext) {
        if (videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
          arContext.update(videoEl);
        }
      } else if (mode === 'demo') {
        feedDemoDetections(now);
      }
    } catch (error) {
      console.warn('[ar] detection error', error);
    }

    updateSensor(dt);
    const events = battle.tick(dtMs, now);
    processBattleEvents(events, now);
    if (battle.state !== previousBattleState) {
      previousBattleState = battle.state;
      emit({ type: 'battleState', state: battle.state });
    }
    updateEntities(now, dt);
    updateEffects(dt);
    if (renderer && scene && camera) renderer.render(scene, camera);
    emitState(now);
  }

  // ---------- Public API ----------

  function resize() {
    if (!renderer || !stageEl) return;
    const width = Math.max(1, stageEl.clientWidth);
    const height = Math.max(1, stageEl.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
  }

  async function start() {
    if (running) return;
    disposed = false;
    renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' });
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;';
    stageEl.appendChild(renderer.domElement);

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera();
    camera.matrixAutoUpdate = false;
    camera.matrixWorldAutoUpdate = false;
    camera.matrix.identity();
    camera.matrixWorld.identity();
    camera.matrixWorldInverse.identity();
    particleTexture = createParticleTexture();

    if (mode === 'camera') {
      try {
        await initAr();
      } catch (error) {
        cleanup();
        throw error;
      }
      if (disposed) {
        cleanup();
        return;
      }
    } else {
      const projection = buildDemoProjection();
      camera.projectionMatrix.copy(projection);
      camera.projectionMatrixInverse.copy(projection).invert();
      setupDemoMarkers();
    }

    resize();
    resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(stageEl);
    running = true;
    lastFrameTime = performance.now();
    rafId = requestAnimationFrame(frame);
  }

  function cleanup() {
    running = false;
    cancelAnimationFrame(rafId);
    resizeObserver?.disconnect();
    resizeObserver = null;
    if (arContext?.arController) {
      try {
        arContext.arController.removeEventListener('getMarker', onGetMarker);
      } catch {
        // ignore
      }
    }
    for (const key of [...entities.keys()]) disposeEntity(key);
    for (const effect of effects) {
      scene?.remove(effect.sprite);
      effect.material.dispose();
      if (effect.texture) effect.texture.dispose();
    }
    effects.length = 0;
    if (arContext) {
      try {
        arContext.dispose?.();
      } catch {
        // ignore
      }
      arContext = null;
    }
    if (renderer) {
      renderer.dispose();
      renderer.domElement?.parentNode?.removeChild(renderer.domElement);
      renderer = null;
    }
    scene = null;
    camera = null;
    particleTexture?.dispose();
    particleTexture = null;
  }

  function stop() {
    disposed = true;
    cleanup();
  }

  function restartBattle() {
    battle.reset(performance.now());
  }

  function simulateLoss(markerId, durationMs = DEMO_DEFAULT_LOSS_MS) {
    if (mode !== 'demo') return null;
    let target = markerId != null ? String(markerId) : null;
    if (!target) {
      const alive = [...battle.entities.values()].find((entity) => entity.alive);
      target = alive?.id ?? demo.markers[0]?.markerId?.toString() ?? null;
    }
    if (!target) return null;
    demo.simulatedLossUntil.set(target, performance.now() + durationMs);
    return Number(target);
  }

  function setDeviceOrientation(quat) {
    if (!Array.isArray(quat) || quat.length !== 4) return;
    sensorTarget = new THREE.Quaternion(quat[0], quat[1], quat[2], quat[3]);
    if (!sensorQuat) sensorQuat = sensorTarget.clone();
    if (sensorStatus !== 'active') sensorStatus = 'active';
  }

  function setSensorStatus(status) {
    if (status === 'active') return;
    sensorStatus = status;
  }

  function getState() {
    return buildState(performance.now());
  }

  return {
    start,
    stop,
    restartBattle,
    simulateLoss,
    setDeviceOrientation,
    setSensorStatus,
    getState,
    battle,
  };
}
