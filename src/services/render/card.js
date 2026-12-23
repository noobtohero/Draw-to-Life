import { CARD_SPEC, THEME_IDS } from '../../config.js';
import { loadFont, measureText, textGroup, textPathMarkup, wrapText } from './text.js';

export const THEMES = Object.freeze({
  ember: {
    label: 'EMBER',
    thaiLabel: 'เพลิงพิภพ',
    tagline: 'ผู้พิทักษ์เปลวเพลิงแห่งจักรวาล',
    bg: ['#3a0d10', '#1a0508', '#080204'],
    titleBar: ['#2a090c', '#571c12'],
    artBg: ['#3d1016', '#160508'],
    glowA: '#ff7a18',
    glowB: '#ff2d55',
    accent: '#ffb347',
    trim: '#f7d488',
    ink: '#fff6e9',
    panel: '#1a070b',
    badge: ['#7a2a16', '#250709'],
  },
  tide: {
    label: 'TIDE',
    thaiLabel: 'วารีนิรันดร์',
    tagline: 'เจ้าแห่งคลื่นดาราสมุทรลึก',
    bg: ['#082a4a', '#041428', '#01060f'],
    titleBar: ['#07223c', '#0e4068'],
    artBg: ['#0a3358', '#041020'],
    glowA: '#22d3ee',
    glowB: '#3b82f6',
    accent: '#7dd3fc',
    trim: '#cfe8ff',
    ink: '#f0f9ff',
    panel: '#04111f',
    badge: ['#0f4b70', '#041625'],
  },
  verdant: {
    label: 'VERDANT',
    thaiLabel: 'พงไพรนิรันดร์',
    tagline: 'ภูตพฤกษาผู้พิทักษ์ผืนป่า',
    bg: ['#0a3323', '#051a11', '#010805'],
    titleBar: ['#08291c', '#145237'],
    artBg: ['#0d3f2b', '#04150d'],
    glowA: '#34d399',
    glowB: '#a3e635',
    accent: '#86efac',
    trim: '#e6f5b0',
    ink: '#f3fff0',
    panel: '#05170f',
    badge: ['#145c3c', '#051c12'],
  },
  void: {
    label: 'VOID',
    thaiLabel: 'อเวจีดารา',
    tagline: 'ผู้เร้นกายจากความว่างเปล่า',
    bg: ['#241046', '#100722', '#04020b'],
    titleBar: ['#1c0c36', '#3c1b6b'],
    artBg: ['#2a1152', '#0c051c'],
    glowA: '#a855f7',
    glowB: '#ec4899',
    accent: '#d8b4fe',
    trim: '#f3d9ff',
    ink: '#fbf5ff',
    panel: '#0d0619',
    badge: ['#4a2385', '#150a2b'],
  },
});

export function isThemeId(theme) {
  return THEME_IDS.includes(theme);
}

function hashString(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function starField({ seed, count, x0, y0, x1, y1, accent, trim }) {
  const rand = mulberry32(seed);
  const parts = [];
  for (let i = 0; i < count; i++) {
    const x = x0 + rand() * (x1 - x0);
    const y = y0 + rand() * (y1 - y0);
    const r = 1.1 + rand() * 3.2;
    const opacity = (0.25 + rand() * 0.65).toFixed(2);
    const fill = rand() > 0.72 ? accent : rand() > 0.4 ? trim : '#ffffff';
    parts.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" fill="${fill}" opacity="${opacity}"/>`);
  }
  for (let i = 0; i < Math.max(3, Math.round(count / 14)); i++) {
    const x = x0 + rand() * (x1 - x0);
    const y = y0 + rand() * (y1 - y0);
    const s = 7 + rand() * 10;
    parts.push(
      `<path d="M ${x.toFixed(1)} ${(y - s).toFixed(1)} Q ${x.toFixed(1)} ${y.toFixed(1)} ${(x + s).toFixed(1)} ${y.toFixed(1)} Q ${x.toFixed(1)} ${y.toFixed(1)} ${x.toFixed(1)} ${(y + s).toFixed(1)} Q ${x.toFixed(1)} ${y.toFixed(1)} ${(x - s).toFixed(1)} ${y.toFixed(1)} Q ${x.toFixed(1)} ${y.toFixed(1)} ${x.toFixed(1)} ${(y - s).toFixed(1)} Z" fill="${trim}" opacity="0.75"/>`,
    );
  }
  return parts.join('');
}

function markerRects(markerMatrix) {
  const panel = CARD_SPEC.markerPanelSize; // 640
  const square = CARD_SPEC.markerSquareSize; // 520
  const panelX = (CARD_SPEC.width - panel) / 2; // 430
  const panelY = 1380;
  const squareX = panelX + (panel - square) / 2; // 490
  const squareY = panelY + (panel - square) / 2; // 1440
  const dataSize = square / 2; // 260
  const cell = dataSize / 5; // 52
  const dataX = squareX + square / 4;
  const dataY = squareY + square / 4;
  const cells = [];
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 5; col++) {
      if (!markerMatrix[row][col]) continue;
      cells.push(
        `<rect x="${(dataX + col * cell).toFixed(1)}" y="${(dataY + row * cell).toFixed(1)}" width="${cell.toFixed(1)}" height="${cell.toFixed(1)}" fill="#000"/>`,
      );
    }
  }
  return { panelX, panelY, squareX, squareY, dataX, dataY, dataSize, cells };
}

