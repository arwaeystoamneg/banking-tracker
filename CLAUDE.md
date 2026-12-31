# CLAUDE.md — Cardroom Banking Tool

## What this is

A multi-person working tool for California cardroom **player-banked** game banking. Two jobs:

1. **Reference.** Look up a game's rules, banker edge, exposure multiple, collection schedule, and side-bet
   paytables — fast, on a phone, at a table, in bad light.
2. **Log.** Record session and per-round results so realized edge can be separated from fee drag afterward.

The single source of truth is an existing Google Sheet. The app is a nicer read/write layer over it, not a
replacement — users must be able to keep editing the sheet directly on mobile when the app is inconvenient.

**This is a personal analysis tool, not a product.** No signups, billing, or multi-tenancy. A small,
environment-configured group shares one live dataset; a separate read-only demo dataset contains only public
or synthetic data.

---

## Domain primer (read this before touching the math)

California Penal Code §330 bans house-banked games. Cardrooms therefore run "California games" where the
**player-dealer** (a rotating player, or a licensed third-party proposition player service) banks all wagers.
The cardroom makes money on a **collection** — a per-hand fee — not on game outcomes.

Terms used throughout the codebase:

| Term | Meaning |
|---|---|
| **PD** | Player-dealer — the person banking the table. That's the user. |
| **TTA** | Total table action — sum of players' base wagers against the PD |
| **Collection** | Per-round fee paid to the room. May not legally be a % of wagers, so it arrives as a **step function** over TTA tiers |
| **Exposure multiple (m)** | Max payout that must be funded per $1 of base wager. Baccarat ≈ 1.0, blackjack ≈ 2.5–3.0, UTH ≈ 4.5 |
| **Underbanking** | Bank too small to cover all offered action |
| **Settlement order** | The order wagers are paid when the bank runs short. **Base wagers settle first, side bets last.** |
| **Rotation** | The PD button passes after ~2 hands, capping your share of rounds at roughly 1/seats |

**Two facts drive most of the product decisions:**

- The PD pays the **full collection even when underbanked**. Coverage does not reduce the fee.
- Because side bets settle last and carry far more edge than base wagers, an underbanked PD is forced onto
  the *lowest-edge* action on the table. Underbanking is doubly adverse: worst action, full fee.

Working bank is **$8,000**.

---

## Math — use these exactly, do not re-derive

**Analyzing session results (win rate, SD, CIs, percentiles, bankroll)? Read `docs/STATS-METHODS.md` first
and use `scripts/stats_helpers.py`.** Student t with df = sessions − 1 whenever σ is estimated from the data.

```
action_booked   A  = min(TTA_offered, B / m)
EV per round       = e·A − C                    // C does not scale with coverage
breakeven action A* = C / e
SD, n equal spots  = σ·w·√( n·[1 + ρ(n−1)] )    // ρ = cross-seat correlation
N0                 = (SD / EV)²                 // rounds to one SD of expected win
full-Kelly bank B* = σ² / EV
risk of ruin       ≈ exp( −2·EV·B / σ² )
```

**Baccarat has an exact closed form. Use it rather than simulating.**
Let `p` = Player-line action, `b` = Banker-line action, `d = p − b`:

```
E[X]   = 0.02246·p − 0.01011·d
Var[X] = 0.882384·d² + 0.02246·p² − E[X]²
```

Constants (8-deck): `P(banker win)=0.458597`, `P(player win)=0.446247`, `P(tie)=0.095156`,
`P(banker 3-card 7)=0.02246`.

Consequences worth encoding in the UI: banker edge is **+1.235%** against Player-line action, **+1.011%**
against Banker-line action, **+1.123% of TTA** when balanced. Variance is driven by the **imbalance** `d`,
while the fee is driven by the **total** — a balanced table cuts SD ~12.8× at identical action.

Correlation assumptions currently in use: `ρ ≈ 0.5` for blackjack and UTH (common dealer hand / common
board). These are estimates, not solved values — label them as such anywhere they surface.

---

## Architecture

**Next.js (App Router) on Vercel. Google Sheets as the database. Installable as a PWA.**

Decisions already made — do not relitigate without asking:

