<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { api, ApiError, THEME_META, waitForJob } from '../lib/api.js';

const MAX_NAME_LENGTH = 40;
const MAX_FLAVOR_LENGTH = 200;
const ACCEPTED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

const health = ref(null);
const file = ref(null);
const previewUrl = ref('');
const dragOver = ref(false);
const fileInput = ref(null);

const mode = ref('cutout');
const name = ref('');
const flavor = ref('');
const theme = ref('ember');

// compose -> processing -> ready -> creating -> done
const phase = ref('compose');
const processingLabel = ref('');
const job = ref(null);
const upload = ref(null);
const resultUrl = ref('');
const card = ref(null);
const error = ref('');

let abortController = null;
let previewObjectUrl = '';

const themes = Object.entries(THEME_META).map(([id, meta]) => ({ id, ...meta }));
const redrawAvailable = computed(() => Boolean(health.value?.capabilities?.redraw));
const maxUploadBytes = computed(() => health.value?.limits?.maxUploadBytes ?? 12 * 1024 * 1024);
const busy = computed(() => ['processing', 'creating'].includes(phase.value));
const canSubmit = computed(() => Boolean(file.value && name.value.trim() && !busy.value));

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function clearArtworkResult() {
  job.value = null;
  upload.value = null;
  resultUrl.value = '';
  card.value = null;
  error.value = '';
  if (phase.value !== 'compose') phase.value = 'compose';
}

function selectFile(nextFile) {
  error.value = '';
  if (!nextFile) return;
  if (!ACCEPTED_TYPES.includes(nextFile.type)) {
    error.value = 'รองรับเฉพาะไฟล์ PNG, JPG หรือ WEBP เท่านั้น';
    return;
  }
  if (nextFile.size > maxUploadBytes.value) {
    error.value = `ไฟล์ใหญ่เกินไป (สูงสุด ${formatBytes(maxUploadBytes.value)})`;
    return;
  }
  if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
  previewObjectUrl = URL.createObjectURL(nextFile);
  previewUrl.value = previewObjectUrl;
  file.value = nextFile;
  clearArtworkResult();
  if (!name.value.trim()) {
    const baseName = nextFile.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    name.value = (baseName || 'ตัวละครของฉัน').slice(0, MAX_NAME_LENGTH);
  }
}

function onFileChange(event) {
  const selected = event.target.files?.[0];
  selectFile(selected);
  event.target.value = '';
}

function onDrop(event) {
  dragOver.value = false;
  const dropped = event.dataTransfer?.files?.[0];
  if (dropped) selectFile(dropped);
}

function openFilePicker() {
  fileInput.value?.click();
}

function removeFile() {
  if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
  previewObjectUrl = '';
  previewUrl.value = '';
  file.value = null;
  clearArtworkResult();
}

function chooseMode(nextMode) {
  if (busy.value || nextMode === mode.value) return;
  if (nextMode === 'redraw' && !redrawAvailable.value) return;
  mode.value = nextMode;
  if (phase.value === 'ready') clearArtworkResult();
}

function cancelProcessing() {
  abortController?.abort();
  abortController = null;
  phase.value = 'compose';
  processingLabel.value = '';
  error.value = '';
  job.value = null;
  upload.value = null;
}

