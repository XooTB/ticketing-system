import { describe, expect, it } from 'vitest';
import { discountFor, feeAndPayout, percentOf, userCancelRefund } from '../src/lib/money.js';

describe('discountFor', () => {
  it('returns 0 without a promo', () => {
    expect(discountFor(80000, null)).toBe(0);
  });
  it('rounds percent discounts half-up', () => {
    expect(discountFor(80000, { type: 'PERCENT', value: 10 })).toBe(8000);
    expect(discountFor(5, { type: 'PERCENT', value: 10 })).toBe(1); // 0.5 -> 1
    expect(discountFor(4, { type: 'PERCENT', value: 10 })).toBe(0); // 0.4 -> 0
    expect(discountFor(15, { type: 'PERCENT', value: 10 })).toBe(2); // 1.5 -> 2
    expect(discountFor(333, { type: 'PERCENT', value: 33 })).toBe(110); // 109.89 -> 110
  });
  it('applies a fixed discount', () => {
    expect(discountFor(200000, { type: 'FIXED', value: 100000 })).toBe(100000);
  });
  it('caps the discount at the subtotal, so the total can be 0 but never negative', () => {
    expect(discountFor(80000, { type: 'FIXED', value: 100000 })).toBe(80000);
    expect(discountFor(80000, { type: 'PERCENT', value: 100 })).toBe(80000);
    expect(discountFor(0, { type: 'FIXED', value: 100 })).toBe(0);
  });
  it('never returns a negative discount', () => {
    expect(discountFor(1000, { type: 'FIXED', value: -5 })).toBe(0);
  });
});

describe('userCancelRefund (90%, half-up)', () => {
  it('computes 90% of what was paid', () => {
    expect(userCancelRefund(80000)).toBe(72000);
    expect(userCancelRefund(72000)).toBe(64800);
  });
  it('rounds half-up and never exceeds total paid', () => {
    expect(userCancelRefund(5)).toBe(5); // 4.5 -> 5
    expect(userCancelRefund(1)).toBe(1); // 0.9 -> 1
    expect(userCancelRefund(14)).toBe(13); // 12.6 -> 13
    expect(userCancelRefund(0)).toBe(0);
    for (let x = 0; x < 2000; x++) expect(userCancelRefund(x)).toBeLessThanOrEqual(x);
  });
});

describe('feeAndPayout (10% fee on the kept amount, half-up)', () => {
  it('splits kept money into fee and payout', () => {
    expect(feeAndPayout(100000)).toEqual({ fee: 10000, payout: 90000 });
    expect(feeAndPayout(15)).toEqual({ fee: 2, payout: 13 }); // 1.5 -> 2
    expect(feeAndPayout(14)).toEqual({ fee: 1, payout: 13 }); // 1.4 -> 1
    expect(feeAndPayout(0)).toEqual({ fee: 0, payout: 0 });
  });
  it('percentOf is exact for integers', () => {
    expect(percentOf(123456789, 10)).toBe(12345679);
  });
});
