import { db } from '../../db/knex.js';
import { AppError, notFound } from '../../lib/errors.js';
import { CANCEL_CUTOFF_HOURS, REFUND_HOLD_HOURS, userCancelRefund } from '../../lib/money.js';
import { invalidateSeatMap } from '../seats/service.js';
import { toBookingDto } from './dto.js';
import * as repo from './repo.js';

const bookingNotFound = () => notFound('BOOKING_NOT_FOUND', 'Booking not found');

export async function myBookings(userId: string) {
  return (await repo.findBookings(db, { userId })).map(toBookingDto);
}

/** Customer cancels a whole booking: 90% of total_paid back, until 12 h before the event. */
export async function cancelBooking(bookingId: string, userId: string) {
  const eventId = await repo.bookingEventId(bookingId, userId);
  if (!eventId) throw bookingNotFound();

  await db.transaction(async (trx) => {
    // Same lock order as checkout: event first, then the booking.
    const { rows } = await trx.raw(
      `SELECT now() >= starts_at - make_interval(hours => ?) AS closed FROM events WHERE id = ? FOR SHARE`,
      [CANCEL_CUTOFF_HOURS, eventId],
    );
    const booking = await repo.lockOwnBooking(trx, bookingId, userId);
    if (!booking) throw bookingNotFound();
    if (booking.status === 'REFUNDED') return; // idempotent: never refund twice
    if (rows[0].closed) {
      throw new AppError(
        422,
        'CANCEL_NOT_ALLOWED',
        `Bookings can only be cancelled up to ${CANCEL_CUTOFF_HOURS} hours before the event`,
      );
    }
    await repo.markUserCancelled(trx, bookingId, userCancelRefund(booking.total_paid));
    await repo.releaseBookingSeats(trx, [bookingId], REFUND_HOLD_HOURS);
  });
  invalidateSeatMap(eventId);

  return toBookingDto(await repo.findBooking(db, bookingId));
}
