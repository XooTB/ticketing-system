import { z } from '@hono/zod-openapi';

export const TicketSchema = z.object({
  id: z.uuid(),
  ticketCode: z.string(),
  seatId: z.uuid(),
  row: z.string(),
  number: z.number().int(),
  tier: z.enum(['VIP', 'REGULAR']),
  price: z.number().int().openapi({ description: 'List price in paisa' }),
  status: z.enum(['ACTIVE', 'REFUNDED']),
});

export const BookingSchema = z
  .object({
    id: z.uuid(),
    checkoutId: z.uuid(),
    event: z.object({
      id: z.uuid(),
      title: z.string(),
      startsAt: z.string(),
      status: z.enum(['PUBLISHED', 'CANCELLED']),
    }),
    status: z.enum(['CONFIRMED', 'REFUNDED']),
    subtotal: z.number().int(),
    discount: z.number().int(),
    totalPaid: z.number().int(),
    promoCode: z.string().nullable(),
    refundAmount: z.number().int(),
    refundReason: z.enum(['USER_CANCELLED', 'EVENT_CANCELLED']).nullable(),
    refundedAt: z.string().nullable(),
    createdAt: z.string(),
    cancelDeadline: z.string().openapi({ description: 'starts_at - 12 h' }),
    cancelRefundIfNow: z
      .number()
      .int()
      .nullable()
      .openapi({ description: '90% of totalPaid if cancelled now; null when cancelling is closed' }),
    tickets: z.array(TicketSchema),
  })
  .openapi('Booking');
