<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { THEME_META } from '../lib/api.js';

const props = defineProps({
  characters: { type: Array, default: () => [] },
});
const emit = defineEmits(['select']);

const canvasRef = ref(null);

const STAR_COLORS = ['#ffffff', '#ffffff', '#f7d488', '#c4b5fd', '#93c5fd'];
const STAR_COUNT = 230;
const TAU = Math.PI * 2;

let ctx = null;
let bgCanvas = null;
let rafId = 0;
let resizeObserver = null;
let width = 0;
let height = 0;
let dpr = 1;
let time = 0;
let lastFrame = 0;
let stars = [];
let images = new Map();
let drawOrder = [];
let hoverId = null;
let pointer = { x: -9999, y: -9999 };
let shootingStar = null;
let nextShootingAt = 3.5;
const reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildStars() {
  const rand = seededRandom(20261222);
  stars = Array.from({ length: STAR_COUNT }, () => ({
    x: rand(),
    y: rand(),
    r: 0.5 + rand() * 1.7,
    alpha: 0.25 + rand() * 0.65,
    phase: rand() * TAU,
    speed: 0.5 + rand() * 1.8,
    color: STAR_COLORS[Math.floor(rand() * STAR_COLORS.length)],
  }));
}

function buildBackground() {
  if (!width || !height) return;
  bgCanvas = document.createElement('canvas');
  bgCanvas.width = Math.round(width * dpr);
  bgCanvas.height = Math.round(height * dpr);
  const bctx = bgCanvas.getContext('2d');
  bctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const base = bctx.createLinearGradient(0, 0, 0, height);
  base.addColorStop(0, '#07040f');
  base.addColorStop(0.5, '#0c0722');
  base.addColorStop(1, '#070410');
  bctx.fillStyle = base;
  bctx.fillRect(0, 0, width, height);

  const nebulae = [
    { x: width * 0.22, y: height * 0.38, r: Math.max(width, height) * 0.48, color: '124, 58, 237', alpha: 0.32 },
    { x: width * 0.8, y: height * 0.24, r: Math.max(width, height) * 0.4, color: '236, 72, 153', alpha: 0.2 },
    { x: width * 0.55, y: height * 0.82, r: Math.max(width, height) * 0.45, color: '37, 99, 235', alpha: 0.24 },
    { x: width * 0.5, y: height * 0.6, r: Math.max(width, height) * 0.3, color: '247, 212, 136', alpha: 0.08 },
  ];
  for (const n of nebulae) {
    const g = bctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, n.r);
    g.addColorStop(0, `rgba(${n.color}, ${n.alpha})`);
    g.addColorStop(0.55, `rgba(${n.color}, ${n.alpha * 0.35})`);
    g.addColorStop(1, `rgba(${n.color}, 0)`);
    bctx.fillStyle = g;
    bctx.fillRect(0, 0, width, height);
  }

  // Faint orbital ellipses.
  const m = metrics();
  bctx.strokeStyle = 'rgba(247, 212, 136, 0.09)';
  bctx.lineWidth = 1;
  for (const factor of [0.62, 0.86, 1.02]) {
    bctx.beginPath();
    bctx.ellipse(m.cx, m.cy, m.rx * factor, m.ry * factor, 0, 0, TAU);
    bctx.stroke();
  }
  bctx.strokeStyle = 'rgba(196, 181, 253, 0.07)';
  bctx.beginPath();
  bctx.ellipse(m.cx, m.cy, m.rx * 0.3, m.ry * 0.3, 0, 0, TAU);
  bctx.stroke();
}

function metrics() {
  return {
    cx: width / 2,
    cy: height * 0.64,
    rx: Math.min(width * 0.4, 640),
    ry: Math.min(height * 0.24, 250),
    baseSize: Math.max(92, Math.min(Math.min(width, height) * 0.21, 200)),
  };
}

function resize() {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  width = Math.max(1, rect.width);
  height = Math.max(1, rect.height);
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  buildBackground();
}

function syncImages() {
  const next = new Map();
  for (const card of props.characters) {
    const url = card.urls?.character || card.urls?.art;
    if (!url) continue;
    const existing = images.get(url);
    if (existing) {
      next.set(url, existing);
      continue;
    }
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    const entry = { img, loaded: false };
    img.onload = () => {
      entry.loaded = true;
    };
    next.set(url, entry);
  }
  images = next;
}

