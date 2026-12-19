import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  DEFAULT_MARKER_LABEL,
  DEFAULT_MARKER_SEED,
  MARKER_HEIGHT,
  MARKER_WIDTH,
  createMarkerPng,
  createMarkerSvg,
  markerLabelFromId,
  markerSeedFromId,
} from '../src/marker-service.js';
import { MARKER_SOURCE } from '../src/config.js';

test('default generated marker matches the committed Phase 1 marker PNG', async () => {
  const generated = await createMarkerPng();
  const committed = await readFile(MARKER_SOURCE);
  assert.ok(generated.equals(committed));
});

test('markers are deterministic for a seed/label and differ per experience', async () => {
  const first = createMarkerSvg({ seed: DEFAULT_MARKER_SEED, label: DEFAULT_MARKER_LABEL });
  const second = createMarkerSvg({ seed: DEFAULT_MARKER_SEED, label: DEFAULT_MARKER_LABEL });
  assert.equal(first, second);
  assert.match(first, new RegExp(`width="${MARKER_WIDTH}" height="${MARKER_HEIGHT}"`));
  assert.match(first, new RegExp(DEFAULT_MARKER_LABEL));

  const idA = '0123456789abcdef';
  const idB = 'fedcba9876543210';
  const markerA = createMarkerSvg({ seed: markerSeedFromId(idA), label: markerLabelFromId(idA) });
  const markerB = createMarkerSvg({ seed: markerSeedFromId(idB), label: markerLabelFromId(idB) });
  assert.notEqual(markerA, markerB);
  assert.match(markerA, /CARD 012345/);
  assert.match(markerB, /CARD FEDCBA/);
  assert.equal(markerSeedFromId(idA), markerSeedFromId(idA));
});
