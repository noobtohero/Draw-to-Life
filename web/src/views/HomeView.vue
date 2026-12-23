<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import GalaxyField from '../components/GalaxyField.vue';
import { api, ApiError } from '../lib/api.js';

const route = useRoute();
const router = useRouter();

const FALLBACK_DEFAULT_LIMIT = 12;
const FALLBACK_MAX_LIMIT = 24;

const characters = ref([]);
const loading = ref(true);
const error = ref('');
const limit = ref(FALLBACK_DEFAULT_LIMIT);
const defaultLimit = ref(FALLBACK_DEFAULT_LIMIT);
const maxLimit = ref(FALLBACK_MAX_LIMIT);
const limitOptions = computed(() => {
  const max = maxLimit.value;
  const options = [defaultLimit.value, Math.round((defaultLimit.value + max) / 2), max]
    .map((value) => Math.min(max, Math.max(1, value)))
    .filter((value, index, list) => list.indexOf(value) === index);
  return options.sort((a, b) => a - b);
});

function parseLimit(raw, fallback) {
  const value = Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.min(value, maxLimit.value);
}

async function loadCharacters() {
  loading.value = true;
  error.value = '';
  try {
    const data = await api.recent(limit.value);
    characters.value = data.items;
    if (data.defaultLimit) defaultLimit.value = data.defaultLimit;
    if (data.maxLimit) maxLimit.value = data.maxLimit;
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'โหลดข้อมูลตัวละครไม่สำเร็จ';
  } finally {
    loading.value = false;
  }
}

function selectLimit(value) {
  if (limit.value === value) return;
  limit.value = value;
  router.replace({ query: { ...route.query, limit: value === defaultLimit.value ? undefined : String(value) } });
}

function openCard(id) {
  router.push(`/cards/${id}`);
}

onMounted(async () => {
  try {
    const health = await api.health();
    defaultLimit.value = health.limits?.recentDefault ?? FALLBACK_DEFAULT_LIMIT;
    maxLimit.value = health.limits?.recentMax ?? FALLBACK_MAX_LIMIT;
    limit.value = parseLimit(route.query.limit, defaultLimit.value);
  } catch {
    limit.value = parseLimit(route.query.limit, FALLBACK_DEFAULT_LIMIT);
  }
  await loadCharacters();
});

watch(
  () => route.query.limit,
  (raw) => {
    const parsed = parseLimit(raw, defaultLimit.value);
    if (parsed !== limit.value) {
      limit.value = parsed;
      loadCharacters();
    }
  },
);

const steps = [
  {
    number: '01',
    title: 'วาดและอัปโหลด',
    description: 'ถ่ายรูปหรืออัปโหลดภาพวาดตัวละครของคุณ แล้วเลือกโหมดตัดพื้นหลังเร็วในเครื่อง หรือให้ AI วาดใหม่ให้สวยขึ้น',
    icon: '✏️',
  },
  {
    number: '02',
    title: 'รับการ์ดพร้อมมาร์กเกอร์ AR',
    description: 'ระบบสร้างการ์ดสะสมความละเอียดสูง 1500×2100 พร้อมมาร์กเกอร์ AR 5×5 และค่าพลัง HP / ATK ให้อัตโนมัติ',
    icon: '🃏',
  },
  {
    number: '03',
    title: 'พิมพ์และสแกนต่อสู้',
    description: 'พิมพ์การ์ดที่ขนาดจริง 2.5×3.5 นิ้ว เปิดหน้า /scan ชี้กล้องไปที่การ์ด 2 ใบขึ้นไป แล้วตัวละครจะต่อสู้กันทันที',
    icon: '⚔️',
  },
];
</script>

