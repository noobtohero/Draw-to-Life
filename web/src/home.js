import { getJson, setText } from './shared/api.js';

const DEFAULT_FEED_LIMIT = 12;
const statusElement = document.querySelector('#feed-status');
const feedElement = document.querySelector('#feed');

function renderCharacters(characters) {
  feedElement.replaceChildren();

  if (!characters.length) {
    setText(statusElement, 'ยังไม่มีตัวละครที่เผยแพร่');
    return;
  }

  setText(statusElement, `แสดง ${characters.length} ตัวละครล่าสุด`);
  for (const character of characters) {
    const item = document.createElement('li');
    item.className = 'rounded-xl border border-slate-200 p-3 dark:border-slate-800';

    const name = document.createElement('a');
    name.className = 'font-medium underline-offset-4 hover:underline';
    name.href = `/characters/${character.id}`;
    name.textContent = character.displayName ?? 'ไม่ระบุชื่อ';

    const publishedAt = document.createElement('p');
    publishedAt.className = 'text-xs text-slate-500';
    publishedAt.textContent = character.publishedAt ?? '';

    item.append(name, publishedAt);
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
    const characters = await getJson(`/api/characters/recent?limit=${limit}`);
    renderCharacters(characters);
  } catch {
    setText(statusElement, 'ฟีดตัวละครยังไม่พร้อมใช้งาน (มาใน Phase 6)');
  }
}

loadFeed();
