// Pure money rules. All amounts are integers in paisa (1 ৳ = 100 paisa).
// Rounding is half-up: floor((x * pct + 50) / 100).

/** Customers can cancel until this many hours before the event starts. */
export const CANCEL_CUTOFF_HOURS = 12;
/** A seat freed by a refund cannot be locked again for this long. */
export const REFUND_HOLD_HOURS = 12;

export const USER_CANCEL_REFUND_PERCENT = 90;
export const PLATFORM_FEE_PERCENT = 10;

export type PromoRule = { type: 'PERCENT' | 'FIXED'; value: number };

/** pct% of amount, rounded half-up. Never more than amount for pct <= 100. */
export function percentOf(amount: number, pct: number): number {
  return Math.floor((amount * pct + 50) / 100);
}

/** Discount for a booking, capped so the total is never negative. */
export function discountFor(subtotal: number, promo: PromoRule | null): number {
  if (!promo) return 0;
  const raw = promo.type === 'PERCENT' ? percentOf(subtotal, promo.value) : promo.value;
  return Math.min(Math.max(raw, 0), subtotal);
}

/** Customer cancellation refund: 90% of what was actually paid. */
export function userCancelRefund(totalPaid: number): number {
  return percentOf(totalPaid, USER_CANCEL_REFUND_PERCENT);
}

/** Platform fee (10% of the kept amount, half-up, once on the total) and the organizer payout. */
export function feeAndPayout(kept: number): { fee: number; payout: number } {
  const fee = percentOf(kept, PLATFORM_FEE_PERCENT);
  return { fee, payout: kept - fee };
}