- **Service account auth, not user OAuth.** Create a GCP project, enable the Sheets API, create a service
  account, download the JSON key, then share the spreadsheet with the service account's email exactly as you
  would share it with a person. No consent screen, no OAuth verification, no token refresh, no per-user login.
  For three users this removes most of the work.
- **All Sheets calls happen server-side** (route handlers / server actions). The service account private key
  grants full access to anything the account can see. It must never reach the client — no `NEXT_PUBLIC_`
  prefix, no bundling, ever.
- **Sheets, not Postgres.** The session data already lives in a spreadsheet the users like editing, and Ray's
  Python simulators read the same sheet through the same API. A separate DB would orphan it. Revisit only if
  this outgrows three people.
- **PWA, not native.** Web manifest + service worker, installed via Add to Home Screen. Avoids App Store
  review entirely, which matters because gambling-adjacent apps draw scrutiny even when they handle no money.
- **Access control uses roles.** (2026-12-07: the shared `APP_PASSPHRASE` "admin" login was removed at Ray's
  request; Ray's own account is the admin, and old shared-admin cookies are signed out. `APP_PASSPHRASE` may still
  be set for the import scripts' cookie minting, which therefore no longer authenticate.) Formerly: admin retained the shared `APP_PASSPHRASE` and could change all data.
  Environment-configured individual accounts can read all live data but mutate only their own games,
  sessions, and child rows. Demo is read-only and uses `DEMO_SHEET_ID`, never the live sheet.
- **Sign-ups (added 2026-11 at Ray's request).** "Create an account" on /login (`/api/register`) adds a row
  to the `Accounts` tab (`account_id · name · password_hash (scrypt) · status pending|approved|declined ·
  role individual|employee · requested_at · decided_by · decided_at`). Pending accounts sign in but get the
  demo role (read-only demo data, offline DB `pending_<id>`). Ray (the APP_USERS_JSON `ray`) or admin approves
  from the card at the top of the app (`/api/accounts`), as individual or employee; it takes effect on the next
  request without re-login (`currentRegisteredUser` re-reads the row via the shared 5s sheet read). Setting
  `status` to `declined` in the sheet signs someone out. Sign-ups can't take the id or name of an env account,
  admin, demo, or ray. Accounts is not one of the Repositories, so hashes are never listed or exported.
  APP_USERS_JSON accounts work exactly as before and take precedence.
  Login hardening (2026-11-19): scrypt N=2^17 (older hashes upgrade at the next sign-in, `needsRehash`); limits per
  address+username (8/15 min), per address across usernames (30/15 min) and sign-ups per address (3/15 min), all
  in-memory per instance; unknown usernames are checked against the shared cached read (no live Google read) and
  burn a dummy scrypt so timing doesn't reveal them; passwords over 256 chars are refused; at most 25 pending
  sign-ups; `next.config.ts` sends X-Frame-Options DENY / frame-ancestors 'none'.
- **Admin status (added 2026-11-18).** Besides the shared `APP_PASSPHRASE` login (role `admin`), a person can have
  admin status: `AuthUser.admin`, from the `Admins` tab (`admin_id · name · granted_by · granted_at`), looked up on
  every request in `withAdminStatus` (never stored in the cookie). Their role stays individual/employee so their
  sessions, ownership and payroll are unchanged. **Every admin permission check uses `isAdmin(user)`, never
  `role === "admin"`** (the remaining raw checks are cookie validation and legacy offline-queue migration, about the
  shared login only). Ray (`OWNER_ACCOUNT_ID`, the APP_USERS_JSON `ray`) is always admin and is the only one who can
  grant or remove it (`canManageAdmins`), from the Admins link in the top bar (`/admins`, `/api/admins`). If the
  Admins tab can't be read, nobody but Ray is admin for that request.
- **Ranks + frozen (added 2026-12-07).** All rank editing is Ray's, from the "Ranks ▾" dropdown in the top bar
  (same list at `/admins`; `/api/admins` GET/POST `{id, admin?, role?, frozen?}`, `canManageAdmins`). Role
  (individual = Partner / employee) is overridden by the `Ranks` tab (`account_id · name · role · frozen · updated_by
  · updated_at`, `src/lib/auth/ranks.ts`), applied every request in `getCurrentUser` (`withRank`, before admin status)
  and to the team list (`teamWithRanks`, so payroll follows it); this works for APP_USERS_JSON accounts too, with no
  Vercel edit. Frozen: the person can sign in but the `(app)` layout renders `FrozenScreen` only (which wipes the
  phone's cached data and saved pages, keeping the unsent write queue), and `requireCurrentUser` refuses every API
  call with 403. A frozen account is never admin. Their rows, pay, loans and team listing are untouched. Ray can't be
  re-ranked or frozen. If the Ranks tab can't be read, everyone keeps their own role and nobody is frozen.

- **Backers (added 2026-12-28).** A third account role, `backer` (Harry and Kevin): people who put money in but aren't on the
  team. Set in Ranks (Ray) or "Approve as backer" on a sign-up. `isConfiguredAccountRole` means *teammate* (individual/employee) and
  is false for backers, so every permission refuses them; `isAccountRole` is only for sign-in and rank checks. `requireCurrentUser()`
  gives backers 403 unless the route passes `allowBackers`: `/api/investments` (the person's own figures; admins may ask for anyone's) and, since
  2026-12-30, GET on the lists in `createBackerRepositories` (`src/lib/repositories/backer.ts`): finished sessions with a fixed set of fields (no pay,
  rates, notes or backers), games, side bets, paytables, fee schedules, room colors. The `(app)` layout renders `BackerShell`, view only: Invest, Sessions
  (`BackerSessions`), Casinos/Games and EV; any other path shows their investments. A backer can't be an admin.
  Fees: `BackerFees` tab (`fee_id · person_id · person · from_date · fee_per_hour · set_by · set_at`, `src/lib/backerFees.ts`), dated
  rows so a change never rewrites earlier sessions; default $85/h; edited on /investments. The fee is by share (fee × hours × pct)
  and replaces the backer's share of wages AND all expenses. `sessionSlips` = the slips with fees applied: the player's pay comes out of
  the fee and the rest goes to `HOUSE` (Ray/Shiva 50/50). Overtime above the fee is covered by the non-fee owners. Expenses skip fee backers:
  `expenseBacking` for trip-derived reimbursement splits, `paysNoCosts` in `fundLedger` for payouts (except Bankroll) and shared costs. A split
  set by hand on a reimbursement is kept as set. Fees only apply to sessions of people on payroll.
  Ghost backers (2026-12-28): portfolios for people with no account yet (`GhostBackers` tab: `ghost_id · name · linked_id · …`,
  `src/lib/ghosts.ts`, managed on /investments). A ghost is only a name used in splits, funds and fees. `linked_id` gives it to a backer
  account (from the card, or while approving a sign-up); rows are never rewritten. Instead reads resolve either name to the account:
  `listFundEntries` stamps the account id, `feesOf`/`currentFees` take `withGhostNames(team, ghosts)`, `investmentsOf` takes `aliases`.
  A fee can't start on or before a session the person has already paid for (`paidThrough`), so paid slips never change. Changing a fee,
  role or ghost re-splits owed expenses on trips whose fund they're in (`refreshPersonsTrips`). People who can't see pay (employees) get
  `/api/backer-fees` with the amounts masked: only who is on a fee, which fund shares depend on (`costFree` in `useBackerFees`).
  A sign-up sharing a ghost's name or username can only be approved together with that ghost.
  Investments page (`/investments`, linked from Stats; admins also get an Invest tab): `investmentsOf` in `src/lib/investments.ts`; a session on a trip whose fund the
  person is in counts through the fund's value, others by share, so nothing counts twice.

### Environment

```
GOOGLE_SERVICE_ACCOUNT_EMAIL=...@....iam.gserviceaccount.com
GOOGLE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n..."   # escape newlines
SHEET_ID=1CUsxBxTXRzuXKhPfquKen19TBX4j2GATu2d-hwmqW0Y
DEMO_SHEET_ID=...
APP_PASSPHRASE=...
AUTH_COOKIE_SECRET=... # independent random value, at least 32 characters
APP_USERS_JSON='[{"id":"ray","name":"Ray Tang","password":"..."}]'
```

Use `googleapis` (`google.sheets({version:'v4'})`) or `google-spreadsheet`. Batch reads with
`spreadsheets.values.batchGet` — quota is 60 read requests/min/user and it is easy to blow through that
rendering a list one row at a time.

---

## Data model

Six tabs. Column order below is authoritative; the app reads by header name, not index, so users can reorder
safely in Sheets.

**`Games`**
`game_id · name · version · casinos (pipe-delimited) · filing · edge_text · edge_pct · verified (TRUE/FALSE) ·
exposure_mult · fee_text · rules · settlement_order · notes · edited_by · edited_at · owner_id`

**`Sidebets`**
`sidebet_id · game_id · name · top_payout · limits · edge_pct · verified · note`

**`Paytables`** — one row per payout line, kept separate so it stays readable in Sheets
`paytable_id · sidebet_id · ordinal · outcome · payout`

**`FeeSchedules`** — one row per tier. This is what powers the cliff warnings.
`schedule_id · casino · game_id · option_label · table_limit · basis (flat|tta) · tier_min · tier_max ·
pd_fee · player_fee`

**`Sessions`**
`session_id · date · casino · buy_in · buy_out · time_in · time_out · game_id · schedule_option · rounds_banked ·
action_offered · action_booked · coverage_pct · bonus_action_booked · collection_paid · gross_wl · net_pnl ·
peak_drawdown · partners · split_terms · notes · logged_by · logged_at · owner_id · player · player_id ·
payroll_paid_at · payroll_paid_by · overtime_status · ray_sponsored`

`payroll_paid_at` / `payroll_paid_by` record when an employee was paid for the session. Only Ray and admin may
set them (see `src/lib/payroll.ts`); sessions before `PAYROLL_START_DATE` count as paid. Who is on payroll =
employee accounts plus anyone in the `PayrollMembers` tab (`membership_id · member_id · member_name · added_by ·
added_at · _row_version · hourly_rate · overtime_rate`), which only Ray and admin can change.
Pay is computed in `src/lib/overtime.ts`. Overtime is per session via Sessions `overtime_status`
("" · requested · approved · declined): the session's owner may request or withdraw; only Ray/admin approve or
decline; approved sessions pay at the overtime rate; nothing changes once paid. There is no automatic overtime
rule and no double time.
`ray_sponsored` (TRUE/blank) is a display tag, "Ray sponsored only", that only Ray/admin can toggle (on any
session, paid or not); it never affects pay. New sessions always start untagged. On the session page Ray/admin
(and the player, on their own unpaid session, since 2026-12-22) also tag the cardroom (`casino`) with one tap: the Bay Area rooms (M8trix, Artichoke Joe's, Oaks, Bay 101) or
the LA rooms (Hollywood Park, Bicycle, Commerce, Hustler, Gardens), listed in `TAG_CARDROOM_AREAS` in `names.ts`, again on anyone's session; it shows as a tag beside the session.

`game_id` (the game banked) is set on the session page ("Game" chips, one per Games-tab name) or with Select → Set game on
the Sessions list: Ray/admin on any session, the player or logger on their own until it's paid. It's never on the logging
form. Stats → Games splits results by game name (`src/lib/sessionGames.ts`).

`backing` (Sessions and Reimbursements) is who backs it: `Name:pct|Name:pct` adding to 100 (`src/lib/backing.ts`);
blank = Unassigned. Only Ray/admin set it (session page, reimbursement page, Select → Set backers, or a trip page for the
whole trip + reimbursements filed against its sessions); it can change on paid rows. Backers split 100% of a session's pay
by share, the player's own share included (it nets out). The Pay tab shows each backer's unpaid wages, owed
reimbursements and paid wages; each employee card shows who pays their unpaid wages.
Pay slips: each session's pay is one slip per backer; `backer_paid` (`Name@iso|…`) records who has paid theirs. A backer
(matched by name to their login) marks only their own slip; Ray/admin any. The session's `payroll_paid_at` is set when
every slip is paid and cleared if one is undone; Ray's whole-session check-off pays every slip. Pay tab → By backer lists
each backer's unpaid slips with Copy slip (text to send) and Mark all paid.
Pay rate per trip/session: `pay_rate` / `pay_rate_ot` on a session override the player's PayrollMembers rate
(`effectiveRates` in overtime.ts). Set for a whole trip on its page (unpaid sessions only) or one session; can't change
once any slip is paid. A session auto-added to a trip copies the trip's split and rate when all its sessions share one.

`trip` is a trip name Ray/admin set (session page, or Select on the Sessions list to mark many at once).
Trips are only what's named there; nothing is inferred from dates. Sessions with no trip stand alone.
Each trip has its own stats page at `/trips/<name>` (whole trip, then each person on it).
Auto-add: on a trip's page Ray/admin can turn a trip on for a player (`AutoTrips` tab: player_key, player, trip,
since, updated_by). The server then sets `trip` on that player's new sessions dated on/after `since`, inside
`sessions.create` in `authorized.ts`; the lookup is wrapped so a failure only means "no trip", never a failed save.
One trip per player at a time; nothing on the logging form changes.
Started trips + trip fund (2026-12-16, ownership 2026-12-22): Ray/admin start a trip by name on Stats → Trips (`Trips` tab:
trip_key · name · started_on · started_by · started_at · _row_version · fund_backs), so it has a page before any session;
started trips show in the trip pickers. Each trip page has a fund (`TripFund` tab: entry_id · trip · date · kind
contribution|payout|refund|income|pledge|shared|pay|action · person · person_id · amount · category · note · recorded_by · recorded_at ·
_row_version · status · paid_by · reimbursement_id · session_id · charges · action_pct). The fund is a unit ledger (`fundLedger` in `src/lib/tripFund.ts`): its value = money in − out + the
trip's finished session results (gross); a contribution buys units at the value per unit that moment (contributions and costs come
before that date's sessions, refunds after them; anything dated before the first contribution counts right after it;
a fund emptied to under half a cent has no owners), so ownership % = units share and later joiners don't take earlier wins or losses. A
contribution into a fund worth ≤ 0 wipes the old owners (they owe the shortfall by share) and restarts at $1/unit.
`shared` (2026-12-26): a cost some people already paid outside the fund (usually a paid housing reimbursement), shared with everyone
in the fund on its date: every owner is charged by share and `paid_by` (`Name:pct|…`) is credited in units, so nobody pays anyone directly;
cash and fund value don't move. One bigger than the fund that day (or with no owners) isn't counted and is flagged. Sharing
the same reimbursement again (another newcomer) credits whoever it was last charged to.
Set aside from the stack (2026-12-28, `src/lib/stackPay.ts`): when `fund_backs` is on, each payroll session's pay (and backers' fees) and each
reimbursement on the trip comes off the owners' stakes as soon as it's owed, right after that session (a reimbursement at the end of its
day), so shares don't wait for the cash. While owed it's a computed `pay` entry (status `owed`, never stored; `setAsideEntries`), so edits,
overtime and deletes need nothing else. The ordinary Paid buttons (session or reimbursement, `payFromStack` in `authorized.ts`) store it as
`tf_pay_<id>` with `charges` (`key:amount|…`, fund member keys: each slip less any leftover fee credited to HOUSE; they add up to the
amount) at the same place in the ledger, so paying moves nobody's share. Undo (or ✕ on the entry) removes it. Paid with no entry = paid
from people's pockets (everything before this). While paid from the stack, trip, backers, date, times, player/payee and amount can't change
and it can't be deleted. A stake too small for its part: everyone pays by share (`lumped`). Nothing is set aside if a backer isn't in the
fund, nobody backs it, there's no pay rate, or the fund is closed out; those stay on backers' slips. Read funds with `listFund` (stored +
set aside), not `listFundEntries`, wherever shares matter. Investments adds these charges back to the result and lists them as costs, so
they count once. A reimbursement paid from the stack can't be a `shared` cost.
Fixed action (2026-12-30, kind `action`, `FixedAction.tsx`): someone puts in money but has a set percent of every session (`action_pct`)
instead of units; `amount` is the loss limit. Their money is a dollar stake (`stake`) beside the owners' unit pool (`value`), and
`summary.balance` is both. Snapshots (so backers) are fixed percents first, then units over the rest. Once their losses, costs included,
reach the limit (or the money is gone) the deal stops from the next session and only a new `action` row restarts it; what's left shows as
owed back until a refund is recorded. Fees work as for any backer (percent × rate). Per trip. An owner given a deal keeps their units' worth as
the stake. They take no part in `shared` costs. With category `Cap` the row is a ceiling instead (2026-12-30): share by money like any owner,
never above `action_pct`; the excess goes to the others by money (`fixedDeals` water-fills); 0% turns their stake back into units; being broke doesn't end it. Category `Out` (0%, `RemoveOwner.tsx`) takes anyone out after that day's sessions: units become a stopped stake, owed back
until refunded; someone uncapped has to stay. `maxInPlay` (Ray asked for it 2026-12-30: arithmetic, not a bet-sizing recommender) = lowest stake ÷ share. One session can take them past the limit: it's checked after each session and its pay.
Anyone on the team can send in their own contribution (status pending) until Ray/admin confirms it; only Ray/admin record
anything else. `fund_backs` on: each unpaid session of the trip gets backers = owners' shares when it started (backer names
reuse the sheet's spelling, e.g. "Ray"), so pay slips go to the owners; reapplied after every fund change by Ray/admin, on
toggle, via "Update backers now", and for auto-added new sessions (inside autoTripFor's try/catch, never blocking a save).
Sessions with any slip paid keep their backers. Server-only stores (`src/lib/tripRecords.ts`), never the offline queue.
Reimbursements follow their trip (2026-12-22): a reimbursement belongs to the trip of the session it's filed against, or
else the payee's trip whose session dates span its date (`reimbursementTrip`). New ones with no split take that trip's
backers (fund owners' shares that day if the fund backs it, else the split all its sessions share), inside a try/catch
in `reimbursements.create`; applying fund backing also updates the trip's owed reimbursements (paid ones keep theirs).

Room colors live in the `RoomColors` tab (room, color hex, updated_by). Everyone reads them via
`/api/room-colors`; only Ray/admin set them (session page → Cardroom → "Room colors"). They're kept out of the
offline write queue on purpose: the phone caches the last colors it saw and falls back to `DEFAULT_ROOM_COLORS`.

`player` is who played; `logged_by` is who entered the row. They differ when a teammate logs a session on
someone's behalf. `player_id` links the player to a configured account (blank for someone outside the team);
legacy rows with a blank `player` fall back to `logged_by`. The logger, the linked player, and admin may
update a session; only the logger or admin may change who played. Stats group by player.

**`Reimbursements`** — money someone fronted for the team and is owed back
`reimbursement_id · date · payee · payee_id · amount · reason · session_id · status (owed|paid) · paid_at · paid_by ·
requested_by · requested_at · owner_id`

`payee` is who is owed; `requested_by` is who filed it. New rows are always `owed`; only individuals and admin
mark them paid (the server stamps `paid_by`/`paid_at`). Shares (2026-12-22): `backer_paid` (`Name@iso|…`, appended column) records which
backers have paid their share; each backer marks only their own (partners/Ray/admin any), the row becomes `paid` when
every backer in `backing` has, and undoing one reopens it. Marking the whole row paid pays every share; undo clears them.
Totals count only unpaid shares (`stillOwed`). A fully paid row stays paid when its split changes; a partly paid one keeps
the shares of backers still in it and is skipped by trip/fund re-splitting. The filer, the payee, and admin edit while owed; paid
rows are locked except to admin. Not part of P&L math.

**`Loans`** — money lent between people; balances are derived, never stored
`loan_entry_id · date · kind (loan|repayment) · from_name · from_id · to_name · to_id · amount · note ·
recorded_by · recorded_at · owner_id`

A loan goes from → to (lender → borrower); a repayment goes from → to (borrower → lender). `src/lib/loans.ts`
nets each pair. Names that match a teammate link to their account id.

**`Rounds`** — optional granular capture, one row per banked round
`round_id · session_id · seq · tta · booked · bonus_action · fee_tier · fee_paid · result · note`

`coverage_pct = action_booked / action_offered` is the most diagnostically valuable field in the schema. It
is what distinguishes "this game is bad" from "$8k never reached the side-bet layer." Never let a session
that has rounds be closed without it. Cash-only sessions (buy-in/buy-out, no rounds) close without it.

Seed data for `Games`, `Sidebets`, and `Paytables` is in `seed-games.json` — five games across Hollywood Park,
Commerce, and The Bicycle, with filed BGC numbers and captured paytables. Import it once on first setup.

---

## Features, in build order

1. **Game reference.** Scrollable list, search across names/casinos/side-bet names/paytable outcomes, filter
   by casino. Search must hit paytables — at a table you recognize a bet by its top payout before its name.
2. **Direct editing.** Click-to-edit in place for every text field. Paytables need a grid, so those get a
   panel.
3. **Fee calculator with cliff warnings.** Enter TTA, get the fee tier from `FeeSchedules`. **If TTA is within
   ~$50 below a tier boundary, warn loudly.** Compute marginal rake as `Δfee / Δaction` across the boundary
   and surface it — the filed tiers produce genuinely extreme values. Worst cases in the seeded Hollywood Park
   No Bust schedules: option 15 at $500 → $501 costs +$3 fee on +$1 of action (**300% marginal rake**), and
   again at $300 → $301 (200%); options 18 and 19 both hit 120% at their $1,505 and $1,005 boundaries. Note
   that option 15 steps in $1 increments while 16–19 step in $5, so the cliff math is not uniform across
   schedules — derive it from `FeeSchedules`, never hardcode. This is the highest-value feature on a phone at
   a live table.
4. **Session logging.** A session's `date` is the day it **started**; most run past midnight and keep that date.
   New sessions take the date from time in (a time in later than now means it started yesterday).
   The server also corrects it: a save whose date + time in is in the future (cardroom time) but was in the
   past a day earlier is moved back a day (`correctFutureStartDate`).
   Deliberately minimal: who played (defaults to you), buy-in and time in → Start session;
   buy-out and time out → End session. Times follow the clock until edited. No casino, game, or round entry
   in the UI (older rows keep theirs). Must work offline.
5. **Roll-ups.** Realized edge, fee load, net edge, $/banked round, and an N₀ significance check. Under
   |t| ≈ 2, show the result as *not yet meaningful* rather than as a verdict — small samples here are
   overwhelmingly noise.

---

## Offline behavior — required, not optional

Cardroom floors have poor signal and rounds get logged live at the table. Losing a session log to a dropped
connection is the worst failure mode this app has.

- Cache the app shell in a service worker and game reference data in IndexedDB. Reference data must be fully
  readable offline. `src/sw.ts` saves each app page when it's opened (NetworkFirst, cache `app-pages`, never
  redirects/login/API) so the app opens with no signal; a never-opened page gets `public/offline.html`. The
  login page clears `app-pages` so one account's pages never open for another. (Serwist 9 ignores a top-level
  `navigateFallback`; offline fallbacks go in `fallbacks`.) Code files of replaced versions are kept in `old-static`, so
  a page open across a deploy still loads its chunks.
- Queue writes (round logs, session saves, game edits) in IndexedDB and flush on reconnect.
- Show sync state explicitly: pending write count and last-synced timestamp. Never silently drop a write.
- Write queue rules (`src/offline/queue.ts`): one flush at a time across tabs (Web Locks); writes left
  "syncing" by a closed app are retried; a conflict/refusal only holds back later writes to the same row; on a
  409 an update auto-merges when its fields still hold their pre-edit values (`baseValues`) on the server; when
  a write settles, later queued writes for that row move to the new version. Writes go in queue-id order (the
  order they were made), never `createdAt` (the phone's clock can jump back). Deleting a row whose create is still
  "pending" (never sent) or "blocked" (refused) cancels it locally; any other create may have reached the
  server, so the delete is queued behind it. A create the server merges into an existing row (duplicate session)
  moves later queued writes to that row's id and records `alias:<tab>:<id>` in Dexie meta (`mergedId`). A 401 (or
  a redirect) is "signed out": the write stays queued as `error`, meta `signedOut` drives a "Sign in" bar —
  never treat it as done or refused. `src/proxy.ts` answers signed-out `/api/*` with 401, never a redirect to
  /login (fetch would follow it and see 200). 408/425/429 and 403 `frozen` also wait as `error`. A 5xx holds only that row
  (and what's filed under it) for the pass, three end it; requests time out after 30s. Refused ("blocked") writes offer
  Try again, and Discard takes two taps. Edit forms pass the row as it was when typing began (`original`), so only
  changed fields are sent and a newer value underneath is a conflict. `backer_paid` conflicts merge per backer
  (`rebaseSlips`). Queue and list requests carry `x-tracker-user`; the server answers 401 if another account is signed in.
`enqueueUpdate` drops fields that didn't change. `src/offline/recent.ts` stops a few-seconds-old server list from hiding or reviving rows this
  device just saved or deleted. Covered end to end in `src/offline/__tests__/flush.test.ts`.
- Sheets read quota (~60/min) is shared by the whole team through one service account. List reads share one
  batched read of every tab for 5s per server (`fetchAllTabsRaw`, cleared by any write on that server);
  `get`/`listFresh` and every write read live rows, so the shared copy can never cause an overwrite. Clients
  never let a server list roll back a row they hold a newer `_row_version` of.
  Live reads (`fetchAllTabsFresh`) started within 1s share one Google read unless this server wrote in between
  (a write bumps a generation counter), and refresh the shared list copy.
- Sheets writes are last-write-wins. Do a read-modify-write against the live rows so two people editing
  different games don't clobber each other, and surface a conflict rather than overwriting when the same row
  changed underneath. An update writes only the cells it changes (plus `_row_version`), so hand edits elsewhere
  in the row survive. Hand edits don't bump `_row_version`, so PATCH bodies carry `baseValues` and
  `assertUnchangedSinceBase` (crudRoute) returns 409 when a patched field changed underneath.
- Two rows with the same id in a tab: identical copies are updated together; different ones refuse the save
  (`DuplicateRowError`) until one gets a new id in the sheet. Dates typed as "12/5/2026" are read as ISO.
- Hand-typed sheet values: session times are normalized to "HH:mm" on read (`normalizeTime`: "7:30 PM" → "19:30"),
  and number cells accept "$15,000". Session length/pay use `sessionSpanMinutes` (real elapsed time in
  America/Los_Angeles, so DST nights count their true hours).

---

## Conventions and guardrails

- **Never render an unverified number as if it were solved.** Every edge and paytable carries a `verified`
  flag. Unverified values render in a warning color with the estimate range visible. Several current figures
  are placeholders: No Bust 21st Century Blackjack's edge is a `~2.0%` estimate spanning 1.5–2.5%, Two Way
  Winner is entirely unsolved, and most non-Hollywood-Park fee schedules are unfilled.
- **Money and edges are decimals, not floats, anywhere they're summed.** Session PnL that drifts by cents
  across a few hundred rounds destroys the point of the tool.
- **Percentages are stored as decimals** (`0.01123`), formatted at the display layer only.
- **Dark UI.** This gets used in dim rooms. Tap targets sized for one-handed phone use while standing.
- **Do not add a bankroll or bet-sizing recommender.** The tool reports; the user decides.
- Keep the seed dataset importable and the export path working. Users need to be able to snapshot to a file
  and restore.

## Non-goals

Real-money handling, payments, live odds feeds, anything that touches an actual wager. Native app builds.
Account-management screens beyond approving sign-ups, password recovery, and multi-tenancy.

## Open questions — ask Ray, don't guess

1. **Does the room require the bank to cover gross winning-side action, or only net?** This is the largest
   unresolved variable in the whole model and it swings the baccarat numbers by roughly 2×.
2. There is an unreconciled **"44% house edge"** figure Ray recalls from Hollywood Park that could not be
   derived from the filed rules. Leading candidate is the Buster Blackjack paytable (4:1 on a five-card
   dealer bust, 200:1 on eight-plus — materially degraded versus the common 9:1 / 5,000:1 schedule). If it
   resolves, it changes game ranking substantially.
3. Fee schedules for Commerce, The Bicycle, Hustler, and Gardens are unfilled. Source is the California AG's
   published cardroom filings at `https://oag.ca.gov/gambling/game/la`.

## Sources

Game rules and collection rates come from California Bureau of Gambling Control filings. Hollywood Park:
`https://oag.ca.gov/system/files/media/hollywood-park.pdf` (BGC IDs GEGA-004413 baccarat, GEGA-003955 No Bust
blackjack, GEGA-004308 2urbo, GEGA-004043 Two Way Winner). Filings update monthly and reflect what the room
submitted, not necessarily what it is spreading today.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
