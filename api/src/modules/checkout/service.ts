import type { Knex } from 'knex';
import { db } from '../../db/knex.js';
import { AppError, isUniqueViolation, notFound } from '../../lib/errors.js';
import { discountFor } from '../../lib/money.js';
import { toBookingDto, type BookingDto } from '../bookings/dto.js';
import { findBooking, findBookings } from '../bookings/repo.js';
import { lockEventForShare } from '../seats/repo.js';
import { eventClosed, getSnapshot, invalidateSeatMap } from '../seats/service.js';
import * as repo from './repo.js';

export type CheckoutInput = {
  eventId: string;
  userId: string;
  checkoutId: string;
  seatIds: string[];
  promoCode?: string;
  simulate: 'success' | 'fail';
};

export type CheckoutResult = { booking: BookingDto; created: boolean };

// These errors carry a fresh seat map, built after the rollback.
const WITH_SNAPSHOT = new Set(['EVENT_CLOSED', 'LOCK_EXPIRED', 'PAYMENT_FAILED']);

function sameSeats(a: string[], b: string[]): boolean {
  const sortedB = [...b].sort();
  return a.length === b.length && [...a].sort().every((id, i) => id === sortedB[i]);
}

/** An earlier booking with this checkoutId: return it if it is the same request, else 409. */
async function replay(input: CheckoutInput, conn: Knex | Knex.Transaction = db): Promise<CheckoutResult | null> {
  const [existing] = await findBookings(conn, { userId: input.userId, checkoutId: input.checkoutId });
  if (!existing) return null;
  const seatIds = existing.tickets.map((t) => t.seatId);
  if (existing.event_id !== input.eventId || !sameSeats(seatIds, input.seatIds)) {
    throw new AppError(409, 'CHECKOUT_ID_REUSED', 'This checkoutId was already used for a different order');
  }
  return { booking: toBookingDto(existing), created: false };
}

export async function checkout(input: CheckoutInput): Promise<CheckoutResult> {
  const { eventId, userId } = input;
  const promoCode = input.promoCode?.trim().toUpperCase();

  try {
    const result = await runCheckout(input, promoCode);
    // Only a new booking changed seats; a rolled-back attempt changed nothing.
    if (result.created) invalidateSeatMap(eventId);
    return result;
  } catch (err) {
    // Backstop: a concurrent insert with the same (user_id, checkout_id) won.
    if (isUniqueViolation(err, 'bookings_user_checkout_unique')) {
      const previous = await replay(input);
      if (previous) return previous;
    }
    if (err instanceof AppError && WITH_SNAPSHOT.has(err.code)) {
      err.details = { ...(err.details as object), snapshot: await getSnapshot(eventId, userId) };
    }
    throw err;
  }
}

async function runCheckout(input: CheckoutInput, promoCode: string | undefined): Promise<CheckoutResult> {
  const { eventId, userId, checkoutId, seatIds, simulate } = input;
  // Lock order is always: checkout key -> event -> seats -> promo. No deadlocks.
  return await db.transaction(async (trx) => {
    // 1. Idempotency: retries with the same checkoutId wait here, then see the booking.
    await repo.lockCheckoutKey(trx, userId, checkoutId);
    const previous = await replay(input, trx);
    if (previous) return previous;

    // 2. Event must be open. FOR SHARE blocks an organizer cancel until we finish.
    const event = await lockEventForShare(trx, eventId);
    if (!event) throw notFound('EVENT_NOT_FOUND', 'Event not found');
    if (event.status !== 'PUBLISHED' || !event.open) throw eventClosed();

    // 3. Every seat must be locked by this user, and the lock still live.
    const seats = await repo.lockSeatsForCheckout(trx, eventId, seatIds, userId);
    if (seats.length !== seatIds.length) {
      throw new AppError(422, 'INVALID_SEATS', 'Some seats do not exist in this event');
    }
    const notHeld = seats.filter((s) => !s.held).map((s) => s.id);
    if (notHeld.length > 0) {
      throw new AppError(410, 'LOCK_EXPIRED', 'Your hold on some seats has expired', { seatIds: notHeld });
    }

    // 4. Price from the tier list prices.
    const prices = await repo.eventPrices(trx, eventId);
    const priced = seats.map((s) => ({ id: s.id, price: s.tier === 'VIP' ? prices.vip_price : prices.regular_price }));
    const subtotal = priced.reduce((sum, s) => sum + s.price, 0);

    // 5. Promo: take one use atomically. It is rolled back if anything below fails.
    let promo: Awaited<ReturnType<typeof repo.consumePromo>> = undefined;
    if (promoCode) {
      promo = await repo.consumePromo(trx, eventId, promoCode);
      if (!promo) {
        const reason = await repo.promoFailureReason(trx, eventId, promoCode);
        if (reason === 'exhausted') throw new AppError(409, 'PROMO_EXHAUSTED', 'This promo code has been used up');
        throw new AppError(422, 'PROMO_INVALID', 'This promo code is not valid for this event');
      }
    }
    const discount = discountFor(subtotal, promo ?? null);

    // 6. Mock payment. Throwing rolls back everything, including the promo use; locks stay.
    if (simulate === 'fail') {
      throw new AppError(402, 'PAYMENT_FAILED', 'Payment failed, your seats are still held');
    }

    // 7. Booking, tickets, seats -> SOLD. The partial unique index on tickets is the last guard.
    const bookingId = await repo.insertBooking(trx, {
      eventId,
      userId,
      checkoutId,
      subtotal,
      discount,
      promoCodeId: promo?.id ?? null,
    });
    await repo.insertTickets(trx, bookingId, priced);
    await repo.markSeatsSold(trx, bookingId, seatIds);

    return { booking: toBookingDto(await findBooking(trx, bookingId)), created: true };
  });
}
