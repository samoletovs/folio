import type { AccessLevel, Bucket, LocalHolding, PortfolioDocument } from './portfolio.ts';
import { dayNumber, nextWorkingDay, wholeMonthsBetween } from './working-days.ts';

const RANK: Record<AccessLevel, number> = { instant: 0, days: 1, locked: 2 };
/** Investments that can fall in price are flagged in a dated goal nearer than this. */
export const PRICE_RISK_MONTHS = 60;

export interface HoldingAccess {
  access: AccessLevel;
  /** The payout date of a fixed term; otherwise null. */
  availableDate: string | null;
  /** The value can fall before the money is needed. */
  priceRisk: boolean;
}

/** How quickly a holding can become cash, by kind and fixed-term exit rules. */
export function holdingAccess(holding: LocalHolding): HoldingAccess {
  const availableDate = holding.fixedTerm ? nextWorkingDay(holding.fixedTerm.maturityDate) : null;
  const priceRisk = holding.kind === 'security' && holding.fixedTerm === null;
  if (holding.status === 'frozen') return { access: 'locked', availableDate, priceRisk };
  if (holding.fixedTerm) return { access: holding.fixedTerm.earlyExit === 'days' ? 'days' : 'locked', availableDate, priceRisk };
  if (holding.kind === 'cash') return { access: 'instant', availableDate, priceRisk };
  if (holding.kind === 'security') return { access: 'days', availableDate, priceRisk };
  return { access: 'locked', availableDate, priceRisk };
}

export type BucketFlag = 'not-instant' | 'locked' | 'price-risk' | 'matures-after-goal' | 'frozen' | 'date-passed';
export interface BucketLine { holding: LocalHolding; access: HoldingAccess; flags: BucketFlag[] }
export interface BucketStatus {
  bucket: Bucket;
  lines: BucketLine[];
  fundedMinor: number;
  instantMinor: number;
  daysMinor: number;
  lockedMinor: number;
  gapMinor: number | null;
  /** Whole percent of the target, rounded down; can exceed 100. */
  progressPercent: number | null;
  monthsToTarget: number | null;
  /** Saving per month that reaches the target by its date, rounded up. */
  monthlySavingMinor: number | null;
  /** Months of spending covered by instant and within-days money, in tenths, rounded down. */
  coverTenths: number | null;
  flags: BucketFlag[];
}
export interface BucketOverview { buckets: BucketStatus[]; unassigned: LocalHolding[]; unassignedMinor: number }

/**
 * The monthly saving that grows the funded amount to the target in the given months,
 * with the yearly return compounded monthly. The return is the owner's assumption, not a forecast.
 */
export function monthlySaving(targetMinor: number, fundedMinor: number, months: number, returnBps: number | null): number {
  if (fundedMinor >= targetMinor) return 0;
  const gap = BigInt(targetMinor - fundedMinor);
  if (months <= 0) return Number(gap);
  if (!returnBps) return Number((gap + BigInt(months) - 1n) / BigInt(months));
  const rate = returnBps / 10_000 / 12;
  const growth = (1 + rate) ** months;
  const grown = fundedMinor * growth;
  if (grown >= targetMinor) return 0;
  // A tolerance keeps float noise such as 100.0000000001 from rounding up a whole unit.
  return Math.ceil((targetMinor - grown) * rate / (growth - 1) - 1e-6);
}

function lineFlags(bucket: Bucket, access: HoldingAccess, holding: LocalHolding, monthsToTarget: number | null): BucketFlag[] {
  const flags: BucketFlag[] = [];
  if (RANK[access.access] > RANK[bucket.access]) flags.push(access.access === 'locked' ? 'locked' : 'not-instant');
  const nearGoal = monthsToTarget !== null && monthsToTarget < PRICE_RISK_MONTHS;
  if (access.priceRisk && (bucket.access !== 'locked' || nearGoal)) flags.push('price-risk');
  if (access.availableDate !== null && bucket.targetDate !== null && access.availableDate > bucket.targetDate) flags.push('matures-after-goal');
  if (holding.status === 'frozen') flags.push('frozen');
  return flags;
}

export function bucketOverview(document: PortfolioDocument, today: string): BucketOverview {
  const start = dayNumber(today);
  const current = document.holdings.filter((holding) => holding.status !== 'sold');
  const buckets = document.buckets.map((bucket): BucketStatus => {
    const passed = bucket.targetDate !== null && dayNumber(bucket.targetDate) < start;
    const monthsToTarget = bucket.targetDate === null || passed ? null : wholeMonthsBetween(today, bucket.targetDate);
    const lines = current.filter((holding) => holding.bucketId === bucket.id).map((holding): BucketLine => {
      const access = holdingAccess(holding);
      return { holding, access, flags: lineFlags(bucket, access, holding, monthsToTarget) };
    });
    const sum = (level: AccessLevel | null) => Number(lines.filter((line) => level === null || line.access.access === level)
      .reduce((total, line) => total + BigInt(line.holding.valueMinor), 0n));
    const fundedMinor = sum(null);
    const instantMinor = sum('instant');
    const daysMinor = sum('days');
    const target = bucket.targetMinor;
    const flags = [...new Set(lines.flatMap((line) => line.flags))];
    if (passed) flags.push('date-passed');
    return {
      bucket, lines, fundedMinor, instantMinor, daysMinor, lockedMinor: sum('locked'),
      gapMinor: target === null ? null : Math.max(0, target - fundedMinor),
      progressPercent: target === null ? null : Number(BigInt(fundedMinor) * 100n / BigInt(target)),
      monthsToTarget,
      monthlySavingMinor: target === null || monthsToTarget === null ? null : monthlySaving(target, fundedMinor, monthsToTarget, bucket.returnBps),
      coverTenths: bucket.monthlySpendMinor === null ? null : Number(BigInt(instantMinor + daysMinor) * 10n / BigInt(bucket.monthlySpendMinor)),
      flags,
    };
  });
  const unassigned = current.filter((holding) => holding.bucketId === null);
  return { buckets, unassigned, unassignedMinor: unassigned.reduce((total, holding) => total + holding.valueMinor, 0) };
}
