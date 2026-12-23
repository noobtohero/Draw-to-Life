<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { api, ApiError, THEME_META } from '../lib/api.js';
import { createArEngine } from '../lib/ar/engine.js';
import { createOrientationSensor } from '../lib/ar/sensor.js';

const DEMO_CARD_COUNT = 3;
const NOTICE_DURATION_MS = 2200;
const SENSOR_LABELS = {
  pending: 'กำลังรอเซ็นเซอร์',
  active: 'เซ็นเซอร์ตั้งตรง',
  fallback: 'ตั้งตรงตามการ์ด',
  denied: 'ไม่ได้รับอนุญาตเซ็นเซอร์',
  unavailable: 'ไม่มีเซ็นเซอร์',
};
const BATTLE_LABELS = {
  waiting: 'รอการ์ด',
  fighting: 'กำลังต่อสู้',
  paused: 'หยุดชั่วคราว',
  finished: 'จบรอบ',
};

const route = useRoute();
const demo = computed(() => route.query.demo === '1');

const stageRef = ref(null);
const videoRef = ref(null);
const debug = ref(route.query.debug === '1');
const phase = ref('intro'); // intro | loading | running | error
const error = ref('');
const state = ref(null);
const demoCards = ref([]);
const notice = ref('');
const cameraHint = ref('');

let engine = null;
let sensor = null;
let mediaStream = null;
let noticeTimer = 0;
let wakeLock = null;
let disposed = false;
let latestQuat = null;
let latestSensorStatus = 'pending';

const entities = computed(() => state.value?.entities ?? []);
const battleState = computed(() => state.value?.battleState ?? 'waiting');
const winner = computed(() => {
  if (!state.value?.winnerId) return null;
  return entities.value.find((entity) => entity.id === state.value.winnerId) || null;
});
const sensorLabel = computed(() => SENSOR_LABELS[state.value?.sensor] || SENSOR_LABELS.pending);
const battleLabel = computed(() => BATTLE_LABELS[battleState.value] || battleState.value);
const lostEntities = computed(() => entities.value.filter((entity) => entity.alive && !entity.tracked));
const soonestRemovalMs = computed(() => {
  const values = lostEntities.value.map((entity) => entity.removeInMs).filter((value) => typeof value === 'number');
  return values.length ? Math.min(...values) : null;
});
const canSimulateLoss = computed(() => demo.value && phase.value === 'running' && entities.value.some((entity) => entity.alive));

function themeFor(themeId) {
  return THEME_META[themeId] || THEME_META.void;
}

function showNotice(text) {
  notice.value = text;
  if (noticeTimer) window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => {
    notice.value = '';
    noticeTimer = 0;
  }, NOTICE_DURATION_MS);
}

function describeError(err) {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'ไม่ได้รับอนุญาตให้ใช้กล้อง กรุณาอนุญาตสิทธิ์กล้องในการตั้งค่าเบราว์เซอร์ แล้วลองใหม่อีกครั้ง';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'ไม่พบกล้องหลังบนอุปกรณ์นี้ ลองใช้โหมดสาธิตหรืออุปกรณ์อื่น';
  }
  if (name === 'NotReadableError') {
    return 'กล้องถูกใช้งานโดยแอปอื่นอยู่ กรุณาปิดแอปนั้นแล้วลองใหม่';
  }
  if (err instanceof ApiError) return err.message;
  return err?.message || 'เริ่มระบบ AR ไม่สำเร็จ';
}

function handleEvent(event) {
  if (!event) return;
  if (event.type === 'entityAdded' && event.card) {
    showNotice(`${event.card.name} ปรากฏตัวแล้ว!`);
  } else if (event.type === 'entityRemoved') {
    showNotice('นำการ์ดออกจากสนามแล้ว');
  } else if (event.type === 'markerLost') {
    showNotice('ไม่เห็นมาร์กเกอร์ — หยุดการต่อสู้ชั่วคราว');
  } else if (event.type === 'markerResumed') {
    showNotice('เห็นมาร์กเกอร์อีกครั้ง — ต่อสู้ต่อ');
  } else if (event.type === 'faint' && event.id) {
    const target = entities.value.find((item) => item.id === event.id);
    if (target) showNotice(`${target.name} หมดสภาพ!`);
  }
}

