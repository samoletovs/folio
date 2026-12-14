import type { FixedTerm, LocalHolding, PortfolioDocument } from './portfolio.ts';
import { addMonths, dayNumber, nextWorkingDay, wholeMonthsBetween } from './working-days.ts';

/** Payouts within this many days are listed as due soon. */
export const DUE_SOON_DAYS = 60;

/**
 * Contractual simple interest in minor units, rounded half-up. Terms of up to 12 months
 * pay rate x months / 12 at maturity; longer terms pay the annual rate once a year.
 */
export function termInterest(principalMinor: number, term: Pick<FixedTerm, 'termMonths' | 'rateBps'>): bigint {
  const principal = BigInt(principalMinor);
  const rate = BigInt(term.rateBps);
  if (term.termMonths <= 12) return (principal * rate * BigInt(term.termMonths) + 60_000n) / 120_000n;
  return annualCoupon(principal, rate) * BigInt(term.termMonths / 12);
}
function annualCoupon(principal: bigint, rate: bigint): bigint {
  return (principal * rate + 5_000n) / 10_000n;
}

export interface TermPayment {
  /** The contractual date; `payoutDate` moves it to the next working day. */
  date: string;
  payoutDate: string;
  principalMinor: number;
  interestMinor: number;
}

/** One payment at maturity for terms up to 12 months; for longer terms, yearly interest and the principal at maturity. */
export function termPayments(principalMinor: number, term: FixedTerm): TermPayment[] {
  if (term.termMonths <= 12) {
    return [{ date: term.maturityDate, payoutDate: nextWorkingDay(term.maturityDate), principalMinor, interestMinor: Number(termInterest(principalMinor, term)) }];
  }
  const years = term.termMonths / 12;
  const coupon = Number(annualCoupon(BigInt(principalMinor), BigInt(term.rateBps)));
  return Array.from({ length: years }, (_, index) => {
    const date = addMonths(term.maturityDate, -12 * (years - 1 - index));
    return { date, payoutDate: nextWorkingDay(date), principalMinor: index === years - 1 ? principalMinor : 0, interestMinor: coupon };
  });
}

export type LadderState = 'running' | 'due-soon' | 'matured';
export interface LadderRow {
  holding: LocalHolding;
  term: FixedTerm;
  payments: TermPayment[];
  /** Final payout: the maturity date moved to the next working day. */
  payoutDate: string;
  interestMinor: number;
  /** Negative once the payout date has passed. */
  daysToPayout: number;
  state: LadderState;
  /** False when the dates do not span the stated term, so the interest estimate may be wrong. */
  termMatches: boolean;
}
export interface LadderMonth { month: string; principalMinor: number; interestMinor: number; payments: number }
export interface MaturityLadder {
  rows: LadderRow[];
  /** Upcoming payments grouped by payout month, from today onward. */
  months: LadderMonth[];
  principalMinor: number;
  /** Contractual interest not yet paid out, from today onward. */
  upcomingInterestMinor: number;
  dueSoon: number;
  matured: number;
}

/** Current (unsold) holdings with a fixed term, sorted by payout date. */
export function maturityLadder(document: PortfolioDocument, today: string): MaturityLadder {
  const start = dayNumber(today);
  const rows = document.holdings
    .filter((holding): holding is LocalHolding & { fixedTerm: FixedTerm } => holding.status !== 'sold' && holding.fixedTerm !== null)
    .map((holding): LadderRow => {
      const term = holding.fixedTerm;
      const payments = termPayments(holding.valueMinor, term);
      const payoutDate = payments[payments.length - 1].payoutDate;
      const daysToPayout = dayNumber(payoutDate) - start;
      return {
        holding, term, payments, payoutDate, daysToPayout,
        interestMinor: Number(termInterest(holding.valueMinor, term)),
        state: daysToPayout < 0 ? 'matured' : daysToPayout <= DUE_SOON_DAYS ? 'due-soon' : 'running',
        termMatches: wholeMonthsBetween(term.issueDate, term.maturityDate) === term.termMonths,
      };
    })
    .sort((left, right) => left.payoutDate.localeCompare(right.payoutDate) || left.holding.name.localeCompare(right.holding.name));
  const months = new Map<string, LadderMonth>();
  let upcomingInterest = 0n;
  for (const payment of rows.flatMap((row) => row.payments)) {
    if (dayNumber(payment.payoutDate) < start) continue;
    const month = payment.payoutDate.slice(0, 7);
    const entry = months.get(month) ?? { month, principalMinor: 0, interestMinor: 0, payments: 0 };
    entry.principalMinor += payment.principalMinor;
    entry.interestMinor += payment.interestMinor;
    entry.payments += 1;
    months.set(month, entry);
    upcomingInterest += BigInt(payment.interestMinor);
  }
  return {
    rows, months: [...months.values()].sort((left, right) => left.month.localeCompare(right.month)),
    principalMinor: rows.reduce((sum, row) => sum + row.holding.valueMinor, 0),
    upcomingInterestMinor: Number(upcomingInterest),
    dueSoon: rows.filter((row) => row.state === 'due-soon').length,
    matured: rows.filter((row) => row.state === 'matured').length,
  };
}

/** The day the money arrives: the maturity date, moved to the next working day. */
export function payoutDate(term: Pick<FixedTerm, 'maturityDate'>): string {
  return nextWorkingDay(term.maturityDate);
}

/** The usual maturity for a new term: the issue date plus the term, clamped to the month end. */
export function defaultMaturity(issueDate: string, termMonths: number): string {
  return addMonths(issueDate, termMonths);
}
