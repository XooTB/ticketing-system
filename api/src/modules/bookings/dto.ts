import { userCancelRefund } from '../../lib/money.js';
import type { BookingRow } from './repo.js';

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

export function toBookingDto(b: BookingRow) {
  return {
    id: b.id,
    checkoutId: b.checkout_id,
    event: {
      id: b.event_id,
      title: b.event_title,
      startsAt: iso(b.event_starts_at)!,
      status: b.event_status,
    },
    status: b.status,
    subtotal: b.subtotal,
    discount: b.discount,
    totalPaid: b.total_paid,
    promoCode: b.promo_code,
    refundAmount: b.refund_amount,
    refundReason: b.refund_reason,
    refundedAt: iso(b.refunded_at),
    createdAt: iso(b.created_at)!,
    cancelDeadline: iso(b.cancel_deadline)!,
    cancelRefundIfNow: b.cancellable ? userCancelRefund(b.total_paid) : null,
    tickets: b.tickets,
  };
}

export type BookingDto = ReturnType<typeof toBookingDto>;
