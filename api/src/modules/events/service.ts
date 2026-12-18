import { notFound } from '../../lib/errors.js';
import * as repo from './repo.js';
import type { EventRow } from './repo.js';

export function toEventDto(e: EventRow) {
  return {
    id: e.id,
    title: e.title,
    venue: e.venue,
    startsAt: new Date(e.starts_at).toISOString(),
    status: e.status,
    cancelled: e.status === 'CANCELLED',
    cancelledAt: e.cancelled_at ? new Date(e.cancelled_at).toISOString() : null,
    vipPrice: e.vip_price,
    regularPrice: e.regular_price,
    bookable: e.bookable,
  };
}

export async function list() {
  return (await repo.listEvents()).map(toEventDto);
}

export async function get(id: string) {
  const event = await repo.findEvent(id);
  if (!event) throw notFound('EVENT_NOT_FOUND', 'Event not found');
  return toEventDto(event);
}