async function resolveCardForMarker(markerId) {
  try {
    const info = await api.marker(markerId);
    return info.card ?? null;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}

async function loadDemoCards() {
  const candidates = [];
  const selectedId = typeof route.query.card === 'string' ? route.query.card : '';
  if (selectedId) {
    try {
      candidates.push(await api.card(selectedId));
    } catch {
      // Ignore an invalid or deleted card and rely on recent cards.
    }
  }
  const recent = await api.recent(DEMO_CARD_COUNT);
  candidates.push(...recent.items);
  const unique = [];
  const seen = new Set();
  for (const card of candidates) {
    if (!card || seen.has(card.markerId)) continue;
    seen.add(card.markerId);
    unique.push(card);
    if (unique.length >= DEMO_CARD_COUNT) break;
  }
  if (unique.length < 2) {
    throw new Error('โหมดสาธิตต้องมีการ์ดอย่างน้อย 2 ใบในระบบ กรุณาสร้างการ์ดก่อนแล้วลองอีกครั้ง');
  }
  return unique;
}

async function requestCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('เบราว์เซอร์นี้ไม่รองรับการใช้กล้อง หรือหน้าเว็บไม่ได้เปิดผ่าน HTTPS');
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: { ideal: 'environment' },
      width: { ideal: 640 },
      height: { ideal: 480 },
    },
  });
  mediaStream = stream;
  const video = videoRef.value;
  if (!video) throw new Error('ไม่พบพื้นที่แสดงภาพกล้อง');
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play();
}

async function startEngine() {
  const currentEngine = createArEngine({
    stageEl: stageRef.value,
    videoEl: demo.value ? null : videoRef.value,
    mode: demo.value ? 'demo' : 'camera',
    resolveCard: resolveCardForMarker,
    onState: (next) => {
      state.value = next;
    },
    onEvent: handleEvent,
    demoCards: demo.value ? demoCards.value : [],
    debug: debug.value,
  });
  engine = currentEngine;
  await currentEngine.start();
  if (disposed) {
    currentEngine.stop();
    return;
  }

  if (!demo.value) {
    // Replay the latest sensor reading if it arrived while the AR engine was initialising.
    if (latestQuat) currentEngine.setDeviceOrientation(latestQuat);
    else if (latestSensorStatus !== 'pending') currentEngine.setSensorStatus(latestSensorStatus);
    try {
      wakeLock = await navigator.wakeLock?.request?.('screen');
    } catch {
      wakeLock = null;
    }
  }
  phase.value = 'running';
}

async function begin() {
  if (phase.value === 'loading' || phase.value === 'running') return;
  phase.value = 'loading';
  error.value = '';
  cameraHint.value = '';
  let sensorStartPromise = null;
  if (!demo.value) {
    // Start the orientation permission request synchronously inside the click gesture (iOS requirement).
    latestQuat = null;
    latestSensorStatus = 'pending';
    sensor = createOrientationSensor({
      onQuaternion: (quat) => {
        latestQuat = quat;
        engine?.setDeviceOrientation(quat);
      },
      onStatus: (status) => {
        latestSensorStatus = status;
        engine?.setSensorStatus(status);
      },
    });
    sensorStartPromise = sensor.start().catch(() => {});
  }
  try {
    if (demo.value) {
      demoCards.value = await loadDemoCards();
      await startEngine();
    } else {
      await requestCamera();
      await startEngine();
      await sensorStartPromise;
    }
  } catch (err) {
    stopMedia();
    engine?.stop();
    engine = null;
    sensor?.stop();
    sensor = null;
    error.value = describeError(err);
    phase.value = 'error';
  }
}

