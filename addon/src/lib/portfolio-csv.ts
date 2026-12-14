import { parse, CsvError } from 'csv-parse/browser/esm/sync';
import { parseAmount } from './money.ts';
import { factIssues, parseHoldingFields, totalValue, type LocalHolding, type SourceFacts } from './portfolio.ts';

export const MAX_CSV_BYTES = 2_097_152;
export const CSV_HEADER = 'id,name,symbol,kind,value,currency,as_of,units,status,cost,mark,dividends,realized,fees\r\n';
const REQUIRED = ['id', 'name', 'kind', 'value', 'currency', 'as_of'];
const FACTS: { column: string; key: keyof SourceFacts; label: string; applies: (holding: LocalHolding) => boolean }[] = [
  { column: 'cost', key: 'costMinor', label: 'Cost', applies: (holding) => holding.kind !== 'cash' },
  { column: 'mark', key: 'markMinor', label: 'Mark', applies: (holding) => holding.kind !== 'cash' && holding.status !== 'sold' },
  { column: 'dividends', key: 'dividendsMinor', label: 'Dividends', applies: (holding) => holding.kind !== 'cash' },
  // Realized proceeds are required for sold rows and may legitimately be absent from open ones.
  { column: 'realized', key: 'realizedMinor', label: 'Realized proceeds', applies: () => false },
  { column: 'fees', key: 'feesMinor', label: 'Fees', applies: () => true },
];
const ALLOWED = [...REQUIRED, 'symbol', 'units', 'status', ...FACTS.map((fact) => fact.column)];

export interface ImportFinding {
  code: string;
  message: string;
  /** CSV line numbers, counting the header as line 1; empty when the finding concerns the whole file. */
  rows: number[];
  blocking: boolean;
}
export interface CsvPreview {
  holdings: LocalHolding[];
  findings: ImportFinding[];
  /** False while any blocking finding remains; such a preview must not replace account holdings. */
  reconciled: boolean;
}

