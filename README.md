# Event Ticketing (seat-lock model)

A small ticketing system for seated events. Customers pick seats on a live seat map, each seat is held for 10 minutes, and they pay with a mocked payment. Organizers create events, add promo codes, cancel events and see sales after the 10% platform fee.
The database makes overbooking impossible: every seat can be sold exactly once.

Stack: Node 20+ / TypeScript / Hono + zod-openapi, PostgreSQL 16 with Knex (no ORM), React + Vite with plain `fetch`, Docker Compose.

## Quick start

```bash
cp .env.example .env              # optional: set a real JWT_SECRET
docker compose up --build -d      # db + api (runs migrations and seed) + web
# then open http://localhost:8080
```

| What | URL |
|---|---|
| Web app | http://localhost:8080 |
| API | http://localhost:3000/api/v1 (also proxied at http://localhost:8080/api/v1) |
| Swagger UI | http://localhost:3000/api/docs (spec: `/api/openapi.json`) |
| Postgres | `localhost:5433`, user/password/db `ticketing` |

Demo accounts (password `password123` for both):

- `customer@demo.com` (CUSTOMER)
- `organizer@demo.com` (ORGANIZER, owns all three demo events)

The seed creates three events, with start times based on the DB clock when they are first created:

| Event | Starts | Shows |
|---|---|---|
| Winter Concert | in 30 days | The normal flow: 100 seats (rows A–B VIP ৳2,000, rows C–J Regular ৳800) and promo codes `WELCOME10` (10%, 100 uses), `LIMITED5` (20%, 5 uses) and `FLAT1000` (৳1,000 off, 50 uses). |
| Rooftop Jazz Night | in 6 hours | The 12 h cancel cut-off: customer@demo.com already holds seats C5–C6, and My Bookings shows "Cancellation closed". The event can still be booked. |
| Morning Theatre Matinee | 1 hour ago | A started event: the seat map is read-only. customer@demo.com holds seats A3–A4. |

The demo times age with the clock (after 6 hours the jazz night has started too). `docker compose down -v && docker compose up --build -d` recreates everything fresh.

Screenshots of the main flows are in [docs/screenshots/](docs/screenshots/).

In Swagger: call `POST /auth/login`, copy the `token`, press **Authorize** and paste it.

## How seat locking works

- A seat row carries its own lock: `status = LOCKED`, `locked_by`, `locked_until`. There is no pending-booking table.
- Locking is **one atomic `UPDATE ... WHERE <seat is free> RETURNING`** (`api/src/modules/seats/repo.ts`, `lockSeat`). Postgres row locks make concurrent requests take turns; the loser re-checks the `WHERE` and updates 0 rows, so it gets 409. There is no read-then-write.
- A lock lasts `LOCK_MINUTES` (10) and is never extended. Expiry is decided when data is read (`locked_until > now()`); an expired lock is simply AVAILABLE everywhere. No sweeper job.
- All time comes from Postgres `now()`. The app clock is never used for a business rule (a test enforces this).
- Checkout locks the event row (`FOR SHARE`), then the seats (`FOR UPDATE`, ordered by id), then the promo row, always in that order, so there are no deadlocks. It checks every seat is still locked by this user, then inserts the booking and tickets and marks the seats SOLD.
- The last guard is a **partial unique index**: `UNIQUE (seat_id) WHERE status = 'ACTIVE'` on tickets. Even buggy code could not sell a seat twice.
- Every lock/unlock/checkout response carries a fresh seat-map **snapshot**, so every click also syncs the map. No polling or websockets.

```mermaid
sequenceDiagram
    actor U as Customer
    participant W as Web (seat map)
    participant A as API
    participant DB as Postgres
    U->>W: click seat C5
    W->>A: POST /events/:id/seats/:seatId/lock
    A->>DB: UPDATE seats SET status='LOCKED', locked_until=now()+10 min<br/>WHERE id=:seat AND (free OR my lock OR expired) RETURNING
    DB-->>A: 1 row (or 0 rows -> 409 SEAT_UNAVAILABLE)
    A-->>W: 200 { lockedUntil, snapshot }
    W-->>U: seat is "mine", countdown starts
    U->>W: Pay
    W->>A: POST /events/:id/checkout { checkoutId, seatIds, promoCode }
    A->>DB: BEGIN; event FOR SHARE; seats FOR UPDATE (by id);<br/>check locked_by = me AND locked_until > now();<br/>promo used_count + 1 (if any)
    A->>DB: INSERT booking + tickets (ACTIVE); seats -> SOLD; COMMIT
    A-->>W: 201 booking with ticket codes
```

## Refund policy

Only two rules. Refunds are always for the whole booking and based on `total_paid` (the amount after the discount).