/**
 * Builds the full card SVG (1500x2100). All text is converted to glyph outlines via fontkit.
 * @param {object} card
 * @param {string} card.id
 * @param {string} card.name
 * @param {string} card.flavor
 * @param {string} card.theme
 * @param {number} card.hp
 * @param {number} card.atk
 * @param {number} card.markerId
 * @param {number[][]} card.markerMatrix
 * @param {string} card.artDataUri - data:image/png;base64,... of trimmed transparent art
 * @param {number} card.artWidth
 * @param {number} card.artHeight
 */
export function buildCardSvg(card) {
  const { width: W, height: H } = CARD_SPEC;
  const theme = THEMES[card.theme];
  if (!theme) throw new Error(`Unknown theme: ${card.theme}`);
  const seed = hashString(card.id);

  const thaiFontRegular = loadFont('kanitRegular');
  const thaiFontSemi = loadFont('kanitSemiBold');
  const thaiFontBlack = loadFont('kanitBlack');
  const cinzel = loadFont('cinzel', { weight: 700 });

  // --- Title (auto-fit single line, Thai or Latin) ---
  const hasThaiName = /[\u0E00-\u0E7F]/.test(card.name);
  const nameFont = hasThaiName ? loadFont('kanitBold') : cinzel;
  const nameScript = hasThaiName ? 'thai' : 'latn';
  const nameLanguage = hasThaiName ? 'th' : 'en';
  let nameSize = 108;
  const nameMaxWidth = 1130;
  while (nameSize > 54 && measureText(nameFont, card.name, { size: nameSize, script: nameScript, language: nameLanguage }) > nameMaxWidth) {
    nameSize -= 3;
  }
  let displayName = card.name;
  if (measureText(nameFont, displayName, { size: nameSize, script: nameScript, language: nameLanguage }) > nameMaxWidth) {
    while (displayName.length > 1 && measureText(nameFont, `${displayName}…`, { size: nameSize, script: nameScript, language: nameLanguage }) > nameMaxWidth) {
      displayName = displayName.slice(0, -1);
    }
    displayName = `${displayName}…`;
  }
  const namePaths = textPathMarkup(nameFont, displayName, { size: nameSize, script: nameScript, language: nameLanguage });
  const nameX = (W - namePaths.width) / 2;

  // --- Flavor (Thai or Latin, wrapped, max 3 lines) ---
  const flavorText = (card.flavor || '').trim() || theme.tagline;
  const flavorThai = /[\u0E00-\u0E7F]/.test(flavorText);
  const flavorFont = flavorThai ? thaiFontRegular : cinzel;
  const flavorScript = flavorThai ? 'thai' : 'latn';
  const flavorLanguage = flavorThai ? 'th' : 'en';
  const flavorSize = 40;
  const flavorLineHeight = 52;
  const flavorLines = wrapText(flavorFont, flavorText, {
    size: flavorSize,
    maxWidth: 1180,
    maxLines: 3,
    script: flavorScript,
    language: flavorLanguage,
  });
  const flavorMarkup = flavorLines
    .map((line, index) => {
      const { markup, width } = textPathMarkup(flavorFont, line, { size: flavorSize, script: flavorScript, language: flavorLanguage });
      return `<g transform="translate(${((W - width) / 2).toFixed(1)} ${1226 + index * flavorLineHeight})">${markup}</g>`;
    })
    .join('');

  // --- Theme / collector line ---
  const cardNumber = `NO. ${String(card.markerId).padStart(4, '0')}`;
  const typeLine = `${theme.label}  •  ${cardNumber}`;
  const typeLineWidth = measureText(cinzel, typeLine, { size: 34, script: 'latn', language: 'en' });
  const typeLineMarkup = textPathMarkup(cinzel, typeLine, { size: 34, script: 'latn', language: 'en' }).markup;

  // --- Stats ---
  const statBadges = [
    { key: 'HP', label: 'HP', caption: 'พลังชีวิต', value: card.hp, cx: 262, cy: 1668 },
    { key: 'ATK', label: 'ATK', caption: 'พลังโจมตี', value: card.atk, cx: 1238, cy: 1668 },
  ]
    .map((badge) => {
      const label = textPathMarkup(cinzel, badge.label, { size: 46, script: 'latn', language: 'en' });
      const valueText = String(badge.value);
      const valueSize = 116;
      const value = textPathMarkup(thaiFontBlack, valueText, { size: valueSize, script: 'latn', language: 'en' });
      const caption = textGroup(badge.caption, {
        x: badge.cx,
        y: badge.cy + 196,
        size: 34,
        thaiFont: 'kanitSemiBold',
        latinFont: 'cinzel',
        weight: 700,
        align: 'center',
        fill: theme.trim,
        opacity: 0.85,
      });
      return [
        `<circle cx="${badge.cx}" cy="${badge.cy}" r="146" fill="url(#badgeBg)" stroke="${theme.accent}" stroke-width="8"/>`,
        `<circle cx="${badge.cx}" cy="${badge.cy}" r="126" fill="none" stroke="${theme.trim}" stroke-width="3" opacity="0.65"/>`,
        `<g transform="translate(${(badge.cx - label.width / 2).toFixed(1)} ${badge.cy - 58})" fill="${theme.accent}">${label.markup}</g>`,
        `<g transform="translate(${(badge.cx - value.width / 2).toFixed(1)} ${badge.cy + 56})" fill="${theme.ink}">${value.markup}</g>`,
        caption,
      ].join('');
    })
    .join('');

  // --- Marker ---
  const marker = markerRects(card.markerMatrix);
  const markerMarkup = [
    `<rect x="${marker.panelX}" y="${marker.panelY}" width="${CARD_SPEC.markerPanelSize}" height="${CARD_SPEC.markerPanelSize}" rx="36" fill="#ffffff" stroke="${theme.trim}" stroke-width="6"/>`,
    `<rect x="${marker.squareX}" y="${marker.squareY}" width="${CARD_SPEC.markerSquareSize}" height="${CARD_SPEC.markerSquareSize}" fill="#000000"/>`,
    `<rect x="${marker.dataX}" y="${marker.dataY}" width="${marker.dataSize}" height="${marker.dataSize}" fill="#ffffff"/>`,
    ...marker.cells,
  ].join('');

  // --- Art placement ---
  const artX0 = 110;
  const artY0 = 320;
  const artW = 1280;
  const artH = 770;
  const artPadX = 40;
  const artPadTop = 26;
  const artPadBottom = 24;
  const availW = artW - artPadX * 2;
  const availH = artH - artPadTop - artPadBottom;
  const scale = Math.min(availW / card.artWidth, availH / card.artHeight);
  const drawW = card.artWidth * scale;
  const drawH = card.artHeight * scale;
  const drawX = artX0 + (artW - drawW) / 2;
  const drawY = artY0 + artH - artPadBottom - drawH;

  const artStars = starField({
    seed: seed ^ 0x9e3779b9,
    count: 44,
    x0: artX0 + 10,
    y0: artY0 + 10,
    x1: artX0 + artW - 10,
    y1: artY0 + artH - 10,
    accent: theme.accent,
    trim: theme.trim,
  });
  const bgStars = starField({
    seed,
    count: 96,
    x0: 40,
    y0: 40,
    x1: W - 40,
    y1: H - 40,
    accent: theme.accent,
    trim: theme.trim,
  });

  const caption = textGroup('COSMIC LEGENDS', {
    x: W / 2,
    y: 132,
    size: 30,
    latinFont: 'cinzel',
    weight: 700,
    align: 'center',
    fill: theme.trim,
    opacity: 0.9,
  });
  const cornerOrnament = (cx, cy) =>
    `<g opacity="0.85"><circle cx="${cx}" cy="${cy}" r="13" fill="none" stroke="${theme.trim}" stroke-width="4"/><circle cx="${cx}" cy="${cy}" r="5" fill="${theme.accent}"/></g>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0.55" y2="1">
      <stop offset="0" stop-color="${theme.bg[0]}"/>
      <stop offset="0.55" stop-color="${theme.bg[1]}"/>
      <stop offset="1" stop-color="${theme.bg[2]}"/>
    </linearGradient>
    <radialGradient id="nebA" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="${theme.glowA}" stop-opacity="0.55"/>
      <stop offset="1" stop-color="${theme.glowA}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="nebB" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="${theme.glowB}" stop-opacity="0.5"/>
      <stop offset="1" stop-color="${theme.glowB}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="titleBar" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${theme.titleBar[0]}"/>
      <stop offset="1" stop-color="${theme.titleBar[1]}"/>
    </linearGradient>
    <linearGradient id="artBg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${theme.artBg[0]}"/>
      <stop offset="1" stop-color="${theme.artBg[1]}"/>
    </linearGradient>
    <radialGradient id="artGlowA" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="${theme.glowA}" stop-opacity="0.7"/>
      <stop offset="0.55" stop-color="${theme.glowA}" stop-opacity="0.25"/>
      <stop offset="1" stop-color="${theme.glowA}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="artGlowB" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="${theme.glowB}" stop-opacity="0.55"/>
      <stop offset="1" stop-color="${theme.glowB}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="badgeBg" cx="0.35" cy="0.3" r="0.85">
      <stop offset="0" stop-color="${theme.badge[0]}"/>
      <stop offset="1" stop-color="${theme.badge[1]}"/>
    </radialGradient>
    <clipPath id="cardClip"><rect x="0" y="0" width="${W}" height="${H}" rx="0"/></clipPath>
    <clipPath id="artClip"><rect x="${artX0}" y="${artY0}" width="${artW}" height="${artH}" rx="46"/></clipPath>
  </defs>
  <g clip-path="url(#cardClip)">
    <rect width="${W}" height="${H}" fill="url(#bg)"/>
    <ellipse cx="280" cy="280" rx="640" ry="560" fill="url(#nebA)"/>
    <ellipse cx="1240" cy="1780" rx="680" ry="640" fill="url(#nebB)"/>
    <ellipse cx="1180" cy="240" rx="420" ry="340" fill="url(#nebA)" opacity="0.5"/>
    ${bgStars}

    <rect x="34" y="34" width="${W - 68}" height="${H - 68}" rx="64" fill="none" stroke="${theme.trim}" stroke-width="10" opacity="0.9"/>
    <rect x="54" y="54" width="${W - 108}" height="${H - 108}" rx="48" fill="none" stroke="${theme.accent}" stroke-width="3" opacity="0.55"/>

    <!-- Title bar -->
    <rect x="110" y="78" width="1280" height="220" rx="44" fill="url(#titleBar)" stroke="${theme.trim}" stroke-width="4"/>
    <rect x="126" y="94" width="1248" height="188" rx="34" fill="none" stroke="${theme.accent}" stroke-width="2" opacity="0.45"/>
    ${caption}
    <g transform="translate(${(nameX + 4).toFixed(1)} 256)" fill="#000000" opacity="0.45">${namePaths.markup}</g>
    <g transform="translate(${nameX.toFixed(1)} 250)" fill="${theme.ink}">${namePaths.markup}</g>

    <!-- Art window -->
    <g clip-path="url(#artClip)">
      <rect x="${artX0}" y="${artY0}" width="${artW}" height="${artH}" fill="url(#artBg)"/>
      <ellipse cx="750" cy="790" rx="590" ry="400" fill="url(#artGlowA)"/>
      <ellipse cx="470" cy="560" rx="330" ry="260" fill="url(#artGlowB)" opacity="0.7"/>
      ${artStars}
      <ellipse cx="750" cy="${artY0 + artH - 40}" rx="330" ry="34" fill="#000000" opacity="0.35"/>
      <image x="${drawX.toFixed(1)}" y="${drawY.toFixed(1)}" width="${drawW.toFixed(1)}" height="${drawH.toFixed(1)}" preserveAspectRatio="none" href="${card.artDataUri}" xlink:href="${card.artDataUri}"/>
    </g>
    <rect x="${artX0}" y="${artY0}" width="${artW}" height="${artH}" rx="46" fill="none" stroke="${theme.trim}" stroke-width="5"/>

    <!-- Flavor panel -->
    <rect x="110" y="1112" width="1280" height="232" rx="36" fill="${theme.panel}" fill-opacity="0.86" stroke="${theme.trim}" stroke-width="3" stroke-opacity="0.75"/>
    <g transform="translate(${((W - typeLineWidth) / 2).toFixed(1)} 1168)" fill="${theme.accent}">${typeLineMarkup}</g>
    <g fill="${theme.ink}" opacity="0.96">${flavorMarkup}</g>

    <!-- Stats -->
    ${statBadges}
    <line x1="396" y1="1430" x2="396" y2="1990" stroke="${theme.trim}" stroke-width="2" opacity="0.35"/>
    <line x1="1104" y1="1430" x2="1104" y2="1990" stroke="${theme.trim}" stroke-width="2" opacity="0.35"/>

    <!-- Marker -->
    ${markerMarkup}

    ${cornerOrnament(96, 96)}
    ${cornerOrnament(W - 96, 96)}
    ${cornerOrnament(96, H - 96)}
    ${cornerOrnament(W - 96, H - 96)}
  </g>
</svg>`;
}
