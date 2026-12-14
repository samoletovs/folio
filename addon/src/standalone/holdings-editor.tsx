import { useEffect, useRef, useState, type FormEvent } from 'react';
import { bpsToPercentText, percentToBps } from '../lib/decimal.ts';
import { defaultMaturity } from '../lib/fixed-terms.ts';
import { formatMoney, parseAmount } from '../lib/money.ts';
import { parseLocalHolding, unknownFacts, type CurrencyExposure, type FixedTerm, type LocalHolding, type PortfolioDocument } from '../lib/portfolio.ts';
import { CSV_HEADER, MAX_CSV_BYTES, previewHoldingsCsv, type CsvPreview, type ImportFinding } from '../lib/portfolio-csv.ts';
import { localDate } from '../lib/working-days.ts';
import { editableAmount } from './amounts.ts';
import { downloadPrivateFile } from './download.ts';

type TermUnit = 'months' | 'years';
interface ExposureRow { key: string; currency: string; share: string; amount: string }
function termMonths(count: string, unit: TermUnit): number {
  const value = Number(count.trim());
  if (!/^[1-9]\d?$/.test(count.trim()) || (unit === 'months' ? value > 12 : value > 30)) {
    throw new Error(unit === 'months' ? 'Enter a term from 1 to 12 months, or choose years.' : 'Enter a term from 1 to 30 years.');
  }
  return unit === 'years' ? value * 12 : value;
}
function percent(text: string, message: string, minimum: number): number {
  let bps: number;
  try { bps = percentToBps(text); } catch { throw new Error(message); }
  if (bps < minimum || bps > 10_000) throw new Error(message);
  return bps;
}
export function HoldingEditor({ document, holding, busy, onSave, onCancel }: {
  document: PortfolioDocument; holding: LocalHolding | null; busy: boolean;
  onSave: (holding: LocalHolding) => Promise<void>; onCancel: () => void;
}) {
  const today = localDate();
  const term = holding?.fixedTerm ?? null;
  const [accountId, setAccountId] = useState(holding?.accountId ?? document.accounts[0]?.id ?? '');
  const [name, setName] = useState(holding?.name ?? '');
  const [symbol, setSymbol] = useState(holding?.symbol ?? '');
  const [kind, setKind] = useState<LocalHolding['kind']>(holding?.kind ?? 'security');
  const [value, setValue] = useState(holding ? editableAmount(holding.valueMinor, document.baseCurrency) : '');
  const [date, setDate] = useState(holding?.asOfDate ?? new Date().toISOString().slice(0, 10));
  const [units, setUnits] = useState(holding?.units ?? '');
  const [bucketId, setBucketId] = useState(holding?.bucketId ?? '');
  const [hasTerm, setHasTerm] = useState(term !== null);
  const [issueDate, setIssueDate] = useState(term?.issueDate ?? today);
  const [termCount, setTermCount] = useState(term ? String(term.termMonths > 12 ? term.termMonths / 12 : term.termMonths) : '12');
  const [termUnit, setTermUnit] = useState<TermUnit>(term && term.termMonths > 12 ? 'years' : 'months');
  const [maturity, setMaturity] = useState(term?.maturityDate ?? defaultMaturity(today, 12));
  const [maturityEdited, setMaturityEdited] = useState(false);
  const [rate, setRate] = useState(term ? bpsToPercentText(term.rateBps) : '');
  const [earlyExit, setEarlyExit] = useState<FixedTerm['earlyExit']>(term?.earlyExit ?? 'days');
  const [autoReinvest, setAutoReinvest] = useState(term?.autoReinvest ?? false);
  const [exposures, setExposures] = useState<ExposureRow[]>(() => (holding?.currencies ?? []).map((entry) => ({
    key: crypto.randomUUID(), currency: entry.currency, share: bpsToPercentText(entry.shareBps),
    amount: entry.amountMinor === null ? '' : editableAmount(entry.amountMinor, entry.currency),
  })));
  const [error, setError] = useState('');
  const termAllowed = kind === 'security' || kind === 'cash';
  // The editor replaces the page, so keyboard focus moves to its heading.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  // Until the maturity date is edited by hand, it follows the start date and the term.
  function updateTerm(nextIssue: string, nextCount: string, nextUnit: TermUnit) {
    setIssueDate(nextIssue); setTermCount(nextCount); setTermUnit(nextUnit);
    if (maturityEdited) return;
    try { setMaturity(defaultMaturity(nextIssue, termMonths(nextCount, nextUnit))); } catch { /* Incomplete input keeps the previous date. */ }
  }
  const updateExposure = (key: string, changes: Partial<ExposureRow>) => setExposures(exposures.map((row) => row.key === key ? { ...row, ...changes } : row));
  async function submit(event: FormEvent) {
    event.preventDefault(); setError('');
    try {
      const valueMinor = parseAmount(value, document.baseCurrency);
      const facts = holding?.facts ?? unknownFacts();
      const fixedTerm: FixedTerm | null = termAllowed && hasTerm ? {
        issueDate, maturityDate: maturity, termMonths: termMonths(termCount, termUnit),
        rateBps: percent(rate, 'Enter the yearly rate as a percentage from 0 to 100 with at most two decimals, such as 3.25.', 0),
        earlyExit, autoReinvest,
      } : null;
      const currencies: CurrencyExposure[] = exposures.map((row) => {
        const currency = row.currency.trim().toUpperCase();
        return {
          currency, shareBps: percent(row.share, 'Enter each currency share as a percentage from 0.01 to 100, such as 60.', 1),
          amountMinor: row.amount.trim() ? parseAmount(row.amount.trim(), currency) : null,
        };
      });
      await onSave(parseLocalHolding({
        id: holding?.id ?? crypto.randomUUID(), accountId, name: name.trim(), symbol: symbol.trim(),
        kind, valueMinor, asOfDate: date,
        units: kind === 'cash' ? null : units.trim() || null,
        status: holding?.status ?? 'open',
        // A manually revalued holding no longer matches the imported mark, which then becomes unknown.
        facts: { ...facts, markMinor: holding && valueMinor !== holding.valueMinor ? null : facts.markMinor },
        bucketId: bucketId || null, fixedTerm, currencies,
      }));
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'The holding was not saved.'); }
  }
  const imported = holding !== null && (holding.status !== 'open' || Object.values(holding.facts).some((fact) => fact !== null));
  return <section className="folio-editor">
    <h2 ref={heading} tabIndex={-1}>{holding ? 'Update holding' : 'Add a holding or cash balance'}</h2>
    <p>Enter its total current value in {document.baseCurrency}, as reported by your statement or manual valuation. Units are descriptive only; no prices or exchange rates are fetched.</p>
    {holding && <p className="folio-note">Stable CSV holding ID: <code>{holding.id}</code>. Keep this ID on subsequent account imports to preserve policy references.</p>}
    {imported && holding && <p className="folio-note">This holding was imported as {holding.status} with separate source facts. They are kept unchanged; changing the value clears the imported mark. Import the account snapshot again to update its status or facts.</p>}
    <form className="folio-stack" onSubmit={submit}>
      <div className="folio-edit-row">
        <label>Account<select required value={accountId} disabled={busy || holding !== null} onChange={(event) => setAccountId(event.target.value)}>{document.accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
        <label>Holding name<input required maxLength={200} value={name} disabled={busy} onChange={(event) => setName(event.target.value)} /></label>
        <label>Kind<select value={kind} disabled={busy} onChange={(event) => {
          const next = event.target.value;
          if (next === 'security' || next === 'cash' || next === 'pension' || next === 'real-estate') setKind(next);
        }}><option value="security">Investment / security</option><option value="cash">Cash balance</option><option value="pension">Private pension</option><option value="real-estate">Real estate</option></select></label>
      </div>
      <div className="folio-edit-row">
        <label>Current value ({document.baseCurrency})<input required inputMode="decimal" value={value} disabled={busy} onChange={(event) => setValue(event.target.value)} /></label>
        <label>Valued on<input required type="date" value={date} disabled={busy} onChange={(event) => setDate(event.target.value)} /></label>
        <label>Symbol or reference (optional)<input maxLength={200} value={symbol} disabled={busy} onChange={(event) => setSymbol(event.target.value)} /></label>
        {kind !== 'cash' && <label>Units (optional)<input inputMode="decimal" value={units} disabled={busy} onChange={(event) => setUnits(event.target.value)} /></label>}
        {document.buckets.length > 0 && <label className="folio-wide">Goal<select value={bucketId} disabled={busy} onChange={(event) => setBucketId(event.target.value)}><option value="">Not assigned</option>{document.buckets.map((bucket) => <option key={bucket.id} value={bucket.id}>{bucket.label}</option>)}</select></label>}
      </div>
      {termAllowed && <fieldset>
        <legend>Fixed term</legend>
        <label className="folio-check"><input type="checkbox" checked={hasTerm} disabled={busy} onChange={(event) => setHasTerm(event.target.checked)} />This is a fixed-term product, such as a savings bond or a term deposit</label>
        {hasTerm && <>
          <div className="folio-field-grid">
            <label>Start date<input required type="date" value={issueDate} disabled={busy} onChange={(event) => updateTerm(event.target.value, termCount, termUnit)} /></label>
            <label>Term<input required inputMode="numeric" maxLength={2} value={termCount} disabled={busy} onChange={(event) => updateTerm(issueDate, event.target.value, termUnit)} /></label>
            <label>Term unit<select value={termUnit} disabled={busy} onChange={(event) => updateTerm(issueDate, termCount, event.target.value === 'years' ? 'years' : 'months')}><option value="months">Months</option><option value="years">Years</option></select></label>
            <label>Maturity date<input required type="date" value={maturity} disabled={busy} onChange={(event) => { setMaturity(event.target.value); setMaturityEdited(true); }} /></label>
            <label>Yearly rate (%)<input required inputMode="decimal" value={rate} disabled={busy} onChange={(event) => setRate(event.target.value)} /></label>
            <label className="folio-wide">Early exit<select value={earlyExit} disabled={busy} onChange={(event) => setEarlyExit(event.target.value === 'none' ? 'none' : 'days')}><option value="days">Possible within days; interest can be lost</option><option value="none">Not possible before maturity</option></select></label>
          </div>
          <label className="folio-check"><input type="checkbox" checked={autoReinvest} disabled={busy} onChange={(event) => setAutoReinvest(event.target.checked)} />Renews automatically at maturity</label>
          <p className="folio-note">Enter the principal as the current value. The maturity date follows the start date and the term until you change it. folio estimates simple interest from the rate and the term; the payout falls on the next working day after maturity. Your provider's statement is authoritative.</p>
        </>}
      </fieldset>}
      <fieldset>
        <legend>Currency exposure</legend>
        <p className="folio-note">Optional. If part of this value is held or invested in another currency, enter that share. For example, an unhedged fund of US shares is about 100% USD; a euro-hedged share class is mostly EUR. folio does not convert currencies.</p>
        {exposures.map((row) => <div className="folio-field-grid" key={row.key}>
          <label>Currency code<input required maxLength={3} autoCapitalize="characters" value={row.currency} disabled={busy} onChange={(event) => updateExposure(row.key, { currency: event.target.value })} /></label>
          <label>Share of the value (%)<input required inputMode="decimal" value={row.share} disabled={busy} onChange={(event) => updateExposure(row.key, { share: event.target.value })} /></label>
          <label>Amount in that currency (optional)<input inputMode="decimal" value={row.amount} disabled={busy} onChange={(event) => updateExposure(row.key, { amount: event.target.value })} /></label>
          <button type="button" className="folio-secondary" disabled={busy} aria-label={`Remove the ${row.currency.trim().toUpperCase() || 'new'} currency row`} onClick={() => setExposures(exposures.filter((item) => item.key !== row.key))}>Remove</button>
        </div>)}
        {exposures.length < 5 && <div className="folio-actions"><button type="button" className="folio-secondary" disabled={busy} onClick={() => setExposures([...exposures, { key: crypto.randomUUID(), currency: '', share: '100', amount: '' }])}>Add a currency</button></div>}
      </fieldset>
      {error && <p role="alert" className="folio-error">{error}</p>}
      <div className="folio-actions"><button disabled={busy} type="submit">{busy ? 'Encrypting...' : 'Save holding'}</button><button disabled={busy} type="button" className="folio-secondary" onClick={onCancel}>Cancel</button></div>
    </form>
  </section>;
}

