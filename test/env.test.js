import test from 'node:test';
import assert from 'node:assert/strict';
import { readBool, readEnum, readInt, readString } from '../src/env.js';

test('readString falls back when the variable is missing or blank', () => {
  assert.equal(readString('MISSING', 'fallback', {}), 'fallback');
  assert.equal(readString('MISSING', 'fallback', { MISSING: '   ' }), 'fallback');
  assert.equal(readString('NAME', 'fallback', { NAME: ' value ' }), 'value');
});

test('readInt rejects non-numeric and out-of-range values', () => {
  assert.equal(readInt('PORT', 3000, { env: {} }), 3000);
  assert.equal(readInt('PORT', 3000, { env: { PORT: '8080' } }), 8080);
  assert.throws(() => readInt('PORT', 3000, { env: { PORT: 'abc' } }), /PORT must be an integer/);
  assert.throws(
    () => readInt('PORT', 3000, { min: 1, max: 65535, env: { PORT: '70000' } }),
    /between 1 and 65535/,
  );
});

test('readBool accepts the common truthy and falsy spellings', () => {
  assert.equal(readBool('FLAG', true, { env: {} }), true);
  assert.equal(readBool('FLAG', false, { env: { FLAG: 'true' } }), true);
  assert.equal(readBool('FLAG', true, { env: { FLAG: 'off' } }), false);
  assert.throws(() => readBool('FLAG', false, { env: { FLAG: 'maybe' } }), /must be a boolean/);
});

test('readEnum only accepts the allowed values', () => {
  assert.equal(readEnum('MODE', 'heuristic', ['heuristic', 'ml'], { env: {} }), 'heuristic');
  assert.equal(readEnum('MODE', 'heuristic', ['heuristic', 'ml'], { env: { MODE: 'ml' } }), 'ml');
  assert.throws(
    () => readEnum('MODE', 'heuristic', ['heuristic', 'ml'], { env: { MODE: 'other' } }),
    /MODE must be one of heuristic, ml/,
  );
});
