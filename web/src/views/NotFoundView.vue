<template>
  <div class="mx-auto flex min-h-[70svh] max-w-lg flex-col items-center justify-center px-4 text-center">
    <p class="font-display text-7xl font-black text-gradient-gold">404</p>
    <h1 class="mt-3 text-2xl font-bold">ไม่พบหน้าที่คุณกำลังหา</h1>
    <p class="mt-2 text-sm text-white/55">ลองกลับไปหน้าแรก หรือเริ่มสร้างการ์ดใบใหม่ของคุณ</p>
    <div class="mt-6 flex flex-wrap justify-center gap-3">
      <RouterLink to="/" class="btn-primary text-sm">กลับหน้าแรก</RouterLink>
      <RouterLink to="/create" class="btn-secondary text-sm">สร้างการ์ด</RouterLink>
    </div>
  </div>
</template>
