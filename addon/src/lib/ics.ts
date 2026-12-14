import { termPayments } from './fixed-terms.ts';
import type { PortfolioDocument } from './portfolio.ts';
import { addDays, dayNumber } from './working-days.ts';

export interface CalendarOptions {
  today: string;
  /** Holding, plan and goal names; off by default because the exported file is not encrypted. */
  includeNames: boolean;
  /** A reminder this many days before each event; 0 for none. */
  reminderDays: number;
}
export interface CalendarEvent { uid: string; date: string; summary: string; description: string }

const OCTETS = new TextEncoder();

/** A stable identifier, so a calendar can update an event that it imported before; it reveals no folio identifiers. */
function fnv1a64(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (const byte of OCTETS.encode(text)) hash = ((hash ^ BigInt(byte)) * 0x100000001b3n) & 0xffffffffffffffffn;
  return hash.toString(16).padStart(16, '0');
}

/** Upcoming dates only, and never an amount: fixed-term payouts, planned instalments and goal dates. */
export function calendarEvents(document: PortfolioDocument, options: CalendarOptions): CalendarEvent[] {
  const start = dayNumber(options.today);
  const events: CalendarEvent[] = [];
  const add = (seed: string, date: string, summary: string, name: string, description: string) => {
    if (dayNumber(date) < start) return;
    events.push({ uid: `${fnv1a64(seed)}@folio.local`, date, summary: options.includeNames ? `${summary}: ${name}` : summary, description });
  };
  for (const holding of document.holdings) {
    if (holding.status === 'sold' || holding.fixedTerm === null) continue;
    const payments = termPayments(holding.valueMinor, holding.fixedTerm);
    payments.forEach((payment, index) => {
      if (index === payments.length - 1) {
        add(`term|${holding.accountId}|${holding.id}`, payment.payoutDate, 'Fixed term pays out', holding.name,
          'A fixed term is expected to pay out today (the next working day after maturity). Decide whether to reinvest or move the money, then update the holding in folio.');
      } else {
        add(`coupon|${holding.accountId}|${holding.id}|${index}`, payment.payoutDate, 'Yearly interest payment', holding.name,
          'Yearly interest from a fixed term is expected today. Check that it arrived.');
      }
    });
  }
  for (const plan of document.plans) {
    for (const entry of plan.instalments) {
      if (entry.status !== 'planned') continue;
      add(`plan|${plan.id}|${entry.id}`, entry.dueDate, 'Planned investment', plan.label,
        'An instalment of an investment plan is due. Record it in folio as bought or skipped.');
    }
  }
  for (const bucket of document.buckets) {
    if (bucket.targetDate === null) continue;
    add(`goal|${bucket.id}`, bucket.targetDate, 'Goal date', bucket.label, 'A goal date is reached. Review the goal in folio.');
  }
  return events.sort((left, right) => left.date.localeCompare(right.date) || left.summary.localeCompare(right.summary));
}

function escapeText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');
}
/** RFC 5545 folding: at most 75 octets per line, never inside a UTF-8 character. */
function fold(line: string): string {
  const parts: string[] = [];
  let current = '';
  let size = 0;
  let limit = 75;
  for (const character of line) {
    const octets = OCTETS.encode(character).length;
    if (size + octets > limit) {
      parts.push(current);
      current = ''; size = 0; limit = 74;
    }
    current += character; size += octets;
  }
  parts.push(current);
  return parts.join('\r\n ');
}
const compact = (date: string) => date.replace(/-/g, '');

/** An iCalendar (RFC 5545) file of all-day events. */
export function buildCalendar(events: CalendarEvent[], reminderDays: number, now = new Date()): string {
  if (!Number.isSafeInteger(reminderDays) || reminderDays < 0 || reminderDays > 30) throw new Error('Choose a reminder from 0 to 30 days before.');
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//folio//Local calendar export//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const event of events) {
    lines.push('BEGIN:VEVENT', `UID:${event.uid}`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${compact(event.date)}`, `DTEND;VALUE=DATE:${compact(addDays(event.date, 1))}`,
      `SUMMARY:${escapeText(event.summary)}`, `DESCRIPTION:${escapeText(event.description)}`, 'TRANSP:TRANSPARENT');
    if (reminderDays > 0) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(event.summary)}`, `TRIGGER:-P${reminderDays}D`, 'END:VALARM');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
