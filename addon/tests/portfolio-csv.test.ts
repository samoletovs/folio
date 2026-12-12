import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CSV_HEADER, importHoldingsCsv, MAX_CSV_BYTES, previewHoldingsCsv } from '../src/lib/portfolio-csv.ts';

function generatedRow(index = 0) {
  return [`generated-${index}`, `"Generated, ""quoted"" holding ${index}"`, '', 'security', String(index + 1), 'EUR', '2026-09-01', '', '', '', '', '', '', ''].join(',');
}
test('CSV parsing is local, handles BOM/CRLF/quoted commas, and preserves stable IDs', () => {
  const rows = importHoldingsCsv('\uFEFF' + CSV_HEADER + generatedRow() + '\r\n', 'generated-account', 'EUR');
  assert.equal(rows[0].id, 'generated-0');
  assert.equal(rows[0].name, 'Generated, "quoted" holding 0');
  assert.equal(rows[0].valueMinor, 100);
  assert.equal(rows[0].units, null);
});
test('invalid columns, duplicate IDs, foreign currency and bad values fail before import', () => {
  for (const input of [
    '', CSV_HEADER, 'name,value\nGenerated,1', 'id,name,kind,value,currency,as_of,id\nx,y,cash,1,EUR,2026-09-01,x',
    CSV_HEADER + generatedRow() + '\n' + generatedRow(),
    CSV_HEADER + generatedRow().replace(',EUR,', ',USD,'),
    CSV_HEADER + generatedRow().replace(',1,EUR,', ',-1,EUR,'),
    CSV_HEADER + generatedRow().replace('2026-09-01', '2026-02-30'),
    CSV_HEADER + generatedRow().replace(',1,EUR,', ',1.001,EUR,'),
    CSV_HEADER + '"unterminated',
  ]) assert.throws(() => importHoldingsCsv(input, 'generated-account', 'EUR'));
});
test('CSV parsing never truncates oversized inputs into a successful partial import', () => {
  assert.throws(() => importHoldingsCsv('x'.repeat(MAX_CSV_BYTES + 1), 'generated', 'EUR'), /limit/);
  const oversized = CSV_HEADER + Array.from({ length: 5001 }, (_, index) => generatedRow(index)).join('\n');
  assert.throws(() => importHoldingsCsv(oversized, 'generated', 'EUR'), /5,000/);
});
test('errors describe rows without echoing any financial cell contents', () => {
  const marker = 'generated-private-marker';
  const input = CSV_HEADER + generatedRow().replace(',1,EUR,', `,${marker},EUR,`);
  assert.throws(() => importHoldingsCsv(input, 'generated', 'EUR'), (error: unknown) =>
    error instanceof Error && error.message.includes('row 2') && !error.message.includes(marker));
});

const FACT_HEADER = 'id,name,kind,value,currency,as_of,units,status,cost,mark,dividends,realized,fees\n';
type FactCells = Partial<Record<'id' | 'kind' | 'value' | 'units' | 'status' | 'cost' | 'mark' | 'dividends' | 'realized' | 'fees', string>>;
function factRow(cells: FactCells = {}) {
  const row = { id: 'generated-fact', kind: 'security', value: '120.00', units: '', status: 'open', cost: '', mark: '', dividends: '', realized: '', fees: '', ...cells };
  return [row.id, 'Generated fact holding', row.kind, row.value, 'EUR', '2026-09-01', row.units, row.status, row.cost, row.mark, row.dividends, row.realized, row.fees].join(',');
}
const unknown = { costMinor: null, markMinor: null, dividendsMinor: null, realizedMinor: null, feesMinor: null };

test('a row with separate mark, fees, dividends and realized proceeds keeps each field', () => {
  const [holding] = importHoldingsCsv(FACT_HEADER + factRow({ units: '3', cost: '100.00', mark: '120.00', dividends: '7.50', realized: '15.25', fees: '1.10' }), 'generated-account', 'EUR');
  assert.equal(holding.status, 'open');
  assert.equal(holding.valueMinor, 12_000);
  assert.deepEqual(holding.facts, { costMinor: 10_000, markMinor: 12_000, dividendsMinor: 750, realizedMinor: 1_525, feesMinor: 110 });
  const blank = previewHoldingsCsv(FACT_HEADER + factRow(), 'generated-account', 'EUR');
  assert.deepEqual(blank.holdings[0].facts, unknown, 'blank facts are unknown, never zero');
  assert.equal(blank.reconciled, true);
  for (const code of ['unknown-cost', 'unknown-mark', 'unknown-dividends', 'unknown-fees']) {
    const finding = blank.findings.find((item) => item.code === code);
    assert.deepEqual(finding && { rows: finding.rows, blocking: finding.blocking }, { rows: [2], blocking: false }, code);
  }
});