async function generate() {
  if (!canSubmit.value) return;
  if (mode.value === 'redraw' && !redrawAvailable.value) {
    error.value = 'โหมด AI วาดใหม่ยังไม่พร้อมใช้งานบนเซิร์ฟเวอร์นี้';
    return;
  }
  error.value = '';
  card.value = null;
  resultUrl.value = '';
  phase.value = 'processing';
  abortController = new AbortController();

  try {
    processingLabel.value = 'กำลังอัปโหลดภาพวาด...';
    const uploaded = await api.uploadImage(file.value);
    upload.value = uploaded;

    processingLabel.value = mode.value === 'cutout' ? 'กำลังเตรียมการตัดพื้นหลัง...' : 'กำลังส่งภาพให้ AI วาดใหม่...';
    const started = mode.value === 'cutout' ? await api.startCutout(uploaded.id) : await api.startRedraw(uploaded.id);
    job.value = started;

    const finished = await waitForJob(started.id, {
      signal: abortController.signal,
      onUpdate: (current) => {
        job.value = current;
        if (current.status === 'running') {
          processingLabel.value =
            mode.value === 'cutout'
              ? 'กำลังตัดพื้นหลังตัวละคร...'
              : 'AI กำลังวาดตัวละครใหม่... อาจใช้เวลา 10–60 วินาที';
        } else if (current.status === 'queued') {
          processingLabel.value = 'อยู่ในคิวดำเนินการ...';
        }
      },
    });

    if (finished.status === 'failed') {
      throw new ApiError(finished.error || 'ประมวลผลภาพไม่สำเร็จ', { code: 'JOB_FAILED' });
    }
    resultUrl.value = `${finished.resultUrl}?v=${Date.now()}`;
    phase.value = 'ready';
  } catch (err) {
    if (err?.name === 'AbortError') return;
    error.value = err instanceof ApiError ? err.message : 'เกิดข้อผิดพลาดในการประมวลผลภาพ';
    phase.value = 'compose';
  } finally {
    abortController = null;
  }
}

async function createCard() {
  if (!upload.value || !job.value || phase.value !== 'ready') return;
  if (!name.value.trim()) {
    error.value = 'กรุณาตั้งชื่อตัวละคร';
    return;
  }
  error.value = '';
  phase.value = 'creating';
  try {
    const created = await api.createCard({
      uploadId: upload.value.id,
      jobId: job.value.id,
      name: name.value.trim(),
      flavor: flavor.value.trim(),
      theme: theme.value,
    });
    card.value = created;
    phase.value = 'done';
  } catch (err) {
    if (err instanceof ApiError && err.code === 'CARD_ALREADY_CREATED' && err.details?.cardId) {
      try {
        card.value = await api.card(err.details.cardId);
        phase.value = 'done';
        return;
      } catch {
        // fall through to error display
      }
    }
    error.value = err instanceof ApiError ? err.message : 'สร้างการ์ดไม่สำเร็จ';
    phase.value = 'ready';
  }
}

function resetAll() {
  if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
  previewObjectUrl = '';
  previewUrl.value = '';
  file.value = null;
  name.value = '';
  flavor.value = '';
  theme.value = 'ember';
  mode.value = 'cutout';
  job.value = null;
  upload.value = null;
  resultUrl.value = '';
  card.value = null;
  error.value = '';
  phase.value = 'compose';
}

onMounted(async () => {
  try {
    health.value = await api.health();
  } catch {
    // Health is only used for capability hints; the form still works with defaults.
  }
});

onBeforeUnmount(() => {
  abortController?.abort();
  if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
});
</script>

