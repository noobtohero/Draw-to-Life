import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cropRgba,
  encodePng,
  findOpaqueBounds,
  removePaperBackground,
} from '../src/services/background-removal.js';

function createImage({ width = 40, height = 40, paper = [250, 250, 245], ink = [20, 20, 20], box }) {
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      const inside = x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;
      const [r, g, b] = inside ? ink : paper;
      rgba[offset] = r;
      rgba[offset + 1] = g;
      rgba[offset + 2] = b;
      rgba[offset + 3] = 255;
    }
  }
  return { rgba, width, height };
}

test('the paper background is removed while the drawing stays opaque', () => {
  const { rgba, width, height } = createImage({ box: { x: 10, y: 10, width: 20, height: 20 } });
  const result = removePaperBackground(rgba, width, height);

  assert.equal(result.removedAll, false);
  // The top-left corner is paper and becomes transparent.
  assert.equal(result.data[3], 0);

  const centreOffset = (Math.floor(result.height / 2) * result.width + Math.floor(result.width / 2)) * 4;
  assert.ok(result.data[centreOffset + 3] > 200, 'the drawing should stay opaque');
});

test('white areas inside the drawing are not erased', () => {
  const { rgba, width, height } = createImage({
    box: { x: 10, y: 10, width: 20, height: 20 },
  });

  // Paint a white square in the middle of the ink box: it is enclosed by the
  // drawing, so it must survive the paper removal.
  for (let y = 16; y < 24; y += 1) {
    for (let x = 16; x < 24; x += 1) {
      const offset = (y * width + x) * 4;
      rgba[offset] = 255;
      rgba[offset + 1] = 255;
      rgba[offset + 2] = 255;
    }
  }

  const result = removePaperBackground(rgba, width, height);
  const whiteOffset = (20 * width + 20) * 4;
  assert.ok(result.data[whiteOffset + 3] > 200, 'enclosed white pixels should stay opaque');
});

test('an image without a detectable drawing is reported', () => {
  const { rgba, width, height } = createImage({
    box: { x: 0, y: 0, width: 0, height: 0 },
  });
  const result = removePaperBackground(rgba, width, height);
  assert.equal(result.removedAll, true);
});

test('the opaque bounds of a transparent image are found and cropped', () => {
  const rgba = Buffer.alloc(10 * 10 * 4);
  for (let y = 3; y < 7; y += 1) {
    for (let x = 4; x < 8; x += 1) {
      const offset = (y * 10 + x) * 4;
      rgba[offset] = 10;
      rgba[offset + 1] = 10;
      rgba[offset + 2] = 10;
      rgba[offset + 3] = 255;
    }
  }

  const bounds = findOpaqueBounds(rgba, 10, 10);
  assert.deepEqual(bounds, { left: 4, top: 3, right: 7, bottom: 6 });

  const cropped = cropRgba(rgba, 10, 10, bounds);
  assert.equal(cropped.width, 4);
  assert.equal(cropped.height, 4);
});

test('raw pixels are encoded as a PNG buffer', async () => {
  const { rgba, width, height } = createImage({ box: { x: 5, y: 5, width: 10, height: 10 } });
  const png = await encodePng(rgba, width, height);
  assert.equal(png.subarray(1, 4).toString('ascii'), 'PNG');
});
