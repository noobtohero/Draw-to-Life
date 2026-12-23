<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { api, ApiError, THEME_META } from '../lib/api.js';

const route = useRoute();
const card = ref(null);
const loading = ref(true);
const error = ref('');
const notFound = ref(false);

const theme = computed(() => (card.value ? THEME_META[card.value.theme] || THEME_META.void : THEME_META.void));
const statRanges = ref({ hpMin: 0, hpMax: 0, atkMin: 0, atkMax: 0 });
const hpPercent = computed(() => {
  if (!card.value) return 0;
  const max = statRanges.value.hpMax || card.value.hp;
  return Math.min(100, Math.max(0, Math.round((card.value.hp / max) * 100)));
});
const atkPercent = computed(() => {
  if (!card.value) return 0;
  const max = statRanges.value.atkMax || card.value.atk;
  return Math.min(100, Math.max(0, Math.round((card.value.atk / max) * 100)));
});

async function loadCard(id) {
  loading.value = true;
  error.value = '';
  notFound.value = false;
  card.value = null;
  try {
    const [cardData, health] = await Promise.all([api.card(id), api.health().catch(() => null)]);
    card.value = cardData;
    if (health?.limits?.stats) statRanges.value = health.limits.stats;
    document.title = `${card.value.name} — Draw to Life`;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      notFound.value = true;
    } else {
      error.value = err instanceof ApiError ? err.message : 'โหลดข้อมูลการ์ดไม่สำเร็จ';
    }
  } finally {
    loading.value = false;
  }
}

onMounted(() => loadCard(route.params.id));
watch(
  () => route.params.id,
  (id) => {
    if (id) loadCard(id);
  },
);
</script>