function stopMedia() {
  if (mediaStream) {
    for (const track of mediaStream.getTracks()) track.stop();
    mediaStream = null;
  }
  if (videoRef.value) {
    videoRef.value.srcObject = null;
  }
}

function retry() {
  error.value = '';
  phase.value = 'intro';
  begin();
}

function toggleDebug() {
  debug.value = !debug.value;
}

function restartBattle() {
  engine?.restartBattle();
  showNotice('เริ่มการต่อสู้รอบใหม่');
}

function simulateLoss() {
  const markerId = engine?.simulateLoss();
  if (markerId == null) return;
  showNotice(`จำลองการซ่อนการ์ด #${markerId} เป็นเวลา 5 วินาที`);
}

function formatCountdown(ms) {
  return `${Math.max(0, ms / 1000).toFixed(1)} วินาที`;
}

function hpPercent(entity) {
  if (!entity.maxHp) return 0;
  return Math.max(0, Math.min(100, (entity.hp / entity.maxHp) * 100));
}

function statusLabel(entity) {
  if (!entity.alive) return 'หมดสภาพ';
  if (!entity.tracked) return 'ไม่เห็นการ์ด';
  return entity.hp < entity.maxHp ? 'กำลังต่อสู้' : 'พร้อมรบ';
}

function onVisibilityChange() {
  if (document.hidden) cameraHint.value = 'เกมส์หยุดชั่วคราวขณะสลับแอป';
  else cameraHint.value = '';
}

onMounted(() => {
  document.addEventListener('visibilitychange', onVisibilityChange);
  if (demo.value) begin();
});

onBeforeUnmount(() => {
  disposed = true;
  document.removeEventListener('visibilitychange', onVisibilityChange);
  if (noticeTimer) window.clearTimeout(noticeTimer);
  try {
    Promise.resolve(wakeLock?.release?.()).catch(() => {});
  } catch {
    // ignore
  }
  wakeLock = null;
  sensor?.stop();
  sensor = null;
  engine?.stop();
  engine = null;
  stopMedia();
});
</script>

