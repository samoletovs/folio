# Standalone folio

Owner decision, 2026-09-08: Wealthfolio installation is not required. The first
standalone version tracks holdings snapshots, not a full transaction ledger.
The existing policy and contribution engine is reused; accounting and
performance engines are not rebuilt.

## Local operation

From `addon/`, run `npm ci`, `npm run build:standalone`, then `npm start`.
Open `http://127.0.0.1:4179/`. On Windows, `start-folio.cmd` in the repository
root runs these steps and opens the browser; `npm start -- --open` does the same
from a terminal after a build. Node serves only the compiled app over loopback;
accounts, holdings, IPS rules, and snapshots live in encrypted browser IndexedDB.
There are no backend data-write endpoints.

The browser, hostname, port, and profile identify the store. Use the same
address and profile each time. Changing a browser profile or visiting
`localhost` instead of `127.0.0.1` does not move your data. The production server
requires its canonical `127.0.0.1` address. Clearing browser data, losing the
profile, or losing the passphrase requires an exported backup for recovery.

Use a separate generated-data browser profile for development. Never let an
agent read a real portfolio page or real imported file. All automated fixtures
are generated and are excluded from distribution.

## Accounts and current holdings

An account needs only a private label; real account numbers are unnecessary.
Each holding records its account, name, optional symbol/reference, kind,
reported total value in the portfolio base currency, valuation date, and
optional descriptive units. Cash has no investment units.

Kinds are security, cash, pension, and real estate. No price, FX, return, or
tax is inferred. Enter the base-currency value supplied by a statement or
manual valuation. Keep the original source privately if provenance is needed.
Dates remain explicit even when stale; the IPS evaluator refuses stale or
future valuations according to the policy.

Submitting a change encrypts and persists it atomically before reporting
success. A stale browser window cannot overwrite a newer revision. Locked,
unsubmitted form edits are discarded. Removing an account removes its current
holdings after confirmation, not archived snapshots or any real brokerage
asset. Existing IPS references remain visible as issues until explicitly reviewed.

A holding can also carry three optional planning details: its goal bucket, its
fixed term, and its currency exposure. They are described below. They never
change the holding value used for allocation and IPS review.

## Goals and buckets

A goal bucket groups holdings by what the money is for. Each bucket records a name, how quickly its
money is needed (the same day, within a few days, or able to stay locked), and
optional figures: a target amount, a goal date, the monthly spending it covers,
and an assumed yearly return. Assign each holding to at most one bucket, in the
holding editor or in the assignment table of **Goals and buckets**. Removing a
bucket keeps its holdings and makes them unassigned.

folio classifies how quickly each unsold holding can become cash:

| Holding | Can be reached |
| --- | --- |
| Cash without a fixed term | The same day |
| Fixed term with early exit | Within days; interest can be lost |
| Fixed term without early exit | Locked until its payout date |
| Security without a fixed term | Within days, with price risk |
| Private pension, real estate, or any frozen holding | Locked |

For each bucket, folio shows the assigned value split by those levels, the share
of the target reached (rounded down), and the amount still needed. With a goal
date, it shows the monthly saving that reaches the target on time: deposits at
each month end, the assumed yearly return compounded monthly (none if blank), and
the result rounded up to the next minor unit. A goal in the current month needs
the whole remaining amount. With monthly spending, it shows the months of spending
covered by money reachable the same day or within days, in tenths, rounded down.

A bucket is flagged when money is slower than the bucket needs, when invested
money can fall in price before it is needed (any bucket that is not locked, or a
dated goal less than five years away), when a fixed term pays out after the goal
date, when a holding is frozen, and when the goal date has passed. Flags are
prompts for review, not instructions.

## Fixed terms and the maturity ladder

A security or cash holding can record a fixed term: a start date, a term of 1 to
12 months or 1 to 30 whole years, a maturity date, a yearly rate, whether early
exit is possible, and whether it renews automatically. Enter the principal as the
holding value. The maturity date follows the start date and the term until you
edit it; the ladder flags dates that do not span the stated term.

Interest is simple contractual interest, before tax, in minor units rounded
half-up: rate x months / 12 at maturity for terms up to 12 months, and the yearly
rate once a year for longer terms, with the principal at maturity. A payout on a
weekend or a Latvian public holiday moves to the next working day (including the
moved holiday when 4 May or 18 November falls on a weekend). One-off holidays and
Cabinet day transfers are not modelled. Your provider's statement is authoritative.

**Maturities and plans** lists unsold fixed terms by payout date with their status:
running, paying out within 60 days, or matured. A matured term keeps its old dates
until you update the holding, either with the renewed term or as the cash balance
that you received. Upcoming payments are also grouped by payout month.

