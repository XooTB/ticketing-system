import type { Knex } from 'knex';
import { db } from '../../db/knex.js';
import { EVENT_COLUMNS, type EventRow } from '../events/repo.js';

export async function listOwnEvents(organizerId: string): Promise<EventRow[]> {
  const { rows } = await db.raw(
    `SELECT ${EVENT_COLUMNS} FROM events e WHERE e.organizer_id = ? ORDER BY e.starts_at DESC`,
    [organizerId],
  );
  return rows;
}

export async function findOwnEvent(conn: Knex | Knex.Transaction, organizerId: string, eventId: string) {
  const { rows } = await conn.raw(`SELECT ${EVENT_COLUMNS} FROM events e WHERE e.id = ? AND e.organizer_id = ?`, [
    eventId,
    organizerId,
  ]);
  return rows[0] as EventRow | undefined;
}

/** Inserts the event only if startsAt is in the future by the DB clock. */
export async function insertEventIfFuture(
  trx: Knex.Transaction,
  e: { organizerId: string; title: string; venue: string; startsAt: string; vipPrice: number; regularPrice: number },
): Promise<string | undefined> {
  const { rows } = await trx.raw(
    `INSERT INTO events (organizer_id, title, venue, starts_at, vip_price, regular_price)
     SELECT :organizerId, :title, :venue, :startsAt::timestamptz, :vipPrice, :regularPrice
     WHERE :startsAt::timestamptz > now()
     RETURNING id`,
    e,
  );
  return rows[0]?.id;
}

export async function insertPromo(p: {
  eventId: string;
  code: string;
  type: 'PERCENT' | 'FIXED';
  value: number;
  maxUses: number;
  validTo: string | null;
}) {
  const [row] = await db('promo_codes')
    .insert({
      event_id: p.eventId,
      code: p.code,
      type: p.type,
      value: p.value,
      max_uses: p.maxUses,
      valid_to: p.validTo,
    })
    .returning(['id', 'code', 'type', 'value', 'max_uses', 'used_count', 'valid_to', 'active']);
  return row;
}

export async function listPromos(eventId: string) {
  return db('promo_codes')
    .where({ event_id: eventId })
    .orderBy('code')
    .select('id', 'code', 'type', 'value', 'max_uses', 'used_count', 'valid_to', 'active');
}

/** Locks the organizer's event FOR UPDATE: waits for any checkout on it to finish. */
export async function lockOwnEventForUpdate(trx: Knex.Transaction, organizerId: string, eventId: string) {
  const { rows } = await trx.raw(
    `SELECT id, status, starts_at <= now() AS started FROM events WHERE id = ? AND organizer_id = ? FOR UPDATE`,
    [eventId, organizerId],
  );
  return rows[0] as { id: string; status: 'PUBLISHED' | 'CANCELLED'; started: boolean } | undefined;
}

export async function markEventCancelled(trx: Knex.Transaction, eventId: string) {
  await trx.raw(`UPDATE events SET status = 'CANCELLED', cancelled_at = now() WHERE id = ?`, [eventId]);
}

/** Every CONFIRMED booking -> 100% refund. Bookings the customer already cancelled are untouched. */
export async function refundAllConfirmed(trx: Knex.Transaction, eventId: string) {
  const { rows } = await trx.raw(
    `UPDATE bookings
     SET status = 'REFUNDED', refund_amount = total_paid, refund_reason = 'EVENT_CANCELLED', refunded_at = now()
     WHERE event_id = ? AND status = 'CONFIRMED'
     RETURNING id, refund_amount`,
    [eventId],
  );
  return rows as { id: string; refund_amount: number }[];
}

/** Clears every seat of a cancelled event. Sold seats get the hold so the seat CHECKs stay true. */
export async function releaseAllSeats(trx: Knex.Transaction, eventId: string, holdHours: number) {
  await trx.raw(
    `UPDATE tickets t SET status = 'REFUNDED'
     FROM seats s WHERE s.id = t.seat_id AND s.event_id = ? AND t.status = 'ACTIVE'`,
    [eventId],
  );
  await trx.raw(
    `UPDATE seats
     SET available_from = CASE WHEN status = 'SOLD' THEN now() + make_interval(hours => ?) ELSE available_from END,
         status = 'AVAILABLE', locked_by = NULL, locked_until = NULL, booking_id = NULL
     WHERE event_id = ?`,
    [holdHours, eventId],
  );
}
