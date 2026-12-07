# Sideline — Software Requirements Specification

| | |
|---|---|
| Product | Sideline — weekly football group manager (PWA) |
| Version of this document | Baseline `main` @ `a4342eb`; updated with local Phase 3–5 requirements (Preview verified, not production-deployed) |
| Audience | Group organisers (admins), developers, future contributors |
| Related | [ARCHITECTURE.md](./ARCHITECTURE.md) · [IMPROVEMENTS.md](./IMPROVEMENTS.md) · [scoring-guide.html](./scoring-guide.html) |

---

## 1. Purpose and problem statement

A group of ~20–30 friends plays football every week. Turnout varies (12–18 people, i.e. 2–3
teams of 5–6). The original pain was **unbalanced teams**: a few strong players, many medium
ones and some weaker ones, with no objective way to split them fairly.

Sideline turns each week into a data loop:

```
Availability → Draft balanced teams → Play (live scoring) → Rate peers + submit stats
      ↑                                                                   │
      └───────────── performance-based scores feed the next draft ────────┘
```

Around that core it grew group-logistics features: payments, a paid winter-season
subscription, notifications, weather/location, awards and social features.

## 2. Stakeholders and roles

| Role | Who | Can do |
|---|---|---|
| **Player** | Any registered group member | Set own availability, rate teammates, submit own stats, see ranks/profiles, kudos, MOTM vote, pay/declare payments, join season subscription |
| **Guest** | Non-member brought by a player | Exists only as a named entry on a match; needs admin approval; no login |
| **Admin** | Organisers (assigned per-player) | Everything a player can, plus create/edit matches, manage availability on behalf of others, draft teams, run matchday, approve stats/votes, payments, notifications |
| **Super-admin** | Owner of the group | Admin control: grant/revoke admin, seasons, billing rates, season visibility, fund adjustments, diagnostics |
| **Scorekeeper** | Player delegated by admin for one match | Record goals/assists during that match's matchday console |
| **System (cron)** | Vercel Cron, daily | Availability reminders, lock notifications |

An admin can switch to **"view as player"** to see the app as a player would.

## 3. Scope

**In scope:** a single private group, mobile-first web app installable as PWA, Polish
context (PLN, Europe/Warsaw, MultiSport card).
**Out of scope (today):** multiple clubs/tenants, online card payments, native apps,
public sign-up without admin awareness.

---

## 4. Functional requirements

Priority: **M** = must (core loop), **S** = should, **C** = could/nice. Existing **Done** items
reflect the deployed baseline. **Local / Preview verified** items still need release.

### 4.1 Accounts and access

| ID | Requirement | Pri | Status |
|---|---|---|---|
| FR-AUTH-1 | Players register with name + password; log in with identifier + password. | M | Done |
| FR-AUTH-2 | Admin may issue a magic link / access token for a player who has no password. | S | Done |
| FR-AUTH-3 | Password reset via request → admin-approved token flow. | S | Done |
| FR-AUTH-4 | All pages except `/login`, `/register`, `/reset`, `/magic`, `/share` require a session; logged-out visitors are redirected with a `callbackUrl` back to the page they wanted. | M | Done |
| FR-AUTH-5 | Login attempts are rate limited across serverless instances (DB-backed, not in-memory). | M | Done |
| FR-AUTH-6 | Super-admin can grant/revoke admin rights per player from Admin control. | M | Done |
| FR-AUTH-7 | Admins can toggle "view as player"; navigation, avatar ring and mode pill reflect the active mode. | S | Done |
| FR-AUTH-8 | Players can be soft-deleted (`deleted_at`) without losing historic matches/scores. | M | Done |

### 4.2 Matches

