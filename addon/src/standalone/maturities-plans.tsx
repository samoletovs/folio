import { useEffect, useRef, useState, type FormEvent } from 'react';
import { isDecimalText, percentToBps, toMicros } from '../lib/decimal.ts';
import { DUE_SOON_DAYS, maturityLadder, type LadderRow } from '../lib/fixed-terms.ts';
import { buildCalendar, calendarEvents } from '../lib/ics.ts';
import { formatBps, formatMoney, parseAmount } from '../lib/money.ts';
import { scheduleInstalments, summarisePlan, type PlanSummary } from '../lib/plans.ts';
import type { DipRule, Instalment, InvestmentPlan, PortfolioDocument } from '../lib/portfolio.ts';
import { holdingKey } from '../types/index.ts';
import { editableAmount } from './amounts.ts';
import { downloadPrivateFile } from './download.ts';
import { useFocusAfterRender } from './focus.ts';

const termText = (months: number) => months > 12 ? `${months / 12} years` : `${months} ${months === 1 ? 'month' : 'months'}`;
const monthName = (month: string) => new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
function stateText(row: LadderRow) {
  if (row.state === 'matured') return `Matured ${row.term.maturityDate}: update the holding`;
  if (row.daysToPayout === 0) return 'Pays out today';
  if (row.state === 'due-soon') return `Pays out in ${row.daysToPayout} ${row.daysToPayout === 1 ? 'day' : 'days'}`;
  return 'Running';
}
function percent(text: string, message: string, minimum: number, maximum: number): number {
  let bps: number;
  try { bps = percentToBps(text); } catch { throw new Error(message); }
  if (bps < minimum || bps > maximum) throw new Error(message);
  return bps;
}
const failed = (failure: unknown, fallback: string) => failure instanceof Error ? failure.message : fallback;

function Ladder({ document, today }: { document: PortfolioDocument; today: string }) {
  const ladder = maturityLadder(document, today);
  const money = (value: number) => formatMoney(value, document.baseCurrency);
  const accountName = (id: string) => document.accounts.find((account) => account.id === id)?.name;
  return <section aria-labelledby="ladder-title">
    <h2 id="ladder-title">Fixed-term maturities</h2>
    <p>Savings bonds, term deposits and other fixed terms, in payout order.</p>
    {ladder.rows.length === 0 ? <p>No fixed terms are recorded. To add one, update a holding in Accounts and holdings and complete its fixed-term details.</p> : <>
      <dl className="folio-totals">
        <div><dt>Principal in fixed terms</dt><dd>{money(ladder.principalMinor)}</dd></div>
        <div><dt>Interest still to be paid</dt><dd>{money(ladder.upcomingInterestMinor)}<small>Excludes matured terms and interest already paid</small></dd></div>
        <div><dt>Payouts in the next {DUE_SOON_DAYS} days</dt><dd>{ladder.dueSoon}</dd></div>
        <div><dt>Matured, not yet recorded</dt><dd>{ladder.matured}</dd></div>
      </dl>
      {ladder.matured > 0 && <p className="folio-warning">A matured term still shows its old dates. Update the holding: enter the renewed term, or change it to the cash balance that you received.</p>}
      <div className="folio-table-wrap" tabIndex={0} role="region" aria-label="Fixed-term ladder; scroll horizontally for all columns"><table><caption>Fixed terms by payout date</caption><thead><tr><th scope="col">Holding</th><th scope="col">Pays out</th><th scope="col">Principal</th><th scope="col">Interest over the term</th><th scope="col">Yearly rate</th><th scope="col">Term</th><th scope="col">Matures</th><th scope="col">Account</th></tr></thead><tbody>
        {ladder.rows.map((row) => <tr key={holdingKey(row.holding.accountId, row.holding.id)}>
          <th scope="row">{row.holding.name}
            {row.state === 'matured' && <small className="folio-warning"><strong>{stateText(row)}</strong></small>}
            {row.state === 'due-soon' && <small><strong>{stateText(row)}</strong></small>}
            {row.term.autoReinvest && <small>Renews automatically</small>}
            {row.term.earlyExit === 'none' && <small>No early exit</small>}
            {!row.termMatches && <small className="folio-warning">The dates do not span {termText(row.term.termMonths)}. Check the term; the interest may be wrong.</small>}
          </th>
          <td className="folio-nowrap">{row.payoutDate}</td>
          <td className="folio-nowrap">{money(row.holding.valueMinor)}</td><td className="folio-nowrap">{money(row.interestMinor)}{row.payments.length > 1 && <small>Paid yearly</small>}</td>
          <td>{formatBps(row.term.rateBps)}</td><td className="folio-nowrap">{termText(row.term.termMonths)}</td>
          <td className="folio-nowrap">{row.term.maturityDate}</td><td>{accountName(row.holding.accountId)}</td>
        </tr>)}
      </tbody></table></div>
      {ladder.months.length > 0 && <>
        <h3 className="folio-subheading">Payouts by month</h3>
        <div className="folio-table-wrap" tabIndex={0} role="region" aria-label="Payouts by month"><table className="folio-compact"><caption>Upcoming principal and interest</caption><thead><tr><th scope="col">Month</th><th scope="col">Principal back</th><th scope="col">Interest</th></tr></thead><tbody>
          {ladder.months.map((month) => <tr key={month.month}><th scope="row">{monthName(month.month)}</th><td>{money(month.principalMinor)}</td><td>{money(month.interestMinor)}</td></tr>)}
        </tbody><tfoot><tr><th scope="row">Total</th><td>{money(ladder.months.reduce((sum, month) => sum + month.principalMinor, 0))}</td><td>{money(ladder.upcomingInterestMinor)}</td></tr></tfoot></table></div>
      </>}
      <p className="folio-note">Interest is simple contractual interest from the rate and the term that you entered, before tax, rounded to the cent. Terms over 12 months pay the yearly rate once a year. A payout on a weekend or a Latvian public holiday moves to the next working day; one-off holidays are not included. Your provider's statement is authoritative.</p>
    </>}
  </section>;
}

