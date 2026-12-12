import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyPortfolio, parsePortfolio, portfolioSnapshot, replaceAccountHoldings, seedPortfolioPolicy, totalValue, unknownFacts, type LocalHolding } from '../src/lib/portfolio.ts';
import { evaluatePolicy } from '../src/lib/evaluation.ts';
import { generatedPortfolio } from './portfolio-fixture.ts';

test('standalone portfolio works without SDK, accounts, credentials or a policy', () => {
  assert.deepEqual(emptyPortfolio('EUR'), { version: 2, baseCurrency: 'EUR', accounts: [], holdings: [], snapshots: [], policy: null });
  const document = generatedPortfolio();
  const snapshot = portfolioSnapshot(parsePortfolio(document));
  assert.equal(snapshot.holdings.length, document.holdings.length);
  assert.equal(snapshot.holdings[0].valueMinor, document.holdings[0].valueMinor);
  assert.equal(totalValue(document.holdings), 300);
  assert.deepEqual(snapshot.issues, []);
});

test('strict documents reject invalid accounts, duplicate identities, currencies and unsafe values', () => {
  const document = generatedPortfolio();
  for (const bad of [
    { ...document, version: 3 }, { ...document, baseCurrency: 'INVALID' },
    { ...document, unexpected: 'not printed' }, { ...document, accounts: [...document.accounts, document.accounts[0]] },
    { ...document, holdings: [{ ...document.holdings[0], accountId: 'absent' }] },
    { ...document, holdings: [document.holdings[0], document.holdings[0]] },
    { ...document, holdings: [{ ...document.holdings[0], valueMinor: -1 }] },
    { ...document, holdings: [{ ...document.holdings[0], valueMinor: Number.NaN }] },
    { ...document, holdings: [{ ...document.holdings[0], asOfDate: '2026-02-30' }] },
    { ...document, holdings: [{ ...document.holdings[1], units: '1' }] },
    { ...document, holdings: [{ ...document.holdings[0], units: '1e3' }] },
    { ...document, holdings: document.holdings.map((holding) => ({ ...holding, valueMinor: Number.MAX_SAFE_INTEGER })) },
    { ...document, holdings: new Array(1) },
  ]) assert.throws(() => parsePortfolio(bad));
});

test('recorded snapshots are independent of subsequent current-account changes', () => {
  const document = generatedPortfolio();
  document.snapshots.push({ id: 'generated-snapshot', label: 'Generated archive', recordedAt: new Date().toISOString(), accounts: document.accounts, holdings: document.holdings });
  const validated = parsePortfolio(document);
  validated.holdings[0].valueMinor += 100;
  validated.accounts[0].name = 'Changed current name';
  assert.equal(validated.snapshots[0].holdings[0].valueMinor, document.holdings[0].valueMinor);
  assert.equal(validated.snapshots[0].accounts[0].name, document.accounts[0].name);
  assert.equal(parsePortfolio({ ...validated, accounts: [], holdings: [] }).snapshots.length, 1);
});

test('repeated imports replace one account rather than doubling the portfolio', () => {
  const document = generatedPortfolio();
  const accountId = document.accounts[0].id;
  const replacement = [{ ...document.holdings[0], valueMinor: 500 }];
  const once = replaceAccountHoldings(document, accountId, replacement);
  const twice = replaceAccountHoldings(once, accountId, replacement);
  assert.deepEqual(once, twice);
  assert.deepEqual(twice.holdings.find((holding) => holding.accountId !== accountId), document.holdings[1]);
  assert.throws(() => replaceAccountHoldings(document, 'absent', []), /existing account/);
});

test('standalone adapter gates changed property classifications and preserves policy review', () => {
  const document = generatedPortfolio();
  const policy = seedPortfolioPolicy(document);
  policy.categories = [{ id: 'generated-category', label: 'Generated category', targetBps: 10_000, minimumHorizonYears: 0, acceptsContributions: true }];
  policy.goals = [{ id: 'generated-goal', label: 'Generated goal', targetDate: '2099-01-01' }];
  policy.holdings[0].categoryId = policy.categories[0].id;
  document.policy = policy;
  const valid = parsePortfolio(document);
  assert.equal(evaluatePolicy(portfolioSnapshot(valid), policy).complete, true);
  valid.holdings[0].kind = 'real-estate';
  const changed = portfolioSnapshot(valid);
  assert.equal(changed.issues[0].code, 'holding-kind-changed');
  assert.equal(evaluatePolicy(changed, policy).complete, false);
  assert.equal(seedPortfolioPolicy(valid).holdings[0].treatment, 'observe');
});