| ID | Requirement | Pri | Status |
|---|---|---|---|
| FR-MAT-1 | Admin creates a match with date, kickoff time, number of teams (2–5), team names, venue (indoor/outdoor), location. | M | Done |
| FR-MAT-2 | At creation the admin explicitly chooses **Season match** or **Normal match**. Season rules apply only to season matches (`matches.season_id`). | M | Done |
| FR-MAT-3 | Kickoff is stored as an absolute instant (`kickoff_at`, timestamptz) computed in Europe/Warsaw; all deadlines derive from it. | M | Done |
| FR-MAT-4 | If `kickoff_at` is missing, the system derives it from `played_on` + `match_time` rather than disabling time rules. | M | Done |
| FR-MAT-5 | Location search (OpenStreetMap Nominatim) with a Google Maps deep link. | S | Done |
| FR-MAT-6 | Weather forecast for outdoor matches (Open-Meteo). | C | Done |
| FR-MAT-7 | Matches are labelled by date (not "Match N"). | S | Done |
| FR-MAT-8 | Add-to-calendar (.ics) per match; share page `/share/match/[id]` viewable without login. | C | Done |
| FR-MAT-9 | Admins configure recurring season matches using existing season/core/rates. Enable creates or explicitly links the first future occurrence; closing matchday creates one next future occurrence, with durable retries and no backfill beyond season end. | M | Done; automation disabled until enabled |

### 4.3 Availability, waitlist, guests and the 24-hour lock

| ID | Requirement | Pri | Status |
|---|---|---|---|
| FR-AV-1 | Each player marks **In / Out** per match. | M | Done |
| FR-AV-2 | When the match cap is reached, further "In" goes to a **waitlist**; a freed seat auto-promotes the next waitlisted player. | M | Done |
| FR-AV-3 | Players can add guests; guests are pending until an admin approves. | S | Done |
| FR-AV-4 | **24h lock:** within 24 h of kickoff a player can no longer change their own availability (in either direction). Admins can still edit on anyone's behalf. | M | Done (fixed for NULL kickoff) |
| FR-AV-5 | The lock is enforced server-side in the action, not only by hiding UI. | M | Done |
| FR-AV-6 | A countdown to the lock is shown on the match and dashboard; a warning appears when the lock is near. | S | Done |
| FR-AV-7 | Global availability defaults (cap, lock hours) are separate from per-match overrides. | S | Done |
| FR-AV-8 | On season matches, active season subscribers are **automatically IN**. | M | Done |
| FR-AV-9 | Automated bookings gate public signup, guest requests and waitlists until the configured opening (default Friday 15:00 Warsaw); core subscribers can mark OUT earlier. Server timestamps, not cron, enforce opening. | M | Done; automation disabled until enabled |
| FR-AV-10 | Automated capacity and queue edits are serialized in PostgreSQL, include approved guests, and preserve explicit OUT during subscriber synchronization. Seat swaps now also close 24 elapsed hours before kickoff; no automatic promotion after lock. | M | Done; automation disabled until enabled |

### 4.4 Team draft

| ID | Requirement | Pri | Status |
|---|---|---|---|
| FR-DR-1 | Admin drafts 2–5 teams on a pitch board via drag & drop from the available pool. | M | Done |
| FR-DR-2 | Each player shows their current rating and preferred position (GK/DEF/MID/FWD; not fixed). | M | Done |
| FR-DR-3 | Team strength totals/averages are visible while drafting to judge balance. | M | Done |
| FR-DR-4 | Concurrent admin edits are prevented with an admin tab lock. | S | Done |
| FR-DR-5 | **Auto-balance**: snake draft ranked by final score, with "re-roll" (small deterministic jitter so near-equal players swap sides). | S | Done (position-blind — see IMPROVEMENTS F-1) |

### 4.5 Matchday console

| ID | Requirement | Pri | Status |
|---|---|---|---|
| FR-MD-1 | Admin runs the match as **rounds** (team A vs team B) with a timer. | M | Done |
| FR-MD-2 | Goals and assists are recorded per round; admin can delegate scorekeepers. | M | Done |
| FR-MD-3 | Substitutions / player loans between teams are supported. | S | Done |
| FR-MD-4 | Win/Draw/Loss results are derived from rounds and round goals (single source of truth, `results.ts`). Players without results show "No results yet", never 0 %. | M | Done |
| FR-MD-5 | Closing matchday invalidates cached scores. | M | Done |

### 4.6 Peer voting and outlier detection