/** Parses a snapshot CSV and reconciles its facts without throwing for reconciliation findings. */
export function previewHoldingsCsv(text: string, accountId: string, baseCurrency: string, sourceTotalMinor: number | null = null): CsvPreview {
  if (sourceTotalMinor !== null && (!Number.isSafeInteger(sourceTotalMinor) || sourceTotalMinor < 0)) {
    throw new Error('The source total must be a nonnegative amount in the portfolio base currency.');
  }
  if (new TextEncoder().encode(text).length > MAX_CSV_BYTES) throw new Error('The CSV exceeds the 2 MiB import limit.');
  let rows: unknown;
  try {
    rows = parse(text, {
      bom: true, skip_empty_lines: true, relax_column_count: false, record_delimiter: ['\r\n', '\n', '\r'],
      max_record_size: 8192, to: 5002,
    });
  } catch (error) {
    if (error instanceof CsvError) throw new Error('Invalid CSV structure. Use comma-separated fields, matching columns and correctly quoted text. No rows were imported.');
    throw error;
  }
  if (!Array.isArray(rows) || rows.length < 2 || rows.length > 5001 ||
      !rows.every((row: unknown) => Array.isArray(row) && row.every((cell: unknown) => typeof cell === 'string'))) {
    throw new Error('The CSV must contain a header and between one and 5,000 holdings.');
  }
  const table: string[][] = rows;
  const headers = table[0].map((header) => header.trim());
  if (new Set(headers).size !== headers.length || headers.some((header) => !ALLOWED.includes(header)) ||
      REQUIRED.some((header) => !headers.includes(header))) {
    throw new Error('CSV columns must include id,name,kind,value,currency,as_of; only symbol,units,status,cost,mark,dividends,realized and fees are optional.');
  }
  const findings = new Map<string, ImportFinding>();
  const note = (code: string, message: string, blocking: boolean, line?: number) => {
    const finding = findings.get(code) ?? { code, message, rows: [], blocking };
    if (line !== undefined) finding.rows.push(line);
    findings.set(code, finding);
  };
  const results = table.slice(1).map((cells, index) => {
    const line = index + 2;
    const read = (field: string) => {
      const column = headers.indexOf(field);
      return column === -1 ? '' : cells[column].trim();
    };
    if (read('currency') !== baseCurrency) throw new Error(`CSV row ${line} uses a different currency. Supply values in the portfolio base currency; no FX conversion is performed.`);
    let holding: LocalHolding;
    try {
      // A blank fact is unknown, never zero.
      const amount = (field: string) => read(field) === '' ? null : parseAmount(read(field), baseCurrency);
      holding = parseHoldingFields({
        id: read('id'), accountId, name: read('name'), symbol: read('symbol'),
        kind: read('kind'), valueMinor: parseAmount(read('value'), baseCurrency),
        asOfDate: read('as_of'), units: read('units') || null, status: read('status') || 'open',
        facts: {
          costMinor: amount('cost'), markMinor: amount('mark'), dividendsMinor: amount('dividends'),
          realizedMinor: amount('realized'), feesMinor: amount('fees'),
        },
        // The snapshot format has no planning columns; a re-import keeps them from the same holding ID.
        bucketId: null, fixedTerm: null, currencies: [],
      });
    } catch {
      throw new Error(`CSV row ${line} is invalid. Check its ID, name, kind, status, nonnegative value and facts, date and optional units. No rows were imported.`);
    }
    for (const issue of factIssues(holding)) note(issue.code, issue.message, true, line);
    if (holding.status !== 'sold' && holding.valueMinor > 0 && holding.units !== null && /^0(?:\.0+)?$/.test(holding.units)) {
      note('units-value-mismatch', 'A held (open or frozen) row records zero units but a positive value. Correct the units or the value.', true, line);
    }
    for (const fact of FACTS) {
      if (headers.includes(fact.column) && fact.applies(holding) && holding.facts[fact.key] === null) {
        note(`unknown-${fact.column}`, `${fact.label} not provided; kept as unknown, not zero.`, false, line);
      }
    }
    return holding;
  });
  if (new Set(results.map((holding) => holding.id)).size !== results.length) throw new Error('The CSV contains duplicate holding IDs. No rows were imported.');
  const total = totalValue(results);
  if (sourceTotalMinor === null) {
    note('no-source-total', 'No source total was entered, so the rows were not checked against a statement or tracker total.', false);
  } else if (sourceTotalMinor !== total) {
    note('source-total-mismatch', 'The value column does not add up to the source total. A position may be missing from the source summary or counted twice; reconcile the source before replacing this account.', true);
  }
  if (!headers.includes('status')) note('no-status-column', 'There is no status column, so every row is treated as an open, tradable position.', false);
  const absent = FACTS.filter((fact) => fact.column !== 'realized' && !headers.includes(fact.column)).map((fact) => fact.column);
  if (absent.length) note('unrecorded-facts', `There is no ${absent.join(', ')} column; those facts stay unknown for every row, not zero.`, false);
  const ordered = [...findings.values()].sort((left, right) => Number(right.blocking) - Number(left.blocking));
  return { holdings: results, findings: ordered, reconciled: !ordered.some((finding) => finding.blocking) };
}

/** Strict import: rejects the whole file unless every row and the optional source total reconcile. */
export function importHoldingsCsv(text: string, accountId: string, baseCurrency: string, sourceTotalMinor: number | null = null): LocalHolding[] {
  const preview = previewHoldingsCsv(text, accountId, baseCurrency, sourceTotalMinor);
  const blocking = preview.findings.find((finding) => finding.blocking);
  if (blocking) {
    const where = blocking.rows.length ? `CSV row${blocking.rows.length > 1 ? 's' : ''} ${blocking.rows.slice(0, 10).join(', ')}: ` : '';
    throw new Error(`Reconciliation is incomplete. ${where}${blocking.message} No rows were imported.`);
  }
  return preview.holdings;
}