function PlanForm({ document, busy, today, onSave, onCancel }: {
  document: PortfolioDocument; busy: boolean; today: string; onSave: (plan: InvestmentPlan) => Promise<void>; onCancel: () => void;
}) {
  const currency = document.baseCurrency;
  const [label, setLabel] = useState('');
  const [total, setTotal] = useState('');
  const [count, setCount] = useState('12');
  const [first, setFirst] = useState(today);
  const [withDip, setWithDip] = useState(false);
  const [indexLabel, setIndexLabel] = useState('');
  const [trigger, setTrigger] = useState('10');
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  async function submit(event: FormEvent) {
    event.preventDefault(); setError('');
    try {
      if (!/^[1-9]\d{0,2}$/.test(count.trim())) throw new Error('Enter from 1 to 240 instalments.');
      await onSave({
        id: crypto.randomUUID(), label: label.trim(),
        instalments: scheduleInstalments(first, Number(count.trim()), parseAmount(total.trim(), currency)),
        dipRule: withDip ? {
          indexLabel: indexLabel.trim(), triggerBps: percent(trigger, 'Enter the fall that triggers the rule as a percentage from 0.01 to 99.99, such as 10.', 1, 9_999),
          level: null, peak: null, readingDate: null,
        } : null,
      });
    } catch (failure) { setError(failed(failure, 'The plan was not saved.')); }
  }
  return <form className="folio-stack folio-card" onSubmit={submit} aria-labelledby="plan-form-title">
    <h3 id="plan-form-title" ref={heading} tabIndex={-1}>Add an investment plan</h3>
    <p>Split a total into equal monthly instalments, for example to invest a lump sum over a year. folio records your plan; it does not place orders.</p>
    <div className="folio-field-grid">
      <label>Plan name<input required maxLength={200} value={label} disabled={busy} onChange={(event) => setLabel(event.target.value)} /></label>
      <label>Total to invest ({currency})<input required inputMode="decimal" value={total} disabled={busy} onChange={(event) => setTotal(event.target.value)} /></label>
      <label>Monthly instalments<input required inputMode="numeric" maxLength={3} value={count} disabled={busy} onChange={(event) => setCount(event.target.value)} /></label>
      <label>First instalment due<input required type="date" value={first} disabled={busy} onChange={(event) => setFirst(event.target.value)} /></label>
    </div>
    <label className="folio-check"><input type="checkbox" checked={withDip} disabled={busy} onChange={(event) => setWithDip(event.target.checked)} />Add a dip rule: flag when a market index falls a set percentage below its peak</label>
    {withDip && <div className="folio-field-grid">
      <label>Index name<input required maxLength={200} value={indexLabel} disabled={busy} onChange={(event) => setIndexLabel(event.target.value)} /></label>
      <label>Fall that triggers the rule (%)<input required inputMode="decimal" value={trigger} disabled={busy} onChange={(event) => setTrigger(event.target.value)} /></label>
    </div>}
    {error && <p role="alert" className="folio-error">{error}</p>}
    <div className="folio-actions"><button disabled={busy} type="submit">{busy ? 'Encrypting...' : 'Save plan'}</button><button type="button" className="folio-secondary" disabled={busy} onClick={onCancel}>Cancel</button></div>
  </form>;
}