| Who cancels | Refund | When |
|---|---|---|
| Customer cancels their booking | 90% of `total_paid` | Only until **12 hours before the event starts** |
| Organizer cancels the event | 100% of `total_paid` | Any time before the event starts |

- Bookings a customer already cancelled (90%) are left alone when the organizer later cancels the event.
- Promo uses are **never restored**. The use was spent on a real purchase; restoring it would let people refund and rebook to get around the limit.
- Seats freed by a refund stay unavailable for **12 hours** (`available_from = now() + 12 h`) and show as SOLD on the map until then.
- Cancelling twice is safe: the second call returns the booking unchanged.

### Rounding (all money is integer paisa, 1 ৳ = 100 paisa)

All percentages round **half-up** with integers only: `floor((amount * percent + 50) / 100)` (`api/src/lib/money.ts`).

- Percent discount: `floor((subtotal * value + 50) / 100)`. Fixed discount: `value`. Then capped to `[0, subtotal]`, so the total is never negative (it can be ৳0, e.g. `FLAT1000` on one Regular ticket).
- Customer refund: `floor((total_paid * 90 + 50) / 100)`. This never exceeds `total_paid`.
- Platform fee: 10% of **kept** money (`total_paid − refunded`), rounded half-up **once, on the event total** (not per booking). Organizer payout = kept − fee.

## Running things

All API commands run in `/api` and need the database: `docker compose up -d db`.

```bash
cd api && npm install
npm run migrate            # knex migrate latest
npm run migrate:rollback   # roll back all migrations
npm run seed               # adds missing demo users and events
npm run dev                # API on :3000 with reload
npm test                   # Vitest against the ticketing_test database (migrated fresh each run)
npx tsc --noEmit           # type check

cd ../web && npm install
npm run dev                # Vite on :5173, proxies /api to :3000
npm run build

cd ../scripts && npm install
npm run load-test          # needs the full Docker stack running
npm run demo:race          # ~10 s: 60 users grab the same seat → 1 wins, 59 rejected
```

**CI:** `.github/workflows/ci.yml` runs on every push to `main` and on every pull request: the API type check and tests against a Postgres 16 service, the web type check and build, and the load-test script's type check. The load test itself is not run in CI, because it needs the full Docker stack.

The load test creates its own `[load-test] …` events and users through the API and checks the invariants directly in Postgres. Results of a real run: [docs/load-test-results.md](docs/load-test-results.md). Reset demo data afterwards with `docker compose down -v && docker compose up --build -d`.

## Project layout

| Path | What lives there |
|---|---|
| `api/src/app.ts` | Hono app: routes, error handler, Swagger |
| `api/src/db/` | Knex config, migrate/seed scripts, `migrations/` (all constraints), `seeds/` |
| `api/src/modules/auth/` | Register/login/me, `requireAuth` / `optionalAuth` / `requireRole` |
| `api/src/modules/events/` | Public event list and detail |
| `api/src/modules/seats/` | Seat map, atomic lock/unlock, snapshot + cache invalidation |
| `api/src/modules/checkout/` | Checkout transaction: idempotency, row locks, promo, mock payment |
| `api/src/modules/bookings/` | My bookings, customer cancel (90%) |
| `api/src/modules/organizer/` | Own events, create event, promos, cancel event (100%), report |
| `api/src/lib/` | Pure money rules, snapshot view, seat-map cache, errors, JWT, config |
| `api/test/` | Vitest unit + integration + concurrency tests (real Postgres) |
| `web/src/` | React app: `api.ts` (only fetch), `auth.tsx` (AuthContext), `pages/` |
| `scripts/load-test.ts` | HTTP load test (scenarios A–D) |
| `docs/` | Load-test results and screenshots |

Each module has `routes.ts` (OpenAPI route + handler), `service.ts` (business rules) and `repo.ts` (SQL).

## Decisions

### Assumptions

- One currency (BDT), stored as integer paisa. Shown as ৳.
- Organizers exist only through the seed; anyone who registers is a CUSTOMER. There is no admin role.
- Payment is mocked (`simulate: "success" | "fail"`).
- One API instance (the seat-map cache is in process memory).
- Seats on the 12 h refund hold are shown as SOLD; nobody can tell them apart from sold seats.
- The seed runs on every API start but only adds demo users and events that are missing (by email / title), so restarting never wipes or changes data. Its two demo bookings are inserted directly, exactly as checkout would store them (paid, no promo).
- Organizers cannot lock seats (403); the seat map tells them so.
- The event list shows bookable events first, then past and cancelled ones (with a `cancelled` flag).

### Key decisions and why