<template>
  <div class="relative flex h-[100svh] w-full flex-col overflow-hidden bg-[#05030c] text-white select-none">
    <!-- 4:3 stage: video + AR canvas share the exact same box so poses align. -->
    <div class="absolute inset-0 flex items-center justify-center">
      <div
        class="relative aspect-[4/3] w-full max-w-none overflow-hidden bg-[#07040f] sm:rounded-3xl sm:shadow-[0_0_80px_-10px_rgba(124,58,237,0.45)]"
        :class="demo ? 'demo-stage' : ''"
        :style="!demo ? { maxWidth: 'min(100vw, calc(100svh * 4 / 3))', maxHeight: 'min(100svh, calc(100vw * 3 / 4))' } : { maxWidth: 'min(100vw, calc(100svh * 4 / 3))' }"
      >
        <div v-if="demo" class="demo-backdrop pointer-events-none absolute inset-0">
          <div class="demo-nebula demo-nebula-a"></div>
          <div class="demo-nebula demo-nebula-b"></div>
          <div class="demo-grid"></div>
        </div>
        <video
          v-if="!demo"
          ref="videoRef"
          class="absolute inset-0 z-10 h-full w-full object-fill"
          playsinline
          muted
          autoplay
        ></video>
        <div ref="stageRef" class="absolute inset-0 z-10 h-full w-full"></div>
      </div>
    </div>

    <!-- Top HUD -->
    <header class="pointer-events-none relative z-20 flex items-start justify-between gap-2 p-3 sm:p-5">
      <RouterLink
        to="/"
        class="pointer-events-auto glass flex h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold text-white/85 transition hover:text-gold-300"
      >
        <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
          <path d="M15 5l-7 7 7 7" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        <span class="hidden sm:inline">หน้าแรก</span>
      </RouterLink>

      <div class="flex flex-col items-center gap-1.5">
        <span class="glass inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[11px] font-bold tracking-[0.16em] uppercase sm:text-xs">
          <span
            class="h-2 w-2 rounded-full"
            :class="battleState === 'fighting' ? 'animate-pulse bg-emerald-400' : battleState === 'paused' ? 'bg-amber-400' : battleState === 'finished' ? 'bg-gold-300' : 'bg-white/40'"
          ></span>
          {{ demo ? 'โหมดสาธิต' : 'กล้อง AR' }} • {{ battleLabel }}
        </span>
        <span v-if="phase === 'running'" class="rounded-full bg-black/45 px-3 py-1 text-[10px] font-semibold text-white/65 backdrop-blur">
          {{ sensorLabel }} • {{ state?.fps ?? 0 }} FPS
        </span>
      </div>

      <div class="pointer-events-auto flex items-center gap-2">
        <button
          type="button"
          class="glass flex h-11 w-11 items-center justify-center rounded-full text-xs font-bold transition hover:text-gold-300"
          :class="debug ? 'ring-1 ring-gold-300/60 text-gold-300' : 'text-white/75'"
          title="แสดงข้อมูลดีบัก"
          @click="toggleDebug"
        >
          DBG
        </button>
        <button
          v-if="phase === 'running'"
          type="button"
          class="glass flex h-11 w-11 items-center justify-center rounded-full text-white/75 transition hover:text-gold-300"
          title="เริ่มการต่อสู้ใหม่"
          @click="restartBattle"
        >
          <svg viewBox="0 0 24 24" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M4 4v6h6M20 20v-6h-6M5.5 15a7.5 7.5 0 0012.3 2.6M18.5 9A7.5 7.5 0 006.2 6.4" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </button>
      </div>
    </header>

    <!-- Intro overlay (camera mode) -->
    <div v-if="phase === 'intro' && !demo" class="absolute inset-0 z-30 flex items-center justify-center bg-[#05030c]/78 p-4 backdrop-blur-sm">
      <div class="glass w-full max-w-md rounded-3xl p-6 text-center animate-fade-up sm:p-8">
        <div class="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-gradient-to-br from-violet-500/35 to-fuchsia-500/20 ring-1 ring-gold-300/40">
          <svg viewBox="0 0 24 24" class="h-8 w-8 text-gold-300" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <path d="M4 8V5a1 1 0 011-1h3M20 8V5a1 1 0 00-1-1h-3M4 16v3a1 1 0 001 1h3M20 16v3a1 1 0 01-1 1h-3M7 12h10" stroke-linecap="round" />
          </svg>
        </div>
        <h1 class="mt-4 text-2xl font-bold">สแกนการ์ดเพื่อต่อสู้</h1>
        <p class="mt-2 text-sm leading-relaxed text-white/65">
          วางการ์ดที่พิมพ์แล้วบนโต๊ะอย่างน้อย 2 ใบ แล้วชี้กล้องไปที่การ์ด ตัวละครจะลอยตั้งตรงเหนือการ์ดและต่อสู้กันอัตโนมัติ
        </p>
        <ul class="mx-auto mt-4 max-w-xs space-y-1.5 text-left text-xs leading-relaxed text-white/55">
          <li class="flex gap-2"><span class="text-gold-300">1.</span> พิมพ์การ์ดที่ขนาดจริง 100% (2.5 × 3.5 นิ้ว)</li>
          <li class="flex gap-2"><span class="text-gold-300">2.</span> อนุญาตสิทธิ์กล้องและการหมุนหน้าจอเมื่อระบบถาม</li>
          <li class="flex gap-2"><span class="text-gold-300">3.</span> ถือโทรศัพท์ให้เห็นการ์ดชัด ในที่แสงเพียงพอ</li>
        </ul>
        <button type="button" class="btn-primary mt-6 w-full text-base" @click="begin">
          <svg viewBox="0 0 24 24" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M4 8V5a1 1 0 011-1h3M20 8V5a1 1 0 00-1-1h-3M4 16v3a1 1 0 001 1h3M20 16v3a1 1 0 01-1 1h-3" stroke-linecap="round" />
            <circle cx="12" cy="12" r="3" />
          </svg>
          เปิดกล้องและเริ่มสแกน
        </button>
        <RouterLink to="/scan?demo=1" class="mt-3 inline-block text-sm font-semibold text-gold-300 underline decoration-dotted underline-offset-4 hover:text-gold-200">
          หรือลองโหมดสาธิตโดยไม่ใช้กล้อง
        </RouterLink>
      </div>
    </div>

    <!-- Loading overlay -->
    <div v-if="phase === 'loading'" class="absolute inset-0 z-30 flex items-center justify-center bg-[#05030c]/72 p-4 backdrop-blur-sm">
      <div class="glass flex max-w-sm flex-col items-center rounded-3xl px-8 py-7 text-center">
        <span class="h-12 w-12 animate-spin rounded-full border-2 border-gold-300/20 border-t-gold-300"></span>
        <p class="mt-4 font-semibold text-gold-300">{{ demo ? 'กำลังเตรียมสนามสาธิต...' : 'กำลังเปิดกล้องและระบบ AR...' }}</p>
        <p class="mt-1 text-xs text-white/50">ครั้งแรกอาจใช้เวลาสักครู่เพื่อโหลดระบบตรวจจับมาร์กเกอร์</p>
      </div>
    </div>

    <!-- Error overlay -->
    <div v-if="phase === 'error'" class="absolute inset-0 z-30 flex items-center justify-center bg-[#05030c]/80 p-4 backdrop-blur-sm">
      <div class="glass w-full max-w-md rounded-3xl p-6 text-center animate-fade-up">
        <div class="text-4xl">📷</div>
        <h2 class="mt-3 text-xl font-bold">{{ demo ? 'ยังเล่นโหมดสาธิตไม่ได้' : 'เปิดกล้องไม่สำเร็จ' }}</h2>
        <p class="mt-2 text-sm leading-relaxed text-rose-100/85">{{ error }}</p>
        <div class="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-center">
          <button type="button" class="btn-primary text-sm" @click="retry">ลองใหม่อีกครั้ง</button>
          <RouterLink v-if="demo" to="/create" class="btn-secondary text-sm">สร้างการ์ด</RouterLink>
          <RouterLink v-else to="/scan?demo=1" class="btn-secondary text-sm">ลองโหมดสาธิต</RouterLink>
        </div>
      </div>
    </div>

    <!-- Pause banner -->
    <div
      v-if="phase === 'running' && battleState === 'paused' && lostEntities.length"
      class="pointer-events-none absolute inset-x-0 top-24 z-20 flex justify-center px-4 sm:top-28"
    >
      <div class="rounded-2xl border border-amber-300/40 bg-amber-500/15 px-4 py-2.5 text-center text-xs font-semibold text-amber-100 shadow-xl backdrop-blur-md sm:text-sm">
        หยุดการต่อสู้ชั่วคราว — ไม่เห็นมาร์กเกอร์
        <span v-if="soonestRemovalMs !== null" class="block text-[11px] font-normal text-amber-100/75 sm:inline sm:text-xs">
          กลับมาชูการ์ดภายใน {{ formatCountdown(soonestRemovalMs) }} ไม่งั้นการ์ดจะถูกนำออก
        </span>
      </div>
    </div>

    <!-- Notice toast -->
    <Transition name="toast">
      <div v-if="notice && phase === 'running'" class="pointer-events-none absolute inset-x-0 bottom-44 z-20 flex justify-center px-4 sm:bottom-48">
        <div class="rounded-full border border-white/15 bg-black/65 px-4 py-2 text-xs font-semibold text-white/90 shadow-xl backdrop-blur-md sm:text-sm">
          {{ notice }}
        </div>
      </div>
    </Transition>

    <!-- Victory banner -->
    <Transition name="toast">
      <div v-if="phase === 'running' && battleState === 'finished' && winner" class="pointer-events-none absolute inset-x-0 top-28 z-20 flex justify-center px-4 sm:top-36">
        <div class="glass flex items-center gap-3 rounded-2xl border-gold-300/50 px-5 py-3 text-left shadow-2xl animate-pop-in">
          <span class="text-3xl">🏆</span>
          <div>
            <p class="text-sm font-bold text-gold-300 sm:text-base">{{ winner.name }} ชนะ!</p>
            <p class="text-[11px] text-white/55">เหลือ HP {{ winner.hp }} / {{ winner.maxHp }} • จะเริ่มรอบใหม่ในไม่ช้า</p>
          </div>
        </div>
      </div>
    </Transition>

    <!-- Waiting hint -->
    <div
      v-if="phase === 'running' && entities.length === 0"
      class="pointer-events-none absolute inset-x-0 bottom-40 z-20 flex justify-center px-4 sm:bottom-44"
    >
      <div class="glass max-w-sm rounded-2xl px-5 py-3 text-center text-sm text-white/80">
        <template v-if="demo">กำลังรอการ์ดในสนาม...</template>
        <template v-else>ชี้กล้องไปที่การ์ดของคุณ — ต้องเห็นการ์ดอย่างน้อย 2 ใบเพื่อเริ่มต่อสู้</template>
      </div>
    </div>

    <div
      v-else-if="phase === 'running' && entities.length === 1 && battleState === 'waiting'"
      class="pointer-events-none absolute inset-x-0 bottom-40 z-20 flex justify-center px-4 sm:bottom-44"
    >
      <div class="glass max-w-sm rounded-2xl px-5 py-3 text-center text-sm text-white/80">
        เห็นการ์ด 1 ใบแล้ว — ชี้กล้องไปที่การ์ดใบที่ 2 เพื่อเริ่มการต่อสู้
      </div>
    </div>

    <!-- Debug overlay -->
    <div v-if="debug && phase === 'running'" class="pointer-events-none absolute top-20 left-3 z-20 max-h-[45svh] max-w-[min(92vw,360px)] overflow-hidden rounded-2xl border border-emerald-300/25 bg-black/75 p-3 font-mono text-[10px] leading-relaxed text-emerald-200/90 backdrop-blur sm:left-5">
      <p class="mb-1 font-bold tracking-widest text-emerald-300">DEBUG</p>
      <pre class="overflow-auto whitespace-pre-wrap">{{ JSON.stringify(state?.debug ?? { mode: state?.mode, fps: state?.fps, sensor: state?.sensor }, null, 2) }}</pre>
    </div>

    <!-- Bottom HUD: entities -->
    <footer class="pointer-events-none relative z-20 mt-auto p-3 sm:p-5">
      <div v-if="phase === 'running'" class="mx-auto flex max-w-4xl flex-col gap-3">
        <div v-if="entities.length" class="flex gap-2.5 overflow-x-auto pb-1 sm:justify-center">
          <article
            v-for="entity in entities"
            :key="entity.id"
            class="glass pointer-events-auto w-[min(44vw,220px)] shrink-0 rounded-2xl p-3 transition sm:w-56"
            :class="[
              !entity.alive ? 'opacity-55' : '',
              !entity.tracked && entity.alive ? 'border-amber-300/50' : '',
              state?.winnerId === entity.id ? 'border-gold-300/70 shadow-[0_0_30px_-8px_rgba(247,212,136,0.6)]' : '',
            ]"
          >
            <div class="flex items-center gap-2">
              <span class="h-2.5 w-2.5 shrink-0 rounded-full" :style="{ background: themeFor(entity.theme).accent }"></span>
              <h3 class="min-w-0 flex-1 truncate text-sm font-bold">{{ entity.name || `การ์ด #${entity.id}` }}</h3>
              <span class="text-[10px] font-bold tracking-wider text-rose-300">ATK {{ entity.atk }}</span>
            </div>
            <div class="mt-2 h-2 overflow-hidden rounded-full bg-white/10">
              <div
                class="h-full rounded-full transition-[width] duration-300"
                :class="hpPercent(entity) > 50 ? 'bg-gradient-to-r from-emerald-400 to-lime-300' : hpPercent(entity) > 25 ? 'bg-gradient-to-r from-amber-400 to-yellow-300' : 'bg-gradient-to-r from-rose-500 to-orange-400'"
                :style="{ width: `${hpPercent(entity)}%` }"
              ></div>
            </div>
            <div class="mt-1.5 flex items-center justify-between text-[11px] text-white/55">
              <span>HP {{ entity.hp }} / {{ entity.maxHp }}</span>
              <span :class="!entity.tracked && entity.alive ? 'text-amber-300' : ''">{{ statusLabel(entity) }}</span>
            </div>
            <p v-if="!entity.tracked && entity.alive && typeof entity.removeInMs === 'number'" class="mt-1 text-[10px] font-semibold text-amber-300">
              จะถูกลบใน {{ formatCountdown(entity.removeInMs) }}
            </p>
          </article>
        </div>

        <div class="flex flex-wrap items-center justify-center gap-2">
          <button
            v-if="demo"
            type="button"
            class="btn-secondary pointer-events-auto px-4 py-2 text-xs"
            :disabled="!canSimulateLoss"
            @click="simulateLoss"
          >
            จำลองการ์ดหลุด (5 วิ)
          </button>
          <RouterLink to="/create" class="btn-secondary pointer-events-auto px-4 py-2 text-xs">สร้างการ์ดใหม่</RouterLink>
          <button
            v-if="!demo"
            type="button"
            class="btn-secondary pointer-events-auto px-4 py-2 text-xs"
            @click="restartBattle"
          >
            เริ่มรอบใหม่
          </button>
        </div>
      </div>
    </footer>

    <div v-if="cameraHint" class="pointer-events-none absolute inset-x-0 top-1/2 z-30 flex -translate-y-1/2 justify-center px-4">
      <div class="glass rounded-2xl px-5 py-3 text-sm text-white/85">{{ cameraHint }}</div>
    </div>
  </div>
