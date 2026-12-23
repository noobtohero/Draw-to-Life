import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { ROOT_DIR } from '../src/config.js';
import { markerMatrix } from '../src/services/marker.js';
import { normalizeArt, renderCardPng, renderPrintSheet, renderThumb } from '../src/services/render/index.js';

const OUT_DIR = path.join(ROOT_DIR, 'docs', 'mockups');

const PALETTES = {
  ember: { body: ['#ffb347', '#ff5f1f', '#c81d25'], belly: '#ffe2b8', horn: '#fff0c2', glow: '#ffd166' },
  tide: { body: ['#7dd3fc', '#2b8ef0', '#1e3a8a'], belly: '#dbeafe', horn: '#e0f2fe', glow: '#67e8f9' },
  verdant: { body: ['#bef264', '#34d399', '#047857'], belly: '#ecfccb', horn: '#fef9c3', glow: '#a7f3d0' },
  void: { body: ['#e9d5ff', '#a855f7', '#4c1d95'], belly: '#f3e8ff', horn: '#fce7f3', glow: '#f0abfc' },
};

function creatureSvg(theme) {
  const p = PALETTES[theme];
  const sparkle = (x, y, s, fill) =>
    `<path d="M ${x} ${y - s} Q ${x} ${y} ${x + s} ${y} Q ${x} ${y} ${x} ${y + s} Q ${x} ${y} ${x - s} ${y} Q ${x} ${y} ${x} ${y - s} Z" fill="${fill}" opacity="0.9"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900" viewBox="0 0 900 900">
    <defs>
      <radialGradient id="body" cx="0.38" cy="0.28" r="0.85">
        <stop offset="0" stop-color="${p.body[0]}"/>
        <stop offset="0.55" stop-color="${p.body[1]}"/>
        <stop offset="1" stop-color="${p.body[2]}"/>
      </radialGradient>
      <radialGradient id="glow" cx="0.5" cy="0.5" r="0.5">
        <stop offset="0" stop-color="${p.glow}" stop-opacity="0.7"/>
        <stop offset="1" stop-color="${p.glow}" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <ellipse cx="450" cy="760" rx="250" ry="42" fill="#000" opacity="0.22"/>
    <circle cx="450" cy="470" r="360" fill="url(#glow)" opacity="0.55"/>
    <!-- tail -->
    <path d="M 640 640 Q 800 640 820 500 Q 830 430 770 450 Q 760 540 640 560 Z" fill="${p.body[2]}"/>
    <path d="M 790 450 L 850 400 L 800 500 Z" fill="${p.horn}"/>
    <!-- wings -->
    <path d="M 250 420 Q 60 300 90 170 Q 200 240 290 330 Z" fill="${p.body[2]}" opacity="0.92"/>
    <path d="M 650 420 Q 840 300 810 170 Q 700 240 610 330 Z" fill="${p.body[2]}" opacity="0.92"/>
    <!-- horns -->
    <path d="M 310 250 Q 270 130 330 90 Q 340 190 380 240 Z" fill="${p.horn}"/>
    <path d="M 590 250 Q 630 130 570 90 Q 560 190 520 240 Z" fill="${p.horn}"/>
    <!-- ears -->
    <path d="M 250 360 Q 160 260 220 230 Q 300 290 330 340 Z" fill="${p.body[1]}"/>
    <path d="M 650 360 Q 740 260 680 230 Q 600 290 570 340 Z" fill="${p.body[1]}"/>
    <!-- body -->
    <ellipse cx="450" cy="520" rx="250" ry="260" fill="url(#body)"/>
    <ellipse cx="450" cy="620" rx="150" ry="140" fill="${p.belly}" opacity="0.92"/>
    <!-- eyes -->
    <ellipse cx="360" cy="470" rx="52" ry="62" fill="#fff"/>
    <ellipse cx="540" cy="470" rx="52" ry="62" fill="#fff"/>
    <circle cx="372" cy="482" r="30" fill="#141021"/>
    <circle cx="528" cy="482" r="30" fill="#141021"/>
    <circle cx="382" cy="470" r="11" fill="#fff"/>
    <circle cx="538" cy="470" r="11" fill="#fff"/>
    <!-- cheeks -->
    <ellipse cx="280" cy="560" rx="42" ry="24" fill="#ff8fa3" opacity="0.55"/>
    <ellipse cx="620" cy="560" rx="42" ry="24" fill="#ff8fa3" opacity="0.55"/>
    <!-- smile -->
    <path d="M 400 560 Q 450 610 500 560" fill="none" stroke="#3b1d1d" stroke-width="14" stroke-linecap="round"/>
    <!-- fangs -->
    <path d="M 408 566 L 422 600 L 434 572 Z" fill="#fff"/>
    <path d="M 492 566 L 478 600 L 466 572 Z" fill="#fff"/>
    <!-- feet -->
    <ellipse cx="330" cy="770" rx="78" ry="46" fill="${p.body[2]}"/>
    <ellipse cx="570" cy="770" rx="78" ry="46" fill="${p.body[2]}"/>
    ${sparkle(150, 210, 26, p.glow)}
    ${sparkle(760, 180, 20, p.glow)}
    ${sparkle(130, 560, 16, p.horn)}
    ${sparkle(790, 660, 18, p.horn)}
  </svg>`;
}

const SAMPLES = [
  { id: 'mockember001', theme: 'ember', name: 'อัคคีมังกรไฟ', flavor: 'มังกรน้อยผู้เกิดจากประกายดาวฤดูร้อน ลมหายใจของมันจุดประกายความกล้าให้แก่เหล่าผู้กล้า', hp: 120, atk: 18, markerId: 1234 },
  { id: 'mocktide002', theme: 'tide', name: 'AQUA LEVIATHAN', flavor: 'A gentle sea serpent that rides starlit currents and guards lost dreams beneath the waves.', hp: 110, atk: 16, markerId: 42 },
  { id: 'mockverdant003', theme: 'verdant', name: 'ภูตพงไพร', flavor: 'ภูตน้อยแห่งผืนป่าดารา ผู้หล่อเลี้ยงต้นไม้ด้วยแสงจันทร์และปกป้องสัตว์ตัวน้อยเสมอ', hp: 130, atk: 14, markerId: 777 },
  { id: 'mockvoid004', theme: 'void', name: 'NEBULA WISP', flavor: 'A curious spirit woven from stardust and silence, drifting between galaxies in search of new friends.', hp: 95, atk: 21, markerId: 3000 },
];

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const sample of SAMPLES) {
    const raw = await sharp(Buffer.from(creatureSvg(sample.theme))).png().toBuffer();
    const art = await normalizeArt(raw);
    const card = {
      ...sample,
      markerMatrix: markerMatrix(sample.markerId),
      artDataUri: art.dataUri,
      artWidth: art.width,
      artHeight: art.height,
    };
    const png = await renderCardPng(card);
    const thumb = await renderThumb(png);
    fs.writeFileSync(path.join(OUT_DIR, `card-${sample.theme}.png`), png);
    fs.writeFileSync(path.join(OUT_DIR, `card-${sample.theme}-thumb.webp`), thumb);
    if (sample.theme === 'ember') {
      const print = await renderPrintSheet(png, { name: sample.name });
      fs.writeFileSync(path.join(OUT_DIR, 'print-sheet-ember.png'), print);
    }
    console.log(`rendered ${sample.theme}: ${png.length} bytes`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
