import { randomInt } from 'node:crypto';
import type { Knex } from 'knex';

/** Serializes concurrent retries of the same checkout until the transaction ends. */
export async function lockCheckoutKey(trx: Knex.Transaction, userId: string, checkoutId: string) {
  await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`${userId}:${checkoutId}`]);
}

export type CheckoutSeat = { id: string; tier: 'VIP' | 'REGULAR'; held: boolean };

/**
 * Row-locks the requested seats in id order (a fixed order, so two checkouts
 * can never deadlock on each other). `held` is evaluated with the DB clock.
 */
export async function lockSeatsForCheckout(
  trx: Knex.Transaction,
  eventId: string,
  seatIds: string[],
  userId: string,
): Promise<CheckoutSeat[]> {
  const { rows } = await trx.raw(
    `SELECT id, tier,
            (status = 'LOCKED' AND locked_by = :userId AND locked_until > now()) AS held
     FROM seats
     WHERE id = ANY(:seatIds::uuid[]) AND event_id = :eventId
     ORDER BY id
     FOR UPDATE`,
    { eventId, seatIds, userId },
  );
  return rows;
}

export async function eventPrices(trx: Knex.Transaction, eventId: string) {
  return trx('events').where({ id: eventId }).first('vip_price', 'regular_price') as Promise<{
    vip_price: number;
    regular_price: number;
  }>;
}

/**
 * Uses one promo slot atomically. Under concurrency the row lock makes callers
 * take turns, and `used_count < max_uses` is re-checked for each, so the limit
 * can never be passed. Returns undefined when no use was taken.
 */
export async function consumePromo(trx: Knex.Transaction, eventId: string, code: string) {
  const { rows } = await trx.raw(
    `UPDATE promo_codes
     SET used_count = used_count + 1
     WHERE event_id = :eventId AND code = :code AND active
       AND used_count < max_uses
       AND (valid_to IS NULL OR valid_to > now())
     RETURNING id, type, value`,
    { eventId, code },
  );
  return rows[0] as { id: string; type: 'PERCENT' | 'FIXED'; value: number } | undefined;
}

/** Why a promo could not be used: 'invalid' (missing, inactive, expired) or 'exhausted'. */
export async function promoFailureReason(trx: Knex.Transaction, eventId: string, code: string) {
  const { rows } = await trx.raw(
    `SELECT active, (valid_to IS NOT NULL AND valid_to <= now()) AS expired, used_count >= max_uses AS used_up
     FROM promo_codes WHERE event_id = ? AND code = ?`,
    [eventId, code],
  );
  const p = rows[0];
  if (!p || !p.active || p.expired) return 'invalid' as const;
  return p.used_up ? ('exhausted' as const) : ('invalid' as const);
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I

export function newTicketCode(): string {
  let code = '';
  for (let i = 0; i < 8; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

export async function insertBooking(
  trx: Knex.Transaction,
  b: {
    eventId: string;
    userId: string;
    checkoutId: string;
    subtotal: number;
    discount: number;
    promoCodeId: string | null;
  },
): Promise<string> {
  const [row] = await trx('bookings')
    .insert({
      event_id: b.eventId,
      user_id: b.userId,
      checkout_id: b.checkoutId,
      subtotal: b.subtotal,
      discount: b.discount,
      total_paid: b.subtotal - b.discount,
      promo_code_id: b.promoCodeId,
    })
    .returning('id');
  return row.id;
}

export async function insertTickets(
  trx: Knex.Transaction,
  bookingId: string,
  seats: { id: string; price: number }[],
) {
  await trx('tickets').insert(
    seats.map((s) => ({ booking_id: bookingId, seat_id: s.id, price: s.price, ticket_code: newTicketCode() })),
  );
}

export async function markSeatsSold(trx: Knex.Transaction, bookingId: string, seatIds: string[]) {
  await trx.raw(
    `UPDATE seats
     SET status = 'SOLD', booking_id = ?, locked_by = NULL, locked_until = NULL, available_from = NULL
     WHERE id = ANY(?::uuid[])`,
    [bookingId, seatIds],
  );
}