- **Locks live on the seat row, no pending-booking table.** One row = one truth. A separate holds table would need its own sync with seats. Rejected: a `reservations` table.
- **Expiry decided at read time, no sweeper.** `locked_until > now()` is checked in every query, so an expired lock is free the moment it expires. A sweeper would add a moving part and a window where data is wrong. Rejected: a cron/worker that resets locks.
- **The DB clock is the only clock.** All comparisons happen in SQL with `now()`; app servers' clocks can drift. A test bans `Date.now()`/`new Date()` in `api/src` (except JWT `iat/exp` and cache duration measuring).
- **Atomic UPDATE instead of read-then-write.** One statement both checks and takes the seat; there is no gap for a race. Rejected: `SELECT` then `UPDATE` in app code.
- **Partial unique index on ACTIVE tickets as the final guard.** Even if application code had a bug, Postgres refuses a second active ticket for a seat. Refunded tickets stay as history.
- **READ COMMITTED + row locks instead of SERIALIZABLE.** The conflicts are on known rows, so explicit `FOR UPDATE`/`FOR SHARE` and atomic updates are enough, with no serialization-failure retries. Rejected: SERIALIZABLE with retry loops.
- **No Redis locks.** Postgres already serializes writes to the same row; a second lock system could disagree with the database.
- **Snapshot on every action instead of polling or websockets.** Each click returns the whole map, the map reloads when the tab becomes visible and when the countdown hits 0. Simple and good enough for one hall. Rejected: polling, SSE, websockets.
- **Promo use counted only on successful payment, never restored.** The `used_count + 1` update is inside the checkout transaction, so a failed payment rolls it back. Locks do not reserve promo uses, so expiring locks need no cleanup. Refunds keep the use so the limit cannot be gamed.
- **Refund based on total_paid (90% / 100%).** The customer gets back a share of what they actually paid, so discounts are handled with no extra rules.
- **Customer cancellation closes 12 h before the event** (`CANCEL_CUTOFF_HOURS`), so organizers are not left with empty seats at the last minute.
- **12 h hold on refunded seats,** so a cancel cannot be used to instantly move a seat to someone else outside the normal flow.
- **Fee on the non-refunded amount,** once on the event total: the platform earns on money it actually keeps, and rounding happens once.
- **Seat-map-only cache with a DB-derived TTL and a generation guard.** Only the hot read path is cached. The TTL is `min(30 s, time until the next lock expires / hold ends / event starts)`, computed in SQL, so a cached map is never wrong because time passed. Every write invalidates; a load that started before an invalidation is not stored. Writes never read the cache. To scale out to several API instances, broadcast invalidations with Postgres `LISTEN/NOTIFY` (or Redis pub/sub) and have each instance drop its entry; not built.
- **Checkout idempotency via advisory lock + unique key.** `pg_advisory_xact_lock(hash(user, checkoutId))` makes concurrent retries run one after another; the second sees the booking and returns it. `UNIQUE (user_id, checkout_id)` is the backstop.
- **One 24 h JWT, no refresh tokens.** Logout = delete the token on the client. Simple; the cost is that a token cannot be revoked early.
- **No per-user lock limit.** Not asked for; one user could hold many seats for 10 minutes. Listed below as an improvement.

Other small choices:

- Error codes beyond the brief: `UNAUTHORIZED` (401), `FORBIDDEN` (403), `EMAIL_TAKEN` (409), `EVENT_NOT_FOUND` / `BOOKING_NOT_FOUND` (404), `START_IN_PAST` (422, event start must be in the future by the DB clock), `PROMO_CODE_TAKEN` (409), `INVALID_SEATS` (422).
- Ticket codes are 8 characters from an alphabet without 0/O/1/I.
- Cancelling an already-cancelled event returns 200 with `refundedBookings: 0`.
- On event cancel, every seat is cleared (live locks too); previously sold seats get the 12 h hold so the seat CHECK constraints stay true.
- The report counts all bookings and also splits them into confirmed and refunded.
- The web app ignores a snapshot older (by `serverNow`) than the last one it applied, because responses can arrive out of order.
- `/scripts` has its own small `package.json` (`pg`, `tsx`) because it lives outside `/api`.
- Library majors: Hono 4, Vitest 3 and TypeScript 5.9 (well-known, stable versions) rather than the newest majors.

### What I'd improve with more time

- A per-user lock limit (e.g. max 10 live locks).
- A real payment provider with webhooks (and a short "payment pending" state).
- Refresh tokens / token revocation; rate limiting on login and lock.
- Multi-instance cache invalidation (LISTEN/NOTIFY) and live seat updates over SSE.
- A sweeper that tidies expired locks (for cleaner data, not for correctness).
- Email tickets, QR codes, and a promo deactivate endpoint.
- The seat-map countdown after a page reload can be up to 30 s too generous when the map comes from the cache (its `serverNow` is the load time). The server still decides; the UI handles `LOCK_EXPIRED`.
