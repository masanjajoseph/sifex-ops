import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hawbDateError } from '../lib/hawb-dates';

test('HAWB requires both actual calendar dates, including a valid leap day', () => {
  for (const value of [
    undefined,
    '',
    '0000-01-01',
    '2026-02-29',
    '2026-04-31',
    '2026-1-1',
    '2026-01-01T00:00:00Z',
    123,
  ]) {
    assert.ok(hawbDateError({ dateReceived: value, expectedArrivalDate: '2027-01-01' }));
    assert.ok(hawbDateError({ dateReceived: '2025-01-01', expectedArrivalDate: value }));
  }
  assert.equal(hawbDateError({ dateReceived: '2028-02-29', expectedArrivalDate: '2028-02-29' }), '');
  assert.equal(hawbDateError({ dateReceived: '2026-12-31', expectedArrivalDate: '2027-01-01' }), '');
  assert.ok(hawbDateError({ dateReceived: '2027-01-01', expectedArrivalDate: '2026-12-31' }));
});
