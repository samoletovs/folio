import { calendarDate } from './policy.ts';

const DAY_MS = 86_400_000;

/** Days since 1970-01-01 for a genuine YYYY-MM-DD date; throws on anything else. */
export function dayNumber(date: string): number {
  const time = calendarDate(date);
  if (time === null) throw new Error('Invalid date: use a genuine YYYY-MM-DD calendar date.');
  return time / DAY_MS;
}

export function isoFromDayNumber(day: number): string {
  const date = new Date(day * DAY_MS).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Date outside the supported range of years 1 to 9999.');
  return date;
}

export function addDays(date: string, days: number): string {
  return isoFromDayNumber(dayNumber(date) + days);
}

/** The calendar date on this device, as YYYY-MM-DD. */
export function localDate(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Calendar months later or earlier; a missing day becomes the month's last day. */
export function addMonths(date: string, months: number): string {
  dayNumber(date);
  const [year, month, day] = date.split('-').map(Number);
  const index = month - 1 + months;
  const targetYear = year + Math.floor(index / 12);
  const targetMonth = ((index % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return isoFromDayNumber(Date.UTC(targetYear, targetMonth, Math.min(day, lastDay)) / DAY_MS);
}

/** Whole months from start to end, consistent with addMonths at month ends. */
export function wholeMonthsBetween(start: string, end: string): number {
  const [startYear, startMonth] = start.split('-').map(Number);
  const [endYear, endMonth] = end.split('-').map(Number);
  const months = (endYear - startYear) * 12 + endMonth - startMonth;
  return dayNumber(addMonths(start, months)) > dayNumber(end) ? months - 1 : months;
}

function easterSunday(year: number): number {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

const holidayCache = new Map<number, Set<number>>();

/**
 * Latvian public holidays by the holiday law: fixed days, Good Friday, Easter Monday,
 * and the next working day when 4 May or 18 November falls on a weekend.
 * Cabinet day transfers and one-off holidays are not modelled.
 */
export function latvianHolidays(year: number): Set<number> {
  const cached = holidayCache.get(year);
  if (cached) return cached;
  const fixed = [[1, 1], [5, 1], [5, 4], [6, 23], [6, 24], [11, 18], [12, 24], [12, 25], [12, 26], [12, 31]];
  const days = new Set(fixed.map(([month, day]) => Date.UTC(year, month - 1, day) / DAY_MS));
  const easter = easterSunday(year);
  days.add(easter - 2).add(easter + 1);
  for (const [month, day] of [[5, 4], [11, 18]]) {
    const date = new Date(Date.UTC(year, month - 1, day));
    const weekday = date.getUTCDay();
    if (weekday === 6) days.add(date.getTime() / DAY_MS + 2);
    if (weekday === 0) days.add(date.getTime() / DAY_MS + 1);
  }
  holidayCache.set(year, days);
  return days;
}

function workingDay(day: number): boolean {
  const weekday = new Date(day * DAY_MS).getUTCDay();
  const year = new Date(day * DAY_MS).getUTCFullYear();
  return weekday !== 0 && weekday !== 6 && !latvianHolidays(year).has(day);
}

export function isWorkingDay(date: string): boolean {
  return workingDay(dayNumber(date));
}

/** The date itself when it is a Latvian working day, otherwise the next one. */
export function nextWorkingDay(date: string): string {
  let day = dayNumber(date);
  while (!workingDay(day)) day += 1;
  return isoFromDayNumber(day);
}
