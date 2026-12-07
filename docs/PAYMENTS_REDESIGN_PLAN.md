# Payments redesign: one place, clear season rules, explainable balances

Date: 30 November 2026.
Status: implementation committed and published to `dev`; production payment
migrations applied with explicit approval on 30 November 2026. Main integration
is approved. Guarded exceptions and outstanding acceptance checks remain below.
No season-rule cutover or historical repricing was activated.

## Implementation status

The user approved a payment-only branch from current `main`, reusing the payment
milestone `873736a`, without the unfinished platform migrations. All admins can
operate billing, receipts, settlements and refunds; super-admins configure
contract rates and rules. The recommended payment direction was approved for
implementation, not retroactive conversion of live balances.

Implemented locally:

- Reused unified player/admin workspaces, redirects, dues, session discounts,
  replacement credit and draft billing from the payment-only milestone.
- Opened operational season billing to admins, keeping contract-rule editing
  super-admin-only in the UI and Server Action.
- Added follow-up migration 0048: confirmed/declared history guards, zero-payable
  invoice history, protected replacement destinations and append-only manual
  adjustment history.
- Replaced the unified player's season-wide declaration with an atomic exact
  selection, rechecking ownership, amounts and currencies after source-row locks.
- Made invoice receipt confirmation idempotent and refused draft/hidden/zero
  bills; removed destructive paid resets from operational controls.
- Labeled legacy match payment records and direct receipts explicitly, and
  relabeled the fund and empty-seat warnings as an unreconciled surplus estimate.
- Exposed unused replacement credit alongside scan credit and pending scan
  refunds in the player workspace; included self-hosted new-rules replacement
  charges consistently in dues and charge/refund reads.
- Added migration 0049: immutable cash events, whole-bill receipt allocations,
  exact scan/replacement credit uses and remainders, actual refunds, member-owned
  donation consent, protected payment instructions and cash checkpoints.
- Short/excess/unidentified transfers can be recorded as held cash without
  settling a bill. Actual excess returns and exact whole-bill allocation link to
  the original receipt, without manufacturing another cash receipt.
- Players cannot request refunds or donate credit, and they have no audit view
  (simplified after user review). Unused credit comes off the next bill; admins
  record an actual refund when needed. The underlying database functions remain
  unused by the UI.
- MultiSport reporting is also available in player Payments, reusing the existing
  reporter. Scan review uses the correct booking's rate and frozen core
  membership, not a submitted season ID or later attendance/rate changes.
- Added migration 0050: lock-time participant/rule snapshots, no-show fee
  commitments, stable guest host-payers and guest scans, durable close-triggered
  billing jobs, explained late additions/waivers and review audit.
- Booking commitments retain base/extension and approved-scan impact separately
  from actual cash expenses. Historical inferred commitments carry a review note.
  Prospective contract/template changes refresh uncommitted booking projections.
- Admin Billing includes archived seasons, draft refresh, exact-credit preview,
  explicit due-date review, acknowledged publication, cash history, checkpoint
  differences, refunds and held-cash resolution.
- Balance cards are explicitly **season-scoped**, not a consolidated bank balance.
  Available = actual recorded cash - unused member credit - unpaid pitch
  commitments - unmatched cash held. Legacy paid flags never supply actual cash.
- Daily reminders cover actionable dues across sources, skip paid/draft/sent
  bills, respect notification preferences and use durable leases/retries. Admins
  configure the overdue repeat interval (1-30 days; default 7).
- Added migration 0051: immutable correction decisions, bill offsets, facility
  acceptance/variance reviews, consolidated bank checkpoints, draft change
  snapshots and a paginated financial audit projection.
- Approved recovery policy implemented: an admin chooses per correction to
  recover consumed benefit from the member in a separate whole bill or absorb it
  through the fund, after reviewing cash, liability, reserve and available-fund
  changes. Donated credit is not treated as a recoverable member benefit.
- Incorrect receipt/refund records have linked exact cash reversals. Refund
  record correction restores member entitlement; real money returns remain real
  refunds, not record reversals. Related replacement entitlements are not silently
  clawed back when a receipt is corrected: the preview discloses the group advance.
- Issued unpaid bill errors reduce outstanding debt first and restore only the
  evidenced consumed-credit remainder. Sent declarations must be resolved first.
  Original pricing and paid history stay intact. Subsequent receipts must exactly
  match the reduced whole bill. Mistaken recovery bills can themselves receive a
  reviewed debt reduction; unpaid waivers never manufacture cash or refundable
  credit. Replacement earnings reflect actually funded cash plus valid scan benefit.
- Facility reviews distinguish approved scans, vendor-accepted scans, actual
  vendor bill, contract expectation, actual cash paid and explained resolution.
  Later scan/cash changes reopen review. A stale review conservatively retains the
  greater of its known bill and current contract expectation in unpaid reserves.
- Separate all-season PLN reconciliation includes archived liabilities and
  non-season cash. Opening entries must be distinct starting funds, not duplicated
  carryover; checkpoint confirmation requires that review. Snapshots retain the
  ledger position then rather than comparing against later movements.
- Admin History supports pagination and date/season/type/member filters, with
  Fix and Undo on each row. Players no longer see audit history.
- After user review the workspaces were simplified: admin tabs To do, Matches,
  Season bills, Money, History and Settings, with prefilled one-click forms and
  plain-language labels; the legacy surplus estimate is no longer shown.
- Monthly draft preparation is configurable (day 1-28, default 25). Refresh
  preserves before/after days, rate, split, gross, credit and deadline evidence.
  Publication refuses past deadlines; late-start preparation suggests a fresh
  deadline instead of accidentally issuing an already-overdue bill.

### Approved production migration

After the implementation validation, the user explicitly approved committing all
changes, pushing `dev`, production migration and main integration, and confirmed
backup, write-freeze and opening-review safeguards.

- Read-only inventory found production on the supported single-group schema,
  before migration 0038. Preview already contains separate multi-group platform
  migrations and was left untouched.
- The user explicitly waived rehearsal instead of creating a compatible isolated
  non-production database. No tests or fixtures ran against production.
- Applied 0038, 0039, 0048, 0049, 0050 and 0051 together in one serializable
  transaction with bounded lock/statement timeouts and financial-source locks.
- Before/after fingerprints verified every original column of the relevant
  financial, attendance, automation and contract records. Transaction assertions
  checked backfilled dues against their source, historical credit consumption and
  the absence of fabricated cash/correction facts.
