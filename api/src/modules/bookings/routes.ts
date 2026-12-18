import { createRoute, z } from '@hono/zod-openapi';
import { bearer, errorResponses, jsonResponse, newRouter } from '../../lib/router.js';
import { currentUser, requireAuth, requireRole } from '../auth/middleware.js';
import { BookingSchema } from './schemas.js';
import * as service from './service.js';

const router = newRouter();

router.openapi(
  createRoute({
    method: 'get',
    path: '/my/bookings',
    tags: ['Bookings'],
    summary: 'Your bookings, newest first',
    description: 'Role: CUSTOMER.',
    security: bearer,
    middleware: [requireAuth, requireRole('CUSTOMER')] as const,
    responses: {
      200: jsonResponse(z.array(BookingSchema), 'Your bookings'),
      ...errorResponses({ 401: ['UNAUTHORIZED'], 403: ['FORBIDDEN'] }),
    },
  }),
  async (c) => c.json(await service.myBookings(currentUser(c).id), 200),
);

router.openapi(
  createRoute({
    method: 'post',
    path: '/bookings/{id}/cancel',
    tags: ['Bookings'],
    summary: 'Cancel your booking (90% refund)',
    description:
      'Role: CUSTOMER (booking owner). Refunds 90% of totalPaid, only until 12 hours before the event. ' +
      'Calling it again returns the refunded booking unchanged. Freed seats are held for 12 hours.',
    security: bearer,
    middleware: [requireAuth, requireRole('CUSTOMER')] as const,
    request: { params: z.object({ id: z.uuid().openapi({ param: { name: 'id', in: 'path' } }) }) },
    responses: {
      200: jsonResponse(BookingSchema, 'The refunded booking'),
      ...errorResponses({
        400: ['VALIDATION_ERROR'],
        401: ['UNAUTHORIZED'],
        403: ['FORBIDDEN'],
        404: ['BOOKING_NOT_FOUND'],
        422: ['CANCEL_NOT_ALLOWED'],
      }),
    },
  }),
  async (c) => c.json(await service.cancelBooking(c.req.valid('param').id, currentUser(c).id), 200),
);

export default router;