| ID | Requirement | Pri | Status |
|---|---|---|---|
| FR-VO-1 | After a match, each participant rates the other players 0–10. | M | Done |
| FR-VO-2 | A player can skip rating someone they did not observe. | S | Done |
| FR-VO-3 | **Abnormal votes are invalid:** a vote far from the peer consensus for that player is auto-flagged and excluded. | M | Done |
| FR-VO-4 | Admin "Votes review" can manually exclude/restore votes; auto-flag vs manual decisions are distinguishable (`vote_audit`). | M | Done |
| FR-VO-5 | Man-of-the-match vote per match. | C | Done |

### 4.7 Stats, scoring, ranks and awards

| ID | Requirement | Pri | Status |
|---|---|---|---|
| FR-ST-1 | Players submit their own goals/assists; defensive contribution for DEF/GK (e.g. clean sheets, saves) is captured. | M | Done |
| FR-ST-2 | Submissions go to the admin **Scoring queue** for approval. | M | Done |
| FR-SC-1 | Final score = weighted blend of peer score and stat score; weights, minimum matches for "ranked" and fairness defaults are configurable. | M | Done |
| FR-SC-2 | The scoring engine is regression-tested with golden tests against live data. | M | Done |
| FR-SC-3 | "How scoring works" explainer and per-player score breakdown. | S | Done |
| FR-RK-1 | Ranks (leaderboard) filterable by position, minimum matches and **season** (season view uses round-based stats). | M | Done |
| FR-AW-1 | Awards and badges/achievements computed from history; admin may override. | C | Done |
| FR-SO-1 | Public player profiles with trends, chemistry (best teammates), results, kudos. | C | Done |
| FR-SO-2 | Match reactions and digest. | C | Done |

### 4.8 Normal-match payments

| ID | Requirement | Pri | Status |
|---|---|---|---|
| FR-PAY-1 | Admin tracks per-match payments per player (paid / unpaid). The pot applies to normal matches only: on season matches (`matches.season_id` linked to a subscription season) it is hidden for admins and players, cannot be opened or edited, and is excluded from reminders and the all-matches change total. **Finalize cost** snapshots the per-head share so later roster changes no longer change it (saving a new total or Unlock lets it follow the roster again); players' "I've paid" stays trusted. | S | Done |
| FR-PAY-3 | Admin picks the currency per match (new matches inherit the last one, and the recipient, account, method, note and pay link from the latest match that has them). Players see one amount, Copy buttons for recipient, account, amount and reference, and a pay button that turns into a disabled "✓ Paid" once settled. | S | Local / Preview verified |
| FR-PAY-2 | Guest/session charges per match. The payer sees their own charges (and their guests') on Match ▸ Payments with payee and paid status, and unpaid charges appear as a Home to-do. | S | Done |
| FR-PAY-4 | **One Payments page for players** (`/payments`, Payments tab in the main navigation and a single Home to-do): everything the player owes or paid — season bills, match pot shares, session and replacement charges, their own and their guests' — from the dues ledger, grouped by payee (the season's group account, a match pot, or a subscriber paid directly) with recipient, account, reference, QR, pay link and one "I've paid" per payee (match shares trusted; season bills and session charges confirmed by an admin, with Undo while waiting), then Waiting for confirmation and History. Season ▸ Payments opens this page; matches have no Payments tab of their own (old match payment links redirect here, filtered to that match). | S | Done |

### 4.9 Winter season subscription (draft feature, hidden from players by default)

Based on the group's written rules (season 08/11/2026 – 30/03/2027).