test('ambiguous or incomplete rows are reported and rejected before account replacement', () => {
  const marker = '987654.32';
  for (const [code, row] of [
    ['sold-position-held', factRow({ status: 'sold', value: marker, realized: marker })],
    ['sold-without-proceeds', factRow({ status: 'sold', value: '0' })],
    ['mark-value-mismatch', factRow({ value: marker, mark: '120.00', dividends: '7.50' })],
    ['mark-value-mismatch', factRow({ status: 'frozen', value: marker, mark: '120.00', dividends: '7.50' })],
    ['units-value-mismatch', factRow({ units: '0', value: marker })],
    ['units-value-mismatch', factRow({ status: 'frozen', units: '0', value: marker })],
    ['cash-security-facts', factRow({ kind: 'cash', cost: marker })],
    ['cash-sold', factRow({ kind: 'cash', status: 'sold', value: '0' })],
  ]) {
    const label = `${code} (${row.split(',')[7]})`;
    const text = FACT_HEADER + factRow({ id: 'generated-clean' }) + '\n' + row;
    const preview = previewHoldingsCsv(text, 'generated-account', 'EUR');
    assert.equal(preview.reconciled, false, label);
    const finding = preview.findings.find((item) => item.code === code);
    assert.deepEqual(finding && { rows: finding.rows, blocking: finding.blocking }, { rows: [3], blocking: true }, label);
    assert.ok(preview.findings.every((item) => !item.message.includes('987654')), label);
    assert.throws(() => importHoldingsCsv(text, 'generated-account', 'EUR'), (error: unknown) =>
      error instanceof Error && /Reconciliation is incomplete/.test(error.message) && error.message.includes('row 3') &&
      error.message.includes('No rows were imported') && !error.message.includes('987654'), label);
  }
  assert.throws(() => previewHoldingsCsv(FACT_HEADER + factRow({ status: 'closed' }), 'generated-account', 'EUR'), /row 2 is invalid/);
  assert.throws(() => previewHoldingsCsv(FACT_HEADER + factRow({ fees: '-1.00' }), 'generated-account', 'EUR'), /row 2 is invalid/);
});

test('a source total that differs from the value column blocks the import', () => {
  const text = FACT_HEADER + factRow({ id: 'generated-a', value: '100.00', mark: '100.00' }) + '\n' + factRow({ id: 'generated-b', value: '50.00', mark: '50.00' });
  const missing = previewHoldingsCsv(text, 'generated-account', 'EUR', 20_000);
  assert.equal(missing.reconciled, false);
  assert.deepEqual(missing.findings.find((finding) => finding.code === 'source-total-mismatch')?.blocking, true);
  assert.throws(() => importHoldingsCsv(text, 'generated-account', 'EUR', 20_000), /Reconciliation is incomplete/);
  assert.equal(previewHoldingsCsv(text, 'generated-account', 'EUR', 15_000).reconciled, true);
  assert.equal(previewHoldingsCsv(text, 'generated-account', 'EUR').findings.find((finding) => finding.code === 'no-source-total')?.blocking, false);
  assert.throws(() => previewHoldingsCsv(text, 'generated-account', 'EUR', -1), /source total/);
});

test('valuation-only CSVs still import with every source fact unknown', () => {
  const preview = previewHoldingsCsv('id,name,kind,value,currency,as_of\ngenerated-legacy,Generated legacy,security,1.00,EUR,2026-09-01\n', 'generated-account', 'EUR');
  assert.equal(preview.reconciled, true);
  assert.equal(preview.holdings[0].status, 'open');
  assert.deepEqual(preview.holdings[0].facts, unknown);
  assert.deepEqual(preview.findings.filter((finding) => !finding.blocking).map((finding) => finding.code).sort(), ['no-source-total', 'no-status-column', 'unrecorded-facts']);
});