function DipPanel({ summary, busy, today, onRule }: {
  summary: PlanSummary; busy: boolean; today: string; onRule: (rule: DipRule | null) => Promise<void>;
}) {
  const rule = summary.plan.dipRule;
  const [indexLabel, setIndexLabel] = useState('');
  const [trigger, setTrigger] = useState('10');
  const [level, setLevel] = useState('');
  const [peak, setPeak] = useState(rule?.peak ?? '');
  const [readingDate, setReadingDate] = useState(today);
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault(); setError('');
    try {
      if (!rule) {
        await onRule({ indexLabel: indexLabel.trim(), triggerBps: percent(trigger, 'Enter the fall that triggers the rule as a percentage from 0.01 to 99.99, such as 10.', 1, 9_999), level: null, peak: null, readingDate: null });
        return;
      }
      const reading = (text: string, field: string) => {
        const value = text.trim();
        if (!isDecimalText(value) || toMicros(value) === 0n) throw new Error(`Enter the ${field} as a positive number with at most six decimals, without separators.`);
        return value;
      };
      const nextLevel = reading(level, 'index level');
      const nextPeak = reading(peak, 'peak');
      if (toMicros(nextLevel) > toMicros(nextPeak)) throw new Error('The peak is the highest level of the period, so it cannot be below the current level. Check both values.');
      await onRule({ ...rule, level: nextLevel, peak: nextPeak, readingDate });
      setLevel('');
    } catch (failure) { setError(failed(failure, 'The dip rule was not saved.')); }
  }
  const check = summary.dip;
  return <div className="folio-notice">
    {rule ? <>
      <p><strong>Dip rule: {rule.indexLabel}</strong>. The rule is met when the index is {formatBps(rule.triggerBps)} or more below its peak.</p>
      {check === null ? <p>No reading is recorded yet.</p> : <p>Reading of {rule.readingDate}: level {rule.level}, peak {rule.peak}, {formatBps(check.drawdownBps)} below the peak. {check.triggered
        ? <strong className="folio-warning">The rule is met: your plan says to consider investing the next instalment early.</strong>
        : <>Not met. The rule is met at {check.triggerLevel} or below.</>}</p>}
      {check?.stale && <p className="folio-warning">This reading is {check.ageDays} days old. Record a new reading before you act on it.</p>}
    </> : <p>Optional: a dip rule flags when a market index falls a set percentage below its peak, so that you can consider investing an instalment early.</p>}
    <form className="folio-field-grid" onSubmit={submit} aria-label={rule ? `New reading for ${summary.plan.label}` : `Dip rule for ${summary.plan.label}`}>
      {rule ? <>
        <label>Index level<input required inputMode="decimal" value={level} disabled={busy} onChange={(event) => setLevel(event.target.value)} /></label>
        <label>Peak of the period<input required inputMode="decimal" value={peak} disabled={busy} onChange={(event) => setPeak(event.target.value)} /></label>
        <label>Reading date<input required type="date" value={readingDate} disabled={busy} onChange={(event) => setReadingDate(event.target.value)} /></label>
      </> : <>
        <label>Index name<input required maxLength={200} value={indexLabel} disabled={busy} onChange={(event) => setIndexLabel(event.target.value)} /></label>
        <label>Fall that triggers the rule (%)<input required inputMode="decimal" value={trigger} disabled={busy} onChange={(event) => setTrigger(event.target.value)} /></label>
      </>}
      <div className="folio-actions"><button disabled={busy} type="submit">{rule ? 'Save reading' : 'Add dip rule'}</button>{rule && <button type="button" className="folio-secondary" disabled={busy} onClick={() => { void onRule(null).catch((failure: unknown) => setError(failed(failure, 'The dip rule was not removed.'))); }}>Remove dip rule</button>}</div>
    </form>
    {rule && <p className="folio-note">Take the level and the peak (for example the 52-week high) from your broker or a market data site. folio does not fetch prices.</p>}
    {error && <p role="alert" className="folio-error">{error}</p>}
  </div>;
}

