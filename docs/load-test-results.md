# Load test results

Real output of `npm run load-test` (in `/scripts`) against the Docker stack (`docker compose up --build`, API on port 3000, 1 API instance, `DB_POOL_MAX=20`). Numbers are copied as printed; nothing was edited.

Scenario B picks 3 random seats per user, so the number of sold seats varies from run to run (it can be below 100 when some seats were never picked). The invariants must hold every time.

## Load test run a2a8480c

- API: http://localhost:3000/api/v1
- Started (DB clock): 2026-12-18T05:00:38.881024+00:00
- Node v24.18.0

### A. 60 users lock the same seat at once

| Requests | Status codes | Time |
|---|---|---|
| 60 | 200 x 1, 409 x 59 | 425 ms |

| Invariant | Result | Detail |
|---|---|---|
| exactly 1 x 200 | PASS | 200 x 1 |
| exactly 59 x 409 | PASS | 409 x 59 |
| DB: seat LOCKED by the one winner | PASS | status=LOCKED |

### B. 200 users lock 3 random seats each (100-seat hall), then all holders check out

| Requests | Status codes | Time |
|---|---|---|
| 661 | 200 x 96, 201 x 61, 409 x 504 | 3912 ms |

| Invariant | Result | Detail |
|---|---|---|
| no 5xx / network errors | PASS | {"200":96,"201":61,"409":504} |
| locks: only 200 or 409 | PASS | locks {"200":96,"409":504} in 3464 ms |
| every holder checked out (201) | PASS | checkouts {"201":61} in 448 ms |
| SOLD seats <= 100 | PASS | sold=96 |
| every SOLD seat has exactly one ACTIVE ticket | PASS | violations=0 |
| no seat has two ACTIVE tickets | PASS | violations=0 |
| ACTIVE tickets = SOLD seats | PASS | active=96, sold=96 |
| tickets across bookings never repeat a seat | PASS | 96 tickets, 96 distinct seats |

### C. 50 users check out at once with a 5-use promo

| Requests | Status codes | Time |
|---|---|---|
| 50 | 201 x 5, 409 x 45 | 236 ms |

| Invariant | Result | Detail |
|---|---|---|
| exactly 5 x 201 | PASS | 201 x 5 |
| exactly 45 x 409 PROMO_EXHAUSTED | PASS | PROMO_EXHAUSTED x 45 |
| DB: used_count = 5 | PASS | used_count=5 |
| DB: exactly 5 discounted bookings | PASS | discounted=5 |

### D. one user sends the same checkout 20 times at once

| Requests | Status codes | Time |
|---|---|---|
| 20 | 200 x 19, 201 x 1 | 136 ms |

| Invariant | Result | Detail |
|---|---|---|
| all 20 succeed (1 x 201 + 19 x 200) | PASS | {"200":19,"201":1} |
| all return the same booking id | PASS | 1 distinct id(s) |
| DB: exactly 1 booking row | PASS | bookings=1 |

**Result: ALL INVARIANTS PASS**