</template>

<style scoped>
.demo-stage {
  background:
    radial-gradient(ellipse at 50% 80%, rgba(88, 28, 135, 0.55), transparent 62%),
    radial-gradient(ellipse at 15% 18%, rgba(37, 99, 235, 0.3), transparent 55%),
    radial-gradient(ellipse at 88% 22%, rgba(236, 72, 153, 0.22), transparent 55%),
    linear-gradient(180deg, #07040f 0%, #0d0724 55%, #05030c 100%);
}
.demo-nebula {
  position: absolute;
  border-radius: 9999px;
  filter: blur(60px);
  opacity: 0.5;
  animation: drift 14s ease-in-out infinite alternate;
}
.demo-nebula-a {
  inset: 10% 35% 35% 10%;
  background: radial-gradient(circle, rgba(124, 58, 237, 0.65), transparent 70%);
}
.demo-nebula-b {
  inset: 30% 10% 15% 45%;
  background: radial-gradient(circle, rgba(236, 72, 153, 0.45), transparent 70%);
  animation-delay: -6s;
}
.demo-grid {
  position: absolute;
  inset: 0;
  background-image:
    radial-gradient(rgba(255, 255, 255, 0.55) 1px, transparent 1px),
    radial-gradient(rgba(255, 255, 255, 0.25) 1px, transparent 1px);
  background-position: 0 0, 28px 36px;
  background-size: 64px 64px, 92px 92px;
  mask-image: linear-gradient(180deg, rgba(0, 0, 0, 0.9), rgba(0, 0, 0, 0.25) 70%, transparent);
  opacity: 0.45;
}
@keyframes drift {
  from {
    transform: translate3d(-2%, -1%, 0) scale(1);
  }
  to {
    transform: translate3d(3%, 2%, 0) scale(1.12);
  }
}
.toast-enter-active,
.toast-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
</style>
