import type { Knex } from 'knex';
import { db } from '../../db/knex.js';
import { EVENT_COLUMNS, type EventRow } from '../events/repo.js';

export async function listOwnEvents(organizerId: string): Promise<EventRow[]> {
  const { rows } = await db.raw(
    `SELECT ${EVENT_COLUMNS} FROM events e WHERE e.organizer_id = ? ORDER BY e.starts_at DESC`,
    [organizerId],
  );
  return rows;
}

export async function findOwnEvent(conn: Knex | Knex.Transaction, organizerId: string, eventId: string) {
  const { rows } = await conn.raw(`SELECT ${EVENT_COLUMNS} FROM events e WHERE e.id = ? AND e.organizer_id = ?`, [
    eventId,
    organizerId,
  ]);
  return rows[0] as EventRow | undefined;
}

/** Inserts the event only if startsAt is in the future by the DB clock. */
export async function insertEventIfFuture(
  trx: Knex.Transaction,
  e: { organizerId: string; title: string; venue: string; startsAt: string; vipPrice: number; regularPrice: number },
): Promise<string | undefined> {
  const { rows } = await trx.raw(
    `INSERT INTO events (organizer_id, title, venue, starts_at, vip_price, regular_price)
     SELECT :organizerId, :title, :venue, :startsAt::timestamptz, :vipPrice, :regularPrice
     WHERE :startsAt::timestamptz > now()
     RETURNING id`,
    e,
  );
  return rows[0]?.id;
}

export async function insertPromo(p: {
  eventId: string;
  code: string;
  type: 'PERCENT' | 'FIXED';
  value: number;
  maxUses: number;
  validTo: string | null;
}) {
  const [row] = await db('promo_codes')
    .insert({
      event_id: p.eventId,
      code: p.code,
      type: p.type,
      value: p.value,
      max_uses: p.maxUses,
      valid_to: p.validTo,
    })
    .returning(['id', 'code', 'type', 'value', 'max_uses', 'used_count', 'valid_to', 'active']);
  return row;
}

export async function listPromos(eventId: string) {
  return db('promo_codes')
    .where({ event_id: eventId })
    .orderBy('code')
    .select('id', 'code', 'type', 'value', 'max_uses', 'used_count', 'valid_to', 'active');
}
