<script setup>
import { onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { api, ApiError } from '../lib/api.js';

const route = useRoute();
const card = ref(null);
const loading = ref(true);
const error = ref('');
const notFound = ref(false);

async function loadCard(id) {
  loading.value = true;
  error.value = '';
  notFound.value = false;
  card.value = null;
  try {
    card.value = await api.card(id);
    document.title = `พิมพ์ ${card.value.name} — Draw to Life`;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound.value = true;
    else error.value = err instanceof ApiError ? err.message : 'โหลดข้อมูลการ์ดไม่สำเร็จ';
  } finally {
    loading.value = false;
  }
}

function printSheet() {
  window.print();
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
  <div>
    <!-- Screen UI -->
    <div class="no-print mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <RouterLink :to="`/cards/${route.params.id}`" class="inline-flex items-center gap-1.5 text-sm text-white/55 transition hover:text-gold-300">
        <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
          <path d="M15 5l-7 7 7 7" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        กลับหน้าการ์ด
      </RouterLink>

      <div class="mt-4 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p class="text-xs font-semibold tracking-[0.28em] text-gold-300 uppercase">Print Sheet</p>
          <h1 class="mt-1 text-2xl font-bold sm:text-3xl">พิมพ์การ์ด {{ card?.name || '' }}</h1>
          <p class="mt-2 max-w-xl text-sm text-white/55">
            แผ่นพิมพ์ขนาด A4 @ 300 DPI การ์ดถูกจัดวางที่ขนาดจริง 2.5 × 3.5 นิ้ว พร้อมเส้นตัดมุม
            เวลาพิมพ์ให้เลือกกระดาษ A4, มาตราส่วน 100% (Actual size) และปิดส่วนหัว/ท้ายกระดาษ
          </p>
        </div>
        <div class="flex gap-2">
          <a v-if="card" :href="card.urls.print" :download="`${card.name}-print-a4.png`" class="btn-secondary text-sm">ดาวน์โหลดแผ่นพิมพ์ PNG</a>
          <button type="button" class="btn-primary text-sm" :disabled="!card" @click="printSheet">
            <svg viewBox="0 0 24 24" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="M7 9V4h10v5M7 17H5a2 2 0 01-2-2v-4a2 2 0 012-2h14a2 2 0 012 2v4a2 2 0 01-2 2h-2M7 14h10v6H7z" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            พิมพ์แผ่นนี้
          </button>
        </div>
      </div>

      <div v-if="loading" class="shimmer mx-auto mt-6 aspect-[210/297] w-full max-w-[720px] rounded-2xl"></div>
      <div v-else-if="notFound" class="glass mx-auto mt-8 max-w-lg rounded-3xl p-8 text-center">
        <h2 class="text-lg font-bold">ไม่พบการ์ดใบนี้</h2>
        <RouterLink to="/" class="btn-primary mt-4 text-sm">กลับหน้าแรก</RouterLink>
      </div>
      <div v-else-if="error" class="glass mx-auto mt-8 max-w-lg rounded-3xl p-8 text-center text-rose-200">
        {{ error }}
        <button type="button" class="btn-secondary mt-4 text-sm" @click="loadCard(route.params.id)">ลองใหม่</button>
      </div>
      <div v-else-if="card" class="mt-6 flex justify-center">
        <div class="overflow-hidden rounded-xl bg-white shadow-2xl ring-1 ring-white/20">
          <img :src="card.urls.print" :alt="`แผ่นพิมพ์การ์ด ${card.name} ขนาด A4`" class="block w-full max-w-[760px]" />
        </div>
      </div>
    </div>

    <!-- Print-only sheet -->
    <div v-if="card" class="print-sheet hidden">
      <img :src="card.urls.print" :alt="`แผ่นพิมพ์การ์ด ${card.name}`" />
    </div>
  </div>
</template>

<style>
@media print {
  html,
  body,
  #app {
    margin: 0 !important;
    padding: 0 !important;
    width: 210mm;
    height: 297mm;
    overflow: hidden;
  }
  .print-sheet {
    display: block !important;
    width: 210mm;
    height: 297mm;
  }
  .print-sheet img {
    display: block;
    width: 210mm;
    height: 297mm;
    object-fit: contain;
  }
}
</style>
