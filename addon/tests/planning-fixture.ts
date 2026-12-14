import { unknownFacts, type FixedTerm, type LocalHolding } from '../src/lib/portfolio.ts';

let counter = 0;
/** A synthetic open holding in the first generated account. */
export function syntheticHolding(changes: Partial<LocalHolding> = {}): LocalHolding {
  counter += 1;
  return {
    id: `synthetic-${counter}`, accountId: 'generated-account-0', name: `Synthetic holding ${counter}`, symbol: '',
    kind: 'security', valueMinor: 100_000, asOfDate: '2026-12-01', units: null, status: 'open', facts: unknownFacts(),
    bucketId: null, fixedTerm: null, currencies: [], ...changes,
  };
}
export function syntheticTerm(changes: Partial<FixedTerm> = {}): FixedTerm {
  return { issueDate: '2026-01-15', maturityDate: '2027-01-15', termMonths: 12, rateBps: 300, earlyExit: 'days', autoReinvest: false, ...changes };
}
