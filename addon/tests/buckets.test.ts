import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bucketOverview, holdingAccess, monthlySaving } from '../src/lib/buckets.ts';
import { parsePortfolio, type Bucket } from '../src/lib/portfolio.ts';
import { generatedPortfolio } from './portfolio-fixture.ts';
import { syntheticHolding, syntheticTerm } from './planning-fixture.ts';

function simulate(fundedMinor: number, paymentMinor: number, months: number, returnBps: number) {
  let balance = fundedMinor;
  for (let month = 0; month < months; month += 1) balance = balance * (1 + returnBps / 10_000 / 12) + paymentMinor;
  return balance;
}

test('the monthly saving is the smallest whole amount that reaches the target on time', () => {
  assert.equal(monthlySaving(120_000, 0, 12, null), 10_000);
  assert.equal(monthlySaving(100, 0, 3, 0), 34, 'rounded up, so three payments reach the target');
  assert.equal(monthlySaving(100, 100, 3, null), 0);
  assert.equal(monthlySaving(5_000, 1_000, 0, null), 4_000, 'a goal this month needs the whole gap now');
  for (const [target, funded, months, rate] of [[1_200_000, 0, 12, 600], [5_000_000, 750_000, 61, 450], [999_999, 1, 7, 2_000]] as const) {
    const payment = monthlySaving(target, funded, months, rate);
    assert.ok(simulate(funded, payment, months, rate) >= target, `${payment} reaches ${target}`);
    assert.ok(simulate(funded, payment - 1, months, rate) < target, `${payment - 1} falls short of ${target}`);
  }
  assert.equal(monthlySaving(1_000_000, 990_000, 24, 600), 0, 'the assumed return closes a small gap alone');
});

test('holding access follows the kind, the status and the fixed-term exit rule', () => {
  assert.deepEqual(holdingAccess(syntheticHolding({ kind: 'cash' })), { access: 'instant', availableDate: null, priceRisk: false });
  assert.deepEqual(holdingAccess(syntheticHolding()), { access: 'days', availableDate: null, priceRisk: true });
  assert.deepEqual(holdingAccess(syntheticHolding({ fixedTerm: syntheticTerm({ maturityDate: '2027-01-16', earlyExit: 'none' }) })), { access: 'locked', availableDate: '2027-01-18', priceRisk: false });
  assert.equal(holdingAccess(syntheticHolding({ fixedTerm: syntheticTerm() })).access, 'days');
  assert.equal(holdingAccess(syntheticHolding({ kind: 'pension' })).access, 'locked');
  assert.equal(holdingAccess(syntheticHolding({ kind: 'cash', status: 'frozen' })).access, 'locked');
});

test('buckets report funding, access, cover, progress and mismatches', () => {
  const document = generatedPortfolio();
  const bucket = (id: string, changes: Partial<Bucket>): Bucket => ({ id, label: `Synthetic ${id}`, access: 'instant', targetMinor: null, targetDate: null, monthlySpendMinor: null, returnBps: null, ...changes });
  const buckets = [
    bucket('reserve', { access: 'instant', monthlySpendMinor: 200_000 }),
    bucket('dated', { access: 'days', targetMinor: 2_000_000, targetDate: '2029-06-01' }),
    bucket('long', { access: 'locked', targetDate: '2040-01-01' }),
    bucket('near', { access: 'locked', targetMinor: 100_000, targetDate: '2028-12-01' }),
    bucket('past', { access: 'instant', targetMinor: 100_000, targetDate: '2026-12-01' }),
  ];
  const holdings = [
    syntheticHolding({ kind: 'cash', valueMinor: 600_000, bucketId: 'reserve' }),
    syntheticHolding({ valueMinor: 400_000, bucketId: 'reserve', fixedTerm: syntheticTerm({ issueDate: '2026-11-15', maturityDate: '2027-05-15', termMonths: 6 }) }),
    syntheticHolding({ valueMinor: 500_000, bucketId: 'dated' }),
    syntheticHolding({ valueMinor: 300_000, bucketId: 'dated', fixedTerm: syntheticTerm({ issueDate: '2025-01-15', maturityDate: '2030-01-15', termMonths: 60, earlyExit: 'none' }) }),
    syntheticHolding({ kind: 'pension', valueMinor: 900_000, bucketId: 'long' }),
    syntheticHolding({ valueMinor: 700_000, bucketId: 'long' }),
    syntheticHolding({ valueMinor: 50_000, bucketId: 'near' }),
    syntheticHolding({ kind: 'cash', status: 'frozen', valueMinor: 10_000, bucketId: 'past' }),
    syntheticHolding({ valueMinor: 80_000 }),
    syntheticHolding({ status: 'sold', valueMinor: 0, facts: { costMinor: null, markMinor: null, dividendsMinor: null, realizedMinor: 1, feesMinor: null }, bucketId: 'reserve' }),
  ];
  const overview = bucketOverview(parsePortfolio({ ...document, holdings: [...document.holdings, ...holdings], buckets }), '2026-12-14');
  const [reserve, dated, long, near, past] = overview.buckets;
  assert.deepEqual([reserve.fundedMinor, reserve.instantMinor, reserve.daysMinor, reserve.lockedMinor, reserve.coverTenths], [1_000_000, 600_000, 400_000, 0, 50]);
  assert.deepEqual(reserve.flags, ['not-instant']);
  assert.equal(reserve.lines.length, 2, 'a sold holding is not counted');
  assert.deepEqual([dated.fundedMinor, dated.gapMinor, dated.progressPercent, dated.monthsToTarget], [800_000, 1_200_000, 40, 29]);
  assert.equal(dated.monthlySavingMinor, Math.ceil(1_200_000 / 29));
  assert.deepEqual(dated.flags, ['price-risk', 'locked', 'matures-after-goal']);
  assert.deepEqual(long.flags, [], 'long-term locked money tolerates price risk and locks');
  assert.deepEqual(near.flags, ['price-risk'], 'a dated goal within five years flags price risk even when locked');
  assert.deepEqual(past.flags, ['locked', 'frozen', 'date-passed']);
  assert.equal(past.monthlySavingMinor, null);
  assert.deepEqual([overview.unassigned.length, overview.unassignedMinor], [3, 80_300], 'the generated holdings and one synthetic holding are unassigned');
});
