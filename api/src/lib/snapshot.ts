// Pure functions: turn the shared seat-map rows into one user's view.

export type EffectiveStatus = 'AVAILABLE' | 'LOCKED' | 'SOLD';
export type ViewStatus = 'AVAILABLE' | 'LOCKED' | 'LOCKED_BY_ME' | 'SOLD';

/** One seat as loaded by the seat-map query. Status rules were applied in SQL with now(). */
export type RawSeat = {
  id: string;
  row: string;
  number: number;
  tier: 'VIP' | 'REGULAR';
  effectiveStatus: EffectiveStatus;
  lockedBy: string | null;
  lockedUntil: string | null; // ISO, from the DB
};

export type SeatMapData = {
  seats: RawSeat[];
  serverNow: string; // ISO, DB now() at load time
  bookable: boolean;
};

export type SeatView = {
  id: string;
  row: string;
  number: number;
  tier: 'VIP' | 'REGULAR';
  status: ViewStatus;
  lockedUntil?: string;
};

export type Snapshot = { serverNow: string; bookable: boolean; seats: SeatView[] };

export function buildSnapshot(data: SeatMapData, userId: string | null): Snapshot {
  const now = Date.parse(data.serverNow); // both timestamps come from the DB
  return {
    serverNow: data.serverNow,
    bookable: data.bookable,
    seats: data.seats.map((s) => {
      const base = { id: s.id, row: s.row, number: s.number, tier: s.tier };
      if (s.effectiveStatus === 'LOCKED') {
        const live = s.lockedUntil !== null && Date.parse(s.lockedUntil) > now;
        if (!live) return { ...base, status: 'AVAILABLE' };
        if (userId !== null && s.lockedBy === userId) {
          return { ...base, status: 'LOCKED_BY_ME', lockedUntil: s.lockedUntil! };
        }
        return { ...base, status: 'LOCKED' }; // never say who holds it
      }
      return { ...base, status: s.effectiveStatus };
    }),
  };
}
