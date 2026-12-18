import { db } from '../../db/knex.js';
import { insertSeatGrid } from '../../db/seats-sql.js';
import { AppError, isUniqueViolation, notFound } from '../../lib/errors.js';
import { toEventDto } from '../events/service.js';
import * as repo from './repo.js';

const eventNotFound = () => notFound('EVENT_NOT_FOUND', 'Event not found');

export async function listOwnEvents(organizerId: string) {
  return (await repo.listOwnEvents(organizerId)).map(toEventDto);
}

export type NewEvent = {
  title: string;
  venue: string;
  startsAt: string;
  vipPrice: number;
  regularPrice: number;
  rows: number;
  seatsPerRow: number;
  vipRows: number;
};

export async function createEvent(organizerId: string, input: NewEvent) {
  const id = await db.transaction(async (trx) => {
    const eventId = await repo.insertEventIfFuture(trx, { organizerId, ...input });
    if (!eventId) throw new AppError(422, 'START_IN_PAST', 'startsAt must be in the future');
    await insertSeatGrid(trx, eventId, input.rows, input.seatsPerRow, input.vipRows);
    return eventId;
  });
  return toEventDto((await repo.findOwnEvent(db, organizerId, id))!);
}

function toPromoDto(p: Awaited<ReturnType<typeof repo.insertPromo>>) {
  return {
    id: p.id,
    code: p.code,
    type: p.type,
    value: p.value,
    maxUses: p.max_uses,
    usedCount: p.used_count,
    validTo: p.valid_to ? new Date(p.valid_to).toISOString() : null,
    active: p.active,
  };
}

export async function addPromo(
  organizerId: string,
  eventId: string,
  input: { code: string; type: 'PERCENT' | 'FIXED'; value: number; maxUses: number; validTo?: string },
) {
  if (!(await repo.findOwnEvent(db, organizerId, eventId))) throw eventNotFound();
  try {
    const promo = await repo.insertPromo({
      eventId,
      code: input.code.trim().toUpperCase(),
      type: input.type,
      value: input.value,
      maxUses: input.maxUses,
      validTo: input.validTo ?? null,
    });
    return toPromoDto(promo);
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError(409, 'PROMO_CODE_TAKEN', 'This event already has that code');
    throw err;
  }
}

export async function listPromos(organizerId: string, eventId: string) {
  if (!(await repo.findOwnEvent(db, organizerId, eventId))) throw eventNotFound();
  return (await repo.listPromos(eventId)).map(toPromoDto);
}