## Investment plans and the dip rule

A plan splits a total into 1 to 240 equal monthly instalments from a first due
date; any remainder goes to the earliest instalments, one minor unit each, so the
total is exact. Record each instalment as bought, with its date and the amount
actually invested, or as skipped; both can be undone. folio records intentions
and outcomes. It never places an order.

An optional dip rule names an index and a trigger, such as 10%. Record the index
level, the peak of your chosen period (for example the 52-week high) and the
reading date from your broker or a market data site; folio does not fetch prices.
The rule is met when the fall from the peak, rounded down to a basis point, is at
least the trigger. folio shows the highest level that meets the rule and marks a
reading older than seven days as stale.

## Currency exposure

For each holding, record up to five other currencies, the share of the holding's
value exposed to each (at most 100% in total), and optionally the amount reported
in that currency. **Accounts and holdings** then shows the base-currency value
exposed to each currency, rounded down per holding, and the remainder that stays
in the base currency. The two always add up to the recorded total. Shares of the
total are rounded half-up to 0.01 percentage points, so they may not add up to
exactly 100%. Amounts reported in another currency are summed in that currency and never converted;
folio fetches no exchange rates.

## Calendar export

**Maturities and plans** can download upcoming dates as an iCalendar (RFC 5545)
file: fixed-term payouts and yearly interest payments on their working-day dates,
planned instalments, and goal dates. Past dates, bought or skipped instalments and
sold holdings are omitted. Events are all-day, with an optional reminder 1 to 14
days before.

The file is **not encrypted**, so a calendar app can read it. It never contains
amounts. Names of holdings, plans and goals are omitted unless you select them.
Event identifiers are hashes, so they reveal no folio identifiers; they stay the
same between exports, so many calendar apps update an imported event instead of
adding a copy.

## CSV snapshot import

The generic format is UTF-8, comma-delimited, with a header:

```text
id,name,symbol,kind,value,currency,as_of,units,status,cost,mark,dividends,realized,fees
```

`symbol`, `units`, `status` and the source-fact columns `cost`, `mark`,
`dividends`, `realized` and `fees` are optional. All other columns are required,
so older valuation-only files still import. The UI can download an empty header
template; this repository intentionally contains no actual financial CSV.

| Column | Required value |
| --- | --- |
| `id` | Stable holding identifier, unique within the selected account. Preserve it on repeated imports. |
| `name` | Private holding label. |
| `symbol` | Optional ticker or reference; not used to fetch prices. |
| `kind` | `security`, `cash`, `pension`, or `real-estate`. |
| `value` | Nonnegative base-currency total value, decimal point, no thousands separators. |
| `currency` | Exact uppercase portfolio base currency. Foreign-currency rows are rejected, not converted. |
| `as_of` | Genuine `YYYY-MM-DD` valuation date. |
| `units` | Optional nonnegative decimal units, at most twelve decimal places; blank for cash. |
| `status` | Optional `open`, `sold` or `frozen`; blank means `open`. |
| `cost` | Optional execution cost of the position, as the source reports it. |
| `mark` | Optional current market value as the source reports it. For an open or frozen row it must equal `value`. |
| `dividends` | Optional cumulative dividends. Never added to `value`. |
| `realized` | Optional sale proceeds. Required for a `sold` row. |
| `fees` | Optional fees reported separately by the source. |

Quoted commas and doubled quote marks are supported, as are BOM and common
line endings. Dates and monetary precision are validated locally. Duplicate
IDs, unsupported columns, invalid rows and oversized imports reject the
entire file; no partial import or silent rounding occurs.

### Reconciliation before replacement

The `value` column is the only amount used for allocation and IPS decisions.
Source facts are stored separately in base-currency amounts and are never added
to, netted against or substituted for it. A blank fact stays **unknown**; it is
not read as zero.

The preview lists every finding with its CSV row numbers, never cell contents.
**Replace account holdings** stays disabled until there are no blocking findings:

| Blocking finding | Why |
| --- | --- |
| Sold row with a value, units or mark | The amount may be a mark or sale amount. Put proceeds in `realized` with zero `value`. |
| Sold row without `realized` | A disposal is never inferred from a label. |
| Open or frozen row whose `mark` differs from `value` | `value` may then include dividends or sale proceeds, so a fact would be counted twice. Frozen rows stay in the allocation total, so they are checked too. |
| Open or frozen row with zero units and a positive value | Quantity and value disagree. |
| Cash row that is sold, or carries cost, mark, dividends or proceeds | Cash has a balance, not security facts. |
| Value column differs from the optional source total | A position is missing from the source summary or counted twice. |