| ID | Requirement | Pri | Status |
|---|---|---|---|
| FR-SE-1 | Super-admin creates seasons (name, start, end). | M | Done |
| FR-SE-2 | Season visibility toggle `visible_to_players` (default **off**); when off, players see no Season menu, dashboard card or `/season` page; admins see a "draft" banner. | M | Done |
| FR-SE-3 | Players vote on the season terms and join a subscription; **14 core seats**, numbered, capped atomically (no overbooking under concurrency). | M | Done |
| FR-SE-4 | Monthly invoices per subscriber: pitch cost (default 500 PLN / Sunday) split across core seats, minus approved MultiSport credits. When fewer subscribers than seats are active, Admin ▸ Billing warns how much of the month's pitch cost is uncovered and whether the group fund covers it. Per season the admin can instead split by active subscribers (default: by seat cap); invoices already raised keep their split. | M | Done |
| FR-SE-5 | Money is computed in integer grosz; charged amount is rounded **up** to whole PLN; the rounding surplus goes to the group fund. Invoice inputs are snapshotted. | M | Done |
| FR-SE-6 | Payment due on the **3rd** of the month (configurable); countdown, transfer details and a copyable reference `Sideline YYYY-MM Name`. | M | Done |
| FR-SE-7 | Player can declare "I've sent it"; only an admin confirms payment. | M | Done |
| FR-SE-8 | MultiSport: player reports a scan → admin approves → credit (default 15 PLN) applied on the next invoice, only as much as the bill charges; the rest carries to later bills. Recalculating, hiding or showing an unpaid bill re-fits its credit (paid bills are never changed). Credit with no bill left (withdrawn, or the season's last month billed) is settled by an admin as refunded or moved to the group fund. **From the season's new-rules date**, an approved scan by a non-core player comes off that session's fee instead (36 → 21); if they had already paid in full, the admin is shown the refund to hand back and marks it refunded. Scans by guests without an account are not covered yet. | S | Done |
| FR-SE-9 | Non-core (extra) players on a season match pay a flat fee (default 36 PLN) into the group fund. A replacement for an absent subscriber pays that subscriber instead. Charges are kept in line with who played (missing ones raised; unpaid ones removed for players OUT, now core, or guests no longer approved; paid charges never removed). **From the season's new-rules date** (Admin ▸ Billing, empty by default) a replacement pays the **group**, and once paid the subscriber whose seat was taken gets the fee off their next invoice (after MultiSport credit, same leftover settlement). Under the new rules replacements are paired automatically at the 24-hour lock: places beyond the standard extras (capacity minus core seats) go to core players who marked OUT, the first to mark OUT paired with the first non-core player to join. Admins can change the pairing per player in Payments ▸ Matches until that fee is paid or sent. A replacement who scanned pays 21 PLN; the core player still gets 36 credit (the venue's 15 PLN scan discount covers the difference). Guests are extras. Matches before that date keep the old rule. This happens automatically when the matchday is closed (there is no manual button); closing keeps guests who have a charge or are on an open pot. | M | Done |
| FR-SE-10 | Extending a session by 0.5 h costs a configurable amount (default 100 PLN) paid from the fund; the app warns when fewer than the minimum extras (default 4) are present. | S | Done |
| FR-SE-11 | Group fund balance is the **sum of the fund ledger** (`fund_entries`: one entry per paid session fee, rounding on a paid bill, extension, facility-payment difference and adjustment, kept by database triggers); the old derived formula is shown next to it only when the two disagree. Admins see the fund history. Visible to players. Each extension counts at the cost recorded when it was confirmed, so changing the rate never rewrites fund history. Facility payments recorded per matchday add the difference between the expected and the actual bill. | M | Done |
| FR-SE-13 | **Matchday settlement**: on a season match, the admin sees the expected facility bill (day rate + confirmed extension − approved MultiSport scans) and records what was actually paid, optionally with the facility's scan count; a scan-count mismatch is flagged, and a recording made before scans or the extension changed is marked out of date. | S | Done |
| FR-SE-14 | **Monthly draft invoices**: from the 25th (club time) the daily cron drafts next month's invoices for every active subscription season, if the month overlaps the contract. Drafts are hidden from players and carry no credit; Admin ▸ Payments ▸ Season billing shows them with **Publish**, which applies MultiSport and replacement credit and makes them visible. Re-runs skip existing invoices. | S | Done |
| FR-SE-12 | All rates (pitch, extra fee, extension, MultiSport credit, due day, min extras) are configurable by admin. | M | Done |
| FR-SE-13 | Withdrawal of a subscriber does not auto-void invoices (admin judgement, rules §7). | S | Done (manual) |
| FR-SE-14 | Keep the existing 500 PLN guaranteed 90-minute base and optional 100 PLN extension/fund model. For automated winter bookings, extension requires admin confirmation with 18 participants by default; calendar duration reflects confirmation. | M | Done; automation disabled until enabled |
| FR-SE-15 | Explicit skip/cancel records retain or waive base cost. Invoice generation uses recurrence/waivers without rewriting issued invoices; paid billed-day corrections are rejected. Season reserve lists remain independent of match waitlists. | M | Done; automation disabled until enabled |

