import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bpsToPercentText, formatMicros, percentToBps, toMicros } from '../src/lib/decimal.ts';

test('percent and decimal text convert exactly, without binary floating point', () => {
  assert.deepEqual(['3.25', '3.3', '0.01', '100', '0'].map(percentToBps), [325, 330, 1, 10_000, 0]);
  for (const bad of ['', '3.255', '-1', '1e2', '03', '3,25', '10000']) assert.throws(() => percentToBps(bad), /percentage/, bad);
  assert.deepEqual([325, 330, 300, 1, 0, 10_000].map(bpsToPercentText), ['3.25', '3.3', '3', '0.01', '0', '100']);
  for (const bps of [1, 99, 250, 1234, 9999]) assert.equal(percentToBps(bpsToPercentText(bps)), bps, 'editing round-trips');
  assert.equal(toMicros('4500.000001'), 4_500_000_001n);
  assert.equal(formatMicros(toMicros('0.005')), '0.01', 'halves round up');
  assert.throws(() => toMicros('1e3'), /decimal/);
});
