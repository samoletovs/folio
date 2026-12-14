# Design record: goals, maturities, plans and currency

Status: implemented in the standalone app, workspace document version 3.
Behaviour and formats: [standalone guide](standalone.md). Brief: [`.impeccable.md`](../.impeccable.md).

## Problem

folio answered "how should new money be split?" but not "when is money needed,
when does it come back, and did the planned purchases happen?". Owners with
savings bonds or term deposits, dated goals and lump sums invested in parts kept
those dates and outcomes outside the tool, so nothing reminded them.

## Order of work

The owner chose the order: a maturity ladder with a calendar file, then goal
buckets, then purchase and dip tracking, then currency exposure. All four share
one document version, so they ship together.

## Decisions

| Decision | Reason |
| --- | --- |
| Planning details are optional fields on a holding, not separate records | One value per holding stays the only allocation input; nothing is counted twice. |
| Strict version 3 document; version 1 and 2 still open | Matches the existing strict parser. An old build refuses new data instead of dropping fields. |
| Fixed terms use simple contractual interest in integer minor units | Savings bonds and term deposits publish simple rates; the published examples used in the tests match to the cent. No return engine is added. |
| Payouts move to the next Latvian working day | Fixed-term products pay on working days, and folio is Latvia-aware (see AGENTS.md). One-off holidays are a stated limit. |
| Access levels are derived from kind, status and exit rule | The owner states what a goal needs; folio states what each holding allows. Mismatches become review flags, not instructions. |
| The monthly saving is rounded up, and the assumed return is the owner's | A "required" amount must reach the target; folio does not forecast markets. |
| Plans record intentions and outcomes only | folio never places orders. A skipped or bought instalment can be undone. |
| The dip rule uses levels typed by the owner | folio fetches no prices; a reading older than seven days is marked stale. |
| Currency exposure is a share recorded by the owner, without FX | Rebuilding an FX engine is out of scope; exposure answers "how much depends on another currency". |
| The calendar file has no amounts, and names only on request | It is the one unencrypted export, made for calendar apps. Hashed identifiers let a re-export update events. |

## Screens

- **Accounts and holdings**: a Goal column, fixed-term and currency notes per
  holding, and a currency exposure summary.
- **Holding editor**: goal select, a fixed-term fieldset for investments and cash,
  and up to five currency rows.
- **Goals and buckets**: one card per goal with totals, access split and flags,
  and an assignment list whose goal selectors save immediately.
- **Maturities and plans**: the ladder and monthly payouts, plan cards with the
  next and overdue instalments, dip readings, all instalments, and the calendar export.

## Sources

The goal-bucket, emergency-reserve cover, sinking-fund and currency-exposure
concepts follow the `savings-goals`, `emergency-fund` and `currencies-and-fx`
skills in [JoelLewis/finance_skills](https://github.com/JoelLewis/finance_skills)
(MIT licence, commit 90a62e2). The monthly saving uses the same sinking-fund
formula. No code or text was copied. Tests use only synthetic data.

## Evidence

Source-bound captures and the independent review are in
`docs/design-evidence/goals-and-maturities/`. They use generated data only.

## Known limits

- Goals and buckets lists every goal in each holding's goal selector. With 600
  holdings and 50 goals, the screen takes about 0.9 seconds to open; with 150
  holdings and 12 goals, about 0.1 seconds.
- Payout dates ignore one-off public holidays and Cabinet day transfers.
- Interest is before tax, and folio does not model early-exit penalties.
