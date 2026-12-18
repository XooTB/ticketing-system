import { db } from '../../db/knex.js';

// `bookable` is computed with the DB clock.
export const EVENT_COLUMNS = `
  e.id, e.organizer_id, e.title, e.venue, e.starts_at, e.status, e.cancelled_at,
  e.vip_price, e.regular_price, (e.status = 'PUBLISHED' AND e.starts_at > now()) AS bookable`;

export type EventRow = {
  id: string;
  organizer_id: string;
  title: string;
  venue: string;
  starts_at: Date;
  status: 'PUBLISHED' | 'CANCELLED';
  cancelled_at: Date | null;
  vip_price: number;
  regular_price: number;
  bookable: boolean;
};

export async function listEvents(): Promise<EventRow[]> {
  const { rows } = await db.raw(
    `SELECT ${EVENT_COLUMNS} FROM events e
     ORDER BY (e.status = 'PUBLISHED' AND e.starts_at > now()) DESC, e.starts_at ASC`,
  );
  return rows;
}

export async function findEvent(id: string): Promise<EventRow | undefined> {
  const { rows } = await db.raw(`SELECT ${EVENT_COLUMNS} FROM events e WHERE e.id = ?`, [id]);
  return rows[0];
}