function PlanCard({ summary, document, busy, today, onPlan, onRemove }: {
  summary: PlanSummary; document: PortfolioDocument; busy: boolean; today: string;
  onPlan: (plan: InvestmentPlan) => Promise<void>; onRemove: () => void;
}) {
  const { plan } = summary;
  const money = (value: number) => formatMoney(value, document.baseCurrency);
  const [recording, setRecording] = useState<Instalment | null>(null);
  const [doneDate, setDoneDate] = useState(today);
  const [bought, setBought] = useState('');
  const [error, setError] = useState('');
  // A long plan renders its full table only on request.
  const [showAll, setShowAll] = useState(false);
  const focusLater = useFocusAfterRender();
  const headingId = `plan-${plan.id}`;
  const closePurchase = () => { setRecording(null); focusLater(headingId); };
  async function update(id: string, changes: Partial<Instalment>) {
    await onPlan({ ...plan, instalments: plan.instalments.map((entry) => entry.id === id ? { ...entry, ...changes } : entry) });
  }
  function act(action: () => Promise<void>, fallback: string) {
    setError('');
    action().catch((failure: unknown) => setError(failed(failure, fallback)));
  }
  async function record(event: FormEvent) {
    event.preventDefault(); setError('');
    if (!recording) return;
    try {
      const amount = parseAmount(bought.trim(), document.baseCurrency);
      if (amount === 0) throw new Error('Enter the amount invested, above zero. To record that nothing was invested, skip the instalment instead.');
      await update(recording.id, { status: 'bought', doneDate, boughtMinor: amount });
      closePurchase();
    } catch (failure) { setError(failed(failure, 'The purchase was not recorded.')); }
  }
  const actions = (entry: Instalment) => entry.status === 'planned'
    ? <div className="folio-row-actions"><button className="folio-secondary" disabled={busy} aria-label={`Record purchase due ${entry.dueDate}`} onClick={() => { setRecording(entry); setDoneDate(today); setBought(editableAmount(entry.plannedMinor, document.baseCurrency)); setError(''); }}>Record purchase</button><button className="folio-secondary" disabled={busy} aria-label={`Skip instalment due ${entry.dueDate}`} onClick={() => act(() => update(entry.id, { status: 'skipped', doneDate: today, boughtMinor: null }), 'The instalment was not skipped.')}>Skip</button></div>
    : <div className="folio-row-actions"><button className="folio-secondary" disabled={busy} aria-label={`Undo ${entry.status} instalment due ${entry.dueDate}`} onClick={() => act(() => update(entry.id, { status: 'planned', doneDate: null, boughtMinor: null }), 'The instalment was not changed.')}>Undo</button></div>;
  const statusText = (entry: Instalment) => entry.status === 'planned'
    ? (entry.dueDate < today ? <strong className="folio-warning">Overdue</strong> : 'Planned')
    : <>{entry.status === 'bought' ? 'Bought' : 'Skipped'} <span className="folio-nowrap">{entry.doneDate}</span></>;
  const upcoming = [...summary.overdue, ...(summary.next ? [summary.next] : [])];
  return <article className="folio-card" aria-labelledby={headingId}>
    <div className="folio-section-heading"><h3 id={headingId} tabIndex={-1}>{plan.label}</h3>
      <div className="folio-row-actions"><button className="folio-secondary" disabled={busy} onClick={onRemove} aria-label={`Remove plan ${plan.label}`}>Remove plan</button></div></div>
    <dl className="folio-totals">
      <div><dt>Invested</dt><dd>{money(summary.boughtTotalMinor)}</dd></div>
      <div><dt>Still planned</dt><dd>{money(summary.remainingMinor)}</dd></div>
      <div><dt>Instalments</dt><dd>{summary.bought} bought<small>{summary.skipped} skipped, {summary.planned} planned</small></dd></div>
    </dl>
    {upcoming.length > 0 && <>
      <p className="folio-note" id={`${headingId}-upcoming`}>{summary.overdue.length > 0 ? 'Overdue and next instalments' : 'Next instalment'}</p>
      <ul className="folio-instalments" aria-labelledby={`${headingId}-upcoming`}>
        {upcoming.map((entry) => <li key={entry.id}><span className="folio-instalment-facts"><strong>{entry.dueDate}</strong><span>{money(entry.plannedMinor)}</span><span>{statusText(entry)}</span></span>{actions(entry)}</li>)}
      </ul>
    </>}
    {summary.planned === 0 && <p>All instalments are recorded.</p>}
    {recording && <form key={recording.id} className="folio-field-grid" onSubmit={record} aria-label={`Record purchase due ${recording.dueDate}`}>
      <label>Bought on<input required autoFocus type="date" value={doneDate} disabled={busy} onChange={(event) => setDoneDate(event.target.value)} /></label>
      <label>Amount invested ({document.baseCurrency})<input required inputMode="decimal" value={bought} disabled={busy} onChange={(event) => setBought(event.target.value)} /></label>
      <div className="folio-actions"><button disabled={busy} type="submit">Save purchase</button><button type="button" className="folio-secondary" disabled={busy} onClick={closePurchase}>Cancel</button></div>
    </form>}
    {error && <p role="alert" className="folio-error">{error}</p>}
    <DipPanel key={plan.dipRule ? `${plan.dipRule.indexLabel}:${plan.dipRule.triggerBps}` : 'none'} summary={summary} busy={busy} today={today} onRule={(dipRule) => onPlan({ ...plan, dipRule })} />
    <details onToggle={(event) => setShowAll(event.currentTarget.open)}><summary>All {plan.instalments.length} instalments</summary>
      {showAll && <div className="folio-table-wrap" tabIndex={0} role="region" aria-label={`All instalments of ${plan.label}`}><table className="folio-instalment-table"><caption>Planned, bought and skipped instalments</caption><thead><tr><th scope="col">Due</th><th scope="col" className="folio-start">Status</th><th scope="col">Planned</th><th scope="col">Invested</th><th scope="col">Change</th></tr></thead><tbody>
        {[...plan.instalments].sort((left, right) => left.dueDate.localeCompare(right.dueDate)).map((entry) => <tr key={entry.id}><th scope="row" className="folio-nowrap">{entry.dueDate}</th><td className="folio-start">{statusText(entry)}</td><td className="folio-nowrap">{money(entry.plannedMinor)}</td><td className="folio-nowrap">{entry.boughtMinor === null ? '' : money(entry.boughtMinor)}</td><td>{actions(entry)}</td></tr>)}
      </tbody></table></div>}
    </details>
  </article>;
}

