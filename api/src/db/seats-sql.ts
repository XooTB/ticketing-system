import type { Knex } from 'knex';

/**
 * Creates the seat grid for an event: rows A, B, C... with seatsPerRow seats each.
 * The first vipRows rows are VIP, the rest REGULAR.
 */
export async function insertSeatGrid(
  trx: Knex | Knex.Transaction,
  eventId: string,
  rows: number,
  seatsPerRow: number,
  vipRows: number,
): Promise<void> {
  await trx.raw(
    `INSERT INTO seats (event_id, row_label, seat_number, tier)
     SELECT :eventId, chr(64 + r), n, CASE WHEN r <= :vipRows THEN 'VIP' ELSE 'REGULAR' END
     FROM generate_series(1, :rows::int) AS r, generate_series(1, :seatsPerRow::int) AS n`,
    { eventId, rows, seatsPerRow, vipRows },
  );
}
