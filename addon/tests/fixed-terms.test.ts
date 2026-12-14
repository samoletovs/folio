import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maturityLadder, termInterest, termPayments } from '../src/lib/fixed-terms.ts';
import { parsePortfolio } from '../src/lib/portfolio.ts';
import { generatedPortfolio } from './portfolio-fixture.ts';
import { syntheticHolding, syntheticTerm } from './planning-fixture.ts';

test('contractual interest matches published savings-bond examples for 1,000.00', () => {
  for (const [termMonths, rateBps, cents] of [[3, 275, 688n], [6, 310, 1550n], [12, 330, 3300n], [60, 390, 19_500n], [84, 405, 28_350n]] as const) {
    assert.equal(termInterest(100_000, { termMonths, rateBps }), cents, `${termMonths} months at ${rateBps} bps`);
  }
  assert.equal(termInterest(100, { termMonths: 1, rateBps: 600 }), 1n, 'half a minor unit rounds up');
  assert.equal(termInterest(99, { termMonths: 1, rateBps: 600 }), 0n, 'less than half rounds down');
});

test('long terms pay interest yearly and the principal once, on working days', () => {
  const payments = termPayments(100_000, syntheticTerm({ issueDate: '2026-02-28', maturityDate: '2029-02-28', termMonths: 36, rateBps: 400 }));
  assert.deepEqual(payments, [
    { date: '2027-02-28', payoutDate: '2027-03-01', principalMinor: 0, interestMinor: 4000 },
    { date: '2028-02-28', payoutDate: '2028-02-28', principalMinor: 0, interestMinor: 4000 },
    { date: '2029-02-28', payoutDate: '2029-02-28', principalMinor: 100_000, interestMinor: 4000 },
  ]);
  assert.equal(payments.reduce((sum, payment) => sum + payment.interestMinor, 0), Number(termInterest(100_000, { termMonths: 36, rateBps: 400 })));
});

test('the ladder sorts payouts, separates matured and due-soon terms and groups upcoming months', () => {
  const document = generatedPortfolio();
  const dueSoon = syntheticHolding({ name: 'Synthetic due soon', valueMinor: 200_000, fixedTerm: syntheticTerm({ issueDate: '2026-06-24', maturityDate: '2026-12-24', termMonths: 6, rateBps: 300 }) });
  const later = syntheticHolding({ name: 'Synthetic later', kind: 'cash', valueMinor: 300_000, fixedTerm: syntheticTerm({ issueDate: '2026-06-30', maturityDate: '2027-06-30', termMonths: 12, rateBps: 250 }) });
  const matured = syntheticHolding({ name: 'Synthetic matured', fixedTerm: syntheticTerm({ issueDate: '2026-05-30', maturityDate: '2026-11-30', termMonths: 6 }) });
  const mismatched = syntheticHolding({ name: 'Synthetic mismatch', fixedTerm: syntheticTerm({ issueDate: '2026-01-15', maturityDate: '2028-01-17', termMonths: 12 }) });
  const sold = syntheticHolding({ status: 'sold', valueMinor: 0, facts: { costMinor: null, markMinor: null, dividendsMinor: null, realizedMinor: 100, feesMinor: null }, fixedTerm: syntheticTerm() });
  const ladder = maturityLadder(parsePortfolio({ ...document, holdings: [...document.holdings, later, sold, dueSoon, matured, mismatched] }), '2026-12-14');
  assert.deepEqual(ladder.rows.map((row) => [row.holding.name, row.payoutDate, row.state, row.daysToPayout]), [
    ['Synthetic matured', '2026-11-30', 'matured', -14],
    ['Synthetic due soon', '2026-12-28', 'due-soon', 14],
    ['Synthetic later', '2027-06-30', 'running', 198],
    ['Synthetic mismatch', '2028-01-17', 'running', 399],
  ]);
  assert.deepEqual(ladder.rows.map((row) => row.termMatches), [true, true, true, false]);
  assert.deepEqual(ladder.months, [
    { month: '2026-12', principalMinor: 200_000, interestMinor: 3000, payments: 1 },
    { month: '2027-06', principalMinor: 300_000, interestMinor: 7500, payments: 1 },
    { month: '2028-01', principalMinor: 100_000, interestMinor: 3000, payments: 1 },
  ]);
  assert.deepEqual([ladder.principalMinor, ladder.upcomingInterestMinor, ladder.dueSoon, ladder.matured], [700_000, 13_500, 1, 1]);
});

test('documents whose contractual interest leaves the safe range are rejected', () => {
  const document = generatedPortfolio();
  const huge = syntheticHolding({ valueMinor: Number.MAX_SAFE_INTEGER - 300, fixedTerm: syntheticTerm({ rateBps: 10_000 }) });
  assert.throws(() => parsePortfolio({ ...document, holdings: [huge] }), /supported currency range/);
});