- Post-commit read-only checks verified season/global finance summaries and the
  actual paginated audit query. Existing season-rule cutover dates were unchanged.
- No opening cash entries were created: verified statement amounts must still be
  recorded through the reviewed opening workflow before treating the new ledger
  as reconciled bank holdings.
- Follow-up 0052 (approved): recording a receipt for an unpaid pay-per-match
  share failed because the guard against un-marking verified receipts also
  blocked marking them paid. 0052 blocks only un-marking/deletion, and adds a
  logged admin override to book the optional extension below the player
  threshold.
- Follow-up 0053 (approved): admins can record any player's MultiSport scan
  themselves ("Scanned"), and the venue check accepts whatever scan count the
  admin enters, even above the scans reported in the app. Unclaimed venue
  discounts lower the venue cost and so stay with the group.
- Follow-up 0054: the venue check captures a missing lock snapshot itself and
  falls back to the season scan rate. Payment notes and reasons are optional
  (sensible defaults are stored), forms keep typed values after saving or an
  error, and saves no longer trigger a second full page refresh.
- Follow-up 0055: seat swaps are turned off. Under the new rules, replacements
  are paired automatically at the lock (places beyond the standard extras go to
  core players who marked OUT, first OUT with first joiner), and admins can
  change the pairing until that fee is paid or sent. Non-core players can report
  scans from Season and Payments. The season's new rules start Sun 13 Dec 2026.

Do not mark all release acceptance checks complete:

- Stages 2-4 are locally implemented for the supported workflows above. Unknown
  historical allocations, non-PLN record corrections, unmatched-cash record
  reversals and ambiguous correction chains require reconciliation rather than
  automatic conversion into new refundable credit or debt. A corrected scan's
  original visit/earning is not rewritten or moved to another match.
- Legacy normal-match paid flags remain a labeled exception, not verified cash.
- Consolidation does not infer a bank opening or silently deduplicate carryover:
  organizers must verify those facts against actual statements.
- Stage 5: fictional migration/function checks passed in local PGlite and the
  approved production migration/read checks completed. Multi-connection
  concurrency, signed-in browser acceptance, deployment verification and recorded
  opening-bank reconciliation remain outstanding; Preview needs a compatible
  single-group target.

Validation passed: the database-free unit gate (122 runner tests plus the custom
unit suites), real SQL in in-memory PGlite, TypeScript and ESLint (five existing
warnings, no errors). Regressions cover exact
143/135/8/28 allocation, idempotent actual receipts/refunds/donations, refund
reservation, lock/no-show commitments, late scans and the 602 cash / 600 credit /
2 free PLN example, and held excess cash returned/allocated without a second
receipt. Additional regressions cover recovery versus absorption, donations,
unpaid debt offsets, credit-only cancellations, exact reduced receipts, partial
replacement funding, accepted vendor bills/reserves, private draft history and
player/date/pagination audit isolation. Production compilation passed with `npm run build -- --webpack`,
pinned to a non-routable database URL. The default Turbopack build encountered
an internal Google-font import-map error; do not describe that command as passing.
The subsequent approved commit/push and production migration are recorded above.
PostgreSQL concurrency and signed-in browser acceptance still need an explicitly
approved compatible non-production environment.

## 1. Executive recommendation

Use the payment work already on `ai_dev`, but do not merge that entire branch
or treat its current ledger as complete accounting.

Build one Payments workspace for each role:

- **Player:** what to pay, how to pay, what was sent, credits/refunds, and history.
- **Admin:** receipts to confirm, matchday settlement, monthly billing,
  member credits/refunds, balances, and settings.
- Old match/season payment links open a filtered view of those workspaces.
  They do not maintain separate payment systems.

Recommended season rules:

1. Core members pay the guaranteed base contract monthly, using the existing
   14-seat split and whole-PLN rounding. Being OUT does not refund the commitment.
2. Non-core members and guests pay the group, not other players.
3. An explicit replacement earns the replaced subscriber a credit once the
   replacement's payment is confirmed. Default: 36 PLN, independent of whether
   the replacement used MultiSport.
4. Core MultiSport savings become member credit; non-core savings reduce that
   match's fee. A late-approved discount after payment creates a refund/credit.
5. Credits automatically reduce the next eligible bill before publication;
   unused credit remains visible and can be refunded at season end or withdrawal.
6. Full payment per bill only, as requested. A combined transfer may cover
   several whole bills. No partial-payment workflow or general-purpose wallet.
7. Actual receipts, actual facility payments, and refunds are recorded.
   Money owed, money received, credit owed, and free fund are not interchangeable.

Keep current defaults: 500 PLN base / 90 minutes, optional 100 PLN / 30 minutes,
36 PLN non-core fee, 15 PLN MultiSport benefit, 14 core seats, 18 total places,
and the existing 24-hour change lock. Configuration changes need effective dates.

**Key result:** an admin should be able to explain every figure without doing
mental arithmetic or visiting another page.

## 2. Evidence and limits of this review

### 2.1 Branches actually inspected

The remote references were fetched; no checkout, merge, migration, or database
write was performed.

| Reference | Observed state |
| --- | --- |
| Local `dev` at `3a698c3` | Existing match automation and legacy payment systems |
| Remote `main` at `2414513` | Contains the `f68714d` baseline; repository migrations through 0037 |
| Remote `ai_dev` at `5954be8` | Payment Phases 0-4, followed by multi-group foundation work through migration 0047 |
| Payment milestone at `873736a` | Documentation of the ledger design and Phase 3-4 status, before the platform migrations |

