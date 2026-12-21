import test from 'node:test';
import assert from 'node:assert/strict';
import { decode, encode } from '@msgpack/msgpack';
import { mergeCompiledTargets } from '../src/catalog-service.js';

function fakeCompiledTarget(width, height, marker) {
  return Buffer.from(encode({
    v: 2,
    dataList: [{
      targetImage: { width, height },
      trackingData: { marker },
      matchingData: { marker },
    }],
  }));
}

test('mergeCompiledTargets concatenates per-card compiled target data in order', () => {
  const first = fakeCompiledTarget(1200, 800, 'first');
  const second = fakeCompiledTarget(900, 700, 'second');
  const merged = mergeCompiledTargets([first, second]);
  assert.equal(merged.targetCount, 2);

  const decoded = decode(merged.buffer);
  assert.equal(decoded.v, 2);
  assert.equal(decoded.dataList.length, 2);
  assert.deepEqual(decoded.dataList[0].targetImage, { width: 1200, height: 800 });
  assert.equal(decoded.dataList[0].trackingData.marker, 'first');
  assert.deepEqual(decoded.dataList[1].targetImage, { width: 900, height: 700 });
  assert.equal(decoded.dataList[1].matchingData.marker, 'second');
});

test('mergeCompiledTargets rejects empty and unsupported targets', () => {
  assert.throws(() => mergeCompiledTargets([]), /No compiled targets/);
  assert.throws(
    () => mergeCompiledTargets([Buffer.from(encode({ v: 1, dataList: [] }))]),
    /unsupported format/,
  );
  assert.throws(
    () => mergeCompiledTargets([Buffer.from(encode({
      v: 2,
      dataList: [{ targetImage: { width: 0, height: 10 } }],
    }))]),
    /missing dimensions/,
  );
  assert.throws(() => mergeCompiledTargets([Buffer.from('not msgpack')]), /unreadable/);
});