### 4.10 Notifications

| ID | Requirement | Pri | Status |
|---|---|---|---|
| FR-NO-1 | Web Push notifications with per-type preferences per player. | S | Done |
| FR-NO-2 | Admin can broadcast to selected users and see who is subscribed. | S | Done |
| FR-NO-3 | Daily cron (17:00 UTC) nudges players who have not answered availability for matches within the next 36 h. Endpoint authenticated with `CRON_SECRET`. | S | Done |

### 4.11 Admin control

| ID | Requirement | Pri | Status |
|---|---|---|---|
| FR-AD-1 | Tabbed Admin control: **Admins · Seasons · Messages · Other**, plus a link to Payments (mobile bottom bar + Home). | M | Done |
| FR-AD-2 | Diagnostics page for data-integrity checks. | S | Done |
| FR-AD-3 | Feature settings stored in `app_settings`. | M | Done |
| FR-AD-4 | Admin Home lists what needs attention: guest requests, no reply yet, stats to review, season payments to confirm, **unpaid session charges**; both payment counters open the Payments inbox, MultiSport scans and password resets. | S | Done |
| FR-AD-5 | **One Payments page for admins** (`/admin/payments`, Payments tab in admin view, Home counters): **Inbox** — every unconfirmed due from the ledger, To confirm / Overdue / Open, filter by source, Confirm / Mark paid per row, Confirm all, Reject a declared bill or charge, Remind an overdue bill; **Matches** — pick a recent match to see its dues, session charges, extension, facility payment and pot setup; **Season billing & fund** (super admins, as before) — rates, transfer details, invoices, MultiSport review, leftover credit and the fund with its history. Admin ▸ Billing opens this page, and old match payment links redirect to its Matches tab. Admins may book a match's optional extension below the player threshold (logged as an override). | S | Done |

### 4.12 Navigation

| ID | Requirement | Pri | Status |
|---|---|---|---|
| FR-NAV-1 | Global bottom bar on mobile and the desktop header nav: Home · Matches · Ranks · **Payments** (+ Season when visible). Payments opens My payments for players and the Payments inbox in admin view. | M | Done |
| FR-NAV-2 | Section-level bottom bars (match, season, admin) with a Home item; only the active item is green, Home/Back are grey. | S | Done |
| FR-NAV-3 | Avatar account menu: view-as toggle, admin links, profile, sign out. | M | Done |

### 4.13 Personal moments and sound

| ID | Requirement | Pri | Status |
|---|---|---|---|
| FR-MOM-1 | Show private, once-only achievement and matchday moments, with editable admin copy and an end-to-end Play preview. | S | Done |
| FR-MOM-2 | Celebrations and bummers play the super-admin's uploaded sounds (up to 3 per group, picked at random), falling back to locally bundled CC0 recordings when none are uploaded; never synthesized crowd voices or TV clips. Preserve device mute, stop playback on dismissal/change, and offer tap-to-play when autoplay is blocked. | S | Local / Preview verified |
| FR-MOM-3 | Offer at most one bummer per player per 14 days, only when opted in and no celebration was generated for that matchday. Never display it on public rankings. | S | Done |
| FR-MOM-4 | A team losing more completed mini-matches than it won may trigger a losing-record bummer, with at least two rounds recorded. | C | Local / Preview verified |
| FR-MOM-5 | Zero goals and zero assists may trigger a bummer for a player assigned MID/FWD on that matchday. Require recorded stats and a played round; do not infer the role from their preferred position or treat missing stats as zero contribution. | C | Local / Preview verified |

### 4.14 Season release, polish and maintainability

