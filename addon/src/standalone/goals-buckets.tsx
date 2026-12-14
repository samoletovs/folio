import { useEffect, useRef, useState, type FormEvent } from 'react';
import { bucketOverview, holdingAccess, type BucketFlag, type BucketStatus } from '../lib/buckets.ts';
import { bpsToPercentText, percentToBps } from '../lib/decimal.ts';
import { formatBps, formatMoney, parseAmount } from '../lib/money.ts';
import { isAccessLevel, type AccessLevel, type Bucket, type LocalHolding, type PortfolioDocument } from '../lib/portfolio.ts';
import { holdingKey } from '../types/index.ts';
import { editableAmount } from './amounts.ts';
import { useFocusAfterRender } from './focus.ts';

export const ACCESS_NEEDED: Record<AccessLevel, string> = { instant: 'The same day', days: 'Within a few days', locked: 'Can stay locked' };
export const ACCESS_HELD: Record<AccessLevel, string> = { instant: 'Same day', days: 'Within days', locked: 'Locked' };
const FLAG_TEXT: Record<BucketFlag, string> = {
  'not-instant': 'Some of this money takes days to reach, but this goal needs it the same day.',
  locked: 'Some of this money is locked (a pension, property, a frozen holding or a term without early exit), but this goal needs it sooner.',
  'price-risk': 'Some of this money is invested and can fall in price before it is needed.',
  'matures-after-goal': 'A fixed term in this goal pays out after the goal date.',
  frozen: 'A frozen holding is counted here. It cannot be sold now.',
  'date-passed': 'The goal date has passed. Update or remove the goal.',
};
const tenths = (value: number) => `${Math.floor(value / 10)}.${value % 10}`;

function BucketEditor({ document, bucket, busy, onSave, onCancel }: {
  document: PortfolioDocument; bucket: Bucket | null; busy: boolean;
  onSave: (bucket: Bucket) => Promise<void>; onCancel: () => void;
}) {
  const currency = document.baseCurrency;
  const [label, setLabel] = useState(bucket?.label ?? '');
  const [access, setAccess] = useState<AccessLevel>(bucket?.access ?? 'instant');
  const [target, setTarget] = useState(bucket?.targetMinor ? editableAmount(bucket.targetMinor, currency) : '');
  const [targetDate, setTargetDate] = useState(bucket?.targetDate ?? '');
  const [spend, setSpend] = useState(bucket?.monthlySpendMinor ? editableAmount(bucket.monthlySpendMinor, currency) : '');
  const [returnRate, setReturnRate] = useState(bucket?.returnBps === null || bucket?.returnBps === undefined ? '' : bpsToPercentText(bucket.returnBps));
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const amount = (text: string, field: string) => {
    if (!text.trim()) return null;
    const value = parseAmount(text.trim(), currency);
    if (value === 0) throw new Error(`Enter a ${field} above zero, or leave it blank.`);
    return value;
  };
  async function submit(event: FormEvent) {
    event.preventDefault(); setError('');
    try {
      let returnBps: number | null = null;
      if (returnRate.trim()) {
        try { returnBps = percentToBps(returnRate); } catch { returnBps = -1; }
        if (returnBps < 0 || returnBps > 2_000) throw new Error('Enter the assumed yearly return as a percentage from 0 to 20, or leave it blank.');
      }
      await onSave({
        id: bucket?.id ?? crypto.randomUUID(), label: label.trim(), access,
        targetMinor: amount(target, 'target'), targetDate: targetDate || null,
        monthlySpendMinor: amount(spend, 'monthly spending'), returnBps,
      });
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'The goal was not saved.'); }
  }
  return <section className="folio-editor" aria-labelledby="bucket-editor-title">
    <h2 id="bucket-editor-title" ref={heading} tabIndex={-1}>{bucket ? 'Update goal' : 'Add a goal'}</h2>
    <p>A goal groups holdings by what the money is for, such as an emergency reserve or a dated purchase. Then assign holdings to it.</p>
    <form className="folio-stack" onSubmit={submit}>
      <div className="folio-edit-row">
        <label>Name<input required maxLength={200} value={label} disabled={busy} onChange={(event) => setLabel(event.target.value)} /></label>
        <label>Money needed<select value={access} disabled={busy} onChange={(event) => { if (isAccessLevel(event.target.value)) setAccess(event.target.value); }}>
          {(['instant', 'days', 'locked'] as const).map((level) => <option key={level} value={level}>{ACCESS_NEEDED[level]}</option>)}
        </select></label>
      </div>
      <div className="folio-edit-row">
        <label>Target amount ({currency}, optional)<input inputMode="decimal" value={target} disabled={busy} onChange={(event) => setTarget(event.target.value)} /></label>
        <label>Goal date (optional)<input type="date" value={targetDate} disabled={busy} onChange={(event) => setTargetDate(event.target.value)} /></label>
        <label>Monthly spending it covers ({currency}, optional)<input inputMode="decimal" value={spend} disabled={busy} onChange={(event) => setSpend(event.target.value)} /></label>
        <label>Assumed yearly return (%, optional)<input inputMode="decimal" value={returnRate} disabled={busy} onChange={(event) => setReturnRate(event.target.value)} /></label>
      </div>
      <p className="folio-note">Monthly spending shows how many months an emergency reserve lasts. The assumed return only changes the monthly saving estimate; it is your assumption, not a forecast.</p>
      {error && <p role="alert" className="folio-error">{error}</p>}
      <div className="folio-actions"><button disabled={busy} type="submit">{busy ? 'Encrypting...' : 'Save goal'}</button><button type="button" className="folio-secondary" disabled={busy} onClick={onCancel}>Cancel</button></div>
    </form>
  </section>;
}

