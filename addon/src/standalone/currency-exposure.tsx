import { currencyExposure, shareBps } from '../lib/currency.ts';
import { formatBps, formatMoney } from '../lib/money.ts';
import type { PortfolioDocument } from '../lib/portfolio.ts';

export function CurrencyExposureSummary({ document }: { document: PortfolioDocument }) {
  const summary = currencyExposure(document);
  const base = document.baseCurrency;
  const money = (value: number) => formatMoney(value, base);
  const share = (value: number) => formatBps(shareBps(value, summary.totalMinor));
  return <section aria-labelledby="currency-title">
    <h2 id="currency-title">Currency exposure</h2>
    {summary.foreign.length === 0
      ? <p>All recorded value counts as {base}. If a holding is held or invested in another currency, for example a fund of US shares, update the holding and enter that share.</p>
      : <>
        <p>From the currency shares that you entered for each holding. Values stay in {base}; folio does not convert currencies or fetch exchange rates.</p>
        <dl className="folio-totals"><div><dt>Exposed to other currencies</dt><dd>{formatBps(summary.foreignShareBps)}</dd></div></dl>
        <div className="folio-table-wrap" tabIndex={0} role="region" aria-label="Currency exposure; scroll horizontally for all columns"><table className="folio-compact"><caption>Recorded value by currency</caption><thead><tr><th scope="col">Currency</th><th scope="col">Value ({base})</th><th scope="col">Share</th><th scope="col">Reported in that currency</th></tr></thead><tbody>
          {summary.foreign.map((item) => <tr key={item.currency}><th scope="row">{item.currency}<small>{item.holdings} {item.holdings === 1 ? 'holding' : 'holdings'}</small></th><td>{money(item.exposureMinor)}</td><td>{share(item.exposureMinor)}</td>
            <td>{item.missingAmounts === item.holdings ? 'Not reported' : formatMoney(item.reportedMinor, item.currency)}{item.missingAmounts > 0 && item.missingAmounts < item.holdings && <small>{item.missingAmounts} {item.missingAmounts === 1 ? 'holding has' : 'holdings have'} no reported amount</small>}</td></tr>)}
          <tr><th scope="row">{base}<small>Not assigned to another currency</small></th><td>{money(summary.baseMinor)}</td><td>{share(summary.baseMinor)}</td><td></td></tr>
        </tbody></table></div>
        <p className="folio-note">Values are rounded down to the minor unit per holding, so they add up to the recorded total exactly. Shares are rounded to the nearest 0.01 percentage point, so they may not add up to exactly 100%.</p>
      </>}
  </section>;
}
