import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AR_MARKER_CAPACITY,
  AR_MARKER_DICTIONARY,
  AR_MARKER_MAX_ID,
  HOME_RECENT_CHARACTERS_LIMIT,
  HOME_RECENT_CHARACTERS_MAX_LIMIT,
  UPLOAD_MAX_BYTES,
} from '../src/config.js';

test('the Home feed limit is configurable and capped by the server', () => {
  assert.equal(HOME_RECENT_CHARACTERS_LIMIT, 12);
  assert.equal(HOME_RECENT_CHARACTERS_MAX_LIMIT, 24);
});

test('the marker capacity is derived from the selected dictionary', () => {
  assert.equal(AR_MARKER_DICTIONARY, 'ARUCO_MIP_36h12');
  assert.equal(AR_MARKER_CAPACITY, 250);
  assert.equal(AR_MARKER_MAX_ID, AR_MARKER_CAPACITY - 1);
});

test('the upload limit defaults to 12 MiB', () => {
  assert.equal(UPLOAD_MAX_BYTES, 12 * 1024 * 1024);
});