export function CsvImporter({ document, busy, onImport, onCancel }: {
  document: PortfolioDocument; busy: boolean;
  onImport: (accountId: string, holdings: LocalHolding[]) => Promise<void>;
  onCancel: () => void;
}) {
  const [accountId, setAccountId] = useState(document.accounts[0]?.id ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [sourceTotal, setSourceTotal] = useState('');
  const [result, setResult] = useState<CsvPreview | null>(null);
  const [error, setError] = useState('');
  const [parsing, setParsing] = useState(false);
  async function preview(event: FormEvent) {
    event.preventDefault(); setError(''); setResult(null);
    if (!file) { setError('Choose a local CSV file.'); return; }
    setParsing(true);
    try {
      let total: number | null = null;
      if (sourceTotal.trim()) {
        try { total = parseAmount(sourceTotal.trim(), document.baseCurrency); }
        catch { throw new Error(`Enter the source total as a nonnegative ${document.baseCurrency} amount with a decimal point, or leave it blank.`); }
      }
      if (file.size > MAX_CSV_BYTES) throw new Error('Choose a CSV smaller than 2 MiB.');
      let text: string;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
      catch { throw new Error('The CSV could not be read as UTF-8. Save a UTF-8 copy locally and retry.'); }
      setResult(previewHoldingsCsv(text, accountId, document.baseCurrency, total));
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'The CSV could not be read.'); }
    finally { setParsing(false); }
  }
  async function apply() {
    if (!result?.reconciled || !window.confirm('Replace all current holdings in the selected account with these CSV rows? Other accounts and recorded snapshots are unchanged.')) return;
    try { await onImport(accountId, result.holdings); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'The CSV was not imported.'); }
  }
  const fact = (minor: number | null) => minor === null ? 'Unknown' : formatMoney(minor, document.baseCurrency);
  const blocking = result?.findings.filter((finding) => finding.blocking) ?? [];
  const notes = result?.findings.filter((finding) => !finding.blocking) ?? [];
  return <section><h2>Import an account snapshot</h2>
    <p>This replaces the selected account's current holdings, not its transaction history. Use stable holding IDs on repeat imports. Values must already be in {document.baseCurrency}; this is a generic snapshot format, not an automatic broker-export translator.</p>
    <p className="folio-note">Required columns: id,name,kind,value,currency,as_of. Optional: symbol,units,status,cost,mark,dividends,realized,fees. The value column is the current market value used for allocation; keep cost, mark, dividends, realized sale proceeds and fees in their own columns and leave unknown facts blank. Status is open, sold or frozen; a sold row has zero value and its proceeds in realized. Use comma-separated UTF-8 text, decimal points, and YYYY-MM-DD dates.</p>
    <form onSubmit={preview} className="folio-stack">
      <label>Account to replace<select disabled={busy || parsing} value={accountId} onChange={(event) => { setAccountId(event.target.value); setResult(null); }}>{document.accounts.map((account) => <option value={account.id} key={account.id}>{account.name}</option>)}</select></label>
      <label>Local CSV file<input required type="file" accept=".csv,text/csv" disabled={busy || parsing} onChange={(event) => { setFile(event.target.files?.[0] ?? null); setResult(null); }} /></label>
      <label>Source total of the value column ({document.baseCurrency}, optional)<input inputMode="decimal" value={sourceTotal} disabled={busy || parsing} onChange={(event) => { setSourceTotal(event.target.value); setResult(null); }} /></label>
      <p className="folio-note">Enter the account total from the statement or tracker summary to check that no position is missing or counted twice.</p>
      <div className="folio-actions"><button disabled={busy || parsing} type="submit">{parsing ? 'Reading locally...' : 'Preview CSV'}</button><button type="button" className="folio-secondary" onClick={() => downloadPrivateFile(CSV_HEADER, 'folio-snapshot-template.csv', 'text/csv')}>Download empty template</button><button type="button" className="folio-secondary" disabled={busy || parsing} onClick={onCancel}>Cancel</button></div>
    </form>
    {error && <p className="folio-error" role="alert">{error}</p>}
    {result && <div aria-live="polite"><h3>{result.holdings.length} holdings {result.reconciled ? 'ready for review' : 'not reconciled'}</h3>
      {blocking.length > 0 && <div className="folio-error" role="alert"><p>Replacement is blocked until the source is corrected and previewed again:</p><ul>{blocking.map((finding) => <li key={finding.code}>{finding.message}{rowList(finding)}</li>)}</ul></div>}
      {notes.length > 0 && <div className="folio-note"><p>Facts the source did not provide:</p><ul>{notes.map((finding) => <li key={finding.code}>{finding.message}{rowList(finding)}</li>)}</ul></div>}
      <div className="folio-table-wrap" tabIndex={0} role="region" aria-label="CSV preview; scroll for all columns"><table><caption>First 20 rows of the proposed replacement</caption><thead><tr><th>Name</th><th>Kind</th><th>Status</th><th>Value</th><th>Mark</th><th>Cost</th><th>Dividends</th><th>Realized</th><th>Fees</th><th>Valued on</th></tr></thead><tbody>{result.holdings.slice(0, 20).map((row) => <tr key={row.id}><th scope="row">{row.name}</th><td>{row.kind}</td><td>{row.status}</td><td>{formatMoney(row.valueMinor, document.baseCurrency)}</td><td>{fact(row.facts.markMinor)}</td><td>{fact(row.facts.costMinor)}</td><td>{fact(row.facts.dividendsMinor)}</td><td>{fact(row.facts.realizedMinor)}</td><td>{fact(row.facts.feesMinor)}</td><td>{row.asOfDate}</td></tr>)}</tbody></table></div>
      {result.reconciled
        ? <p>The current {document.holdings.filter((holding) => holding.accountId === accountId).length} holdings in this account will be replaced. IPS mappings are retained so classifications can be reviewed explicitly. Sold rows stay on record but are excluded from allocation; frozen rows must be observed or reserved in the IPS.</p>
        : <p>No holdings were replaced. Correct the listed rows in the source file, then preview it again.</p>}
      <button disabled={busy || !result.reconciled} onClick={() => { void apply(); }}>{busy ? 'Encrypting import...' : 'Replace account holdings'}</button>
    </div>}
  </section>;
}
function rowList(finding: ImportFinding) {
  if (!finding.rows.length) return '';
  const shown = finding.rows.slice(0, 20).join(', ');
  return ` CSV row${finding.rows.length > 1 ? 's' : ''} ${shown}${finding.rows.length > 20 ? ` and ${finding.rows.length - 20} more` : ''}.`;
}
