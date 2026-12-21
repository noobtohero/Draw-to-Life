import { getJson, setText } from './shared/api.js';

const DEFAULT_FEED_LIMIT = 12;
const statusElement = document.querySelector('#feed-status');
const feedElement = document.querySelector('#feed');

function renderCharacters(characters) {
  feedElement.replaceChildren();

  if (!characters.length) {
    setText(statusElement, 'ยังไม่มีตัวละครที่เผยแพร่ — เป็นคนแรกที่สร้าง!');
    return;
  }

  setText(statusElement, `แสดง ${characters.length} ตัวละครล่าสุด`);
  for (const character of characters) {
    const item = document.createElement('li');
    item.className = 'flex flex-col gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800';

    const link = document.createElement('a');
    link.className = 'flex flex-col gap-2';
    link.href = `/characters/${character.id}`;

    if (character.imageUrl) {
      const image = document.createElement('img');
      image.src = character.imageUrl;
      image.alt = character.displayName ?? 'ตัวละคร';
      image.loading = 'lazy';
      image.className = 'aspect-square w-full rounded-lg bg-white object-contain';
      link.append(image);
    }

    const name = document.createElement('span');
    name.className = 'text-sm font-medium';
    name.textContent = character.displayName ?? 'ไม่ระบุชื่อ';

    const publishedAt = document.createElement('span');
    publishedAt.className = 'text-xs text-slate-500';
    publishedAt.textContent = character.publishedAt
      ? new Date(character.publishedAt).toLocaleDateString('th-TH')
      : '';

    link.append(name, publishedAt);
    item.append(link);
    feedElement.append(item);
  }
}

async function loadFeed() {
  let limit = DEFAULT_FEED_LIMIT;
  try {
    const config = await getJson('/api/config');
    limit = config.homeRecentCharactersLimit ?? DEFAULT_FEED_LIMIT;
  } catch {
    // The feed limit is only a display detail; fall back to the default.
  }

  try {
    const { characters } = await getJson(`/api/characters/recent?limit=${limit}`);
    renderCharacters(characters);
  } catch (error) {
    setText(statusElement, `โหลดฟีดไม่สำเร็จ: ${error.message}`);
  }
}

loadFeed();