The existing detailed proposal is
[PAYMENTS_REVIEW.md on ai_dev](https://github.com/MarwanTaher/Sideline/blob/5954be8/docs/PAYMENTS_REVIEW.md).
It already explains the original three payment systems, options, accepted branch
decisions, and implementation phases. This document extends it with verified
implementation gaps, a simpler operational model, and acceptance scenarios.

Other inputs:

- [Current requirements](REQUIREMENTS.md), especially normal payments and season billing.
- [Current architecture](ARCHITECTURE.md), especially season money and invoice flow.
- [Match automation plan](MATCH_AUTOMATION_PLAN.md), especially billing and cancellation.
- [ai_dev platform release runbook](https://github.com/MarwanTaher/Sideline/blob/5954be8/docs/platform/RELEASE.md).

The branch documents are not a reliable deployment journal: the payment review
header still says no code changed, while its later sections describe completed
phases. Platform documents also disagree about whether migrations are already
applied, and the release runbook describes production as through 0039 whereas
the inspected `main` tree only contains migrations through 0037.

**Do not infer deployed schema or enabled financial rules from those claims.**
Before implementation/cutover, verify the actual deployment commit, database
schema, existing cutover settings, and approved migration history read-only.
No live balances, members' transactions, or production schema were inspected here.

### 2.2 Validation performed

Using a read-only branch snapshot and existing installed dependencies:

- 34 existing `ai_dev` payment SQL/helper tests passed.
- Suites covered migrations 0038/0039, dues reads, normal-match pot,
  replacement credits, fee scan discounts, and facility settlement.
- Five additional probes reproduced the gaps in section 4.
- All used fictional fixtures in isolated PGlite databases.
- No environment files, Neon database, browser session, or payment provider was used.

The five probes assert the current problematic behavior to confirm the evidence.
Their passing is **not** evidence that the redesign is safe.

These checks do not validate real multi-connection PostgreSQL concurrency,
deployed data, full-branch build/UX, or the complete platform migration chain.

## 3. What to reuse from ai_dev

| Existing work | Decision | Remaining work |
| --- | --- | --- |
| Player `/payments`, payee grouping, QR/copy fields, history | Reuse layout/components | Add visible credit/refund history, zero-value settled bills, exact selected-bill payment batches |
| Admin `/admin/payments`, Inbox / Matches / Billing | Reuse shell | Make matchday workflow step-based; add unified Credits and Balances views, archived season selection |
| Pot hidden on subscription matches; explicit `matches.season_id` | Keep | Snapshot payment model so toggling season settings cannot change historical dues |
| `share_minor` and Finalize cost | Keep | Freeze total, currency, billed participants and confirmation policy, not only per-head amount |
| Payment-detail prefilling | Keep temporarily | Replace two editable forms with one versioned group payment profile and explicit overrides |
| Session-charge synchronization and guest preservation on close | Keep intent | Snapshot billable attendance; make closure work durable, atomic/idempotent and recoverable |
| Replacement-to-group model and `season_credits` | Keep intent | Immutable rule/beneficiary snapshots, exact credit allocations, reliable reversal and self-hosted-guest handling |
| Non-core `scan_credit_minor` and late-refund detection | Keep intent | Guest scans, actual paid amount, confirmed refund records, same-screen admin handling |
| `matchday_settlements` expected/actual bill and mismatch warning | Keep | Contract/scan snapshots, actual cash expense, invoice/payment references, locked settlement corrections |
| Extension cost snapshot | Keep | Backfill uncertain history with explicit review; do not fall back indefinitely to current rates |
| Draft monthly billing | Keep | Recompute draft preview on publication, configurable schedule, eligibility cutoffs and visible review blockers |
| `dues` consolidated read model | Keep as a projection | Add cancellation/waiver/credit-settled outcomes and immutable issued obligation records |
| `fund_entries` and reconciliation UI | Keep as legacy surplus projection initially | Do not label it bank balance; derive the new view from actual money and liabilities |
| PGlite fixtures and SQL tests | Reuse | Add the edge cases and invariants in section 11 |

Primary branch sources:

- [Dues projection](https://github.com/MarwanTaher/Sideline/blob/5954be8/src/lib/dues-sql.ts).
- [Player workspace](https://github.com/MarwanTaher/Sideline/blob/5954be8/src/app/payments/page.tsx).
- [Admin workspace](https://github.com/MarwanTaher/Sideline/blob/5954be8/src/app/admin/payments/page.tsx).
- [Season payment rules, 0038](https://github.com/MarwanTaher/Sideline/blob/5954be8/drizzle/0038_season_payment_rules.sql).
- [Ledger projection, 0039](https://github.com/MarwanTaher/Sideline/blob/5954be8/drizzle/0039_payments_ledger.sql).
- [Fee/settlement SQL](https://github.com/MarwanTaher/Sideline/blob/5954be8/src/lib/season-fund-sql.ts).
- [Credit allocator](https://github.com/MarwanTaher/Sideline/blob/5954be8/src/lib/season-billing-sql.ts).

**Do not import platform migrations 0040-0047 just to fix payments.** They add
group ownership and constraints but do not complete group-scoped app queries.
If payment changes are delivered on the platform line, preserve `group_id` and
scope every new financial operation. If delivered sooner on `main`, extract the
payment milestone and fixes without the platform expansion. Confirm this release
choice explicitly; do not silently override the existing platform release plan.

## 4. Problems still present

### 4.1 The current baseline

The earlier review accurately identifies fragmented payment handling:

- [Normal-match payments](../src/lib/payments.ts) recompute shares from current
  roster/guests and let players set paid directly.
- [Season invoices](../src/lib/season-billing.ts) use declaration then admin confirmation.
- [Session charges](../src/lib/season-fund.ts) are admin-created/confirmed,
  with replacement money owed directly to another player.
- [The payment page](../src/app/matches/[id]/payments/page.tsx) combines season
  charges and the ordinary pot; season detection uses a date lookup in one place
  and explicit season linkage in another.
- [Guest cleanup](../src/lib/guests.ts) deletes guests at close; financial rows
  must not depend on disposable attendance identities.

These are real baseline issues, not merely missing documentation.

### 4.2 Verified ai_dev gaps

| Gap | Evidence | Required outcome |
| --- | --- | --- |
| Fund is not actual cash | 0039 fund source records invoice rounding, full extra fee, extension, facility **variance**, adjustment; neither whole core receipts nor whole facility expenses | Separate cash, liabilities, and free fund |
| Paid history can disappear | Source deletion removes confirmed charge/invoice dues; tests explicitly accept invoice deletion and match cascades | Retain issued/paid records; corrections via reversal/refund/credit |
| Cutover changes historical payee | Paid old replacement changed from player to group when `new_rules_from` was edited in the probe | Snapshot rule version, payee and beneficiary at issue |
| Fully credit-covered invoice vanishes | Dues source excludes invoices where credit covers charged amount | Show "Settled by credit", with breakdown and no pay button |
| Credit allocation is whole-entry only | 143 PLN bill with 135 PLN scans and a 36 PLN credit still asks for 8 PLN; the 36 PLN remains unused | Apply 8 PLN of credit, carry 28 PLN; no credit lost or unnecessarily blocked |
| Payments are only status flags | No receipt amount/method/reference/allocation; late refund inferred from timestamps | Record actual money received and refund paid |
| Group payment declaration is not exact bill selection | Player action receives invoice keys, then calls `declareAllInvoicesPaid` for every open bill in that season | Declare precisely the shown, selected, versioned bills atomically |
| Declared amount can drift | Existing test retains "declared" after changing a fee from 36 to 21 PLN | Preserve sent amount; show a mismatch/refund, not an altered declaration |
| Close-sync failure can lose billing work | `setMatchdayStatus` closes first, catches sync failure, then cleanup runs; re-close returns early | Durable `billing_pending` job and review blocker; guest history survives failure |
| No guest MultiSport identity | Scan rows require `player_id`; host-reported guest scans are listed as unfinished | Unique scan per actual participant, not per host |
| Role and eligibility use current membership | Non-core classification reads currently active subscribers; invoices use current active members | Bill from historical commitment/attendance snapshots |
| Old direct debts still use admin confirmation | Direct replacement UI asks the payer to mark paid so admin can confirm a transfer it does not receive | Resolve legacy debts explicitly; never count them as group cash |
| Manual charge deletion/reclassification can rewrite money | Source helpers still delete and edit financial rows; credit reversal checks are partly outside transaction | Guard under locks; explicit reversal events and adjustment preview |
| Settlement baseline uses current rate | Expected facility SQL reads season day rate; waiver/occurrence cost snapshots are not the calculation source | Use the booked contract obligation and its keep/waive decision |
| Invoice publication is one transaction per invoice | Draft reads and publication can partially complete; drafts are not re-priced before publish | Atomic bounded publication or explicit batch progress; refresh preview and guard version |
| Admin workspace is still split by powers | Billing tab is super-only while ordinary admins can confirm dues | Define finance permissions consistently for page and action |
| History discoverability remains weak | Billing selects active season; match picker shows 20 recent matches | Season/player/date search and paginated history |

Sources for the non-probe findings:
[payment declarations](https://github.com/MarwanTaher/Sideline/blob/5954be8/src/app/payments/actions.ts#L35),
[all-invoice declaration](https://github.com/MarwanTaher/Sideline/blob/5954be8/src/lib/season-billing.ts#L450),
[closure](https://github.com/MarwanTaher/Sideline/blob/5954be8/src/lib/match-admin.ts#L381),
[charge mutation helpers](https://github.com/MarwanTaher/Sideline/blob/5954be8/src/lib/season-fund.ts#L371),
[current-member classification](https://github.com/MarwanTaher/Sideline/blob/5954be8/src/lib/season-fund.ts#L233).

Agreement between the old formula and the new fund table validates migration
consistency, **not** financial correctness: both omit the same cash and liability events.

## 5. Recommended business rules

These recommendations need approval before they become active season terms.
Do not retroactively change November charges or previously issued bills.

### 5.1 Core monthly payment

For the existing cap-split season:

```text
contract base for month = sum of billable base bookings in that month
unrounded per-seat amount = contract base / agreed seat denominator
invoice gross = existing integer-grosz calculation
charged = gross rounded up to the next whole PLN
payable = charged - credit allocated to this bill
```

Examples with 14 seats:

| Billable Sundays | Guaranteed base | Each core member | Total before credits |
| --- | --- | --- | --- |
| 4 | 2,000 PLN | 143 PLN | 2,002 PLN |
| 5 | 2,500 PLN | 179 PLN | 2,506 PLN |

Calendar dates, not only created matches, determine the contract bill.
Skipped date with cost retained still counts; waived cost does not.
An optional extension is not added to monthly core invoices.

Keep the agreed cap split for this season. With 12 core subscribers in a
four-Sunday month, invoices total 1,716 PLN: the **284 PLN gap** needs a visible
funding plan. Extras may cover it, but expected extra fees are not money received.
Warn and require admin acknowledgement; never silently charge current members
more. Changing to an active-member split requires prospective terms and a frozen
denominator, not a live headcount on every generation.

Monthly commitment eligibility must have effective dates. A subscriber joining
or leaving after a draft was created must not rewrite past commitments.
Default recommendation: no automatic pro-rating of the existing season;
admin reviews future-period start/end dates and explicit exceptions.

### 5.2 Extras, replacements, and who gets money back

Recommended new-rule destination: **the group account for every non-core fee**.

- Extra: 36 PLN; no absent subscriber is automatically entitled to it.
- Replacement: 36 PLN; link one accepted seat offer to one absent subscriber.
- After confirmation of that fee, create one 36 PLN credit for that subscriber.
- No payment received means no replacement reimbursement earned yet.
- A core member merely marked OUT receives no credit unless a specific
  replacement relationship is recorded.
- An admin may explicitly assign a genuine replacement if an offer was missed,
  before issuing the charge. Show payer, beneficiary, amount and reason.
- Limit to one approved replacement credit per offered seat/match.
- Do not pick a beneficiary arbitrarily from multiple absent core members.
- A free/waived replacement does not automatically produce funded credit.
  An admin-funded goodwill credit is a separate, explained exception.

The recommended 36 PLN is the existing branch rule, not an exact refund of
500/14. Display it as a **replacement credit**, not a recalculation of the
subscriber's original invoice. If the group prefers exact booked-seat value,
that is a different rule requiring approval and new snapshots.

**Host replaces themselves with their guest:** under old direct rules, paying
yourself is no debt. Under new group rules, the host still owes the guest fee to
the group and later receives the corresponding credit. The current blanket
self-payee exclusion must not remove that group obligation.

Legacy direct replacements remain direct. Mark them as legacy, record who
acknowledged receipt, and either settle them directly or use an explicitly
approved migration settlement. Do not convert a historical paid direct transfer
into a group receipt.

### 5.3 MultiSport: one benefit per actual scan

| Scanner | Benefit | Destination |
| --- | --- | --- |
| Core participant | Default 15 PLN | Member credit for next eligible bill |
| Extra participant | Default 15 PLN | Reduce this session fee, 36 -> 21 PLN |
| Replacement participant | Default 15 PLN | Reduce replacement fee, 36 -> 21 PLN; replaced core still gets 36 PLN credit |
| Guest | Same as non-core | Reduce host's bill line for that guest |

Why the scanned replacement still funds 36 PLN credit:
the group receives 21 PLN and pays the facility 15 PLN less. Together those
fund the 36 PLN reimbursement. Reducing both the fee and subscriber credit
would assign the scan saving to the wrong person.

Rules:

- Reported is not approved; only verified/accepted scans affect final settlement.
- One scan benefit per actual participant per booking; the host and two guests
  need three separate identities, not three reports for one player ID.
- Scan discount accepted by the facility and participant benefit are linked,
  with both amounts snapshotted. A dispute/mismatch requires review.
- Once a core credit is earned, later withdrawal does not turn that historical
  scan into a non-core fee discount.
- Before bill issue: apply non-core discount directly.
- After bill issue but before payment: revise explicitly; invalidate a stale
  payment instruction/declaration if necessary.
- After full payment: preserve amount received and original bill. Create a
  15 PLN amount owed back to the member/host, with credit or refund resolution.
- No automatic rewriting of a paid bill; no second benefit from the same scan.
- A fee lower than the benefit cannot become negative. If the facility accepted
  the larger saving, record the excess as a member credit/refund, not lost value.
- Rejecting/correcting a consumed scan uses a linked correction; never silently
  detach it from a paid invoice or already-paid refund.

### 5.4 Credits and refunds

One member-facing credit balance with an explanation per entry:

- MultiSport earned.
- Replacement reimbursement earned.
- Explicit cancellation/overcharge correction.
- Credit used on a particular bill.
- Refund pending / paid.
- Voluntary transfer to fund, with member consent recorded.

Different credit sources share one allocator, not separate silent buckets.
Default: oldest eligible credit first, within the same season/group and currency.
Allocate exact grosz up to the bill's remaining amount. Partial **credit use**
is allowed even though partial **cash payment** is not.

```text
143 PLN bill - 135 PLN scan credit - 8 PLN of a 36 PLN replacement credit = 0
28 PLN replacement credit remains
```

A zero-payable bill is "Settled by credit", visible in history.
Credit used on a bill releases the liability; it is not an additional cash expense.
The smaller subsequent receipt already reflects the credit.

Default refund policy: automatically offer a refund when there is no eligible
future bill, including season end and withdrawal; admin records actual refund.
Earlier cash refund can be explicitly requested and approved. Do not wait
indefinitely for a future invoice that will never exist.
Transfer to the fund is opt-in, not an admin-only default disposal.

### 5.5 Who owes the session fee and when

Recommended rule: **a non-core place held at the 24-hour lock is financially
committed**, unless explicitly waived. This aligns with the existing change lock
and prevents paying members from funding a late no-show.

- Create preview charges while signup is open.
- Snapshot billable participants and replacement/core status at lock.
- Publish finalized fees after admin reviews matchday attendance and scans.
- Before lock, OUT removes a preview obligation without debt.
- After lock, OUT/no-show does not silently remove the fee.
- Admin can waive with reason, or assign another payer who genuinely took the
  place; no duplicate billing for a transferred seat.
- Core absence still does not waive the monthly commitment.

Alternative: charge actual attendance only. It is simpler to explain but means
the group absorbs late no-shows. If chosen, show that shortfall explicitly.
Either way, attendance must be a historical snapshot, not the current IN list.

Closing the matchday queues billing review durably. It does not certify payment
received or facility settlement. If charge generation fails, show "Billing
needs attention", retain guests, and retry without reopening/reclosing the match.

### 5.6 Normal matches

Reuse total/head splitting, but freeze the bill:

- Finalize actual roster plus approved guests, total cost, currency, rounded
  per-head amount, and payer responsibility.
- Hosted guests are distinct bill lines paid by the host.
- Adding/removing someone afterwards requires an explicit correction, not a
  new formula for already-issued or paid amounts.
- Subscription matches never use the ordinary pot.
- Recommend consistent "I sent it" -> admin receipt confirmation for new
  normal matches too, to keep group cash trustworthy.

The branch retains trusted self-confirmation for normal matches. If that
exception is retained, label it "Self-reported paid" and exclude it from
verified-cash totals until reconciled. Never make it indistinguishable from
an organizer-confirmed receipt.

## 6. Accounting without a complicated UI

### 6.1 Four separate facts

1. **Bills/obligations:** what someone owes, to whom, why, when.
2. **Cash events:** what the group actually received, paid to the facility,
   or refunded, with date, method, reference and actor.
3. **Member credits:** what the group owes a member or has used against a bill.
4. **Contract commitments:** future/unpaid facility obligations, including
   skipped bookings whose base cost is retained.

No card should say only "Balance" without specifying which fact it represents.

### 6.2 Admin balance cards

| Card | Meaning |
| --- | --- |
| Cash held | Opening reconciled cash + actual confirmed receipts - actual expenses - actual refunds |
| Still to collect | Published unpaid bills; separate sent-awaiting-confirmation amount |
| Member credit/refunds owed | Earned credit not used, refunded, or voluntarily donated |
| Reserved for pitch | Remaining booked facility obligations, after recorded discounts/payment; future unverified scans do not count as guaranteed savings |
| Available fund | Cash held - reserved pitch obligations - unspent member liabilities - other committed unpaid costs |
| Reconciliation difference | Recorded cash versus an admin-confirmed bank/cash checkpoint |

These are logical buckets, not separate bank accounts. Free fund may be
negative. That is a funding warning, not a reason to hide the number.
Monthly core cash is mostly reserved contract money, not fund profit.

Display realized season surplus separately if useful; do not call it bank cash.
Avoid counting the extension twice: it is part of the actual facility expense
and its commitment allocation, not another cash debit.

### 6.3 Small persistent model

Extend existing invoice/charge detail records rather than create another billing
engine. Keep `dues` as the common projection.

Required capabilities, with names finalized during implementation:

- Issued bill snapshot: source, payer, beneficiary if any, payee/payment profile,
  amount/currency, bill lines, rule version, due date and revision.
- Payment batch: selected whole bill IDs and versions, exact total, reference,
  declared amount/time, then actual receipt amount/date/method and confirmer.
- Receipt allocations: one receipt can settle several whole bills, atomically.
  One bill cannot be settled twice by different retries.
- Credit entries plus allocations: amount earned, amount used, remaining amount,
  source participant/scan/replacement, destination bill/refund, unique event key.
- Cash events: receipt, facility expense, refund, explicit opening/reconciliation
  adjustment; corrections append reversal/replacement events.
- Facility obligation/settlement: booking/rate/extension/scan snapshots, expected
  payable, actual paid, reference, unresolved variance and review status.
- Audit events and durable billing jobs.

Reuse `season_credits`, but evolve one-credit-to-one-invoice into allocation rows.
Link scan credits to their sources instead of creating two spendable versions.
Reuse `matchday_settlements`, but preserve revisions and cash expense linkage.
Retain the existing fund projection for comparison until reconciled; afterwards
derive it from the shared financial facts, not a competing mutable formula.

No requirement for online card processing, bank integration, arbitrary chart of
accounts, multi-currency conversion, partial cash allocations, or a general wallet.

### 6.4 Full-payment-per-bill handling

- Player can select one bill or several whole bills for the same payee/profile
  and currency; default is "Pay all due".
- Server validates exactly those IDs, ownership, currency, current versions and
  total; it does not expand selection to every new bill in the season.
- Confirmation settles that exact selection and records one actual receipt.
- Existing cash payment without a player declaration is also recordable by admin.
- Amount mismatch goes to an exception: do not mark bills fully paid.
  Admin can ask for the exact amount, return excess, or explicitly resolve it.
- An unexpected short/extra transfer remains recorded as unmatched cash.
  Recording reality does not introduce a general partial-payment UI.
- Duplicate click/notification/retry uses an idempotency key.
- Batch error is atomic, or shows precisely which independent batches completed.
  Never show all-success after some bills failed.

## 7. Simple user and admin workflows

### 7.1 Player Payments

Top summary:

```text
To pay: 107 PLN        Sent: 21 PLN        Credit available: 28 PLN
```

Primary views: **To pay | Sent | Credits & refunds | History**.

Each bill has:

- Clear source/date: "December season" or "6 December session".
- Calculation: base charge, scan discount, credit used, total due.
- A replacement note naming the credited core member when relevant.
- Payment recipient, account, amount, stable reference, QR/copy actions.
- "I sent it", not "Paid" before organizer confirmation.
- One state message, not another bill in another screen.

Credit screen example:

```text
Replacement credit earned                  +36 PLN
Used on December bill                       -8 PLN
Remaining                                   28 PLN
Next eligible bill: January      [Request refund]
```

No self-service claim that a scan was accepted by the facility. Player reports;
admin verifies. Guest scan reporting is "For me / For guest ...".

### 7.2 Admin Payments

One workspace with a persistent season/date selector:

1. **Overview / Inbox:** payments awaiting receipt confirmation, overdue bills,
   pending scans, unresolved refunds, billing failures and settlement variance.
2. **Matchdays:** step-based settlement drawer described below.
3. **Monthly billing:** draft preview, credit breakdown, funding gap, publish.
4. **Credits & refunds:** all member liabilities and action history.
5. **Balances & history:** cash, reserved pitch, free fund, reconciliation.
6. **Settings:** payment profile, future-effective rules, due dates and reminders.

Tabs may be grouped to fit mobile; this is one workspace, not six routes requiring
users to hunt. Match/season pages link directly to the relevant filtered drawer.

Make ordinary finance admins able to perform the complete daily workflow.
Owner-only powers can remain for contractual rules/publication permissions
where required, but explain them and enforce the same matrix server-side.

### 7.3 Matchday drawer: replace mental arithmetic with a checklist

**Step 1: Who is billable?**

One participant grid:

| Participant | Role at lock | Beneficiary | Fee | Scan | Discount | To pay | Receipt |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Core A | Core | - | Monthly | Approved | 15 credit | 0 today | Monthly |
| Player B | Extra | - | 36 | Approved | 15 | 21 | Sent |
| Player C | Replacement | Core D | 36 | None | 0 | 36 | Confirmed |
| Guest E, host F | Guest | - | 36 | Pending | Not applied | Preview 36 | Not issued |

**Step 2: Facility booking.**

- Base obligation: 500.
- Extension confirmed: +100 or 0.
- Facility-accepted scans: count and total discount.
- Expected bill and actual bill side by side.
- Actual amount/date/method/reference paid.
- Variance must have an explanation; scan-count mismatch remains a task.

**Step 3: Review and issue.**

Show fees to publish, member credits to earn on confirmed payment, funding
impact, and unresolved scans. Issue using a stable revision/idempotency key.
Do not force every pending scan to be rejected to close a match; permit an
explicit late-review path with transparent subsequent corrections.

**Step 4: Collect and reconcile.**

Confirm actual payments; see which credit/refund is created and where cash goes.
The drawer reaches "Financially settled" only when receivables/waivers, vendor
settlement, scans, and required refunds are resolved.

### 7.4 Monthly billing drawer

- Choose season and month, including archived seasons.
- Show booked dates, keep/waive exceptions, base cost and agreed denominator.
- Show each eligible member and exact gross / credit / amount to pay.
- Recompute draft preview against current approved inputs before publishing.
- Show differences since draft creation: membership, dates, rates, credit.
- Publish after acknowledgement; store the accepted snapshot.
- Later scans/replacements go to the next eligible bill, not silently into an
  already-sent/paid bill.
- A late season start can have an explicit reviewed due-date exception.
  Do not generate a new bill already overdue merely because the usual due day
  preceded the start date.
- Daily cron drafts next month; generation day is configurable, no assumed
  exact-time delivery or automatic publish without approved policy.

## 8. Worked money examples

The first three examples isolate one Sunday and exclude monthly rounding so
the scan/replacement accounting is visible. Real books use monthly bill snapshots.

### A. All 14 core, 10 scans, no extension

```text
Base funded by core commitment                         500
Facility payable: 500 - 10*15                          -350
Credit owed to the 10 core scanners                    -150
Free surplus for this session                             0
```

The 150 PLN still in the group account is owed to members, not fund profit.
It becomes reduced next-month cash receipts or actual refunds.

### B. Eleven core, three explicit replacements; eight core scans, two replacement scans

```text
Core base commitment                                   500
Replacement receipts: 36 + 21 + 21                       78
Facility payable: 500 - 10*15                          -350
Core MultiSport liabilities: 8*15                      -120
Replacement liabilities: 3*36                          -108
Free surplus                                              0
```

This is why replacement credit remains 36 even when the replacement pays 21.
Until replacement receipts arrive, show their credits as pending entitlement,
not funded/available credit.

### C. Four extras, extension, ten core scans

```text
Core base commitment                                   500
Extra receipts: 4*36                                    144
Facility payable: 500 + 100 - 10*15                     -450
Core MultiSport liabilities                            -150
Free surplus                                             44
```

If an extra scans, their receipt falls by 15 and the facility bill falls by 15:
free surplus stays 44, not 59. If that discount is approved after full payment,
there is a 15 PLN member liability until the refund/credit is resolved.

### D. Whole month: four Sundays, all 14 core, ten core scans each Sunday

```text
Actual core receipts: 14*143                          2,002
Actual facility expenses: 4*(500 - 10*15)             -1,400
Cash left after those matchdays                         602
Unused core credits owed: 4*10*15                       -600
Free fund                                                 2
```

There are three different valid figures: 602 PLN cash, 600 PLN member credit,
and 2 PLN free fund. A single "Balance: 602" would be misleading.

### E. Credit spans a bill without partial cash payment

```text
Monthly bill                                            143
Existing scan credit                                   -135
Replacement credit used                                  -8
Player cash payment due                                   0
Replacement credit carried forward                       28
```

The current branch asks for 8 PLN instead. The proposed allocator settles the
bill using credit and preserves the 28 PLN remainder.

## 9. Delivery plan and dependencies

Do not rebuild everything before addressing the visible confusion.

### Stage 0: Reconcile reality and agree the cutover

- Verify deployed commit/schema and whether 0038/0039 are already applied.
- Read-only inventory: invoice status/amount, fees and beneficiaries, scans used
  or unsettled, extensions, facility settlements, adjustments and old paid flags.
- No names/account details in shared reports; keep reconciliation inputs local
  and role-protected.
- Compare recorded cash with an organizer-confirmed bank/cash checkpoint.
- Classify missing history as unknown; a paid flag does not prove receipt amount.
- Approve rules, existing debt treatment, full-payment policy, permissions,
  effective date and payment-only versus platform release.
- Produce an exception queue, not an automatic rewrite of November.

Exit: approved financial opening position and transition policy.

### Stage 1: One Payments workspace and immediate protections

- Extract/reuse branch player/admin pages and dues projection.
- Hide pot on subscription matches across reads, mutations and reminders.
- Show all charges, credit/refund tasks and correct navigation in one place.
- Freeze confirmed records against delete/reclassify/reprice.
- Preserve zero-payable credit-settled bills in history.
- Disable destructive "reset unpaid", paid-bill delete and silent fund patches.
- Correct labels: verified receipt vs sent vs self-reported.

Exit: no hidden charge, duplicate payment route, or easy historical rewrite.

### Stage 2: Financial facts and safe mutations

- Add whole-bill receipt batches/allocations and actual cash events.
- Introduce immutable rule/payee/participant snapshots and audit corrections.
- Evolve credits into exact allocations with remaining balances.
- Unify declarations/confirmation under authenticated domain helpers.
- Add refund records and pending/unmatched-cash exceptions.
- Lock affected bill/credit/charge records in deterministic order within a
  bounded PostgreSQL transaction; do not rely on pre-checks outside it.
- Preserve existing server-only boundaries and Neon HTTP transaction constraints.

Exit: every confirmed bill traces to a receipt or a credit settlement;
every member liability traces to an earning/use/refund event.

### Stage 3: Season matchday flow

- Snapshot commitment/attendance and replacement links.
- Add guest scans and stable host-payer identity.
- Apply scan discounts and replacement credits under approved cutover rules.
- Persist actual facility expense and reviewable variance from booking snapshots.
- Durable closure-triggered billing queue, retry, clear failure status.
- Build the participant grid and facility/review/collection steps.

Exit: admin can settle a Sunday without hand-calculating or losing guests/fees.

### Stage 4: Monthly billing, balances and reminders

- Refresh draft previews before publication, with effective membership/calendar.
- Auto-allocate eligible credits and show every allocation.
- Publish reliably, including credit-settled bills; retain issued snapshots.
- Build cash/reserved/member-liability/free-fund cards and reconciliation report.
- Use one payment profile, stable references, grouped whole-bill payments.
- Remind for actionable overdue dues across sources; exclude drafts, paid,
  waived, and sent-awaiting-confirmation. Retry idempotently and honor preferences.
- Add archived season/player/date filters and end-of-season refund workflow.

Exit: every displayed total has a drill-down that sums to it.

### Stage 5: Rehearse, release, then retire

- Rehearse on an approved non-production copy with anonymized/fictional data.
- Validate migration against existing old-rule and new-rule records, including
  every unknown-history exception.
- Obtain explicit migration/deployment approval; freeze payment/attendance
  writes for the transition where needed.
- Deploy compatible reads/writes before activating new rules.
- Use reviewed SQL migrations; choose the next unused number across all branches.
  The current `ai_dev` high-water mark is 0047, not 0039.
- Compare balances, bill counts, receipt totals, liabilities and duplicate keys
  before/after; activate only after accepted reconciliation.
- Keep old source data read-only until retention and rollback requirements are met.
- Retire legacy columns/triggers only in a separate reviewed contract migration.

Rollback: prefer reverting code with additive schema left intact, while rules
remain gated. After new financial events exist, no rollback may discard them;
use forward corrections or an explicitly approved reconciliation/restore plan.

## 10. Migration rules for an in-progress season

- Preserve original issued/paid amount, payer, beneficiary, payee, currency,
  date, and evidence level.
- Do not value historical extensions at today's rate without a review marker.
- Backfill actual amounts from trustworthy snapshots/receipts where available;
  otherwise distinguish inferred totals from confirmed actual cash.
- Keep old direct replacement debts outside group-cash totals.
- Do not award a second credit for replacement/scan already privately refunded.
- Do not auto-create retroactive session fees from today's core/IN state.
- Cutover is an effective version referenced by each future booking/bill, not
  a mutable comparison to the season's latest date.
- Existing November and already-issued December bills remain unchanged unless
  an admin approves explicit corrections; new credits can offset the next eligible bill.
- A hidden bill is not a waived debt. Draft, issued, cancelled/waived and
  visibility are different concepts.
- Retain financial history when guests/accounts/matches are archived. If personal
  data must be removed, use a reviewed retention/anonymization process without
  cascading away accounting evidence.

## 11. Acceptance and edge-case matrix

The expected results below define new tests, not claims of deployed behavior.

| # | Scenario | Required result |
| --- | --- | --- |
| 1 | Four/five billable Sundays, 14 core | 143/179 PLN per bill before credit; 2/6 PLN month surplus |
| 2 | Only 12 core in four-Sunday month | 284 PLN funding gap shown; no silent active split |
| 3 | Core OUT without replacement | Original monthly obligation unchanged; no refund credit |
| 4 | One accepted replacement pays 36 | Exactly one 36 PLN subscriber credit |
| 5 | Replacement scans and pays 21 | Facility discount 15; subscriber credit still 36 |
| 6 | Replacement has not paid | No earned replacement credit available to spend |
| 7 | Duplicate swap/receipt retry | No duplicate charge, receipt, credit or allocation |
| 8 | Several absent core, extra joins without offer | No arbitrary beneficiary; extra fee to group |
| 9 | Host's guest replaces host | New-rule group debt retained and credit linked to host |
| 10 | Guest plus host both scan | Two verified identities and benefits; no host-ID collision |
| 11 | Two guests under one host | Two fee lines, independent scans, one payer total |
| 12 | Non-core scan before issue | 36 -> 21 fee; no additional invoice credit |
| 13 | Non-core scan after paying 36 | Paid 36 preserved; 15 refund/credit visible until resolved |
| 14 | Bill sent at 36, scan later approved | Sent amount preserved; discrepancy workflow, not silent 21 declaration |
| 15 | Same scan reported/reviewed twice | One facility discount and one participant benefit |
| 16 | Consumed scan rejected/corrected | Linked reviewed reversal; paid bill history retained |
| 17 | Fee less than scan benefit | No negative fee; excess handled explicitly |
| 18 | 143 bill, 135 scan credit, 36 replacement credit | 0 payable, 28 remains; credit-settled history visible |
| 19 | Credit exceeds multiple bills | Exact allocations, no loss, duplicate consumption or negative balance |
| 20 | Withdrawal/end of season with credit | Refund task or consented fund transfer; no vanished balance |
| 21 | Late join after draft / later withdrawal | Historical membership snapshots honored; future draft differences reviewed |
| 22 | Admin changes rate, split or cutover | Past payee/amount/obligation unchanged |
| 23 | Cancel with base cost retained | Billable date and facility commitment retained |
| 24 | Cancel with cost waived before publish | Draft excludes booking; old issued bills need explicit correction |
| 25 | Extension confirmed then attendance drops | Cost not silently reversed; booking review task |
| 26 | Facility approved scan count differs | Variance visible and explained; no unearned discount assumption |
| 27 | Actual facility amount equals expected | Full cash expense still recorded, not zero variance only |
| 28 | Billing sync fails at closure | Durable pending work; financial guests preserved; retry creates each fee once |
| 29 | No-show after lock | Agreed fee/waiver policy applied from snapshot, not today's IN list |
| 30 | Normal-match roster changes after finalize | Issued and paid shares unchanged; explicit correction only |
| 31 | Normal pot accidentally enabled on season match | Rejected server-side and absent from player dues/reminders |
| 32 | Player selects two bills, third appears meanwhile | Only selected bill versions declared |
| 33 | Two admins confirm same batch | One receipt and one allocation; idempotent response |
| 34 | Refund races with invoice credit allocation | Credit used once; losing operation gets explicit refresh/review error |
| 35 | Short/extra transfer received | Actual cash recorded unmatched; no falsely fully-paid bills |
| 36 | Paid bill/charge/match deletion attempted | Financial history protected; reasoned reversal offered |
| 37 | Fully paid/direct legacy replacement | No invented group receipt or second subscriber credit |
| 38 | Archived season has debt/refund | Findable and actionable in workspace/history |
| 39 | Due day precedes late season start | Explicit reviewed due-date exception; no surprise overdue bill |
| 40 | Multi-currency legacy records | Totals separate by currency; no PLN conversion or mixed sum |
| 41 | Group/role/payer mismatch | Reads and mutations refuse unauthorized or cross-group operations |
| 42 | Month-end, year-end, Warsaw DST boundary | Correct local month, due date and exact 24-hour lock |
| 43 | All 14 core pay, four Sundays, ten scans/day | Cash 602, liability 600, free fund 2 in worked example D |
| 44 | Forecast scans not yet accepted | No guaranteed discount applied to reserved-pitch balance |
| 45 | Draft publication interrupted/retried | No duplicate issue/credits; accurate batch status and continuation |

Financial invariants to assert in unit/SQL/integration tests:

```text
earned credit = applied credit + confirmed refunds + consented donations + remaining
batch receipt allocated to whole bills <= actual matched receipt
issued bill = settled amount + outstanding amount + explicit waived/corrected amount
cash held = reconciled opening cash + receipts - expenses - refunds + cash adjustments
free fund = cash held - remaining commitments - remaining member liabilities
```

Posting and allocation must be atomic, reproducible and idempotent. Use PGlite
for exact SQL and migration shapes, then an explicitly approved non-production
PostgreSQL concurrency suite for simultaneous admin/credit operations.

Manual/browser acceptance:

- Player identifies amount, recipient, discount and next step without leaving Payments.
- Admin completes one matchday without manually calculating the bill.
- Admin can explain any member credit and reconcile any total through its history.
- Mobile filters/actions work; feedback clearly distinguishes saved, blocked,
  partially completed independent batches, and retry-required operations.
- No secret/account details in test artifacts; database checks follow existing safeguards.

## 12. Approval checklist

Confirmed in this discussion:

- One payments location for players and admins.
- Existing branch work should be analyzed and reused.
- Full payment per bill only.
- Replacement and no-show policies should be recommended, not assumed accepted.

Approve before implementation changes behavior:

1. New season fees all go to group; explicit paid replacement yields 36 PLN credit.
2. Core scans -> future credit; non-core/guest scans -> fee discount; late scans -> refund/credit.
3. Exact partial credit allocations, with full cash settlement per bill.
4. Financial commitment at the 24-hour lock, with reasoned admin no-show waivers.
5. New normal-match payments require admin receipt confirmation, or retain a
   clearly labeled trusted exception with separate verified-cash totals.
6. Current season remains cap-split; changes only through future-effective terms.
7. Member credit automatically offsets next eligible bill, with refund option
   and explicit season-end resolution.
8. Payment-only release versus finishing the platform release first.
9. Effective cutover and treatment of existing direct/paid/unknown records.
10. Finance-admin permissions and publication authority.

Start with Stage 0 and Stage 1. The biggest immediate win is not another ledger:
it is a single usable workflow with protected history and an honest explanation
of what each amount represents.