<template>
  <div class="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
    <RouterLink to="/" class="inline-flex items-center gap-1.5 text-sm text-white/55 transition hover:text-gold-300">
      <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
        <path d="M15 5l-7 7 7 7" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      กลับหน้าแรก
    </RouterLink>

    <!-- Loading skeleton -->
    <div v-if="loading" class="mt-6 grid gap-8 lg:grid-cols-[minmax(0,420px)_1fr]">
      <div class="shimmer mx-auto aspect-[5/7] w-full max-w-[420px] rounded-3xl"></div>
      <div class="space-y-4">
        <div class="shimmer h-10 w-2/3 rounded-2xl"></div>
        <div class="shimmer h-5 w-1/3 rounded-full"></div>
        <div class="shimmer h-28 rounded-2xl"></div>
        <div class="shimmer h-40 rounded-2xl"></div>
      </div>
    </div>

    <!-- Not found -->
    <div v-else-if="notFound" class="glass mx-auto mt-12 max-w-lg rounded-3xl p-8 text-center">
      <div class="text-4xl">🔍</div>
      <h1 class="mt-3 text-xl font-bold">ไม่พบการ์ดใบนี้</h1>
      <p class="mt-2 text-sm text-white/55">การ์ดอาจถูกลบหรือลิงก์ไม่ถูกต้อง</p>
      <div class="mt-5 flex flex-wrap justify-center gap-3">
        <RouterLink to="/" class="btn-primary text-sm">กลับหน้าแรก</RouterLink>
        <RouterLink to="/create" class="btn-secondary text-sm">สร้างการ์ดใหม่</RouterLink>
      </div>
    </div>

    <!-- Error -->
    <div v-else-if="error" class="glass mx-auto mt-12 max-w-lg rounded-3xl p-8 text-center">
      <div class="text-4xl">⚠️</div>
      <h1 class="mt-3 text-xl font-bold">โหลดการ์ดไม่สำเร็จ</h1>
      <p class="mt-2 text-sm text-rose-200">{{ error }}</p>
      <button type="button" class="btn-primary mt-5 text-sm" @click="loadCard(route.params.id)">ลองใหม่</button>
    </div>

    <!-- Card detail -->
    <div v-else-if="card" class="mt-6 grid items-start gap-8 lg:grid-cols-[minmax(0,440px)_1fr]">
      <div class="mx-auto w-full max-w-[440px]">
        <div class="relative">
          <div
            class="absolute -inset-6 -z-10 rounded-[2.5rem] opacity-60 blur-3xl"
            :style="{ background: `radial-gradient(circle at 50% 40%, ${theme.accent}, transparent 70%)` }"
          ></div>
          <img
            :src="card.urls.card"
            :alt="`การ์ด ${card.name}`"
            class="animate-fade-up w-full rounded-3xl shadow-[0_30px_70px_-20px_rgba(0,0,0,0.8)] ring-1 ring-gold-300/25"
          />
        </div>
        <div class="mt-5 flex flex-wrap justify-center gap-2">
          <a :href="card.urls.card" :download="`${card.name}-card.png`" class="btn-secondary text-sm">
            <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="M12 4v11m0 0l-4-4m4 4l4-4M5 19h14" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            ดาวน์โหลดการ์ด PNG
          </a>
          <RouterLink :to="`/cards/${card.id}/print`" class="btn-secondary text-sm">
            <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="M7 9V4h10v5M7 17H5a2 2 0 01-2-2v-4a2 2 0 012-2h14a2 2 0 012 2v4a2 2 0 01-2 2h-2M7 14h10v6H7z" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            หน้าพิมพ์ (A4)
          </RouterLink>
        </div>
      </div>

      <div class="animate-fade-up">
        <div class="flex flex-wrap items-center gap-2">
          <span class="rounded-full px-3 py-1 text-xs font-bold tracking-widest" :style="{ background: `${theme.accent}22`, color: theme.accent }">
            {{ theme.label }} • {{ theme.thai }}
          </span>
          <span class="rounded-full bg-white/5 px-3 py-1 text-xs font-semibold text-white/55">
            {{ card.source === 'redraw' ? 'AI วาดใหม่' : 'ตัดพื้นหลังเร็ว' }}
          </span>
        </div>

        <h1 class="mt-3 text-3xl font-bold sm:text-4xl">{{ card.name }}</h1>
        <p class="mt-3 max-w-xl text-sm leading-relaxed text-white/65 sm:text-base">
          {{ card.flavor || theme.thai }}
        </p>

        <!-- Stats -->
        <div class="mt-6 grid grid-cols-2 gap-3">
          <div class="glass rounded-2xl p-4">
            <div class="flex items-baseline justify-between">
              <span class="font-display text-xs font-bold tracking-widest text-gold-300">HP</span>
              <span class="text-2xl font-black">{{ card.hp }}</span>
            </div>
            <div class="mt-3 h-2 overflow-hidden rounded-full bg-white/10">
              <div class="h-full rounded-full bg-gradient-to-r from-emerald-400 to-lime-300" :style="{ width: `${hpPercent}%` }"></div>
            </div>
            <p class="mt-1.5 text-[11px] text-white/40">พลังชีวิต</p>
          </div>
          <div class="glass rounded-2xl p-4">
            <div class="flex items-baseline justify-between">
              <span class="font-display text-xs font-bold tracking-widest text-rose-300">ATK</span>
              <span class="text-2xl font-black">{{ card.atk }}</span>
            </div>
            <div class="mt-3 h-2 overflow-hidden rounded-full bg-white/10">
              <div class="h-full rounded-full bg-gradient-to-r from-orange-400 to-rose-500" :style="{ width: `${atkPercent}%` }"></div>
            </div>
            <p class="mt-1.5 text-[11px] text-white/40">พลังโจมตีต่อครั้ง</p>
          </div>
        </div>

        <!-- Marker -->
        <div class="glass mt-5 rounded-2xl p-4">
          <div class="flex flex-col items-center gap-4 sm:flex-row">
            <img
              :src="card.urls.marker"
              :alt="`มาร์กเกอร์ AR หมายเลข ${card.markerId}`"
              class="h-28 w-28 shrink-0 rounded-xl bg-white p-1.5"
            />
            <div class="min-w-0 text-center sm:text-left">
              <h2 class="text-sm font-bold text-gold-300">มาร์กเกอร์ AR ในตัวการ์ด</h2>
              <p class="mt-1 text-xs leading-relaxed text-white/55">
                การ์ดทุกใบมีมาร์กเกอร์ AR.js 5×5 BCH ฝังอยู่ด้านล่าง เปิดหน้า “สแกนต่อสู้” แล้วชี้กล้องไปที่การ์ด 2 ใบขึ้นไป
                ตัวละครจะปรากฏลอยเหนือการ์ดและต่อสู้กันอัตโนมัติ
              </p>
              <p class="mt-2 font-mono text-xs text-white/40">
                MARKER ID <span class="text-gold-300">{{ String(card.markerId).padStart(4, '0') }}</span> • 5×5_BCH_22_12_5
              </p>
            </div>
          </div>
        </div>

        <!-- Actions -->
        <div class="mt-5 flex flex-wrap gap-3">
          <RouterLink :to="{ path: '/scan', query: { card: card.id } }" class="btn-primary text-sm">
            <svg viewBox="0 0 24 24" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="M4 8V5a1 1 0 011-1h3M20 8V5a1 1 0 00-1-1h-3M4 16v3a1 1 0 001 1h3M20 16v3a1 1 0 01-1 1h-3M7 12h10" stroke-linecap="round" />
            </svg>
            เปิดหน้า สแกนต่อสู้
          </RouterLink>
          <RouterLink to="/create" class="btn-secondary text-sm">สร้างการ์ดของฉันเอง</RouterLink>
        </div>

        <!-- How to play -->
        <div class="mt-6 rounded-2xl border border-white/10 bg-black/20 p-4 text-xs leading-relaxed text-white/55">
          <p class="mb-1 font-semibold text-white/80">วิธีใช้งานการ์ด</p>
          <ol class="list-inside list-decimal space-y-1">
            <li>กด “พิมพ์การ์ด” แล้วพิมพ์ที่ขนาดจริง 100% (การ์ด 2.5 × 3.5 นิ้ว) เพื่อให้มาร์กเกอร์สแกนได้แม่นยำ</li>
            <li>เปิดหน้า “สแกนต่อสู้” บนโทรศัพท์ที่รองรับกล้องและอนุญาตสิทธิ์กล้อง</li>
            <li>ชี้กล้องไปที่การ์ดตั้งแต่ 2 ใบขึ้นไป ตัวละครจะปรากฏตั้งตรงเหนือการ์ดและต่อสู้กันอัตโนมัติ</li>
          </ol>
        </div>
      </div>
    </div>
  </div>
</template>
