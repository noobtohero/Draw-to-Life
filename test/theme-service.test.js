import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {
  DEFAULT_THEME,
  extractThemeFromCharacter,
  mixHex,
  resolveTheme,
} from '../src/theme-service.js';

function parseHex(hex) {
  const value = hex.replace('#', '');
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
  ];
}

async function svgPng(svg) {
  return sharp(Buffer.from(svg)).png().toBuffer();
}

test('extractThemeFromCharacter derives accent and secondary from opaque pixels', async () => {
  const red = await svgPng(`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80">
    <rect width="80" height="80" fill="none"/>
    <rect x="10" y="10" width="60" height="60" fill="#e63946"/>
  </svg>`);
  const redTheme = await extractThemeFromCharacter(red);
  const [r, g, b] = parseHex(redTheme.accent);
  assert.ok(r > g && r > b, `red accent expected, got ${redTheme.accent}`);
  assert.match(redTheme.accentLight, /^#[0-9a-f]{6}$/);
  assert.match(redTheme.accentDark, /^#[0-9a-f]{6}$/);
  assert.notEqual(redTheme.accentLight, redTheme.accent);

  const twoTone = await svgPng(`<svg xmlns="http://www.w3.org/2000/svg" width="120" height="100">
    <rect width="120" height="100" fill="none"/>
    <rect x="0" y="0" width="80" height="100" fill="#2a9d8f"/>
    <rect x="80" y="0" width="40" height="100" fill="#e76f51"/>
  </svg>`);
  const twoToneTheme = await extractThemeFromCharacter(twoTone);
  const [ar, ag, ab] = parseHex(twoToneTheme.accent);
  assert.ok(ag > ar && ag > ab, `teal accent expected, got ${twoToneTheme.accent}`);
  const [sr, sg, sb] = parseHex(twoToneTheme.secondary);
  assert.ok(sr > sg && sb < sr, `orange secondary expected, got ${twoToneTheme.secondary}`);

  const first = await extractThemeFromCharacter(twoTone);
  const second = await extractThemeFromCharacter(twoTone);
  assert.deepEqual(first, second);
});

test('extractThemeFromCharacter ignores transparent pixels and falls back for grayscale', async () => {
  const ghost = await svgPng(`<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60">
    <rect width="60" height="60" fill="#ff00ff" fill-opacity="0.1"/>
    <circle cx="30" cy="30" r="20" fill="#1d4ed8"/>
  </svg>`);
  const ghostTheme = await extractThemeFromCharacter(ghost);
  const [r, g, b] = parseHex(ghostTheme.accent);
  assert.ok(b > r && b > g, `blue accent expected, got ${ghostTheme.accent}`);

  const gray = await svgPng(`<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60">
    <rect width="60" height="60" fill="#f8f8f8"/>
    <circle cx="30" cy="30" r="20" fill="#333333"/>
  </svg>`);
  assert.deepEqual(await extractThemeFromCharacter(gray), DEFAULT_THEME);

  const empty = await svgPng(`<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40">
    <rect width="40" height="40" fill="none"/>
  </svg>`);
  assert.deepEqual(await extractThemeFromCharacter(empty), DEFAULT_THEME);
});

test('resolveTheme fills missing fields and mixHex blends colors', () => {
  assert.deepEqual(resolveTheme(null), DEFAULT_THEME);
  assert.equal(resolveTheme({ accent: '#123456' }).accent, '#123456');
  assert.equal(resolveTheme({ accent: '#123456' }).secondary, DEFAULT_THEME.secondary);
  assert.equal(mixHex('#000000', '#ffffff', 0.5), '#808080');
  assert.equal(mixHex('#ff0000', '#00ff00', 0), '#ff0000');
});
