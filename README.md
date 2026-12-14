# folio

A **standalone, local-only portfolio tracker** for accounts, investments, cash,
manual valuations, and Investment Policy Statement (IPS) reviews.
Wealthfolio is optional, not required.

## Solution flow

folio reviews what you recorded, not what a market feed thinks you hold.
The default review runs in-browser. Optional explanations use a separate local
service with consent; neither path places a trade. Planning views read the same
records; the optional calendar file is the only unencrypted export, and it holds
dates without amounts.

```mermaid
flowchart TD
    Unlock["Unlock the local portfolio"] --> Enter["Enter holdings or preview a CSV import"]
    Enter --> Save["Confirm the holdings in the encrypted workspace"]
    Save --> Ready{"Policy set and assessment complete?"}
    Ready -->|No| Resolve["Set the policy or resolve missing data"]
    Ready -->|Yes| Review["Review allocation drift; no action required"]
    Review -->|Goal and safeguards allow| Draft["Draft a contribution"]
    Save --> Plan["Assign goals, record fixed terms and purchase plans"]
    Plan --> Check["Review goal access, maturities, plan status and currency exposure"]
    Check -->|Optional| Calendar["Export upcoming dates as a calendar file, without amounts"]
```

Follow the [portfolio editor](addon/src/standalone/portfolio-manager.tsx),
[encrypted storage](addon/src/lib/portfolio-vault.ts), [policy evaluation](addon/src/lib/evaluation.ts),
[goal buckets](addon/src/lib/buckets.ts), [fixed terms](addon/src/lib/fixed-terms.ts),
[plans](addon/src/lib/plans.ts) and the [calendar export](addon/src/lib/ics.ts).

## Run your own folio

Use Node.js 22.18 or later. The shared application code currently lives in
`addon/`; the directory name does not mean you need to install Wealthfolio.

On Windows, double-click **`start-folio.cmd`** in the repository root. It
installs the locked dependencies when they change, builds the app, starts the
local server and opens folio in your browser. Close its window to stop folio.

Or run the steps yourself:

```powershell
cd addon
npm ci
npm run build:standalone
npm start
```

Add `-- --open` to `npm start` to open the browser automatically.

Open **http://127.0.0.1:4179/** in your browser. The server binds only to loopback
and serves built application files. It has no financial-data upload endpoint.
Stopping the server does not delete the encrypted browser data.

Create an encrypted portfolio with a passphrase, add accounts, and record
holdings or cash values. All values must already be in your selected base
currency; folio does not fetch or infer quotes or exchange rates.

## Implemented

- Create and rename accounts; add, update, and remove current holdings, cash,
  private pension, and manually valued real estate.
- Preview and import a generic CSV snapshot for one account, explicitly
  replacing its current holdings rather than duplicating them.
- Preserve up to 50 dated snapshots, independent of later edits. These are
  recorded values, **not investment performance returns**.
- Define a private IPS, classify holdings, review allocation drift and known
  TER, and draft goal-gated, new-cash contributions.
- Group holdings into goal buckets, such as an emergency reserve or a dated
  goal. Each bucket shows how quickly its money can be reached, its progress,
  the monthly saving needed and the months of spending it covers.
- Record fixed-term savings, such as savings bonds and term deposits, and follow
  them on a maturity ladder with working-day payout dates and contractual interest.
- Split a purchase plan into monthly instalments, tick them off as bought or
  skipped, and keep an optional dip rule against index levels that you enter.
- Record the share of each holding that is exposed to another currency. Nothing
  is converted.
- Export upcoming payouts, instalments and goal dates as an iCalendar file with
  optional reminders. It never contains amounts.
- Encrypt the whole workspace in local browser storage and export/restore an
  encrypted backup. No passphrase is persisted.
- Optionally ask local Ollama to select relevant code-produced explanations,
  with cloud-disabled preflight and no model arithmetic.

See [the standalone guide](docs/standalone.md) for the CSV format, storage
boundaries and recovery, and [the IPS format](docs/ips-format.md) for policy rules.

## Privacy and limits

Use the **same browser profile and exact local address** each time. Browser
storage is origin-specific: changing the hostname, port, or profile opens a
different store. Clearing browser data can delete the saved workspace.
Export encrypted backups to private storage outside the repository.

Actual financial data belongs in the local UI only: **never in git, CI,
screenshots shared with an agent, or this project's chat**. Encryption protects
saved records, not an unlocked browser or compromised device. Use full-disk
encryption and trusted browser extensions.

No cloud hosting, brokerage connection, trade execution, tax engine,
transaction ledger, live prices, currency conversion, or performance-return
calculation is included. Fixed-term interest is a contractual estimate before
tax; your provider's statement is authoritative.

The calendar export is plaintext by design, so calendar apps can read it. It
contains dates and, only if you select it, names. Store it like any other private file.

## Development and optional Wealthfolio addon

```powershell
cd addon
npm run dev:standalone
npm run type-check
npm test
```

Stop the production server before using the development server on the same
port. For development with generated data, use a separate browser profile;
never inspect real financial data through cloud-agent browser tools.

The existing Wealthfolio SDK 2 adapter is preserved. `npm run bundle` creates
its installable addon ZIP, while `npm run dev:preview` serves its **synthetic**
host at `http://127.0.0.1:4178/dev/`. That preview is separate from the real
standalone app. See [addon/README.md](addon/README.md).

Build-only CI covers both distributions; nothing is deployed or published.
The product direction and historical decisions are in [docs/plan.md](docs/plan.md).

## License

MIT
