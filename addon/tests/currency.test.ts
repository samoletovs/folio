import { test } from 'node:test';
import assert from 'node:assert/strict';
import { currencyExposure, shareBps } from '../src/lib/currency.ts';
import { parsePortfolio } from '../src/lib/portfolio.ts';
import { generatedPortfolio } from './portfolio-fixture.ts';
import { syntheticHolding } from './planning-fixture.ts';

test('currency exposure uses the owner shares exactly and never converts amounts', () => {
  const document = generatedPortfolio();
  const holdings = [
    syntheticHolding({ valueMinor: 100_000, currencies: [{ currency: 'USD', shareBps: 6_000, amountMinor: 70_000 }, { currency: 'GBP', shareBps: 1_000, amountMinor: null }] }),
    syntheticHolding({ valueMinor: 50_001, currencies: [{ currency: 'USD', shareBps: 3_333, amountMinor: null }] }),
    syntheticHolding({ status: 'sold', valueMinor: 0, facts: { costMinor: null, markMinor: null, dividendsMinor: null, realizedMinor: 1, feesMinor: null }, currencies: [{ currency: 'USD', shareBps: 10_000, amountMinor: 5 }] }),
  ];
  const summary = currencyExposure(parsePortfolio({ ...document, holdings }));
  assert.deepEqual(summary.foreign, [
    { currency: 'USD', exposureMinor: 76_665, holdings: 2, reportedMinor: 70_000, missingAmounts: 1 },
    { currency: 'GBP', exposureMinor: 10_000, holdings: 1, reportedMinor: 0, missingAmounts: 1 },
  ]);
  assert.equal(summary.totalMinor, 150_001);
  assert.equal(summary.baseMinor + summary.foreign.reduce((sum, item) => sum + item.exposureMinor, 0), summary.totalMinor, 'no value is lost or counted twice');
  assert.equal(summary.foreignShareBps, 5_778, '5,777.63 basis points round half-up');
  assert.equal(shareBps(1, 8), 1_250);
  assert.equal(shareBps(1, 3), 3_333);
  assert.equal(shareBps(2, 3), 6_667);
  assert.equal(shareBps(1, 20_000), 1, 'half a basis point rounds up');
  assert.equal(shareBps(5, 0), 0);
  assert.deepEqual(currencyExposure(parsePortfolio({ ...document, holdings: [] })), { baseCurrency: 'EUR', totalMinor: 0, baseMinor: 0, foreign: [], foreignShareBps: 0 });
});
