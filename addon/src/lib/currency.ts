import type { PortfolioDocument } from './portfolio.ts';

export interface CurrencyTotal {
  currency: string;
  /** Base-currency value exposed to this currency, from the owner's shares; rounded down per holding. */
  exposureMinor: number;
  holdings: number;
  /** The sum of amounts reported in this currency, in its own minor units; never converted. */
  reportedMinor: number;
  /** Holdings exposed to this currency without a reported amount. */
  missingAmounts: number;
}
export interface CurrencySummary {
  baseCurrency: string;
  totalMinor: number;
  /** The value not assigned to another currency. */
  baseMinor: number;
  foreign: CurrencyTotal[];
  /** Foreign exposure as a share of the total, in basis points, rounded half-up. */
  foreignShareBps: number;
}

/** A part of a total in basis points, rounded half-up; 0 for an empty total. */
export function shareBps(partMinor: number, totalMinor: number): number {
  if (totalMinor === 0) return 0;
  return Number((BigInt(partMinor) * 20_000n + BigInt(totalMinor)) / (2n * BigInt(totalMinor)));
}

/** Look-through currency exposure from the owner's own shares. No exchange rates are used. */
export function currencyExposure(document: PortfolioDocument): CurrencySummary {
  const current = document.holdings.filter((holding) => holding.status !== 'sold');
  const totals = new Map<string, { exposure: bigint; holdings: number; reported: bigint; missing: number }>();
  let total = 0n;
  for (const holding of current) {
    total += BigInt(holding.valueMinor);
    for (const entry of holding.currencies) {
      const item = totals.get(entry.currency) ?? { exposure: 0n, holdings: 0, reported: 0n, missing: 0 };
      item.exposure += BigInt(holding.valueMinor) * BigInt(entry.shareBps) / 10_000n;
      item.holdings += 1;
      if (entry.amountMinor === null) item.missing += 1;
      else item.reported += BigInt(entry.amountMinor);
      totals.set(entry.currency, item);
    }
  }
  const foreign = [...totals.entries()].map(([currency, item]): CurrencyTotal => ({
    currency, exposureMinor: Number(item.exposure), holdings: item.holdings, reportedMinor: Number(item.reported), missingAmounts: item.missing,
  })).sort((left, right) => right.exposureMinor - left.exposureMinor || left.currency.localeCompare(right.currency));
  const foreignTotal = foreign.reduce((sum, item) => sum + BigInt(item.exposureMinor), 0n);
  return {
    baseCurrency: document.baseCurrency, totalMinor: Number(total), baseMinor: Number(total - foreignTotal), foreign,
    foreignShareBps: shareBps(Number(foreignTotal), Number(total)),
  };
}