Enter the account total from the statement or tracker summary in **Source total
of the value column** to run the last check. Unknown facts, a missing source
total, a missing `status` column and missing fact columns are listed as notes but
do not block a valuation-only import. Every per-row rule except the zero-units
check is enforced again whenever the workspace is saved or opened.

Sold rows stay on record but are excluded from the IPS snapshot, so they never
count as tradable allocation; an IPS mapping that still references one is shown
for review. Frozen rows stay in allocation but must be `observe` or `reserve` in
the IPS. A frozen holding classified for rebalancing blocks assessment and
drafts until the IPS is corrected. New IPS drafts seed frozen holdings as
`observe` and omit sold ones.

Not yet checked: row P/L against proceeds less cost, cash reported only as a
lower bound, account/wrapper mapping across a multi-account source, and FX,
settlement or identifier provenance. Resolve those in the source before import.

### Replacement

Limits: 2 MiB and 5,000 rows. Preview the first rows and row count, then
explicitly confirm replacement of the selected account's current holdings.
Other accounts and recorded snapshots are unchanged. Reimporting the same
snapshot does not accumulate duplicates. Removed or changed kinds can require
an IPS classification review.

The CSV has no planning columns. A replacement keeps the goal bucket, fixed term
and currency exposure of each row whose holding ID already exists in the
account. A row with a new ID starts without them, and a fixed term is dropped
when the row's kind can no longer have one.

A workspace is bounded to 100 accounts and 5,000 current holdings in total.
An import that would exceed those bounds is rejected before saving. A workspace
also holds at most 50 goal buckets and 20 plans of up to 240 instalments each.
Planning dates must fall before the year 9999.

This is not an automatic IBKR, bank, or other broker translator. Normalize a
broker export locally into this format. Do not upload statements to an LLM for
conversion. Existing manually created holding IDs are visible in Update holding.

## History and policy review

Record a named snapshot before replacing valuations if you want to retain the
previous state. Each snapshot copies account labels and holdings with their
own valuation dates. A recording timestamp does not refresh old valuations.
At most 50 snapshots are retained; export a backup before deleting history.

Snapshot totals are not TWR, MWR, gains, or returns. They do not adjust for
cash flows, changing accounts, or missing valuations.

Policy review uses the existing deterministic IPS engine. A new policy starts
with property observation-only and cash protected; targets are never guessed.
Changing a recorded holding kind without updating its IPS classification blocks
assessment. Source captions identify manual folio records, not Wealthfolio.

## Encryption and recovery

The whole workspace is one authenticated AES-256-GCM envelope, derived from a
passphrase using PBKDF2-SHA256. The passphrase is not retained. While unlocked,
a non-exportable derived key remains in memory so individual Save actions can
encrypt without repeatedly requesting the passphrase. Every save uses a new
nonce. Hiding the page, ten minutes of inactivity, or locking clears the
application's references to the key and plaintext.

An unlocked or compromised browser can access the data. Encryption is not a
defense against malware, malicious extensions, screenshots, or an unlocked
device. Use full-disk encryption and a trusted browser.

Encrypted backups use the `folio-encrypted-portfolio` version-1 envelope and
contain current accounts, holdings, the optional IPS, goal buckets, plans and
recorded snapshots. They are distinct from the optional addon's IPS-only backups. The encrypted file
limit is 10 MiB; the plaintext document is bounded below that limit. Backup and
restore are explicit local file operations, not sync.

The plaintext workspace document is version 3. Version 2 added holding status
and source facts; version 3 adds goal buckets, plans, and each holding's bucket,
fixed term and currency exposure. Version 1 and 2 workspaces and backups still
open: missing facts are unknown, holdings have no planning details, and there are
no buckets or plans. The next save writes version 3. Each version is strict: a
version 2 document cannot carry version 3 fields, and a version 3 document must
state them. An older build of the app rejects a newer document as unsupported
rather than dropping fields, so update every local copy before opening a backup
from a newer build.

Keep backups in private storage outside git. There is no password reset. If
the stored record is structurally damaged, Recover damaged storage can clear
only an unreadable record after confirmation, allowing backup restoration.
It will not silently replace a readable concurrent record.

The optional local Ollama feature retains its fixed-loopback, cloud-disabled
preflight and fact-selection-only contract. See `addon/README.md` for local
Ollama configuration. No remote model fallback is introduced.

## Next extensions, not current capabilities

Broker-specific local CSV mappings and a carefully designed transaction import
can be considered later. Performance returns should use an established,
deterministic accounting engine rather than be improvised from snapshots.
Tax features remain gated on VID primary sources. Auto-trading and cloud
financial-data hosting remain prohibited.