<template>
  <div class="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
    <div class="mb-8 text-center sm:text-left">
      <p class="text-xs font-semibold tracking-[0.28em] text-gold-300 uppercase">Create Studio</p>
      <h1 class="mt-1 text-3xl font-bold sm:text-4xl">สร้างการ์ดตัวละคร</h1>
      <p class="mt-2 max-w-2xl text-sm text-white/60">
        อัปโหลดภาพวาด เลือกสีประจำธาตุ ตั้งชื่อและคำบรรยาย แล้วระบบจะสร้างการ์ดสะสมพร้อมมาร์กเกอร์ AR ให้ทันที
        การ์ดที่สร้างจะปรากฏบนหน้าแรกทันที
      </p>
    </div>

    <div class="grid items-start gap-6 lg:grid-cols-[1.05fr_0.95fr]">
      <!-- Left: form -->
      <section class="glass rounded-3xl p-5 sm:p-7">
        <!-- Step 1: upload -->
        <div>
          <div class="flex items-center gap-2">
            <span class="grid h-7 w-7 place-items-center rounded-full bg-gold-300/15 text-xs font-bold text-gold-300">1</span>
            <h2 class="text-base font-bold">อัปโหลดภาพวาด</h2>
          </div>

          <input ref="fileInput" type="file" class="hidden" accept="image/png,image/jpeg,image/webp" @change="onFileChange" />

          <div
            v-if="!file"
            class="mt-3 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-4 py-9 text-center transition"
            :class="dragOver ? 'border-gold-300 bg-gold-300/10' : 'border-white/15 bg-black/20 hover:border-gold-300/50 hover:bg-white/[0.04]'"
            role="button"
            tabindex="0"
            @click="openFilePicker"
            @keydown.enter.prevent="openFilePicker"
            @keydown.space.prevent="openFilePicker"
            @dragover.prevent="dragOver = true"
            @dragleave.prevent="dragOver = false"
            @drop.prevent="onDrop"
          >
            <div class="grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-violet-500/30 to-fuchsia-500/20 ring-1 ring-white/10">
              <svg viewBox="0 0 24 24" class="h-7 w-7 text-gold-300" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M4 16.5V18a2 2 0 002 2h12a2 2 0 002-2v-1.5" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </div>
            <p class="mt-3 font-semibold">ลากไฟล์ภาพมาวาง หรือคลิกเพื่อเลือก</p>
            <p class="mt-1 text-xs text-white/45">PNG / JPG / WEBP • สูงสุด {{ formatBytes(maxUploadBytes) }} • ลบข้อมูล EXIF อัตโนมัติ</p>
            <p class="mt-1 text-xs text-white/35">ภาพต้นฉบับเก็บเป็นส่วนตัว ไม่แสดงต่อสาธารณะ</p>
          </div>

          <div v-else class="mt-3 rounded-2xl border border-white/10 bg-black/25 p-3">
            <div class="flex items-center gap-3">
              <div class="grid h-20 w-20 shrink-0 place-items-center overflow-hidden rounded-xl bg-[repeating-conic-gradient(#1b1630_0%_25%,#120e22_0%_50%)] bg-[length:16px_16px]">
                <img :src="previewUrl" alt="ตัวอย่างภาพวาด" class="max-h-full max-w-full object-contain" />
              </div>
              <div class="min-w-0 flex-1">
                <p class="truncate text-sm font-semibold">{{ file.name }}</p>
                <p class="mt-0.5 text-xs text-white/45">{{ formatBytes(file.size) }}</p>
                <div class="mt-2 flex gap-2">
                  <button type="button" class="rounded-full bg-white/10 px-3 py-1 text-xs font-semibold hover:bg-white/20" :disabled="busy" @click="openFilePicker">
                    เปลี่ยนภาพ
                  </button>
                  <button type="button" class="rounded-full bg-white/5 px-3 py-1 text-xs text-white/60 hover:bg-rose-500/20 hover:text-rose-200" :disabled="busy" @click="removeFile">
                    ลบ
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Step 2: mode -->
        <div class="mt-7">
          <div class="flex items-center gap-2">
            <span class="grid h-7 w-7 place-items-center rounded-full bg-gold-300/15 text-xs font-bold text-gold-300">2</span>
            <h2 class="text-base font-bold">โหมดสร้างภาพตัวละคร</h2>
          </div>
          <div class="mt-3 grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              class="rounded-2xl border p-4 text-left transition"
              :class="mode === 'cutout' ? 'border-gold-300/80 bg-gold-300/10 ring-1 ring-gold-300/40' : 'border-white/10 bg-black/20 hover:border-white/25'"
              :disabled="busy"
              @click="chooseMode('cutout')"
            >
              <div class="flex items-center justify-between">
                <span class="text-sm font-bold">ตัดพื้นหลังเร็ว</span>
                <span class="rounded-full bg-emerald-400/15 px-2 py-0.5 text-[10px] font-bold tracking-wide text-emerald-300">FAST</span>
              </div>
              <p class="mt-1.5 text-xs leading-relaxed text-white/55">ดึงตัวละครออกจากพื้นหลังทันทีในเซิร์ฟเวอร์ เหมาะกับภาพวาดบนกระดาษสีพื้นหรือภาพพื้นหลังโปร่งใส</p>
            </button>
            <button
              type="button"
              class="rounded-2xl border p-4 text-left transition"
              :class="[
                mode === 'redraw' ? 'border-gold-300/80 bg-gold-300/10 ring-1 ring-gold-300/40' : 'border-white/10 bg-black/20 hover:border-white/25',
                !redrawAvailable ? 'cursor-not-allowed opacity-55 hover:border-white/10' : '',
              ]"
              :disabled="busy || !redrawAvailable"
              @click="chooseMode('redraw')"
            >
              <div class="flex items-center justify-between">
                <span class="text-sm font-bold">AI วาดใหม่</span>
                <span class="rounded-full bg-fuchsia-400/15 px-2 py-0.5 text-[10px] font-bold tracking-wide text-fuchsia-300">OPENROUTER</span>
              </div>
              <p class="mt-1.5 text-xs leading-relaxed text-white/55">
                ให้ AI วาดตัวละครใหม่ในสไตล์การ์ดเกมระดับมืออาชีพ โดยคงเอกลักษณ์จากภาพวาดเดิม
              </p>
              <p v-if="!redrawAvailable" class="mt-2 text-[11px] text-amber-300/90">ยังไม่ได้ตั้งค่า OPENROUTER_REDRAW_MODEL บนเซิร์ฟเวอร์</p>
            </button>
          </div>
        </div>

        <!-- Step 3: details -->
        <div class="mt-7">
          <div class="flex items-center gap-2">
            <span class="grid h-7 w-7 place-items-center rounded-full bg-gold-300/15 text-xs font-bold text-gold-300">3</span>
            <h2 class="text-base font-bold">รายละเอียดการ์ด</h2>
          </div>

          <label class="mt-4 block">
            <div class="flex items-center justify-between text-sm">
              <span class="font-semibold text-white/85">ชื่อตัวละคร</span>
              <span class="text-xs text-white/40">{{ name.length }}/{{ MAX_NAME_LENGTH }}</span>
            </div>
            <input
              v-model="name"
              class="field-input mt-1.5"
              type="text"
              :maxlength="MAX_NAME_LENGTH"
              placeholder="เช่น อัคคีมังกรไฟ"
              :disabled="busy"
            />
          </label>

          <div class="mt-4">
            <span class="text-sm font-semibold text-white/85">สีประจำธาตุ</span>
            <div class="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <button
                v-for="item in themes"
                :key="item.id"
                type="button"
                class="rounded-2xl border p-3 text-center transition"
                :class="theme === item.id ? 'border-gold-300/80 bg-white/10 ring-1 ring-gold-300/40' : 'border-white/10 bg-black/20 hover:border-white/25'"
                :disabled="busy"
                @click="theme = item.id"
              >
                <span class="mx-auto block h-9 w-9 rounded-full bg-gradient-to-br ring-2 ring-white/20" :class="item.swatch"></span>
                <span class="mt-2 block font-display text-[11px] font-bold tracking-widest" :style="{ color: item.accent }">{{ item.label }}</span>
                <span class="mt-0.5 block text-[11px] text-white/50">{{ item.thai }}</span>
              </button>
            </div>
          </div>

          <label class="mt-4 block">
            <div class="flex items-center justify-between text-sm">
              <span class="font-semibold text-white/85">คำบรรยาย (ไม่บังคับ)</span>
              <span class="text-xs text-white/40">{{ flavor.length }}/{{ MAX_FLAVOR_LENGTH }}</span>
            </div>
            <textarea
              v-model="flavor"
              class="field-input mt-1.5 resize-none"
              rows="3"
              :maxlength="MAX_FLAVOR_LENGTH"
              placeholder="เล่าเรื่องราวสั้น ๆ ของตัวละครนี้..."
              :disabled="busy"
            ></textarea>
          </label>
        </div>

        <div v-if="error" class="mt-5 rounded-2xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200" role="alert">
          {{ error }}
        </div>

        <div class="mt-6 flex flex-wrap items-center gap-3">
          <button type="button" class="btn-primary flex-1 sm:flex-none" :disabled="!canSubmit" @click="generate">
            <svg v-if="!busy" viewBox="0 0 24 24" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
              <path d="M12 3l1.9 5.4L19.5 10l-5.6 1.6L12 17l-1.9-5.4L4.5 10l5.6-1.6L12 3z" stroke-linejoin="round" />
            </svg>
            <span v-if="phase === 'processing'">กำลังประมวลผล...</span>
            <span v-else-if="phase === 'ready'">สร้างภาพใหม่</span>
            <span v-else>สร้างภาพตัวละคร</span>
          </button>
          <p class="text-xs text-white/40">ขั้นตอนถัดไป: ตรวจสอบภาพตัวอย่างแล้วกด “สร้างการ์ด”</p>
        </div>
      </section>

      <!-- Right: preview / result -->
      <section class="glass rounded-3xl p-5 sm:p-7 lg:sticky lg:top-24">
        <div class="flex items-center justify-between">
          <h2 class="text-base font-bold">ตัวอย่าง / ผลลัพธ์</h2>
          <span class="rounded-full bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-white/55">
            {{ mode === 'cutout' ? 'ตัดพื้นหลังเร็ว' : 'AI วาดใหม่' }}
          </span>
        </div>

        <!-- compose -->
        <div v-if="phase === 'compose'" class="mt-4">
          <div class="flex min-h-[300px] flex-col items-center justify-center rounded-2xl border border-white/10 bg-black/25 p-5 text-center">
            <template v-if="previewUrl">
              <div class="grid w-full place-items-center rounded-xl bg-[repeating-conic-gradient(#1b1630_0%_25%,#120e22_0%_50%)] bg-[length:20px_20px] p-3">
                <img :src="previewUrl" alt="ภาพวาดที่จะใช้สร้างการ์ด" class="max-h-[280px] max-w-full object-contain" />
              </div>
              <p class="mt-3 text-sm text-white/60">ภาพวาดของคุณพร้อมแล้ว — กด “สร้างภาพตัวละคร” เพื่อเริ่ม</p>
              <p class="mt-1 text-xs text-white/40">
                {{ mode === 'cutout' ? 'ระบบจะตัดพื้นหลังและดึงตัวละครออกมา' : 'AI จะวาดใหม่โดยคงเอกลักษณ์ของตัวละครเดิม' }}
              </p>
            </template>
            <template v-else>
              <div class="grid h-24 w-16 rotate-6 place-items-center rounded-xl border border-gold-300/40 bg-gradient-to-br from-violet-700/50 to-space-900 shadow-2xl">
                <span class="text-2xl">✦</span>
              </div>
              <p class="mt-4 text-sm text-white/55">อัปโหลดภาพวาดทางซ้าย เพื่อดูตัวอย่างและสร้างการ์ด</p>
            </template>
          </div>
        </div>

        <!-- processing -->
        <div v-else-if="phase === 'processing'" class="mt-4">
          <div class="relative flex min-h-[340px] flex-col items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-black/30 p-6 text-center">
            <div class="shimmer absolute inset-x-0 top-0 h-1"></div>
            <div class="relative grid h-20 w-20 place-items-center">
              <span class="absolute inset-0 animate-spin rounded-full border-2 border-gold-300/20 border-t-gold-300"></span>
              <span class="text-2xl">{{ mode === 'redraw' ? '🎨' : '✂️' }}</span>
            </div>
            <p class="mt-5 font-semibold text-gold-300">{{ processingLabel }}</p>
            <p class="mt-2 max-w-xs text-xs leading-relaxed text-white/45">
              {{ mode === 'redraw' ? 'AI ใช้เวลาประมาณ 10–60 วินาที จากนั้นระบบจะตัดพื้นหลังให้อัตโนมัติ' : 'โดยปกติใช้เวลาไม่กี่วินาที' }}
            </p>
            <button type="button" class="btn-secondary mt-6 text-sm" @click="cancelProcessing">ยกเลิก</button>
          </div>
        </div>

        <!-- ready -->
        <div v-else-if="phase === 'ready'" class="mt-4 animate-fade-up">
          <div class="grid min-h-[320px] place-items-center rounded-2xl border border-gold-300/25 bg-[radial-gradient(circle_at_50%_35%,rgba(124,58,237,0.28),rgba(7,4,15,0.85))] p-4">
            <img :src="resultUrl" alt="ภาพตัวละครที่ประมวลผลแล้ว" class="max-h-[380px] w-auto max-w-full object-contain drop-shadow-[0_18px_35px_rgba(0,0,0,0.55)]" />
          </div>
          <p class="mt-3 text-center text-xs text-white/50">ภาพตัวละครพร้อมแล้ว — ตั้งชื่อ/ธาตุ/คำบรรยายทางซ้าย แล้วกด “สร้างการ์ด”</p>
          <div class="mt-4 flex flex-col gap-2 sm:flex-row">
            <button type="button" class="btn-primary flex-1" @click="createCard">
              <svg viewBox="0 0 24 24" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
                <path d="M5 12.5l4.2 4L19 6.5" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              สร้างการ์ด
            </button>
            <button type="button" class="btn-secondary" @click="generate">สร้างภาพใหม่</button>
          </div>
          <div v-if="error" class="mt-4 rounded-2xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200" role="alert">
            {{ error }}
          </div>
        </div>

        <!-- creating -->
        <div v-else-if="phase === 'creating'" class="mt-4">
          <div class="shimmer flex min-h-[380px] flex-col items-center justify-center rounded-2xl border border-white/10 text-center">
            <div class="grid h-16 w-16 place-items-center">
              <span class="absolute h-14 w-14 animate-spin rounded-full border-2 border-gold-300/20 border-t-gold-300"></span>
              <span class="text-2xl">🃏</span>
            </div>
            <p class="mt-4 font-semibold text-gold-300">กำลังประกอบการ์ด...</p>
            <p class="mt-1 text-xs text-white/45">เรนเดอร์การ์ดความละเอียด 1500×2100 และมาร์กเกอร์ AR</p>
          </div>
        </div>

        <!-- done -->
        <div v-else-if="phase === 'done' && card" class="mt-4">
          <div class="flex justify-center">
            <img
              :src="card.urls.card"
              :alt="`การ์ด ${card.name}`"
              class="animate-pop-in w-full max-w-[330px] rounded-2xl shadow-[0_25px_60px_-15px_rgba(247,212,136,0.35)] ring-1 ring-gold-300/30"
            />
          </div>
          <div class="mt-5 rounded-2xl border border-emerald-400/25 bg-emerald-500/10 px-4 py-3 text-center text-sm text-emerald-200">
            สร้างการ์ด “{{ card.name }}” สำเร็จแล้ว — การ์ดปรากฏบนหน้าแรกทันที
          </div>
          <div class="mt-4 grid gap-2 sm:grid-cols-2">
            <RouterLink :to="`/cards/${card.id}`" class="btn-primary text-sm">ดูหน้าการ์ด</RouterLink>
            <RouterLink :to="`/cards/${card.id}/print`" class="btn-secondary text-sm">พิมพ์การ์ด</RouterLink>
            <RouterLink to="/scan" class="btn-secondary text-sm">สแกนต่อสู้</RouterLink>
            <RouterLink to="/" class="btn-secondary text-sm">ดูบนหน้าแรก</RouterLink>
          </div>
          <button type="button" class="mt-3 w-full rounded-full py-2 text-sm font-semibold text-gold-300 transition hover:bg-white/5" @click="resetAll">
            + สร้างการ์ดใบใหม่อีกใบ
          </button>
        </div>
      </section>
    </div>
  </div>
</template>
