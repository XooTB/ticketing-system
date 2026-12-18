import type { Knex } from 'knex';
import { db } from '../../db/knex.js';
import type { RawSeat, SeatMapData } from '../../lib/snapshot.js';

export type SeatMapLoad = SeatMapData & { ttlMs: number };

/**
 * Loads the whole seat map in one query. Expiry and refund-hold rules are applied
 * here with the DB clock:
 *  - LOCKED with locked_until <= now()        -> AVAILABLE
 *  - AVAILABLE with available_from > now()     -> SOLD (refund hold)
 * ttl_ms = time until the next thing changes on its own (a lock expires, a hold
 * ends, the event starts), capped at 30 s. Returns null if the event does not exist.
 */
export async function loadSeatMap(eventId: string): Promise<SeatMapLoad | null> {
  const { rows } = await db.raw(
    `SELECT x.*,
            LEAST(30000, GREATEST(0, extract(epoch FROM (x.next_change - now())) * 1000))::int AS ttl_ms
     FROM (
       SELECT s.id, s.row_label AS row, s.seat_number AS number, s.tier,
              CASE
                WHEN s.status = 'SOLD' THEN 'SOLD'
                WHEN s.status = 'LOCKED' AND s.locked_until > now() THEN 'LOCKED'
                WHEN s.status = 'AVAILABLE' AND s.available_from > now() THEN 'SOLD'
                ELSE 'AVAILABLE'
              END AS effective_status,
              CASE WHEN s.status = 'LOCKED' AND s.locked_until > now() THEN s.locked_by END AS locked_by,
              CASE WHEN s.status = 'LOCKED' AND s.locked_until > now() THEN s.locked_until END AS locked_until,
              now() AS server_now,
              (e.status = 'PUBLISHED' AND e.starts_at > now()) AS bookable,
              LEAST(
                min(s.locked_until) FILTER (WHERE s.status = 'LOCKED' AND s.locked_until > now()) OVER (),
                min(s.available_from) FILTER (WHERE s.available_from > now()) OVER (),
                CASE WHEN e.starts_at > now() THEN e.starts_at END
              ) AS next_change
       FROM events e
       LEFT JOIN seats s ON s.event_id = e.id
       WHERE e.id = :eventId
     ) x
     ORDER BY x.row, x.number`,
    { eventId },
  );
  if (rows.length === 0) return null;
  const first = rows[0];
  const seats: RawSeat[] = rows
    .filter((r: any) => r.id !== null)
    .map((r: any) => ({
      id: r.id,
      row: r.row,
      number: r.number,
      tier: r.tier,
      effectiveStatus: r.effective_status,
      lockedBy: r.locked_by,
      lockedUntil: r.locked_until ? new Date(r.locked_until).toISOString() : null,
    }));
  return {
    seats,
    serverNow: new Date(first.server_now).toISOString(),
    bookable: first.bookable,
    // No pending change: next_change is NULL, LEAST(30000, NULL) = 30000.
    ttlMs: first.ttl_ms ?? 30000,
  };
}

/** Locks the event row for the rest of the transaction and tells whether it is open for sales. */
export async function lockEventForShare(trx: Knex.Transaction, eventId: string) {
  const { rows } = await trx.raw(
    `SELECT id, status, starts_at > now() AS open FROM events WHERE id = ? FOR SHARE`,
    [eventId],
  );
  return rows[0] as { id: string; status: string; open: boolean } | undefined;
}

/**
 * Takes the lock in one atomic statement, with no read-then-write. It covers a
 * new lock, taking over an expired lock, and an idempotent re-lock of your own
 * live lock. Concurrent callers serialize on the row lock; when the winner
 * commits, the others re-check the WHERE clause, see LOCKED by someone else
 * and update 0 rows.
 */
export async function lockSeat(
  trx: Knex.Transaction,
  eventId: string,
  seatId: string,
  userId: string,
  lockSeconds: number,
): Promise<{ id: string; locked_until: Date } | undefined> {
  const { rows } = await trx.raw(
    `UPDATE seats s
     SET status       = 'LOCKED',
         locked_by    = :userId,
         -- re-locking your own live lock keeps the original expiry (no extension)
         locked_until = CASE WHEN s.status = 'LOCKED' AND s.locked_by = :userId AND s.locked_until > now()
                             THEN s.locked_until
                             ELSE now() + make_interval(secs => :lockSeconds) END,
         available_from = NULL
     WHERE s.id = :seatId AND s.event_id = :eventId
       AND (
             (s.status = 'AVAILABLE' AND (s.available_from IS NULL OR s.available_from <= now()))
          OR (s.status = 'LOCKED' AND (s.locked_until <= now() OR s.locked_by = :userId))
           )
     RETURNING s.id, s.locked_until`,
    { eventId, seatId, userId, lockSeconds },
  );
  return rows[0];
}

/** Releases the user's own live lock. */
export async function unlockSeat(eventId: string, seatId: string, userId: string): Promise<boolean> {
  const { rows } = await db.raw(
    `UPDATE seats
     SET status = 'AVAILABLE', locked_by = NULL, locked_until = NULL
     WHERE id = :seatId AND event_id = :eventId
       AND status = 'LOCKED' AND locked_by = :userId AND locked_until > now()
     RETURNING id`,
    { eventId, seatId, userId },
  );
  return rows.length === 1;
}

export async function seatExists(eventId: string, seatId: string): Promise<boolean> {
  const row = await db('seats').where({ id: seatId, event_id: eventId }).first('id');
  return row !== undefined;
}