| ID | Requirement | Pri | Status |
| --- | --- | --- | --- |
| FR-REL-1 | Require transfer details, confirmed rates, final terms, test-invoice confirmation and reviewed reminder copy before first season release. Changing hidden-season rates/terms invalidates the relevant confirmation. | M | Local / Preview verified |
| FR-REL-2 | Create match + subscriber auto-IN atomically. Create invoices + allocate approved MultiSport credits atomically; concurrent months must not spend one credit twice. Deleting an invoice releases its credits. | M | Local / Preview verified |
| FR-REL-3 | Show withdrawn subscribers with outstanding invoices, rate-change dates, bulk confirmation of declared payments, and an actionable who-owes list. | S | Local / Preview verified |
| FR-REL-4 | Generate a local Polish transfer QR on an unpaid positive invoice. Validate the account checksum, exact amount, recipient and full reference; explain manual fallback when unsupported. | S | Local / Preview verified |
| FR-REL-5 | Send targeted payment reminders three days before and on the due date, excluding declared, paid and zero-balance invoices. Atomically claim each scheduled reminder to avoid duplicate sends. | S | Local / Preview verified |
| FR-REL-6 | Notify confirmed and waitlisted players on the first daily cron after availability locks and before kickoff. Exact-time lock notifications are not guaranteed on Hobby. | S | Built; **off by default** (admin can enable the "Availability locked" notification type) |
| FR-REL-7 | On matchday/voting close, send a digest with available MOTM, scorer and rating highlights plus a recap link. Do not equate aggregate goal totals with mini-match wins. | S | Local / Preview verified |
| FR-REL-8 | Offer consistent match headers, actionable blocked/empty states, first-run guidance, labelled keyboard-accessible rating controls, reduced-motion support and larger touch targets. Messages remains a super-admin tab in Admin control. | S | Local / Preview verified |
| FR-REL-9 | Reuse persisted score payloads only when complete and at the exact scoring-input revision/model. Mutations invalidate authoritatively; time-dependent scores recompute. No score-capture writes during GETs. | M | Local / Preview verified |
| FR-REL-10 | Provide sanitized persisted server errors and permission-gated, formula-safe CSV exports for matches, scores, invoices and fund ledger. Never export authentication/push credentials. | S | Local / Preview verified |
| FR-REL-11 | Configure and verify Neon recovery/pre-season snapshots independently of CSV exports. | S | Dropped by owner decision (CSV exports + Neon point-in-time restore only) |
| FR-SOC-1 | Before kickoff (and once teams are published) players predict the matchday winner; points 3/1/0 over completed mini-matches, tied leaders all count; one pundit point per correct pick, scored after close. Others' picks hidden until kickoff. Season and all-time Pundit boards with "Pundit of the Season". | C | Preview verified |
| FR-SOC-2 | ~~Seat swap~~ — **turned off.** Core players mark themselves OUT instead; the freed places open to non-core players, who are paired as replacements automatically at the lock (see FR-SE-9). Old offers can still be withdrawn. | S | Disabled |
| FR-SOC-3 | Another player's profile shows the viewer's head-to-head (mini-match W/D/L against each other, matchdays and win rate together) and that player's best/worst teammate. | C | Preview verified |
| FR-UX-1 | On wide screens section navigation is a left rail and the lineup builder and admin billing use two columns; phones are unchanged. | C | Preview verified |

---

## 5. Non-functional requirements

| ID | Category | Requirement |
|---|---|---|
| NFR-1 | Usability | Mobile-first; every core action (mark In, rate, submit stats) reachable in ≤ 3 taps from Home. Installable PWA. |
| NFR-2 | Performance | Tab switches render a skeleton immediately (`loading.tsx`); server pages parallelise independent queries (Neon HTTP = one round trip per query). Target: p75 server render < 800 ms. |
| NFR-3 | Correctness — time | All time rules evaluated in Europe/Warsaw against an absolute instant; never server-local time (Vercel runs UTC). Missing data must not silently disable a rule (**fail closed**). |
| NFR-4 | Correctness — money | Integer minor units only; deterministic rounding (CEIL) identical in SQL and JS; snapshotted invoice inputs; derived balances. |
| NFR-5 | Concurrency | No interactive transactions on the Neon HTTP driver → invariants are protected by unique/partial indexes + retry (e.g. seat numbering). |
| NFR-6 | Security | Server actions re-check role on every call; middleware is only a convenience gate. Secrets live in Vercel env vars only. Cron endpoint requires a bearer secret. |
| NFR-7 | Data integrity | Production DB holds real history: migrations are additive/backfilling; no destructive changes without explicit approval. Soft-delete players. |
| NFR-8 | Availability | Serverless (Vercel) + managed Postgres (Neon); no self-hosted infrastructure. Must fit Vercel Hobby limits (1 cron/day). |
| NFR-9 | Maintainability | TypeScript strict; domain logic in `src/lib/*` (server-only), UI in `src/app/*`; golden tests guard scoring/awards. |
| NFR-10 | Privacy | Group-private by default; only `/share/match/[id]` is public. Season feature hidden until released. |
| NFR-11 | Localisation | UI English; season billing in PLN; match payments in an admin-chosen currency; dates/time Europe/Warsaw. |