function CalendarExport({ document, today }: { document: PortfolioDocument; today: string }) {
  const [includeNames, setIncludeNames] = useState(false);
  const [reminderDays, setReminderDays] = useState(7);
  const events = calendarEvents(document, { today, includeNames, reminderDays });
  return <section aria-labelledby="calendar-title">
    <h2 id="calendar-title">Calendar reminders</h2>
    <p>Download your upcoming payouts, instalments and goal dates as a calendar file, then import it into your calendar app. After changes, download it again: the events keep the same identifiers, so many calendar apps update them instead of adding copies.</p>
    <div className="folio-field-grid">
      <label>Reminder<select value={reminderDays} onChange={(event) => setReminderDays(Number(event.target.value))}>
        {[0, 1, 3, 7, 14].map((days) => <option key={days} value={days}>{days === 0 ? 'No reminder' : `${days} ${days === 1 ? 'day' : 'days'} before`}</option>)}
      </select></label>
    </div>
    <label className="folio-check"><input type="checkbox" checked={includeNames} onChange={(event) => setIncludeNames(event.target.checked)} />Include holding, plan and goal names</label>
    <p className="folio-note">The calendar file is not encrypted. It contains dates and, only if you select it, names. It never contains amounts.</p>
    <div className="folio-actions folio-spaced"><button disabled={events.length === 0} onClick={() => downloadPrivateFile(buildCalendar(events, reminderDays), 'folio-dates.ics', 'text/calendar')}>Download calendar file</button><span className="folio-note">{events.length === 0 ? 'No upcoming dates.' : `${events.length} upcoming ${events.length === 1 ? 'date' : 'dates'}.`}</span></div>
  </section>;
}

