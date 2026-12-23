<script setup>
import { RouterLink, useRoute } from 'vue-router';

const route = useRoute();
const links = [
  { to: '/', label: 'หน้าแรก', name: 'home' },
  { to: '/create', label: 'สร้างการ์ด', name: 'create' },
  { to: '/scan', label: 'สแกนต่อสู้', name: 'scan' },
];

function isActive(name) {
  if (name === 'home') return route.name === 'home';
  if (name === 'create') return route.name === 'create';
  if (name === 'scan') return route.name === 'scan';
  if (name === 'card') return route.name === 'card';
  return false;
}
</script>

<template>
  <header class="no-print sticky top-0 z-50 border-b border-white/5 bg-[#07040f]/70 backdrop-blur-xl">
    <div class="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
      <RouterLink to="/" class="group flex items-center gap-2.5">
        <span class="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-violet-500/40 to-fuchsia-500/20 ring-1 ring-gold-300/50 transition group-hover:ring-gold-300">
          <svg viewBox="0 0 24 24" class="h-5 w-5 text-gold-300" fill="currentColor" aria-hidden="true">
            <path d="M12 2.5l2.2 6.1 6.3 1.4-4.8 4.3 1.3 6.2L12 17.3 7 20.5l1.3-6.2L3.5 10l6.3-1.4L12 2.5z" />
          </svg>
        </span>
        <span class="font-display text-lg font-bold tracking-widest text-gradient-gold">DRAW TO LIFE</span>
      </RouterLink>

      <nav class="flex items-center gap-1 sm:gap-2">
        <RouterLink
          v-for="link in links"
          :key="link.to"
          :to="link.to"
          class="rounded-full px-3 py-1.5 text-sm font-semibold transition sm:px-4"
          :class="
            isActive(link.name)
              ? 'bg-white/10 text-gold-300 ring-1 ring-gold-300/40'
              : 'text-white/65 hover:bg-white/5 hover:text-white'
          "
        >
          {{ link.label }}
        </RouterLink>
      </nav>
    </div>
  </header>
</template>
