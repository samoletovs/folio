import { formatMicros, toMicros } from './decimal.ts';
import type { DipRule, Instalment, InvestmentPlan } from './portfolio.ts';
import { addMonths, dayNumber } from './working-days.ts';

/** A market reading older than this many days is stale. */
export const STALE_READING_DAYS = 7;

export interface PlanSummary {
  plan: InvestmentPlan;
  planned: number;
  bought: number;
  skipped: number;
  /** All planned amounts, whatever their status. */
  plannedTotalMinor: number;
  boughtTotalMinor: number;
  /** Planned amounts not yet bought or skipped. */
  remainingMinor: number;
  next: Instalment | null;
  overdue: Instalment[];
  dip: DipCheck | null;
}

export function summarisePlan(plan: InvestmentPlan, today: string): PlanSummary {
  const start = dayNumber(today);
  const open = plan.instalments.filter((entry) => entry.status === 'planned')
    .sort((left, right) => left.dueDate.localeCompare(right.dueDate));
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  return {
    plan,
    planned: open.length,
    bought: plan.instalments.filter((entry) => entry.status === 'bought').length,
    skipped: plan.instalments.filter((entry) => entry.status === 'skipped').length,
    plannedTotalMinor: sum(plan.instalments.map((entry) => entry.plannedMinor)),
    boughtTotalMinor: sum(plan.instalments.map((entry) => entry.boughtMinor ?? 0)),
    remainingMinor: sum(open.map((entry) => entry.plannedMinor)),
    next: open.find((entry) => dayNumber(entry.dueDate) >= start) ?? null,
    overdue: open.filter((entry) => dayNumber(entry.dueDate) < start),
    dip: plan.dipRule ? checkDip(plan.dipRule, today) : null,
  };
}

/**
 * Splits a total into monthly instalments from the first due date. The total is exact:
 * the remainder of the division goes to the earliest instalments, one minor unit each.
 */
export function scheduleInstalments(firstDue: string, count: number, totalMinor: number, makeId: () => string = () => crypto.randomUUID()): Instalment[] {
  if (!Number.isSafeInteger(count) || count < 1 || count > 240) throw new Error('Choose from 1 to 240 instalments.');
  if (!Number.isSafeInteger(totalMinor) || totalMinor < count) throw new Error('Each instalment needs at least one minor currency unit.');
  const base = Math.floor(totalMinor / count);
  const remainder = totalMinor - base * count;
  return Array.from({ length: count }, (_, index) => ({
    id: makeId(), dueDate: addMonths(firstDue, index), plannedMinor: base + (index < remainder ? 1 : 0),
    status: 'planned' as const, doneDate: null, boughtMinor: null,
  }));
}

export interface DipCheck {
  /** Fall from the peak in basis points, rounded down. */
  drawdownBps: number;
  triggered: boolean;
  /** The highest level that meets the trigger, rounded down to two decimals. */
  triggerLevel: string;
  ageDays: number;
  stale: boolean;
}

/** Compares the recorded level with the recorded peak; null until a reading is recorded. */
export function checkDip(rule: DipRule, today: string): DipCheck | null {
  if (rule.level === null || rule.peak === null || rule.readingDate === null) return null;
  const level = toMicros(rule.level);
  const peak = toMicros(rule.peak);
  const drawdownBps = Number((peak - level) * 10_000n / peak);
  const threshold = peak * BigInt(10_000 - rule.triggerBps) / 10_000n;
  const ageDays = dayNumber(today) - dayNumber(rule.readingDate);
  return {
    drawdownBps, triggered: drawdownBps >= rule.triggerBps,
    triggerLevel: formatMicros(threshold - (threshold % 10_000n), 2),
    ageDays, stale: ageDays > STALE_READING_DAYS,
  };
}
