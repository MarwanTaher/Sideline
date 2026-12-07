# Sideline

Sideline is a mobile-first web app for organisers and players in a weekly football
group. It brings availability, balanced team drafting, live match scoring, player
ratings, awards, season subscriptions, and payment tracking into one place.

It currently serves a single private group, with plans to support a public
multi-club service. Players manage their participation and stats; admins organise
matches, approve accounts, and manage billing.

## Built With

- Next.js 16 App Router, React 19, and TypeScript.
- Tailwind CSS v4 with Outfit and Inter fonts.
- Auth.js / NextAuth v5 credentials authentication and JWT sessions.
- Neon PostgreSQL, Drizzle ORM, and parameterised SQL.
- Vercel hosting, Blob storage, and Cron; Web Push for notifications.
- Node.js tests, ESLint, and database-backed golden parity tests.

See [architecture](docs/ARCHITECTURE.md) and
[requirements](docs/REQUIREMENTS.md) for the application boundaries and behaviour.

## Roadmap

See the [project roadmap](ROADMAP.md) for planned features and improvements.

## Run Locally

### Requirements

- Node.js 20.9 or newer and npm.
- For the running application: a dedicated development Neon database
  with the reviewed schema through `0037` and this branch's payment migrations
  `0038`, `0039`, then `0048` already applied (see payment release safeguards below).
- An existing development admin account. Registration creates an inactive player
  who needs admin approval; there is no automatic first-admin bootstrap or bundled
  demo password. An empty database requires maintainer provisioning first.

The unit tests and lint checks do not need a database or environment file:

```bash
npm ci
npm run test:unit
npm run lint
```

### Application Configuration

On a fresh checkout, create a local environment file from the blank example. Do
not overwrite an existing environment file. In PowerShell:

```powershell
Copy-Item .env.example .env.local
```

Fill in the values locally; never commit them:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Required: development Neon connection string. Never use production for local development or tests. |
| `AUTH_SECRET` | Required: a newly generated local authentication secret. |
| `CRON_SECRET` | Optional locally; required to authorise scheduled reminder requests. |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Optional push configuration. Use separate development keys and no real device subscriptions. |
| `BLOB_READ_WRITE_TOKEN` | Optional uploads; use a dedicated development store, not production storage. |

Generate a local authentication secret with Node.js, then put the result only in
your local `AUTH_SECRET` setting:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Do not run migrations against an unverified connection. The SQL files in
`drizzle/` are reviewed migrations, not an automatic installation or seed command.
No migrations run as part of `npm run dev` or the database-free test gate.

### Payment redesign release safeguards

The payment-only branch reuses the `873736a` payment milestone, not the
multi-group platform work from the tip of `ai_dev`. Its reviewed migration order is
[0038](drizzle/0038_season_payment_rules.sql),
[0039](drizzle/0039_payments_ledger.sql),
[0048](drizzle/0048_payment_history_guards.sql),
[0049](drizzle/0049_payment_financial_facts.sql),
[0050](drizzle/0050_payment_matchday_flow.sql),
[0051](drizzle/0051_payment_corrections_and_review.sql),
[0052](drizzle/0052_receipt_flag_and_extension_override.sql),
[0053](drizzle/0053_admin_scan_entry.sql),
[0054](drizzle/0054_venue_check_without_snapshot.sql), then
[0055](drizzle/0055_automatic_replacements.sql).
Numbers 0040-0047 are reserved for the separate platform branch, not missing
dependencies. These migrations target the single-group schema, not the unfinished
multi-group schema.

These payment migrations were **applied to production on 30 November 2026** in
one atomic transaction after explicit approval and confirmation of backup,
write-freeze and opening-review safeguards. Original source-record fingerprints
were unchanged, and the deployed finance/audit SQL reads were verified. No opening
cash was invented and no season's new-rules date was activated.

The existing Preview database has the separate multi-group platform schema and
was **not migrated**. The user explicitly waived a separate rehearsal; no
production test fixtures were used. This single-group release needs a compatible
database for Preview deployment. Signed-in acceptance and multi-connection
concurrency testing remain unverified.

Before applying to another environment, obtain explicit approval, verify the target
schema and existing migration state, reconcile historical bills and cash, and
agree the financial cutover. Rehearse on an explicitly approved non-production
database with fictional or anonymized fixtures first. Freeze affected writes and
apply the pending migrations' breakpoint-separated statements in one atomic transaction;
the existing sequential migration script does not provide that transaction.
Do not split PostgreSQL function bodies on semicolons or rerun older migrations
over the later corrected views/functions.

