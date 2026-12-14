import { currencyDigits } from './money.ts';
import { calendarDate, parsePolicy, valuationTime } from './policy.ts';
import { isDecimalText, toMicros } from './decimal.ts';
import { termInterest } from './fixed-terms.ts';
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
/** How quickly money must be, or can be, available: same day, within days, or not before a date. */
export type AccessLevel = 'instant' | 'days' | 'locked';
export function isAccessLevel(value: unknown): value is AccessLevel {
  return value === 'instant' || value === 'days' || value === 'locked';
}
/**
 * A fixed-term savings product valued at its principal, such as a non-tradable savings
 * bond or a term deposit. Interest is contractual: rate x months / 12, paid at maturity;
 * terms over 12 months pay the annual rate once a year, not compounded.
 */
export interface FixedTerm {
  issueDate: string;
  maturityDate: string;
  termMonths: number;
  rateBps: number;
  /** `days`: the principal can be requested back early (interest may be lost); `none`: locked until maturity. */
  earlyExit: 'days' | 'none';
  autoReinvest: boolean;
}
/** The owner's own look-through figure: the share of a holding's value exposed to another currency. */
export interface CurrencyExposure {
  currency: string;
  shareBps: number;
  /** Amount held in that currency as reported, in its minor units; never converted. */
  amountMinor: number | null;
}
/** A named purpose for money, such as an emergency fund or a dated goal. */
export interface Bucket {
  id: string;
  label: string;
  access: AccessLevel;
  targetMinor: number | null;
  targetDate: string | null;
  monthlySpendMinor: number | null;
  returnBps: number | null;
}
export type InstalmentStatus = 'planned' | 'bought' | 'skipped';
export interface Instalment {
  id: string;
  dueDate: string;
  plannedMinor: number;
  status: InstalmentStatus;
  doneDate: string | null;
  boughtMinor: number | null;
}
/** A manual market reading: the index level and the highest level of the look-back period. */
export interface DipRule {
  indexLabel: string;
  triggerBps: number;
  level: string | null;
  peak: string | null;
  readingDate: string | null;
}
export interface InvestmentPlan {
  id: string;
  label: string;
  instalments: Instalment[];
  dipRule: DipRule | null;
}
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
  bucketId: string | null;
  fixedTerm: FixedTerm | null;
  currencies: CurrencyExposure[];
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
  version: 3;
  baseCurrency: string;
  accounts: LocalAccount[];
  holdings: LocalHolding[];
  snapshots: RecordedSnapshot[];
  policy: Policy | null;
  buckets: Bucket[];
  plans: InvestmentPlan[];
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
function integer(value: unknown, field: string, minimum: number, maximum: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error(`Invalid portfolio ${field}: use a whole number from ${minimum} through ${maximum}.`);
  }
  return value;
}
function minor(value: unknown, field: string, minimum = 0): number {
  return integer(value, field, minimum, Number.MAX_SAFE_INTEGER);
}
function date(value: unknown, field: string): string {
  const result = text(value, field);
  if (calendarDate(result) === null) throw new Error(`Invalid portfolio ${field}: use a genuine YYYY-MM-DD date.`);
  // Payouts move forward to a working day, and calendar events end a day later; both must stay in four-digit years.
  if (result > '9998-12-31') throw new Error(`Invalid portfolio ${field}: use a date before the year 9999.`);
  return result;
}
function fixedTerm(input: unknown): FixedTerm {
  const value = object(input, ['issueDate', 'maturityDate', 'termMonths', 'rateBps', 'earlyExit', 'autoReinvest'], 'fixed term');
  const issueDate = date(value.issueDate, 'fixed-term issue date');
  const maturityDate = date(value.maturityDate, 'fixed-term maturity date');
  if (maturityDate <= issueDate) throw new Error('Invalid portfolio fixed term: the maturity date must follow the issue date.');
  const termMonths = integer(value.termMonths, 'fixed-term months', 1, 360);
  if (termMonths > 12 && termMonths % 12 !== 0) throw new Error('Invalid portfolio fixed term: terms over 12 months must be whole years.');
  if (value.earlyExit !== 'days' && value.earlyExit !== 'none') throw new Error('Invalid portfolio fixed term: early exit is "days" or "none".');
  if (typeof value.autoReinvest !== 'boolean') throw new Error('Invalid portfolio fixed term: automatic reinvestment is true or false.');
  return { issueDate, maturityDate, termMonths, rateBps: integer(value.rateBps, 'fixed-term rate', 0, 10_000), earlyExit: value.earlyExit, autoReinvest: value.autoReinvest };
}
function currencies(input: unknown): CurrencyExposure[] {
  const result = list(input, 'holding currencies', 5).map((item): CurrencyExposure => {
    const value = object(item, ['currency', 'shareBps', 'amountMinor'], 'currency exposure');
    const currency = text(value.currency, 'currency exposure code');
    currencyDigits(currency);
    return {
      currency, shareBps: integer(value.shareBps, 'currency share', 1, 10_000),
      amountMinor: value.amountMinor === null ? null : minor(value.amountMinor, 'currency amount'),
    };
  });
  unique(result.map((entry) => entry.currency), 'holding currencies');
  if (result.reduce((sum, entry) => sum + entry.shareBps, 0) > 10_000) {
    throw new Error('Invalid portfolio currency exposure: the shares of one holding total at most 100%.');
  }
  return result;
}
function buckets(input: unknown): Bucket[] {
  const result = list(input, 'buckets', 50).map((item): Bucket => {
    const value = object(item, ['id', 'label', 'access', 'targetMinor', 'targetDate', 'monthlySpendMinor', 'returnBps'], 'bucket');
    if (!isAccessLevel(value.access)) throw new Error('Invalid portfolio bucket access: use instant, days or locked.');
    return {
      id: text(value.id, 'bucket.id'), label: text(value.label, 'bucket.label'), access: value.access,
      targetMinor: value.targetMinor === null ? null : minor(value.targetMinor, 'bucket target', 1),
      targetDate: value.targetDate === null ? null : date(value.targetDate, 'bucket target date'),
      monthlySpendMinor: value.monthlySpendMinor === null ? null : minor(value.monthlySpendMinor, 'bucket monthly spending', 1),
      returnBps: value.returnBps === null ? null : integer(value.returnBps, 'bucket assumed return', 0, 2_000),
    };
  });
  unique(result.map((bucket) => bucket.id), 'buckets');
  return result;
}
function instalment(input: unknown): Instalment {
  const value = object(input, ['id', 'dueDate', 'plannedMinor', 'status', 'doneDate', 'boughtMinor'], 'instalment');
  const status = value.status;
  if (status !== 'planned' && status !== 'bought' && status !== 'skipped') throw new Error('Invalid portfolio instalment status: use planned, bought or skipped.');
  const doneDate = value.doneDate === null ? null : date(value.doneDate, 'instalment completion date');
  const boughtMinor = value.boughtMinor === null ? null : minor(value.boughtMinor, 'instalment amount bought', 1);
  if (status === 'planned' && (doneDate !== null || boughtMinor !== null)) throw new Error('Invalid portfolio instalment: a planned instalment has no completion date or amount.');
  if (status === 'bought' && (doneDate === null || boughtMinor === null)) throw new Error('Invalid portfolio instalment: record the date and the amount actually bought.');
  if (status === 'skipped' && (doneDate === null || boughtMinor !== null)) throw new Error('Invalid portfolio instalment: a skipped instalment has a date and no amount.');
  return {
    id: text(value.id, 'instalment.id'), dueDate: date(value.dueDate, 'instalment due date'),
    plannedMinor: minor(value.plannedMinor, 'instalment planned amount', 1), status, doneDate, boughtMinor,
  };
}
function dipRule(input: unknown): DipRule {
  const value = object(input, ['indexLabel', 'triggerBps', 'level', 'peak', 'readingDate'], 'dip rule');
  const reading = (field: unknown, name: string) => {
    if (field === null) return null;
    if (!isDecimalText(field) || toMicros(field) === 0n) throw new Error(`Invalid portfolio dip rule ${name}: use a positive number with a decimal point and at most six decimals.`);
    return field;
  };
  const rule: DipRule = {
    indexLabel: text(value.indexLabel, 'dip rule index'), triggerBps: integer(value.triggerBps, 'dip rule trigger', 1, 9_999),
    level: reading(value.level, 'level'), peak: reading(value.peak, 'peak'),
    readingDate: value.readingDate === null ? null : date(value.readingDate, 'dip rule reading date'),
  };
  const recorded = [rule.level, rule.peak, rule.readingDate].filter((item) => item !== null).length;
  if (recorded !== 0 && recorded !== 3) throw new Error('Invalid portfolio dip rule: record the level, the peak and the reading date together.');
  if (rule.level !== null && rule.peak !== null && toMicros(rule.level) > toMicros(rule.peak)) {
    throw new Error('Invalid portfolio dip rule: the peak is the highest level of the period, so it cannot be below the current level.');
  }
  return rule;
}
function plans(input: unknown): InvestmentPlan[] {
  const result = list(input, 'plans', 20).map((item): InvestmentPlan => {
    const value = object(item, ['id', 'label', 'instalments', 'dipRule'], 'plan');
    const entries = list(value.instalments, 'plan instalments', 240).map(instalment);
    unique(entries.map((entry) => entry.id), 'plan instalments');
    const total = entries.reduce((sum, entry) => sum + BigInt(entry.plannedMinor) + BigInt(entry.boughtMinor ?? 0), 0n);
    if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Invalid portfolio plan: its amounts exceed the supported currency range.');
    return { id: text(value.id, 'plan.id'), label: text(value.label, 'plan.label'), instalments: entries, dipRule: value.dipRule === null ? null : dipRule(value.dipRule) };
  });
  unique(result.map((plan) => plan.id), 'plans');
  return result;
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
type HoldingFormat = 1 | 2 | 3;
function readHolding(input: unknown, format: HoldingFormat): LocalHolding {
  const keys = ['id', 'accountId', 'name', 'symbol', 'kind', 'valueMinor', 'asOfDate', 'units'];
  const allowed = format === 1 ? keys : format === 2 ? [...keys, 'status', 'facts'] : [...keys, 'status', 'facts', 'bucketId', 'fixedTerm', 'currencies'];
  const value = object(input, allowed, 'holding');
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
  let bucketId: string | null = null;
  let term: FixedTerm | null = null;
  let exposure: CurrencyExposure[] = [];
  if (format !== 1) {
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
  if (format === 3) {
    bucketId = value.bucketId === null ? null : text(value.bucketId, 'holding.bucketId');
    term = value.fixedTerm === null ? null : fixedTerm(value.fixedTerm);
    exposure = currencies(value.currencies);
  }
  if (term && value.kind !== 'security' && value.kind !== 'cash') {
    throw new Error('Invalid portfolio fixed term: only investments and cash balances can have a fixed term.');
  }
  return {
    id: text(value.id, 'holding.id'), accountId: text(value.accountId, 'holding.accountId'),
    name: text(value.name, 'holding.name'), symbol: text(value.symbol, 'holding.symbol', true),
    kind: value.kind, valueMinor: value.valueMinor, asOfDate, units, status, facts,
    bucketId, fixedTerm: term, currencies: exposure,
  };
}
function reconciled(holding: LocalHolding): LocalHolding {
  const [first] = factIssues(holding);
  if (first) throw new Error(`Unreconciled holding facts: ${first.message}`);
  return holding;
}
/** Structural validation only; callers must still reconcile the facts before storing the holding. */
export function parseHoldingFields(input: unknown): LocalHolding {
  return readHolding(input, 3);
}
export function parseLocalHolding(input: unknown): LocalHolding {
  return reconciled(readHolding(input, 3));
}
function holdings(input: unknown, accountList: LocalAccount[], format: HoldingFormat): LocalHolding[] {
  const result = list(input, 'holdings', 5000).map((item) => reconciled(readHolding(item, format)));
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
  const value = object(input, ['version', 'baseCurrency', 'accounts', 'holdings', 'snapshots', 'policy', 'buckets', 'plans'], 'document');
  const format = value.version;
  if (format !== 1 && format !== 2 && format !== 3) {
    throw new Error('Unsupported portfolio version. Only versions 1, 2 and 3 can be opened.');
  }
  if (format !== 3 && (value.buckets !== undefined || value.plans !== undefined)) {
    throw new Error('Invalid portfolio document: buckets and plans need workspace version 3.');
  }
  // Version 1 holdings predate source facts: they open as open positions with every fact unknown.
  // Versions 1 and 2 predate buckets, fixed terms, currencies and plans: those open empty and are saved as version 3.
  const baseCurrency = text(value.baseCurrency, 'baseCurrency');
  currencyDigits(baseCurrency);
  const accountList = accounts(value.accounts);
  const current = holdings(value.holdings, accountList, format);
  const snapshots = list(value.snapshots, 'snapshots', 50).map((item): RecordedSnapshot => {
    const entry = object(item, ['id', 'recordedAt', 'label', 'accounts', 'holdings'], 'snapshot');
    const recordedAt = text(entry.recordedAt, 'snapshot.recordedAt');
    if (valuationTime(recordedAt) === null) throw new Error('Invalid portfolio snapshot timestamp.');
    const archivedAccounts = accounts(entry.accounts);
    return {
      id: text(entry.id, 'snapshot.id'), recordedAt, label: text(entry.label, 'snapshot.label'),
      accounts: archivedAccounts, holdings: holdings(entry.holdings, archivedAccounts, format),
    };
  });
  unique(snapshots.map((entry) => entry.id), 'snapshots');
  const policy = value.policy === null ? null : parsePolicy(value.policy);
  if (policy && policy.baseCurrency !== baseCurrency) throw new Error('The IPS and portfolio must use the same base currency.');
  const bucketList = format === 3 ? buckets(value.buckets) : [];
  const planList = format === 3 ? plans(value.plans) : [];
  // Archived snapshots keep their historical bucket labels; only current holdings must resolve.
  const bucketIds = new Set(bucketList.map((bucket) => bucket.id));
  // Bounding these sums here keeps every ladder and currency total within safe integers.
  let termTotal = 0n;
  const reported = new Map<string, bigint>();
  for (const holding of current) {
    if (holding.bucketId !== null && !bucketIds.has(holding.bucketId)) throw new Error('A portfolio holding references an absent goal bucket.');
    if (holding.currencies.some((entry) => entry.currency === baseCurrency)) {
      throw new Error('Invalid portfolio currency exposure: list only currencies other than the base currency.');
    }
    if (holding.fixedTerm) termTotal += BigInt(holding.valueMinor) + termInterest(holding.valueMinor, holding.fixedTerm);
    for (const entry of holding.currencies) {
      if (entry.amountMinor !== null) reported.set(entry.currency, (reported.get(entry.currency) ?? 0n) + BigInt(entry.amountMinor));
    }
  }
  if (termTotal > BigInt(Number.MAX_SAFE_INTEGER) || [...reported.values()].some((sum) => sum > BigInt(Number.MAX_SAFE_INTEGER))) {
    throw new Error('Fixed-term interest or reported currency amounts exceed the supported currency range.');
  }
  return { version: 3, baseCurrency, accounts: accountList, holdings: current, snapshots, policy, buckets: bucketList, plans: planList };
}
export function emptyPortfolio(baseCurrency: string): PortfolioDocument {
  return parsePortfolio({ version: 3, baseCurrency, accounts: [], holdings: [], snapshots: [], policy: null, buckets: [], plans: [] });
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
  // A CSV row carries values only: keep the bucket, fixed-term and currency details of the same holding ID.
  const previous = new Map(document.holdings.filter((holding) => holding.accountId === accountId).map((holding) => [holding.id, holding]));
  const merged = replacement.map((holding) => {
    const prior = previous.get(holding.id);
    if (!prior) return holding;
    const termAllowed = holding.kind === 'security' || holding.kind === 'cash';
    return {
      ...holding, bucketId: holding.bucketId ?? prior.bucketId,
      fixedTerm: holding.fixedTerm ?? (termAllowed ? prior.fixedTerm : null),
      currencies: holding.currencies.length ? holding.currencies : prior.currencies,
    };
  });
  return parsePortfolio({ ...document, holdings: [...document.holdings.filter((holding) => holding.accountId !== accountId), ...merged] });
}