<template>
  <div>
    <section class="relative flex min-h-[calc(100svh-4rem)] flex-col overflow-hidden">
      <GalaxyField :characters="characters" @select="openCard" />

      <div class="pointer-events-none relative z-10 flex flex-col items-center px-4 pt-8 text-center sm:pt-12">
        <span class="glass inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-xs font-semibold tracking-[0.22em] text-gold-300 uppercase">
          <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-gold-300"></span>
          AR Card Game
        </span>
        <h1 class="mt-4 font-display text-4xl leading-tight font-black sm:text-6xl md:text-7xl">
          <span class="text-gradient-gold">DRAW TO LIFE</span>
        </h1>
        <p class="mt-3 max-w-xl text-base text-white/75 sm:text-lg">
          วาดตัวละครในจินตนาการของคุณ ให้กลายเป็นการ์ดสะสม AR และต่อสู้กันในโลกจริง
        </p>
        <div class="pointer-events-auto mt-6 flex flex-wrap items-center justify-center gap-3">
          <RouterLink to="/create" class="btn-primary text-base">
            <svg viewBox="0 0 24 24" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
              <path d="M12 5v14M5 12h14" stroke-linecap="round" />
            </svg>
            สร้างการ์ดของฉัน
          </RouterLink>
          <RouterLink to="/scan" class="btn-secondary text-base">
            <svg viewBox="0 0 24 24" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="M4 8V5a1 1 0 011-1h3M20 8V5a1 1 0 00-1-1h-3M4 16v3a1 1 0 001 1h3M20 16v3a1 1 0 01-1 1h-3M7 12h10" stroke-linecap="round" />
            </svg>
            สแกนต่อสู้
          </RouterLink>
        </div>

        <div v-if="characters.length" class="pointer-events-auto mt-5 flex items-center gap-1 rounded-full border border-white/10 bg-black/30 p-1 text-xs backdrop-blur">
          <span class="px-3 text-white/50">ตัวละครบนท้องฟ้า</span>
          <button
            v-for="option in limitOptions"
            :key="option"
            type="button"
            class="rounded-full px-3 py-1 font-semibold transition"
            :class="limit === option ? 'bg-gold-300 text-[#1a0b02]' : 'text-white/65 hover:bg-white/10 hover:text-white'"
            @click="selectLimit(option)"
          >
            {{ option }}
          </button>
        </div>
      </div>

      <div
        v-if="!loading && !error && characters.length === 0"
        class="pointer-events-none absolute inset-x-0 bottom-[16%] z-10 flex justify-center px-4"
      >
        <div class="glass pointer-events-auto max-w-md rounded-3xl p-6 text-center">
          <div class="text-3xl">✨</div>
          <h2 class="mt-2 text-lg font-bold text-gold-300">กาแล็กซียังว่างเปล่า</h2>
          <p class="mt-1 text-sm text-white/65">สร้างตัวละครแรกของคุณ แล้วมันจะปรากฏบนท้องฟ้าแห่งนี้ทันที</p>
          <RouterLink to="/create" class="btn-primary mt-4 text-sm">เริ่มสร้างการ์ด</RouterLink>
        </div>
      </div>

      <div v-if="error" class="absolute inset-x-0 bottom-[18%] z-10 flex justify-center px-4">
        <div class="glass max-w-md rounded-2xl px-5 py-4 text-center text-sm text-rose-200">
          {{ error }}
          <button type="button" class="ml-2 underline decoration-dotted" @click="loadCharacters">ลองใหม่</button>
        </div>
      </div>

      <p v-if="characters.length" class="pointer-events-none absolute inset-x-0 bottom-4 z-10 text-center text-xs text-white/40">
        แตะที่ตัวละครเพื่อเปิดหน้าการ์ด • {{ characters.length }} ตัวละครล่าสุด
      </p>
    </section>

    <section class="relative z-10 mx-auto max-w-6xl px-4 py-16 sm:px-6">
      <div class="text-center">
        <p class="text-xs font-semibold tracking-[0.28em] text-gold-300 uppercase">How it works</p>
        <h2 class="mt-2 text-2xl font-bold sm:text-3xl">จากภาพวาดสู่การต่อสู้ AR ใน 3 ขั้นตอน</h2>
      </div>
      <div class="mt-8 grid gap-4 sm:grid-cols-3">
        <article
          v-for="step in steps"
          :key="step.number"
          class="glass group relative overflow-hidden rounded-3xl p-6 transition hover:-translate-y-1 hover:border-gold-300/40"
        >
          <div class="flex items-center justify-between">
            <span class="text-3xl">{{ step.icon }}</span>
            <span class="font-display text-2xl font-bold text-white/15 transition group-hover:text-gold-300/40">{{ step.number }}</span>
          </div>
          <h3 class="mt-4 text-lg font-bold text-white">{{ step.title }}</h3>
          <p class="mt-2 text-sm leading-relaxed text-white/60">{{ step.description }}</p>
        </article>
      </div>
      <div class="mt-10 flex flex-wrap items-center justify-center gap-3">
        <RouterLink to="/create" class="btn-primary">สร้างการ์ดแรก</RouterLink>
        <RouterLink to="/scan?demo=1" class="btn-secondary">ลองโหมดสาธิตการต่อสู้</RouterLink>
      </div>
    </section>
  </div>
</template>