function computePositions(t) {
  const n = props.characters.length;
  const m = metrics();
  const list = props.characters.map((card, i) => {
    const speed = 0.055 + (i % 3) * 0.013;
    const direction = i % 2 === 0 ? 1 : -1;
    const angle = (i / n) * TAU + direction * t * speed + 0.4;
    const radiusFactor = 0.78 + ((i * 37) % 11) / 50;
    const depth = Math.sin(angle);
    const bob = Math.sin(t * 1.15 + i * 1.7) * 6;
    const x = m.cx + Math.cos(angle) * m.rx * radiusFactor;
    const y = m.cy + Math.sin(angle) * m.ry * radiusFactor + bob;
    const scale = 0.58 + 0.52 * ((depth + 1) / 2);
    return { card, x, y, depth, scale, index: i };
  });
  list.sort((a, b) => a.depth - b.depth);
  return { list, baseSize: m.baseSize };
}

function draw(t, dt) {
  if (!ctx) return;
  ctx.clearRect(0, 0, width, height);
  if (bgCanvas) ctx.drawImage(bgCanvas, 0, 0, width, height);

  // Twinkling stars.
  for (const star of stars) {
    const twinkle = 0.62 + 0.38 * Math.sin(t * star.speed + star.phase);
    ctx.globalAlpha = star.alpha * twinkle;
    ctx.fillStyle = star.color;
    ctx.beginPath();
    ctx.arc(star.x * width, star.y * height, star.r, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Shooting star.
  if (!reducedMotion) {
    if (!shootingStar && t > nextShootingAt) {
      shootingStar = {
        x: width * (0.15 + Math.random() * 0.55),
        y: height * (0.05 + Math.random() * 0.3),
        vx: 620 + Math.random() * 260,
        vy: 170 + Math.random() * 120,
        life: 0,
        maxLife: 0.95,
      };
      nextShootingAt = t + 5 + Math.random() * 5;
    }
    if (shootingStar) {
      shootingStar.life += dt;
      shootingStar.x += shootingStar.vx * dt;
      shootingStar.y += shootingStar.vy * dt;
      const fade = 1 - shootingStar.life / shootingStar.maxLife;
      if (fade <= 0) {
        shootingStar = null;
      } else {
        const tailX = shootingStar.x - shootingStar.vx * 0.12;
        const tailY = shootingStar.y - shootingStar.vy * 0.12;
        const gradient = ctx.createLinearGradient(tailX, tailY, shootingStar.x, shootingStar.y);
        gradient.addColorStop(0, 'rgba(255,255,255,0)');
        gradient.addColorStop(1, `rgba(255,240,200,${0.9 * fade})`);
        ctx.strokeStyle = gradient;
        ctx.lineWidth = 2.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(shootingStar.x, shootingStar.y);
        ctx.stroke();
      }
    }
  }

  const { list, baseSize } = computePositions(t);
  drawOrder = [];

  for (const item of list) {
    const { card, x, y, depth, scale } = item;
    const theme = THEME_META[card.theme] || THEME_META.void;
    const url = card.urls?.character || card.urls?.art;
    const entry = url ? images.get(url) : null;
    const box = baseSize * 1.28 * scale;
    const isHovered = hoverId === card.id;
    const depthAlpha = 0.7 + 0.3 * ((depth + 1) / 2);

    // Soft nebula glow behind the character.
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const glowRadius = box * (isHovered ? 0.95 : 0.78);
    const glow = ctx.createRadialGradient(x, y, 0, x, y, glowRadius);
    const glowAlpha = (isHovered ? 0.5 : 0.34) * depthAlpha;
    glow.addColorStop(0, hexToRgba(theme.accent, glowAlpha));
    glow.addColorStop(0.55, hexToRgba(theme.accent, glowAlpha * 0.35));
    glow.addColorStop(1, hexToRgba(theme.accent, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, glowRadius, 0, TAU);
    ctx.fill();
    ctx.restore();

    // Character art, fitted inside a square box preserving aspect ratio.
    let drawW = box;
    let drawH = box;
    if (entry?.loaded) {
      const img = entry.img;
      const fit = Math.min(box / img.naturalWidth, box / img.naturalHeight);
      drawW = img.naturalWidth * fit;
      drawH = img.naturalHeight * fit;
      ctx.save();
      ctx.globalAlpha = depthAlpha;
      if (isHovered) {
        ctx.shadowColor = hexToRgba(theme.accent, 0.85);
        ctx.shadowBlur = 26;
      }
      ctx.drawImage(img, x - drawW / 2, y - drawH / 2, drawW, drawH);
      ctx.restore();
    } else {
      // Placeholder star while the image loads.
      ctx.save();
      ctx.globalAlpha = depthAlpha * 0.8;
      ctx.fillStyle = theme.accent;
      drawSparkle(ctx, x, y, box * 0.22);
      ctx.restore();
    }

    drawOrder.push({ id: card.id, x, y, halfW: Math.max(drawW, box * 0.6) / 2, halfH: Math.max(drawH, box * 0.6) / 2, card });
  }

  // Hover label.
  if (hoverId) {
    const hit = [...drawOrder].reverse().find((item) => item.id === hoverId);
    if (hit) {
      const label = hit.card.name;
      ctx.save();
      ctx.font = '600 15px Kanit, sans-serif';
      const textWidth = ctx.measureText(label).width;
      const pillW = textWidth + 28;
      const pillH = 32;
      const px = hit.x - pillW / 2;
      const py = Math.max(8, hit.y - hit.halfH - pillH - 10);
      ctx.fillStyle = 'rgba(7, 4, 15, 0.86)';
      ctx.strokeStyle = 'rgba(247, 212, 136, 0.65)';
      ctx.lineWidth = 1;
      roundRect(ctx, px, py, pillW, pillH, 16);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fff3d1';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, hit.x, py + pillH / 2 + 1);
      ctx.restore();
    }
  }
}

function drawSparkle(context, x, y, size) {
  context.beginPath();
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * TAU - Math.PI / 2;
    const radius = i % 2 === 0 ? size : size * 0.36;
    const px = x + Math.cos(angle) * radius;
    const py = y + Math.sin(angle) * radius;
    if (i === 0) context.moveTo(px, py);
    else context.lineTo(px, py);
  }
  context.closePath();
  context.fill();
}

function roundRect(context, x, y, w, h, r) {
  context.beginPath();
  context.moveTo(x + r, y);
  context.arcTo(x + w, y, x + w, y + h, r);
  context.arcTo(x + w, y + h, x, y + h, r);
  context.arcTo(x, y + h, x, y, r);
  context.arcTo(x, y, x + w, y, r);
  context.closePath();
}

function hexToRgba(hex, alpha) {
  const value = hex.replace('#', '');
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function hitTest(px, py) {
  for (let i = drawOrder.length - 1; i >= 0; i--) {
    const item = drawOrder[i];
    if (Math.abs(px - item.x) <= item.halfW && Math.abs(py - item.y) <= item.halfH) return item;
  }
  return null;
}

function onPointerMove(event) {
  const rect = canvasRef.value.getBoundingClientRect();
  pointer = { x: event.clientX - rect.left, y: event.clientY - rect.top };
  const hit = hitTest(pointer.x, pointer.y);
  hoverId = hit?.id ?? null;
  canvasRef.value.style.cursor = hit ? 'pointer' : 'default';
}

function onPointerLeave() {
  pointer = { x: -9999, y: -9999 };
  hoverId = null;
  if (canvasRef.value) canvasRef.value.style.cursor = 'default';
}

function onClick(event) {
  const rect = canvasRef.value.getBoundingClientRect();
  const hit = hitTest(event.clientX - rect.left, event.clientY - rect.top);
  if (hit) emit('select', hit.id);
}

function frame(now) {
  rafId = requestAnimationFrame(frame);
  if (!lastFrame) lastFrame = now;
  const dt = Math.min((now - lastFrame) / 1000, 0.05);
  lastFrame = now;
  if (!reducedMotion) time += dt;
  draw(time, dt);
}

watch(
  () => props.characters,
  () => syncImages(),
  { deep: false },
);

onMounted(() => {
  buildStars();
  syncImages();
  resize();
  resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(canvasRef.value);
  canvasRef.value.addEventListener('pointermove', onPointerMove);
  canvasRef.value.addEventListener('pointerleave', onPointerLeave);
  canvasRef.value.addEventListener('click', onClick);
  rafId = requestAnimationFrame(frame);
});

onBeforeUnmount(() => {
  cancelAnimationFrame(rafId);
  resizeObserver?.disconnect();
  const canvas = canvasRef.value;
  if (canvas) {
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerleave', onPointerLeave);
    canvas.removeEventListener('click', onClick);
  }
});
</script>

<template>
  <canvas ref="canvasRef" class="absolute inset-0 h-full w-full touch-manipulation" aria-label="กาแล็กซีตัวละคร" />
</template>
