import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { decode } from '@msgpack/msgpack';
import { MARKER_SOURCE, MARKER_TARGET } from '../src/config.js';
import sharp from 'sharp';

test('compiled marker target exists, is current MindAR format, and matches the marker aspect', async () => {
  const buffer = await readFile(MARKER_TARGET);
  assert.ok(buffer.length > 100_000, 'compiled target looks empty');

  const content = decode(new Uint8Array(buffer));
  assert.equal(content.v, 2, 'unexpected MindAR data version');
  assert.equal(content.dataList.length, 1);
  const [target] = content.dataList;

  const marker = await sharp(MARKER_SOURCE).metadata();
  assert.equal(target.targetImage.width, marker.width);
  assert.equal(target.targetImage.height, marker.height);
  assert.ok(target.trackingData, 'tracking data missing');
  assert.ok(target.matchingData, 'matching data missing');
});
