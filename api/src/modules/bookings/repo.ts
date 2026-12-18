import type { Knex } from 'knex';
import { db } from '../../db/knex.js';
import { CANCEL_CUTOFF_HOURS } from '../../lib/money.js';

export type BookingRow = {
  id: string;
  event_id: string;
  checkout_id: string;
  status: 'CONFIRMED' | 'REFUNDED';
  subtotal: number;
  discount: number;
  total_paid: number;
  promo_code: string | null;
  refund_amount: number;
  refund_reason: 'USER_CANCELLED' | 'EVENT_CANCELLED' | null;
  refunded_at: Date | null;
  created_at: Date;
  event_title: string;
  event_starts_at: Date;
  event_status: 'PUBLISHED' | 'CANCELLED';
  cancel_deadline: Date;
  cancellable: boolean;
  tickets: {
    id: string;
    ticketCode: string;
    seatId: string;
    row: string;
    number: number;
    tier: 'VIP' | 'REGULAR';
    price: number;
    status: 'ACTIVE' | 'REFUNDED';
  }[];
};

/**
 * Bookings with their event and tickets in one query (tickets via a correlated
 * json_agg, so there is no N+1). The cancel deadline is computed with the DB clock.
 */
export async function findBookings(
  conn: Knex | Knex.Transaction,
  filter: { userId?: string; bookingId?: string; checkoutId?: string },
): Promise<BookingRow[]> {
  const where: string[] = [];
  const params: Record<string, unknown> = { cutoff: CANCEL_CUTOFF_HOURS };
  if (filter.userId) {
    where.push('b.user_id = :userId');
    params.userId = filter.userId;
  }
  if (filter.bookingId) {
    where.push('b.id = :bookingId');
    params.bookingId = filter.bookingId;
  }
  if (filter.checkoutId) {
    where.push('b.checkout_id = :checkoutId');
    params.checkoutId = filter.checkoutId;
  }

  const { rows } = await conn.raw(
    `SELECT b.id, b.event_id, b.checkout_id, b.status, b.subtotal, b.discount, b.total_paid,
            p.code AS promo_code, b.refund_amount, b.refund_reason, b.refunded_at, b.created_at,
            e.title AS event_title, e.starts_at AS event_starts_at, e.status AS event_status,
            e.starts_at - make_interval(hours => :cutoff) AS cancel_deadline,
            (b.status = 'CONFIRMED' AND now() < e.starts_at - make_interval(hours => :cutoff)) AS cancellable,
            (SELECT coalesce(json_agg(json_build_object(
                       'id', t.id, 'ticketCode', t.ticket_code, 'seatId', s.id,
                       'row', s.row_label, 'number', s.seat_number, 'tier', s.tier,
                       'price', t.price, 'status', t.status)
                     ORDER BY s.row_label, s.seat_number), '[]'::json)
             FROM tickets t JOIN seats s ON s.id = t.seat_id
             WHERE t.booking_id = b.id) AS tickets
     FROM bookings b
     JOIN events e ON e.id = b.event_id
     LEFT JOIN promo_codes p ON p.id = b.promo_code_id
     WHERE ${where.join(' AND ')}
     ORDER BY b.created_at DESC, b.id`,
    params,
  );
  return rows;
}

export async function findBooking(conn: Knex | Knex.Transaction, bookingId: string) {
  return (await findBookings(conn, { bookingId }))[0];
}
