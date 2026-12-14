import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyPortfolio, parsePortfolio, portfolioSnapshot, replaceAccountHoldings, seedPortfolioPolicy, totalValue, unknownFacts, type LocalHolding } from '../src/lib/portfolio.ts';
import { evaluatePolicy } from '../src/lib/evaluation.ts';
import { generatedPortfolio } from './portfolio-fixture.ts';

test('standalone portfolio works without SDK, accounts, credentials or a policy', () => {
  assert.deepEqual(emptyPortfolio('EUR'), { version: 3, baseCurrency: 'EUR', accounts: [], holdings: [], snapshots: [], policy: null, buckets: [], plans: [] });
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
    { ...document, version: 4 }, { ...document, baseCurrency: 'INVALID' },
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

test('version 1 documents open as version 3 with every source fact unknown', () => {
  const document = generatedPortfolio();
  const legacyHoldings = document.holdings.map(({ status: _status, facts: _facts, bucketId: _bucket, fixedTerm: _term, currencies: _currencies, ...holding }) => holding);
  const { buckets: _buckets, plans: _plans, ...legacyDocument } = document;
  const migrated = parsePortfolio({ ...legacyDocument, version: 1, holdings: legacyHoldings, snapshots: [
    { id: 'generated-snapshot', label: 'Generated archive', recordedAt: new Date().toISOString(), accounts: document.accounts, holdings: legacyHoldings },
  ] });
  assert.equal(migrated.version, 3);
  assert.deepEqual(migrated.holdings, document.holdings);
  assert.deepEqual(migrated.snapshots[0].holdings, document.holdings);
  assert.deepEqual([migrated.buckets, migrated.plans], [[], []]);
  assert.throws(() => parsePortfolio({ ...legacyDocument, version: 1 }), /holding/);
  assert.throws(() => parsePortfolio({ ...document, holdings: legacyHoldings }), /status/);
});

test('version 2 documents open as version 3 and keep their strict version 2 shape', () => {
  const document = generatedPortfolio();
  const { buckets: _buckets, plans: _plans, ...legacyDocument } = document;
  const version2Holdings = document.holdings.map(({ bucketId: _bucket, fixedTerm: _term, currencies: _currencies, ...holding }) => holding);
  const migrated = parsePortfolio({ ...legacyDocument, version: 2, holdings: version2Holdings });
  assert.equal(migrated.version, 3);
  assert.deepEqual(migrated.holdings, document.holdings);
  assert.deepEqual([migrated.buckets, migrated.plans], [[], []]);
  assert.throws(() => parsePortfolio({ ...legacyDocument, version: 2, holdings: document.holdings }), /holding/, 'version 2 rows have no planning fields');
  assert.throws(() => parsePortfolio({ ...document, version: 2 }), /version 3/, 'version 2 documents have no buckets or plans');
  assert.throws(() => parsePortfolio({ ...document, holdings: version2Holdings }), /holding/, 'version 3 rows state their planning fields');
  assert.throws(() => parsePortfolio({ ...legacyDocument, version: 3 }), /buckets/, 'version 3 documents state their buckets and plans');
});

test('version 3 rejects contradictory buckets, fixed terms, currency exposure and plans', () => {
  const document = generatedPortfolio();
  const bucket = { id: 'generated-bucket', label: 'Generated reserve', access: 'instant', targetMinor: 1000, targetDate: null, monthlySpendMinor: null, returnBps: null };
  const term = { issueDate: '2030-01-15', maturityDate: '2031-01-15', termMonths: 12, rateBps: 300, earlyExit: 'days', autoReinvest: false };
  const exposure = { currency: 'USD', shareBps: 6000, amountMinor: null };
  const step = { id: 'generated-step', dueDate: '2030-02-01', plannedMinor: 100, status: 'planned', doneDate: null, boughtMinor: null };
  const dip = { indexLabel: 'Generated index', triggerBps: 1000, level: null, peak: null, readingDate: null };
  const holding = (changes: Record<string, unknown>) => ({ ...document, buckets: [bucket], holdings: [{ ...document.holdings[0], ...changes }, document.holdings[1]] });
  const plan = (changes: Record<string, unknown>) => ({ ...document, plans: [{ id: 'generated-plan', label: 'Generated plan', instalments: [step], dipRule: null, ...changes }] });
  const valid = parsePortfolio({ ...holding({ bucketId: bucket.id, fixedTerm: term, currencies: [exposure] }), plans: plan({ dipRule: dip }).plans });
  assert.equal(valid.holdings[0].fixedTerm?.termMonths, 12);
  assert.equal(valid.plans[0].instalments.length, 1);
  for (const [bad, reason] of [
    [holding({ bucketId: 'absent' }), /absent goal bucket/],
    [{ ...document, buckets: [bucket, bucket] }, /duplicate/],
    [{ ...document, buckets: [{ ...bucket, access: 'weekly' }] }, /access/],
    [{ ...document, buckets: [{ ...bucket, targetMinor: 0 }] }, /bucket target/],
    [{ ...document, buckets: [{ ...bucket, targetDate: '2030-02-30' }] }, /target date/],
    [{ ...document, buckets: [{ ...bucket, returnBps: 2001 }] }, /assumed return/],
    [holding({ fixedTerm: { ...term, maturityDate: term.issueDate } }), /maturity date/],
    [holding({ fixedTerm: { ...term, maturityDate: '9999-12-31' } }), /before the year 9999/],
    [{ ...document, buckets: [{ ...bucket, targetDate: '9999-01-01' }] }, /before the year 9999/],
    [holding({ fixedTerm: { ...term, termMonths: 18 } }), /whole years/],
    [holding({ fixedTerm: { ...term, earlyExit: 'never' } }), /early exit/],
    [holding({ fixedTerm: { ...term, rateBps: 10_001 } }), /rate/],
    [holding({ fixedTerm: { ...term, compounding: true } }), /fixed term/],
    [holding({ kind: 'pension', fixedTerm: term }), /only investments and cash/],
    [holding({ currencies: [{ ...exposure, currency: 'EUR' }] }), /other than the base currency/],
    [holding({ currencies: [exposure, exposure] }), /duplicate/],
    [holding({ currencies: [exposure, { ...exposure, currency: 'GBP', shareBps: 4001 }] }), /at most 100%/],
    [holding({ currencies: [{ ...exposure, shareBps: 0 }] }), /currency share/],
    [plan({ instalments: [{ ...step, status: 'bought' }] }), /amount actually bought/],
    [plan({ instalments: [{ ...step, doneDate: '2030-02-01' }] }), /planned instalment/],
    [plan({ instalments: [{ ...step, status: 'skipped', doneDate: '2030-02-01', boughtMinor: 100 }] }), /skipped/],
    [plan({ instalments: [step, step] }), /duplicate/],
    [plan({ instalments: [{ ...step, plannedMinor: 0 }] }), /planned amount/],
    [plan({ dipRule: { ...dip, level: '90.5' } }), /together/],
    [plan({ dipRule: { ...dip, level: '101.0', peak: '100.0', readingDate: '2030-02-01' } }), /cannot be below/],
    [plan({ dipRule: { ...dip, level: '1e3', peak: '100.0', readingDate: '2030-02-01' } }), /positive number/],
    [plan({ dipRule: { ...dip, triggerBps: 10_000 } }), /trigger/],
  ] as const) assert.throws(() => parsePortfolio(bad), reason);
});

test('account re-imports keep bucket, fixed-term and currency details of the same holding', () => {
  const document = generatedPortfolio();
  const bucket = { id: 'generated-bucket', label: 'Generated reserve', access: 'days' as const, targetMinor: null, targetDate: null, monthlySpendMinor: null, returnBps: null };
  const term = { issueDate: '2030-01-15', maturityDate: '2031-01-15', termMonths: 12, rateBps: 300, earlyExit: 'days' as const, autoReinvest: false };
  const exposure = [{ currency: 'USD', shareBps: 6000, amountMinor: null }];
  const planned = parsePortfolio({ ...document, buckets: [bucket], holdings: [{ ...document.holdings[0], bucketId: bucket.id, fixedTerm: term, currencies: exposure }, document.holdings[1]] });
  const accountId = planned.holdings[0].accountId;
  const csvRow = { ...document.holdings[0], valueMinor: 700 };
  const [kept] = replaceAccountHoldings(planned, accountId, [csvRow]).holdings.filter((holding) => holding.accountId === accountId);
  assert.deepEqual([kept.valueMinor, kept.bucketId, kept.fixedTerm, kept.currencies], [700, bucket.id, term, exposure]);
  const [renamed] = replaceAccountHoldings(planned, accountId, [{ ...csvRow, id: 'generated-new-id' }]).holdings.filter((holding) => holding.accountId === accountId);
  assert.deepEqual([renamed.bucketId, renamed.fixedTerm, renamed.currencies], [null, null, []], 'a new holding ID starts without planning details');
  const [property] = replaceAccountHoldings(planned, accountId, [{ ...csvRow, kind: 'real-estate' }]).holdings.filter((holding) => holding.accountId === accountId);
  assert.equal(property.fixedTerm, null, 'a fixed term is not carried to a kind that cannot have one');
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