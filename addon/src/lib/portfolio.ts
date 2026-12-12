import { currencyDigits } from './money.ts';
import { calendarDate, parsePolicy, valuationTime } from './policy.ts';
import { holdingKey, type DataIssue, type HoldingRule, type Policy, type Snapshot } from '../types/index.ts';

export interface LocalAccount { id: string; name: string }
export type PositionStatus = 'open' | 'sold' | 'frozen';
/**
 * Source facts as reported, in base-currency minor units. They are never added to,
 * netted against or substituted for `valueMinor`; `null` means unknown, not zero.
 */
export interface SourceFacts {
  costMinor: number | null;
  markMinor: number | null;
  dividendsMinor: number | null;
  realizedMinor: number | null;
  feesMinor: number | null;
}
export const SOURCE_FACT_KEYS = ['costMinor', 'markMinor', 'dividendsMinor', 'realizedMinor', 'feesMinor'] as const;
export interface LocalHolding {
  id: string;
  accountId: string;
  name: string;
  symbol: string;
  kind: HoldingRule['kind'];
  valueMinor: number;
  asOfDate: string;
  units: string | null;
  status: PositionStatus;
  facts: SourceFacts;
}
export interface FactIssue { code: string; message: string }
export interface RecordedSnapshot {
  id: string;
  recordedAt: string;
  label: string;
  accounts: LocalAccount[];
  holdings: LocalHolding[];
}
export interface PortfolioDocument {
  version: 2;
  baseCurrency: string;
  accounts: LocalAccount[];
  holdings: LocalHolding[];
  snapshots: RecordedSnapshot[];
  policy: Policy | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function object(value: unknown, keys: string[], field: string): Record<string, unknown> {
  if (!isRecord(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) ||
      Object.keys(value).some((key) => !keys.includes(key))) {
    throw new Error(`Invalid portfolio ${field}: use the supported object fields.`);
  }
  return value;
}
function text(value: unknown, field: string, empty = false): string {
  if (typeof value !== 'string' || value.length > 200 || (!empty && !value) ||
      value.trim() !== value || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error(`Invalid portfolio ${field}: use trimmed text of at most 200 characters.`);
  }
  return value;
}
function list(value: unknown, field: string, maximum: number): unknown[] {
  if (!Array.isArray(value) || value.length > maximum ||
      Array.from({ length: value.length }, (_, index) => index).some((index) => !Object.prototype.hasOwnProperty.call(value, index))) {
    throw new Error(`Invalid portfolio ${field}: use an array of at most ${maximum} entries.`);
  }
  return value;
}
function unique(ids: string[], field: string) {
  if (new Set(ids).size !== ids.length) throw new Error(`Invalid portfolio ${field}: duplicate identifiers are not allowed.`);
}
function accounts(input: unknown): LocalAccount[] {
  const result = list(input, 'accounts', 100).map((value) => {
    const account = object(value, ['id', 'name'], 'account');
    return { id: text(account.id, 'account.id'), name: text(account.name, 'account.name') };
  });
  unique(result.map((account) => account.id), 'accounts');
  return result;
}
export function unknownFacts(): SourceFacts {
  return { costMinor: null, markMinor: null, dividendsMinor: null, realizedMinor: null, feesMinor: null };
}
function factAmount(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('Invalid portfolio source fact: use null for unknown or nonnegative safe currency minor units.');
  }
  return value;
}
/** Contradictions and gaps that make a holding's source facts unusable for IPS decisions. */
export function factIssues(holding: Pick<LocalHolding, 'kind' | 'status' | 'valueMinor' | 'units' | 'facts'>): FactIssue[] {
  const { kind, status, valueMinor, units, facts } = holding;
  const issues: FactIssue[] = [];
  const add = (code: string, message: string) => issues.push({ code, message });
  if (kind === 'cash' && status === 'sold') add('cash-sold', 'Cash cannot be sold. Record the balance as open or frozen, or omit the row.');
  if (kind === 'cash' && (facts.costMinor !== null || facts.markMinor !== null || facts.dividendsMinor !== null || facts.realizedMinor !== null)) {
    add('cash-security-facts', 'Cash has a balance, not cost, mark, dividends or sale proceeds. Record those facts on the holding that produced them.');
  }
  if (status === 'sold' && (valueMinor > 0 || (units !== null && !/^0(?:\.0+)?$/.test(units)) || (facts.markMinor ?? 0) > 0)) {
    add('sold-position-held', 'A sold row still carries a current value, units or mark, so its amount may be a mark or sale amount. Put sale proceeds in realized with zero value, or mark the row open.');
  }
  if (status === 'sold' && kind !== 'cash' && facts.realizedMinor === null) {
    add('sold-without-proceeds', 'A sold row has no realized proceeds. Record them or omit the closed position; a disposal is never inferred from a label.');
  }
  if (status !== 'sold' && facts.markMinor !== null && facts.markMinor !== valueMinor) {
    add('mark-value-mismatch', 'The source mark differs from the allocation value, which may then include dividends or a sale amount. Correct one so each fact is counted once.');
  }
  return issues;
}
function readHolding(input: unknown, legacy: boolean): LocalHolding {
  const keys = ['id', 'accountId', 'name', 'symbol', 'kind', 'valueMinor', 'asOfDate', 'units'];
  const value = object(input, legacy ? keys : [...keys, 'status', 'facts'], 'holding');
  if (value.kind !== 'security' && value.kind !== 'cash' && value.kind !== 'pension' && value.kind !== 'real-estate') {
    throw new Error('Invalid portfolio holding kind.');
  }
  if (typeof value.valueMinor !== 'number' || !Number.isSafeInteger(value.valueMinor) || value.valueMinor < 0) {
    throw new Error('Invalid portfolio holding value: use nonnegative safe currency minor units.');
  }
  const asOfDate = text(value.asOfDate, 'holding.asOfDate');
  if (calendarDate(asOfDate) === null) throw new Error('Invalid portfolio valuation date: use a genuine YYYY-MM-DD date.');
  const units = value.units === null ? null : text(value.units, 'holding.units');
  if (units !== null && (!/^(0|[1-9]\d*)(?:\.\d{1,12})?$/.test(units) || units.length > 40)) {
    throw new Error('Invalid portfolio units: use nonnegative decimal units with up to twelve decimal places.');
  }
  if (value.kind === 'cash' && units !== null) throw new Error('Cash has a value, not investment units.');
  let status: PositionStatus = 'open';
  let facts = unknownFacts();
  if (!legacy) {
    if (value.status !== 'open' && value.status !== 'sold' && value.status !== 'frozen') {
      throw new Error('Invalid portfolio holding status: use open, sold or frozen.');
    }
    status = value.status;
    const source = object(value.facts, [...SOURCE_FACT_KEYS], 'holding.facts');
    facts = {
      costMinor: factAmount(source.costMinor), markMinor: factAmount(source.markMinor),
      dividendsMinor: factAmount(source.dividendsMinor), realizedMinor: factAmount(source.realizedMinor),
      feesMinor: factAmount(source.feesMinor),
    };
  }
  return {
    id: text(value.id, 'holding.id'), accountId: text(value.accountId, 'holding.accountId'),
    name: text(value.name, 'holding.name'), symbol: text(value.symbol, 'holding.symbol', true),
    kind: value.kind, valueMinor: value.valueMinor, asOfDate, units, status, facts,
  };
}
function reconciled(holding: LocalHolding): LocalHolding {
  const [first] = factIssues(holding);
  if (first) throw new Error(`Unreconciled holding facts: ${first.message}`);
  return holding;
}
/** Structural validation only; callers must still reconcile the facts before storing the holding. */
export function parseHoldingFields(input: unknown): LocalHolding {
  return readHolding(input, false);
}
export function parseLocalHolding(input: unknown): LocalHolding {
  return reconciled(readHolding(input, false));
}
function holdings(input: unknown, accountList: LocalAccount[], legacy: boolean): LocalHolding[] {
  const result = list(input, 'holdings', 5000).map((item) => reconciled(readHolding(item, legacy)));
  const selected = new Set(accountList.map((account) => account.id));
  if (result.some((holding) => !selected.has(holding.accountId))) throw new Error('A portfolio holding references an absent account.');
  unique(result.map((holding) => holdingKey(holding.accountId, holding.id)), 'holdings');
  totalValue(result);
  return result;
}
export function totalValue(values: LocalHolding[]): number {
  const total = values.reduce((sum, holding) => sum + BigInt(holding.valueMinor), 0n);
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Combined portfolio values exceed the supported currency range.');
  return Number(total);
}
export function parsePortfolio(input: unknown): PortfolioDocument {
  const value = object(input, ['version', 'baseCurrency', 'accounts', 'holdings', 'snapshots', 'policy'], 'document');
  if (value.version !== 1 && value.version !== 2) throw new Error('Unsupported portfolio version. Only versions 1 and 2 can be opened.');
  // Version 1 holdings predate source facts: they open as open positions with every fact unknown.
  const legacy = value.version === 1;
  const baseCurrency = text(value.baseCurrency, 'baseCurrency');
  currencyDigits(baseCurrency);
  const accountList = accounts(value.accounts);
  const current = holdings(value.holdings, accountList, legacy);
  const snapshots = list(value.snapshots, 'snapshots', 50).map((item): RecordedSnapshot => {
    const entry = object(item, ['id', 'recordedAt', 'label', 'accounts', 'holdings'], 'snapshot');
    const recordedAt = text(entry.recordedAt, 'snapshot.recordedAt');
    if (valuationTime(recordedAt) === null) throw new Error('Invalid portfolio snapshot timestamp.');
    const archivedAccounts = accounts(entry.accounts);
    return {
      id: text(entry.id, 'snapshot.id'), recordedAt, label: text(entry.label, 'snapshot.label'),
      accounts: archivedAccounts, holdings: holdings(entry.holdings, archivedAccounts, legacy),
    };
  });
  unique(snapshots.map((entry) => entry.id), 'snapshots');
  const policy = value.policy === null ? null : parsePolicy(value.policy);
  if (policy && policy.baseCurrency !== baseCurrency) throw new Error('The IPS and portfolio must use the same base currency.');
  return { version: 2, baseCurrency, accounts: accountList, holdings: current, snapshots, policy };
}
export function emptyPortfolio(baseCurrency: string): PortfolioDocument {
  return parsePortfolio({ version: 2, baseCurrency, accounts: [], holdings: [], snapshots: [], policy: null });
}
export function portfolioSnapshot(document: PortfolioDocument, now = new Date()): Snapshot {
  // Sold rows are closed positions: their facts stay on record but never enter allocation.
  const current = document.holdings.filter((holding) => holding.status !== 'sold');
  return {
    baseCurrency: document.baseCurrency,
    accounts: document.accounts.map((account) => ({ ...account })),
    holdings: current.map((holding) => ({
      accountId: holding.accountId, holdingId: holding.id, label: holding.name,
      kind: holding.kind === 'cash' ? 'cash' : 'security',
      valueMinor: holding.valueMinor, baseCurrency: document.baseCurrency, asOfDate: holding.asOfDate,
    })),
    issues: current.flatMap((holding) => {
      const rule = document.policy?.holdings.find((item) => item.accountId === holding.accountId && item.holdingId === holding.id);
      const issues: DataIssue[] = [];
      if (rule && rule.kind !== holding.kind) issues.push({
        code: 'holding-kind-changed', accountId: holding.accountId, holdingId: holding.id,
        message: 'The holding kind differs from its IPS classification. Update the policy before relying on this assessment.',
      });
      if (rule?.treatment === 'rebalance' && holding.status === 'frozen') issues.push({
        code: 'frozen-holding-tradable', accountId: holding.accountId, holdingId: holding.id,
        message: 'A frozen holding is classified for rebalancing. Observe or reserve it in the IPS; frozen positions are excluded from tradable allocation.',
      });
      return issues;
    }), fetchedAt: now.toISOString(),
  };
}
export function seedPortfolioPolicy(document: PortfolioDocument): Policy {
  return {
    version: 1, baseCurrency: document.baseCurrency, accountIds: document.accounts.map((account) => account.id),
    categories: [], goals: [],
    holdings: document.holdings.filter((holding) => holding.status !== 'sold').map((holding) => ({
      accountId: holding.accountId, holdingId: holding.id, kind: holding.kind,
      treatment: holding.kind === 'real-estate' || holding.status === 'frozen' ? 'observe' : holding.kind === 'cash' ? 'reserve' : 'rebalance',
      categoryId: null, terBps: null,
    })),
    bands: { absoluteBps: 500, relativeBps: 2500 }, costCeilingBps: 0,
    maxQuoteAgeDays: 7, emergencyFundReady: false,
  };
}
export function replaceAccountHoldings(document: PortfolioDocument, accountId: string, replacement: LocalHolding[]): PortfolioDocument {
  if (!document.accounts.some((account) => account.id === accountId) || replacement.some((holding) => holding.accountId !== accountId)) {
    throw new Error('Select an existing account for this snapshot import.');
  }
  // Keep IPS mappings so removed or newly imported holdings require an explicit policy review.
  return parsePortfolio({ ...document, holdings: [...document.holdings.filter((holding) => holding.accountId !== accountId), ...replacement] });
}