The branch now includes actual whole-bill receipts, exact credit allocations,
admin-recorded credit refunds, held unmatched receipts, cash checkpoints,
financial lock snapshots and durable match billing jobs. Players cannot request
refunds or donate credit: unused credit comes off their next bill, and an admin
can record a refund when someone leaves. Unmatched money is
held outside available funds until assigned to whole bills or actually returned;
it is not a partial-payment wallet.

Admin Payments has six tabs: **To do** (payments to confirm, overdue and unpaid,
with a one-click prefilled "Received" form), **Matches**, **Season bills** (drafts
to send, month view, still owed, MultiSport scans), **Money** (balances, unmatched
transfers, member credit, recent movements, fixing mistakes, all-season bank
check), **History** (admin-only searchable audit) and **Settings** (where players
pay, prices, billing schedule). The player page shows one balance, bills to pay,
credit, MultiSport reporting and paid history; it has no audit view.

Historical paid flags are not invented cash receipts. The old fund surplus
estimate is no longer shown. Audited corrections preview cash, member liability,
pitch reserve and available-fund changes. Admins explicitly choose member recovery
through a separate whole bill or absorption through the group fund. Incorrect
receipt/refund records have linked reversals; real transfers must use the actual
refund/receipt workflows instead. Paid history is never rewritten.

Issued unpaid bill errors use immutable offsets: remove outstanding debt first,
then restore only evidenced credit already consumed. Sent declarations must be
resolved first. Original pricing stays intact, and later receipts must match the
reduced whole bill exactly. Ambiguous historical settlements and unmatched-cash
record reversals remain blocked for reconciliation rather than invented recovery.

Facility review records app-approved versus vendor-accepted scans, the vendor
bill, actual payments and reasoned variance resolution separately. Stale reviews
cannot silently reduce a known vendor obligation. Admin history has
date/member/season filters and pagination and never reaches players. Admins
configure next-month draft preparation on days
1-28 (default 25), independently of overdue reminders. Draft refresh preserves
before/after pricing evidence; publication refuses already-past due dates.

For consolidation, opening funds must be distinct, not another season's carried
closing balance. A checkpoint records the ledger position then; it neither creates
cash nor removes discrepancies. Local PGlite rehearsal is not a substitute for an
approved PostgreSQL concurrency rehearsal and signed-in UI acceptance.
See the [redesign plan and implementation status](docs/PAYMENTS_REDESIGN_PLAN.md).

Once the development database and account have been provisioned:

```bash
npm run dev
```