function BucketCard({ status, document, busy, today, onEdit, onRemove }: {
  status: BucketStatus; document: PortfolioDocument; busy: boolean; today: string; onEdit: () => void; onRemove: () => void;
}) {
  const money = (value: number) => formatMoney(value, document.baseCurrency);
  const { bucket } = status;
  const headingId = `bucket-${bucket.id}`;
  const assumption = bucket.returnBps ? `assuming ${formatBps(bucket.returnBps)} a year` : 'with no assumed return';
  return <article className="folio-card" aria-labelledby={headingId}>
    <div className="folio-section-heading">
      <h3 id={headingId} tabIndex={-1}>{bucket.label}</h3>
      <div className="folio-row-actions"><button className="folio-secondary" disabled={busy} onClick={onEdit} aria-label={`Update ${bucket.label}`}>Update</button><button className="folio-secondary" disabled={busy} onClick={onRemove} aria-label={`Remove ${bucket.label}`}>Remove</button></div>
    </div>
    <p className="folio-note">Money needed: {ACCESS_NEEDED[bucket.access].toLowerCase()}{bucket.targetDate && `. Goal date ${bucket.targetDate}`}</p>
    <dl className="folio-totals">
      <div><dt>Assigned</dt><dd>{money(status.fundedMinor)}</dd></div>
      {bucket.targetMinor !== null && <div><dt>Target</dt><dd>{money(bucket.targetMinor)}<small>{status.progressPercent}% reached</small></dd></div>}
      {status.gapMinor !== null && status.gapMinor > 0 && <div><dt>Still needed</dt><dd>{money(status.gapMinor)}{status.monthlySavingMinor === 0 && bucket.returnBps !== null && <small>Your assumed {formatBps(bucket.returnBps)} a year closes this by the goal date; it is not a forecast</small>}</dd></div>}
      {status.monthlySavingMinor !== null && status.monthlySavingMinor > 0 && <div><dt>Saving needed each month</dt><dd>{money(status.monthlySavingMinor)}<small>for {status.monthsToTarget} months, {assumption}</small></dd></div>}
      {status.coverTenths !== null && bucket.monthlySpendMinor !== null && <div><dt>Months of spending covered</dt><dd>{tenths(status.coverTenths)}<small>at {money(bucket.monthlySpendMinor)} a month, from money reachable within days</small></dd></div>}
    </dl>
    <p>Available the same day: {money(status.instantMinor)}. Within days: {money(status.daysMinor)}. Locked: {money(status.lockedMinor)}.</p>
    {status.flags.length > 0 && <ul className="folio-warning">{status.flags.map((flag) => <li key={flag}>{FLAG_TEXT[flag]}</li>)}</ul>}
    {status.lines.length === 0
      ? <p className="folio-note">No holdings are assigned yet. Assign them below.</p>
      : <details><summary>{status.lines.length} {status.lines.length === 1 ? 'holding' : 'holdings'} in this goal</summary><ul>{status.lines.map((line) => <li key={holdingKey(line.holding.accountId, line.holding.id)}>
        {line.holding.name}: {money(line.holding.valueMinor)}, {ACCESS_HELD[line.access.access].toLowerCase()}<PayoutNote holding={line.holding} payout={line.access.availableDate} today={today} inline />
      </li>)}</ul></details>}
  </article>;
}

/** A fixed term's payout date, or a matured warning once that date has passed. */
function PayoutNote({ holding, payout, today, inline = false }: { holding: LocalHolding; payout: string | null; today: string; inline?: boolean }) {
  if (payout === null || holding.fixedTerm === null) return null;
  if (payout < today) {
    const text = `Matured ${holding.fixedTerm.maturityDate}: update the holding`;
    return inline ? <span className="folio-warning">. {text}</span> : <small className="folio-warning">{text}</small>;
  }
  return inline ? <>, pays out {payout}</> : <small>Pays out {payout}</small>;
}

