import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCalendar, calendarEvents } from '../src/lib/ics.ts';
import { parsePortfolio, type PortfolioDocument } from '../src/lib/portfolio.ts';
import { generatedPortfolio } from './portfolio-fixture.ts';
import { syntheticHolding, syntheticTerm } from './planning-fixture.ts';

function plannedDocument(): PortfolioDocument {
  const document = generatedPortfolio();
  return parsePortfolio({
    ...document,
    buckets: [
      { id: 'generated-goal', label: 'Synthetic goal; with, specials \\ and a long Latvian name: ilgtermiņa mērķis ģimenei un nākotnei', access: 'locked', targetMinor: 987_654, targetDate: '2030-06-01', monthlySpendMinor: null, returnBps: null },
      { id: 'generated-past', label: 'Synthetic past goal', access: 'instant', targetMinor: null, targetDate: '2026-01-01', monthlySpendMinor: null, returnBps: null },
    ],
    holdings: [...document.holdings,
      syntheticHolding({ name: 'Synthetic bond', valueMinor: 123_456, fixedTerm: syntheticTerm({ issueDate: '2026-06-24', maturityDate: '2026-12-24', termMonths: 6 }) }),
      syntheticHolding({ name: 'Synthetic long bond', valueMinor: 345_678, fixedTerm: syntheticTerm({ issueDate: '2026-02-28', maturityDate: '2029-02-28', termMonths: 36 }) }),
      syntheticHolding({ name: 'Synthetic matured', fixedTerm: syntheticTerm({ issueDate: '2026-05-30', maturityDate: '2026-11-30', termMonths: 6 }) }),
    ],
    plans: [{ id: 'generated-plan', label: 'Synthetic plan', dipRule: null, instalments: [
      { id: 'due', dueDate: '2027-01-04', plannedMinor: 246_810, status: 'planned', doneDate: null, boughtMinor: null },
      { id: 'done', dueDate: '2027-02-01', plannedMinor: 1_000, status: 'bought', doneDate: '2026-12-01', boughtMinor: 1_000 },
      { id: 'late', dueDate: '2026-12-01', plannedMinor: 1_000, status: 'planned', doneDate: null, boughtMinor: null },
    ] }],
  });
}
const unfold = (text: string) => text.replace(/\r\n /g, '');

test('the calendar lists upcoming payouts, instalments and goal dates without amounts or names', () => {
  const document = plannedDocument();
  const events = calendarEvents(document, { today: '2026-12-14', includeNames: false, reminderDays: 7 });
  assert.deepEqual(events.map((event) => [event.date, event.summary]), [
    ['2026-12-28', 'Fixed term pays out'], ['2027-01-04', 'Planned investment'], ['2027-03-01', 'Yearly interest payment'],
    ['2028-02-28', 'Yearly interest payment'], ['2029-02-28', 'Fixed term pays out'], ['2030-06-01', 'Goal date'],
  ]);
  const text = buildCalendar(events, 7, new Date('2026-12-14T10:15:30.123Z'));
  const readable = text.split('\r\n').filter((line) => !line.startsWith('UID:')).join('\n');
  for (const secret of ['1234', '1,234', '3456', '987', '2468', 'Synthetic', 'generated-']) assert.ok(!readable.includes(secret), `the file omits ${secret}`);
  assert.ok(text.split('\r\n').filter((line) => line.startsWith('UID:')).every((line) => /^UID:[0-9a-f]{16}@folio\.local$/.test(line)), 'identifiers are hashes');
  assert.match(text, /DTSTART;VALUE=DATE:20261228\r\nDTEND;VALUE=DATE:20261229\r\n/);
  assert.match(text, /DTSTAMP:20261214T101530Z\r\n/);
  assert.equal(text.match(/TRIGGER:-P7D/g)?.length, events.length);
  assert.ok(!buildCalendar(events, 0).includes('VALARM'));
  assert.throws(() => buildCalendar(events, 31), /0 to 30/);
});

test('calendar files are valid iCalendar text with stable identifiers', () => {
  const document = plannedDocument();
  const events = calendarEvents(document, { today: '2026-12-14', includeNames: true, reminderDays: 0 });
  const text = buildCalendar(events, 0);
  assert.ok(text.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n') && text.endsWith('END:VCALENDAR\r\n'));
  assert.ok(!/[^\r]\n/.test(text), 'every line ends with CRLF');
  for (const line of text.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75, `folded: ${line}`);
  assert.ok(unfold(text).includes('SUMMARY:Goal date: Synthetic goal\\; with\\, specials \\\\ and a long Latvian name: ilgtermiņa mērķis ģimenei un nākotnei'));
  assert.ok(unfold(text).includes('SUMMARY:Fixed term pays out: Synthetic bond'));
  const again = calendarEvents(document, { today: '2026-12-20', includeNames: false, reminderDays: 0 });
  assert.deepEqual(again.map((event) => event.uid), events.map((event) => event.uid), 'a later export updates the same events');
  assert.equal(new Set(events.map((event) => event.uid)).size, events.length);
});
