import { createRoute, z } from '@hono/zod-openapi';
import { EventIdParam } from '../../lib/schemas.js';
import { BookingSchema } from '../bookings/schemas.js';
import { bearer, errorResponses, jsonBody, jsonResponse, newRouter } from '../../lib/router.js';
import { currentUser, requireAuth, requireRole } from '../auth/middleware.js';
import * as service from './service.js';

const CheckoutBody = z.object({
  checkoutId: z.uuid().openapi({ description: 'Made once per attempt by the client; reuse it on retry.' }),
  seatIds: z
    .array(z.uuid())
    .min(1)
    .max(20)
    .refine((ids) => new Set(ids).size === ids.length, 'seatIds must not contain duplicates'),
  promoCode: z.string().trim().min(1).max(50).optional().openapi({ example: 'WELCOME10' }),
  simulate: z.enum(['success', 'fail']).openapi({ description: 'Mock payment outcome' }),
});

const router = newRouter();

router.openapi(
  createRoute({
    method: 'post',
    path: '/events/{id}/checkout',
    tags: ['Checkout'],
    summary: 'Pay for your locked seats (mock payment)',
    description:
      'Role: CUSTOMER. One transaction. All seats must be locked by you and not expired. ' +
      'A promo use is only counted when payment succeeds. Same checkoutId + same seats returns the ' +
      'existing booking with 200. EVENT_CLOSED, LOCK_EXPIRED and PAYMENT_FAILED carry details.snapshot.',
    security: bearer,
    middleware: [requireAuth, requireRole('CUSTOMER')] as const,
    request: { params: EventIdParam, ...jsonBody(CheckoutBody) },
    responses: {
      201: jsonResponse(BookingSchema, 'Booking created'),
      200: jsonResponse(BookingSchema, 'Same checkoutId retried: the existing booking'),
      ...errorResponses({
        400: ['VALIDATION_ERROR'],
        401: ['UNAUTHORIZED'],
        402: ['PAYMENT_FAILED'],
        403: ['FORBIDDEN'],
        404: ['EVENT_NOT_FOUND'],
        409: ['CHECKOUT_ID_REUSED', 'PROMO_EXHAUSTED'],
        410: ['LOCK_EXPIRED'],
        422: ['EVENT_CLOSED', 'INVALID_SEATS', 'PROMO_INVALID'],
      }),
    },
  }),
  async (c) => {
    const body = c.req.valid('json');
    const { booking, created } = await service.checkout({
      ...body,
      eventId: c.req.valid('param').id,
      userId: currentUser(c).id,
    });
    return created ? c.json(booking, 201) : c.json(booking, 200);
  },
);

export default router;
