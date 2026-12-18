import { db } from '../../db/knex.js';
import { lockSeconds } from '../../lib/config.js';
import { AppError, notFound } from '../../lib/errors.js';
import { buildSnapshot, type Snapshot } from '../../lib/snapshot.js';
import * as repo from './repo.js';

/** The seat map as seen by one user (null = anonymous). */
export async function getSnapshot(eventId: string, userId: string | null): Promise<Snapshot> {
  const data = await repo.loadSeatMap(eventId);
  if (!data) throw notFound('EVENT_NOT_FOUND', 'Event not found');
  return buildSnapshot(data, userId);
}

export function eventClosed(details?: unknown) {
  return new AppError(422, 'EVENT_CLOSED', 'This event is not open for booking', details);
}

export async function lock(eventId: string, seatId: string, userId: string) {
  const locked = await db.transaction(async (trx) => {
    const event = await repo.lockEventForShare(trx, eventId);
    if (!event) throw notFound('EVENT_NOT_FOUND', 'Event not found');
    if (event.status !== 'PUBLISHED' || !event.open) throw eventClosed();
    return repo.lockSeat(trx, eventId, seatId, userId, lockSeconds());
  });

  if (!locked) {
    if (!(await repo.seatExists(eventId, seatId))) {
      throw notFound('SEAT_NOT_FOUND', 'Seat not found in this event');
    }
    throw new AppError(409, 'SEAT_UNAVAILABLE', 'Sorry, that seat was just taken', {
      snapshot: await getSnapshot(eventId, userId),
    });
  }

  return {
    result: 'LOCKED' as const,
    seatId,
    lockedUntil: new Date(locked.locked_until).toISOString(),
    snapshot: await getSnapshot(eventId, userId),
  };
}

export async function unlock(eventId: string, seatId: string, userId: string) {
  const ok = await repo.unlockSeat(eventId, seatId, userId);
  if (!ok) {
    throw notFound('LOCK_NOT_FOUND', 'You do not hold a live lock on this seat', {
      snapshot: await getSnapshot(eventId, userId),
    });
  }
  return { result: 'UNLOCKED' as const, seatId, snapshot: await getSnapshot(eventId, userId) };
}
