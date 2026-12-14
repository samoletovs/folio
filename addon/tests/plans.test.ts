import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDip, scheduleInstalments, summarisePlan } from '../src/lib/plans.ts';
import type { DipRule, Instalment } from '../src/lib/portfolio.ts';

test('a schedule splits the exact total into monthly instalments', () => {
  let id = 0;
  const schedule = scheduleInstalments('2027-01-31', 3, 100, () => `generated-${++id}`);
  assert.deepEqual(schedule.map((entry) => [entry.id, entry.dueDate, entry.plannedMinor, entry.status]), [
    ['generated-1', '2027-01-31', 34, 'planned'], ['generated-2', '2027-02-28', 33, 'planned'], ['generated-3', '2027-03-31', 33, 'planned'],
  ]);
  assert.equal(scheduleInstalments('2027-01-01', 12, 1_000_000).reduce((sum, entry) => sum + entry.plannedMinor, 0), 1_000_000);
  assert.throws(() => scheduleInstalments('2027-01-01', 0, 100), /1 to 240/);
  assert.throws(() => scheduleInstalments('2027-01-01', 3, 2), /at least one/);
});

test('a plan summary separates bought, skipped, overdue and next instalments', () => {
  const step = (id: string, dueDate: string, changes: Partial<Instalment> = {}): Instalment =>
    ({ id, dueDate, plannedMinor: 1_000, status: 'planned', doneDate: null, boughtMinor: null, ...changes });
  const summary = summarisePlan({ id: 'generated-plan', label: 'Synthetic plan', dipRule: null, instalments: [
    step('later', '2027-03-01'), step('bought', '2026-10-01', { status: 'bought', doneDate: '2026-10-02', boughtMinor: 990 }),
    step('skipped', '2026-11-01', { status: 'skipped', doneDate: '2026-11-03' }), step('overdue', '2026-12-01'), step('next', '2027-01-01'),
  ] }, '2026-12-14');
  assert.deepEqual([summary.planned, summary.bought, summary.skipped], [3, 1, 1]);
  assert.deepEqual([summary.plannedTotalMinor, summary.boughtTotalMinor, summary.remainingMinor], [5_000, 990, 3_000]);
  assert.equal(summary.next?.id, 'next');
  assert.deepEqual(summary.overdue.map((entry) => entry.id), ['overdue']);
  assert.equal(summary.dip, null);
});

test('the dip check triggers at the exact threshold and marks stale readings', () => {
  const rule = (level: string, peak: string, readingDate = '2026-12-10'): DipRule => ({ indexLabel: 'Synthetic index', triggerBps: 1_000, level, peak, readingDate });
  assert.deepEqual(checkDip(rule('4500.0', '5000.0'), '2026-12-14'), { drawdownBps: 1_000, triggered: true, triggerLevel: '4500.00', ageDays: 4, stale: false });
  assert.equal(checkDip(rule('4500.01', '5000.0'), '2026-12-14')?.triggered, false);
  const uneven = checkDip(rule('299.99', '333.33'), '2026-12-14');
  assert.deepEqual([uneven?.triggerLevel, uneven?.triggered], ['299.99', true], 'the shown trigger level really triggers');
  assert.equal(checkDip(rule('300.0', '333.33'), '2026-12-14')?.triggered, false);
  assert.equal(checkDip(rule('4000.0', '5000.0', '2026-12-07'), '2026-12-14')?.stale, false);
  assert.equal(checkDip(rule('4000.0', '5000.0', '2026-12-06'), '2026-12-14')?.stale, true);
  assert.equal(checkDip({ indexLabel: 'Synthetic index', triggerBps: 1_000, level: null, peak: null, readingDate: null }, '2026-12-14'), null);
});
