import { describe, expect, it } from 'vitest';
import { buildSnapshot, type RawSeat, type SeatMapData } from '../src/lib/snapshot.js';

const NOW = '2026-01-01T10:00:00.000Z';
const LATER = '2026-01-01T10:05:00.000Z';
const EARLIER = '2026-01-01T09:59:59.000Z';

function seat(over: Partial<RawSeat>): RawSeat {
  return { id: 's', row: 'A', number: 1, tier: 'VIP', effectiveStatus: 'AVAILABLE', lockedBy: null, lockedUntil: null, ...over };
}

function data(seats: RawSeat[]): SeatMapData {
  return { seats, serverNow: NOW, bookable: true };
}

describe('buildSnapshot', () => {
  it('shows my live lock as LOCKED_BY_ME with lockedUntil', () => {
    const snap = buildSnapshot(data([seat({ effectiveStatus: 'LOCKED', lockedBy: 'me', lockedUntil: LATER })]), 'me');
    expect(snap.seats[0]).toEqual({ id: 's', row: 'A', number: 1, tier: 'VIP', status: 'LOCKED_BY_ME', lockedUntil: LATER });
  });

  it("shows someone else's live lock as LOCKED, without lockedUntil or holder", () => {
    const snap = buildSnapshot(data([seat({ effectiveStatus: 'LOCKED', lockedBy: 'other', lockedUntil: LATER })]), 'me');
    expect(snap.seats[0]).toEqual({ id: 's', row: 'A', number: 1, tier: 'VIP', status: 'LOCKED' });
    expect(JSON.stringify(snap)).not.toContain('other');
  });

  it('shows a lock as LOCKED for anonymous users', () => {
    const snap = buildSnapshot(data([seat({ effectiveStatus: 'LOCKED', lockedBy: 'me', lockedUntil: LATER })]), null);
    expect(snap.seats[0].status).toBe('LOCKED');
  });

  it('treats an expired lock as AVAILABLE, even my own', () => {
    const snap = buildSnapshot(data([seat({ effectiveStatus: 'LOCKED', lockedBy: 'me', lockedUntil: EARLIER })]), 'me');
    expect(snap.seats[0]).toEqual({ id: 's', row: 'A', number: 1, tier: 'VIP', status: 'AVAILABLE' });
  });

  it('keeps SOLD (sold, or on the refund hold) as SOLD', () => {
    const snap = buildSnapshot(data([seat({ effectiveStatus: 'SOLD' })]), 'me');
    expect(snap.seats[0].status).toBe('SOLD');
  });

  it('never exposes lockedBy and passes serverNow and bookable through', () => {
    const snap = buildSnapshot(
      { seats: [seat({ effectiveStatus: 'LOCKED', lockedBy: 'x', lockedUntil: LATER })], serverNow: NOW, bookable: false },
      'me',
    );
    expect(snap.serverNow).toBe(NOW);
    expect(snap.bookable).toBe(false);
    expect(snap.seats[0]).not.toHaveProperty('lockedBy');
  });
});