export function GoalsBuckets({ document, busy, today, onSave }: {
  document: PortfolioDocument; busy: boolean; today: string; onSave: (document: PortfolioDocument) => Promise<void>;
}) {
  const [editing, setEditing] = useState<Bucket | 'new' | null>(null);
  const [error, setError] = useState('');
  // The chosen goal shows while its save runs; selects stay focusable so keyboard users keep their place.
  const [pending, setPending] = useState<{ key: string; bucketId: string } | null>(null);
  const focusLater = useFocusAfterRender();
  const overview = bucketOverview(document, today);
  const money = (value: number) => formatMoney(value, document.baseCurrency);
  const current = document.holdings.filter((holding) => holding.status !== 'sold');
  // Closing the editor returns keyboard focus to the saved goal, or to the control that opened it.
  const closeEditor = (target: string) => { setEditing(null); focusLater(target); };
  async function saveBucket(bucket: Bucket) {
    const exists = document.buckets.some((item) => item.id === bucket.id);
    await onSave({ ...document, buckets: exists ? document.buckets.map((item) => item.id === bucket.id ? bucket : item) : [...document.buckets, bucket] });
    closeEditor(`bucket-${bucket.id}`);
  }
  async function removeBucket(bucket: Bucket) {
    if (!window.confirm(`Remove the goal "${bucket.label}"? Its holdings stay and become unassigned.`)) return;
    setError('');
    try {
      await onSave({ ...document, buckets: document.buckets.filter((item) => item.id !== bucket.id),
        holdings: document.holdings.map((holding) => holding.bucketId === bucket.id ? { ...holding, bucketId: null } : holding) });
      focusLater('goals-add');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'The goal was not removed.'); }
  }
  async function assign(holding: LocalHolding, bucketId: string) {
    setError('');
    const key = holdingKey(holding.accountId, holding.id);
    try { await onSave({ ...document, holdings: document.holdings.map((item) => holdingKey(item.accountId, item.id) === key ? { ...item, bucketId: bucketId || null } : item) }); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'The holding was not assigned.'); }
  }
  if (editing !== null) return <BucketEditor document={document} bucket={editing === 'new' ? null : editing} busy={busy} onSave={saveBucket} onCancel={() => closeEditor(editing === 'new' ? 'goals-add' : `bucket-${editing.id}`)} />;
  return <>
    <section aria-labelledby="goals-title">
      <div className="folio-section-heading"><div><h2 id="goals-title">Goals and buckets</h2><p>Group holdings by what the money is for. folio compares how quickly each goal's money can be reached with when the goal needs it.</p></div>
        <div className="folio-actions"><button id="goals-add" disabled={busy || document.buckets.length >= 50} onClick={() => setEditing('new')}>Add a goal</button></div></div>
      {error && <p className="folio-error" role="alert">{error}</p>}
      {document.buckets.length === 0 && <p>No goals yet. Add a goal, such as an emergency reserve or a dated purchase, then assign holdings to it.</p>}
      {overview.buckets.map((status) => <BucketCard key={status.bucket.id} status={status} document={document} busy={busy} today={today} onEdit={() => setEditing(status.bucket)} onRemove={() => { void removeBucket(status.bucket); }} />)}
      {document.buckets.length > 0 && <>
        <p><strong>Not assigned to a goal:</strong> {overview.unassigned.length} {overview.unassigned.length === 1 ? 'holding' : 'holdings'}, {money(overview.unassignedMinor)}</p>
        <p className="folio-note">The monthly saving assumes deposits at each month end and your assumed return; it is an estimate, not a forecast. Values are your recorded values, not live quotes.</p>
      </>}
    </section>
    {document.buckets.length > 0 && <section aria-labelledby="assign-title">
      <h2 id="assign-title">Assign holdings</h2>
      <p>Each change is saved immediately, encrypted.</p>
      {current.length === 0 ? <p>No holdings are recorded yet. Add them in Accounts and holdings.</p> : <div className="folio-table-wrap" tabIndex={0} role="region" aria-label="Goal assignments"><table className="folio-compact folio-assign"><caption>Current holdings and their goals</caption><thead><tr><th scope="col">Holding</th><th scope="col">Goal</th><th scope="col">Can be reached</th><th scope="col">Value</th><th scope="col">Account</th></tr></thead><tbody>
        {current.map((holding) => {
          const access = holdingAccess(holding);
          const key = holdingKey(holding.accountId, holding.id);
          return <tr key={key}><th scope="row">{holding.name}</th>
            <td><select aria-label={`Goal for ${holding.name}`} aria-disabled={busy || undefined} value={pending?.key === key ? pending.bucketId : holding.bucketId ?? ''} onChange={(event) => {
              if (busy) return;
              const bucketId = event.target.value;
              setPending({ key, bucketId });
              void assign(holding, bucketId).finally(() => setPending(null));
            }}><option value="">Not assigned</option>{document.buckets.map((bucket) => <option key={bucket.id} value={bucket.id}>{bucket.label}</option>)}</select></td>
            <td>{ACCESS_HELD[access.access]}<PayoutNote holding={holding} payout={access.availableDate} today={today} /></td>
            <td className="folio-nowrap">{money(holding.valueMinor)}</td><td>{document.accounts.find((account) => account.id === holding.accountId)?.name}</td></tr>;
        })}
      </tbody></table></div>}
    </section>}
  </>;
}