test('version 1 documents open as version 2 with every source fact unknown', () => {
  const document = generatedPortfolio();
  const legacyHoldings = document.holdings.map(({ status: _status, facts: _facts, ...holding }) => holding);
  const migrated = parsePortfolio({ ...document, version: 1, holdings: legacyHoldings, snapshots: [
    { id: 'generated-snapshot', label: 'Generated archive', recordedAt: new Date().toISOString(), accounts: document.accounts, holdings: legacyHoldings },
  ] });
  assert.equal(migrated.version, 2);
  assert.deepEqual(migrated.holdings, document.holdings);
  assert.deepEqual(migrated.snapshots[0].holdings, document.holdings);
  assert.throws(() => parsePortfolio({ ...document, version: 1 }), /holding/);
  assert.throws(() => parsePortfolio({ ...document, holdings: legacyHoldings }), /status/);
});

test('unreconciled holdings never replace an account', () => {
  const document = generatedPortfolio();
  const before = structuredClone(document);
  const accountId = document.accounts[0].id;
  const base = document.holdings[0];
  const row = (changes: Partial<LocalHolding>, facts: Partial<LocalHolding['facts']> = {}): LocalHolding =>
    ({ ...base, ...changes, facts: { ...unknownFacts(), ...facts } });
  for (const replacement of [
    row({ status: 'sold', valueMinor: 500 }, { realizedMinor: 500 }),
    row({ status: 'sold', valueMinor: 0 }),
    row({ status: 'open', valueMinor: 575 }, { markMinor: 500, dividendsMinor: 75 }),
    row({ status: 'frozen', valueMinor: 575 }, { markMinor: 500, dividendsMinor: 75 }),
    row({ status: 'open', units: '2' }, { markMinor: 0 }),
  ]) assert.throws(() => replaceAccountHoldings(document, accountId, [replacement]), /Unreconciled holding facts/, replacement.status);
  assert.deepEqual(document, before);
  const stored = structuredClone(document);
  stored.holdings[0] = row({ status: 'frozen', valueMinor: 575 }, { markMinor: 500, dividendsMinor: 75 });
  assert.throws(() => parsePortfolio(stored), /Unreconciled holding facts/, 'a stored frozen double count is rejected too');
  const frozen = row({ status: 'frozen', valueMinor: 500 }, { markMinor: 500, dividendsMinor: 75 });
  assert.deepEqual(replaceAccountHoldings(document, accountId, [frozen]).holdings.find((holding) => holding.accountId === accountId), frozen);
  const sold = row({ status: 'sold', valueMinor: 0, units: null }, { costMinor: 400, realizedMinor: 500, feesMinor: 5 });
  assert.deepEqual(replaceAccountHoldings(document, accountId, [sold]).holdings.find((holding) => holding.accountId === accountId), sold);
});

test('sold and frozen positions stay out of tradable IPS allocation', () => {
  const document = generatedPortfolio();
  const [security] = document.holdings;
  document.holdings[0] = { ...security, status: 'frozen' };
  document.holdings.push({ ...security, id: 'generated-sold', status: 'sold', valueMinor: 0, facts: { ...unknownFacts(), realizedMinor: 900 } });
  const valid = parsePortfolio(document);
  const snapshot = portfolioSnapshot(valid);
  assert.deepEqual(snapshot.holdings.map((holding) => holding.holdingId), ['generated-holding-0', 'generated-holding-1']);
  assert.deepEqual(snapshot.issues, []);
  const policy = seedPortfolioPolicy(valid);
  assert.deepEqual(policy.holdings.map((holding) => [holding.holdingId, holding.treatment]), [['generated-holding-0', 'observe'], ['generated-holding-1', 'reserve']]);
  policy.categories = [{ id: 'generated-category', label: 'Generated category', targetBps: 10_000, minimumHorizonYears: 0, acceptsContributions: true }];
  policy.goals = [{ id: 'generated-goal', label: 'Generated goal', targetDate: '2099-01-01' }];
  policy.holdings[0] = { ...policy.holdings[0], treatment: 'rebalance', categoryId: 'generated-category' };
  const tradable = portfolioSnapshot({ ...valid, policy });
  assert.deepEqual(tradable.issues.map((issue) => issue.code), ['frozen-holding-tradable']);
  assert.equal(evaluatePolicy(tradable, policy).complete, false);
  const reopened = { ...valid, policy, holdings: valid.holdings.map((holding) => holding.status === 'frozen' ? { ...holding, status: 'open' as const } : holding) };
  assert.equal(evaluatePolicy(portfolioSnapshot(reopened), policy).complete, true);
});