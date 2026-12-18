import { z } from '@hono/zod-openapi';

// Shared OpenAPI schemas.

export const EventSchema = z
  .object({
    id: z.uuid(),
    title: z.string(),
    venue: z.string(),
    startsAt: z.string().openapi({ format: 'date-time' }),
    status: z.enum(['PUBLISHED', 'CANCELLED']),
    cancelled: z.boolean(),
    cancelledAt: z.string().nullable(),
    vipPrice: z.number().int().openapi({ description: 'paisa' }),
    regularPrice: z.number().int().openapi({ description: 'paisa' }),
    bookable: z.boolean().openapi({ description: 'PUBLISHED and not started yet (DB clock)' }),
  })
  .openapi('Event');

export const SnapshotSchema = z
  .object({
    serverNow: z.string().openapi({ format: 'date-time' }),
    bookable: z.boolean(),
    seats: z.array(
      z.object({
        id: z.uuid(),
        row: z.string(),
        number: z.number().int(),
        tier: z.enum(['VIP', 'REGULAR']),
        status: z.enum(['AVAILABLE', 'LOCKED', 'LOCKED_BY_ME', 'SOLD']),
        lockedUntil: z.string().optional().openapi({ description: 'Only on LOCKED_BY_ME' }),
      }),
    ),
  })
  .openapi('SeatSnapshot');

export const EventIdParam = z.object({
  id: z.uuid().openapi({ param: { name: 'id', in: 'path' } }),
});

export const EventSeatParams = z.object({
  id: z.uuid().openapi({ param: { name: 'id', in: 'path' } }),
  seatId: z.uuid().openapi({ param: { name: 'seatId', in: 'path' } }),
});