export function MaturitiesPlans({ document, busy, today, onSave }: {
  document: PortfolioDocument; busy: boolean; today: string; onSave: (document: PortfolioDocument) => Promise<void>;
}) {
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const focusLater = useFocusAfterRender();
  async function savePlan(plan: InvestmentPlan) {
    const exists = document.plans.some((item) => item.id === plan.id);
    await onSave({ ...document, plans: exists ? document.plans.map((item) => item.id === plan.id ? plan : item) : [...document.plans, plan] });
  }
  async function removePlan(plan: InvestmentPlan) {
    if (!window.confirm(`Remove the plan "${plan.label}" and its recorded instalments? Holdings are not changed.`)) return;
    setError('');
    try {
      await onSave({ ...document, plans: document.plans.filter((item) => item.id !== plan.id) });
      focusLater('plans-add');
    } catch (failure) { setError(failed(failure, 'The plan was not removed.')); }
  }
  return <>
    <Ladder document={document} today={today} />
    <section aria-labelledby="plans-title">
      <div className="folio-section-heading"><div><h2 id="plans-title">Investment plans</h2><p>Record the purchases that you intend to make, then tick them off as bought or skipped.</p></div>
        {!adding && <div className="folio-actions"><button id="plans-add" disabled={busy || document.plans.length >= 20} onClick={() => setAdding(true)}>Add a plan</button></div>}</div>
      {adding && <PlanForm document={document} busy={busy} today={today} onCancel={() => { setAdding(false); focusLater('plans-add'); }} onSave={async (plan) => { await savePlan(plan); setAdding(false); focusLater(`plan-${plan.id}`); }} />}
      {error && <p className="folio-error" role="alert">{error}</p>}
      {document.plans.length === 0 && !adding && <p>No plans yet.</p>}
      {document.plans.map((plan) => <PlanCard key={plan.id} summary={summarisePlan(plan, today)} document={document} busy={busy} today={today} onPlan={savePlan} onRemove={() => { void removePlan(plan); }} />)}
    </section>
    <CalendarExport document={document} today={today} />
  </>;
}
