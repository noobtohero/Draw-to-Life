import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { MARKER_CHARACTER, MARKER_SOURCE } from '../src/config.js';
import {
  DEFAULT_MARKER_LABEL,
  DEFAULT_MARKER_SEED,
  MARKER_HEIGHT,
  MARKER_WIDTH,
  composeTargetArtwork,
  createMarkerPatternPng,
  createMarkerPatternSvg,
  createTargetArtworkPng,
  markerLabelFromId,
  markerSeedFromId,
} from '../src/marker-service.js';
import { DEFAULT_THEME, extractThemeFromCharacter } from '../src/theme-service.js';

test('default target artwork matches the committed sample illustration', async () => {
  const characterImage = await readFile(MARKER_CHARACTER);
  const theme = await extractThemeFromCharacter(characterImage);
  const generated = await createTargetArtworkPng({ characterImage, theme });
  const committed = await readFile(MARKER_SOURCE);
  assert.ok(generated.equals(committed));
});

test('patterns are deterministic per seed/theme and differ per experience', () => {
  const first = createMarkerPatternSvg({ seed: DEFAULT_MARKER_SEED, label: DEFAULT_MARKER_LABEL });
  const second = createMarkerPatternSvg({ seed: DEFAULT_MARKER_SEED, label: DEFAULT_MARKER_LABEL });
  assert.equal(first, second);
  assert.match(first, new RegExp(`width="${MARKER_WIDTH}" height="${MARKER_HEIGHT}"`));
  assert.match(first, new RegExp(DEFAULT_MARKER_LABEL));

  const themed = createMarkerPatternSvg({
    seed: DEFAULT_MARKER_SEED,
    label: DEFAULT_MARKER_LABEL,
    theme: { ...DEFAULT_THEME, accent: '#ff00aa' },
  });
  assert.match(themed, /#ff00aa/);

  const idA = '0123456789abcdef';
  const idB = 'fedcba9876543210';
  const patternA = createMarkerPatternSvg({ seed: markerSeedFromId(idA), label: markerLabelFromId(idA) });
  const patternB = createMarkerPatternSvg({ seed: markerSeedFromId(idB), label: markerLabelFromId(idB) });
  assert.notEqual(patternA, patternB);
  assert.match(patternA, /CARD 012345/);
  assert.match(patternB, /CARD FEDCBA/);
  assert.equal(markerSeedFromId(idA), markerSeedFromId(idA));
});

test('composeTargetArtwork blends the character into the tracking artwork', async () => {
  const pattern = await createMarkerPatternPng({ seed: DEFAULT_MARKER_SEED });
  const character = await sharp({
    create: { width: 100, height: 80, channels: 4, background: { r: 255, g: 0, b: 255, alpha: 1 } },
  }).png().toBuffer();

  const artwork = await composeTargetArtwork({
    patternImage: pattern,
    characterImage: character,
    theme: DEFAULT_THEME,
  });
  const metadata = await sharp(artwork).metadata();
  assert.equal(metadata.width, MARKER_WIDTH);
  assert.equal(metadata.height, MARKER_HEIGHT);
  assert.equal(metadata.format, 'png');
  assert.equal((await sharp(artwork).stats()).isOpaque, true);

  const { data, info } = await sharp(artwork).raw().toBuffer({ resolveWithObject: true });
  const centerOffset = (Math.round(info.height / 2) * info.width + Math.round(info.width / 2)) * info.channels;
  assert.ok(data[centerOffset] > 200, `character red at center (${data[centerOffset]})`);
  assert.ok(data[centerOffset + 1] < 80, `character green at center (${data[centerOffset + 1]})`);
  assert.ok(data[centerOffset + 2] > 200, `character blue at center (${data[centerOffset + 2]})`);
});