## 6. Key business rules (quick reference)

| Rule | Value (default) | Configurable |
|---|---|---|
| Availability lock | 24 h before kickoff | Yes (global + per match) |
| Reminder window | matches starting within 36 h | Code |
| Teams per match | 2–5 | Per match |
| Vote range | 0–10, outliers auto-excluded | Thresholds in code |
| Season core seats | 14 | Yes |
| Pitch cost | 500 PLN per Sunday | Yes |
| Extra player fee | 36 PLN flat | Yes |
| 0.5 h extension | 100 PLN | Yes |
| Min extras before extension | 4 | Yes |
| MultiSport credit | 15 PLN per approved scan | Yes |
| Payment due day | 3rd of month (end of day, Warsaw) | Yes |
| Invoice rounding | Up to whole PLN, surplus → fund | No |

## 7. User workflows (wireframe-level)

### 7.1 Player — weekly loop

```mermaid
flowchart LR
  A[Push / WhatsApp link] --> B[Home: next match card + lock countdown]
  B --> C{Mark In / Out}
  C -->|cap reached| W[Waitlist]
  C --> D[Match page: teams published]
  D --> E[Match played]
  E --> F[Rate teammates 0–10]
  E --> G[Submit goals / assists / defensive stats]
  F --> H[Ranks & profile update]
  G -->|admin approves| H
```

### 7.2 Admin — weekly loop

```mermaid
flowchart LR
  A[Create match<br/>Season or Normal] --> B[Monitor availability<br/>approve guests]
  B --> C[24h lock]
  C --> D[Draft teams on pitch board]
  D --> E[Matchday console<br/>rounds · timer · goals]
  E --> F[Close matchday]
  F --> G[Scoring queue: approve stats]
  F --> H[Votes review: outliers]
  F --> I[Payments / guest charges]
```

### 7.3 Season payments (player)

```mermaid
flowchart LR
  A[Season ▸ Payments] --> B[See invoice + countdown to due day]
  B --> C[Copy IBAN + reference]
  C --> D[Bank transfer]
  D --> E["Tap 'I've sent it'"]
  E --> F[Admin confirms ▸ Paid]
```

### 7.4 Screen map

```mermaid
flowchart TB
  Home["/ (Home)"] --> Matches["/matches"]
  Home --> Ranks["/leaderboard (Ranks + Awards)"]
  Home --> Season["/season (if visible)"]
  Home --> Profile["/profile"]
  Matches --> M["/matches/[id]"]
  M --> Av[availability] & Dr[draft] & Md[matchday] & Vo[vote] & St[stats] & Pa[payments]
  Ranks --> P["/players/[id]"]
  Season --> SO[Overview] & SP[Payments] & SM[MultiSport] & SF[Fund]
  Admin["/admin/accounts"] --> AA[Admins] & AS[Seasons] & AB[Billing] & AO[Other]
  AdminQ["/votes · /scoring · /stats · /notifications · /diagnostics"]
```

## 8. Acceptance criteria for the critical rules

- **24h lock:** given a match with kickoff Sunday 10:00 Warsaw, a player changing their own
  status at Saturday 10:01 Warsaw is rejected by the server action even if the request is sent
  directly; an admin editing the same row succeeds. Holds when `kickoff_at` is NULL.
- **Seat cap:** 20 simultaneous joins on a 14-seat season produce exactly 14 seats numbered
  1–14 with no duplicates.
- **Invoice rounding:** 500 PLN × 4 Sundays / 14 seats = 142.857… PLN → charged 143 PLN;
  surplus 0.142… PLN × 14 is credited to the fund.
- **Outlier votes:** a 1/10 given to a player whose other votes cluster around 7 is
  auto-flagged and excluded from that player's peer score.
- **Season visibility off:** a non-admin requesting `/season` gets no season data.