Open [localhost:3000](http://localhost:3000) and sign in with that development
account. Only use made-up player and payment data in a demonstration database.

## Validation

```bash
npm run test:unit
npm run lint
npm run build
```

The unit gate is database-free and covers match phases, time boundaries, money,
personal moments, recorded audio, reminder scheduling, and export/log formatting.
It also checks local payment-QR payloads and score-snapshot revision/completeness rules.
`npm run build` runs this gate before compiling Next.js, including on Vercel.
The separate `test:scoring` and `test:awards` golden suites require database
configuration and are deliberately not run by the database-free gate.
Match automation and payment SQL tests run in an isolated in-memory PGlite database with
fictional fixtures; they do not load environment files, use `DATABASE_URL`, or
contact Neon.

### Golden Parity Tests and Fictional Samples

The committed [score examples](tests/golden_scores.json) and
[awards examples](tests/golden_awards.json) are entirely fictional format samples,
not engine-output baselines for a running database.

Database parity suites instead read ignored local baselines from `tests/.local/`.
Both snapshot exporters and parity suites require an explicit opt-in and an exact
approved hostname match before querying. Use a provisioned, approved non-production
database with fictional data, never production:

```powershell
$env:ALLOW_GOLDEN_DB_TESTS = "1"
$env:GOLDEN_DATABASE_HOST = "your-approved-preview-host.neon.tech"
npm run test:scoring:update
npm run test:awards:update
npm run test:scoring
npm run test:awards
```

The scripts load `DATABASE_URL` from the local environment file. Independently
verify the target database first: setting the hostname flag does not certify
that a database is non-production. Export baselines only after reviewing the
expected behaviour; do not regenerate them simply to silence a failing test.
The local snapshot directory is ignored and must never be committed or shared.

### Preview integration tests

Use an explicitly approved Preview database with the reviewed baseline through
`0037` and this branch's payment prerequisites above already applied.
Point the local `.env.local` at **Preview, never
production**, and ensure Preview has no registered push devices. The following
PowerShell opt-ins must identify that same approved host:

```powershell
$env:ALLOW_PREVIEW_DB_TESTS = "1"
$env:PREVIEW_DATABASE_HOST = "your-approved-preview-host.neon.tech"
node --use-system-ca --conditions=react-server --import tsx tests\preview-phases.test.mts
```

The suite creates uniquely named fixture players and an archived test season, checks
billing concurrency, credit release, checklist changes, reserve-list joins, auto-IN,
score revisions and sanitized error logging, and removes only its fixtures in `finally`.
It is deliberately excluded from the build/unit gate.

## Deployment Safety

The application targets Vercel. Use separate database, storage, and push
configuration for development, preview, and production environments.

The reminder schedule is configured in [vercel.json](vercel.json). Scheduled
requests require `CRON_SECRET`. Check the effective environment configuration
before running database-backed tests, builds, or a local production-mode server.

### Weekly season match automation

Migration [0037](./drizzle/0037_match_automation.sql) must be reviewed and applied
to an explicitly approved database **before deploying this code**. It was applied
to Preview and production on 2026-11-05 (automation disabled for every season). It migrates only match waitlists from
CSV settings to relational rows; season reserve lists remain separate.
Freeze attendance writes during the migration/deployment handoff so the old
version cannot update legacy queues after their snapshot has been migrated.
The migration contains PostgreSQL functions and statement breakpoints compatible
with `scripts/apply-migration.mjs`; do not split function bodies on semicolons.

Admins configure `/season?tab=automation` using the existing season, members,
rates and release checklist. Existing seasons default to automation disabled.
Complete the existing checklist before enabling; do not automatically certify
an environment's readiness confirmations.
Enabling creates the first future match (or requires explicit linking of a
conflicting draft match). Closing its matchday creates the next future occurrence;
closing submissions does not. Generation failures are durable and recoverable
through Retry and the authenticated daily reminders cron.
Calendar dates are retained for historical and already-created bookings when
the template weekday changes. Disabling generation does not waive those contract
costs or revert the invoicing calendar. Rescheduling is limited to draft bookings
before their original 24-hour lock; existing invoices still need explicit review.
Late-created matches inside the lock are flagged for admin attendance review.

The winter defaults are Sunday 21:00 Warsaw, 18 total places, existing 14 core
subscribers auto-IN, and public signup/waitlist opening Friday 15:00. Core players
can go OUT earlier; seat swaps are turned off, and non-core players who fill freed
places are paired with the absent core players at the lock. All player changes close
24 elapsed hours before kickoff. Admin attendance overrides remain possible;
automated bookings still enforce capacity.

Reuse the saved 500 PLN/90-minute base booking, payable even without attendance,
and optional 100 PLN/30-minute extension. Only an admin confirms the extension,
with 18 confirmed participants by default; it continues to debit the existing
fund rather than monthly base invoices. Cancelling a booking requires a
keep-cost/waive-cost choice; issued invoices and confirmed extensions require
explicit billing review. Paid invoices cannot be recalculated.

Signup opens from server timestamps, independently of cron. Opening pushes and
recovery still use the daily job and may arrive late; no exact-time notification
delivery is promised. Notification errors appear per occurrence and are retried
after a five-minute lease expires, on the next maintenance/manual run.
Do not increase Vercel cron frequency without checking plan limits.
See [the implementation plan](./docs/MATCH_AUTOMATION_PLAN.md).

- Verify Vercel's daily reminders cron and separate Preview push configuration.
  Lock notifications are daily, not exact-time, and are **off by default** (enable the
  "Availability locked" type in Notifications settings to turn them on).
- Configure and verify Neon recovery/pre-season snapshots separately. The Diagnostics
  CSV exports are not a full database backup.
- Payment QR uses the Polish ZBP field layout (26-digit NRB, zero-padded grosz amount,
  UTF-8 recipient/reference) documented by
  [pl-qr-payment](https://github.com/IonBazan/pl-qr-payment).
  The encoder runs locally and never truncates payment details; manual transfer remains
  available when the fields do not fit.

## License

Copyright 2026 Marwan Salah. Licensed under the [Apache License 2.0](LICENSE).

Bundled audio recordings are CC0; sources and checksums are listed in
[audio licenses](public/audio/LICENSES.txt). Third-party dependencies retain their
respective licenses.
