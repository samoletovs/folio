import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addMonths, isWorkingDay, nextWorkingDay, wholeMonthsBetween } from '../src/lib/working-days.ts';

test('calendar months clamp to the month end and count whole months consistently', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(addMonths('2026-03-31', -1), '2026-02-28');
  assert.equal(addMonths('2026-05-15', 12), '2027-05-15');
  assert.equal(addMonths('2026-11-30', 3), '2027-02-28');
  assert.equal(wholeMonthsBetween('2026-01-31', '2026-02-28'), 1);
  assert.equal(wholeMonthsBetween('2026-01-15', '2027-01-15'), 12);
  assert.equal(wholeMonthsBetween('2026-01-15', '2027-01-14'), 11);
  assert.equal(wholeMonthsBetween('2026-12-13', '2026-12-31'), 0);
  assert.throws(() => addMonths('2026-02-30', 1), /genuine/);
});

test('payouts move past weekends and Latvian public holidays', () => {
  assert.equal(nextWorkingDay('2026-12-14'), '2026-12-14', 'a working Monday stays');
  assert.equal(nextWorkingDay('2026-04-03'), '2026-04-07', 'Good Friday, the weekend and Easter Monday');
  assert.equal(nextWorkingDay('2025-05-04'), '2025-05-06', '4 May on a Sunday moves the holiday to Monday');
  assert.equal(nextWorkingDay('2028-11-18'), '2028-11-21', '18 November on a Saturday moves the holiday to Monday');
  assert.equal(nextWorkingDay('2026-06-23'), '2026-06-25', 'Midsummer');
  assert.equal(nextWorkingDay('2026-12-24'), '2026-12-28', 'Christmas and the weekend');
  assert.equal(nextWorkingDay('2026-12-31'), '2027-01-04', 'the year end, New Year and the weekend');
  assert.equal(isWorkingDay('2026-05-01'), false);
  assert.equal(isWorkingDay('2026-05-05'), true);
  assert.equal(nextWorkingDay('9998-12-31'), '9999-01-04', 'the latest supported planning date still has a payout day');
  assert.throws(() => nextWorkingDay('9999-12-31'), /supported range/, 'a payout beyond year 9999 fails clearly instead of returning a malformed date');
});
