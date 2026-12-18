import { createRoute, z } from '@hono/zod-openapi';
import { EventIdParam, EventSchema } from '../../lib/schemas.js';
import { bearer, errorResponses, jsonBody, jsonResponse, newRouter } from '../../lib/router.js';
import { currentUser, requireAuth, requireRole } from '../auth/middleware.js';
import * as service from './service.js';

const organizerOnly = [requireAuth, requireRole('ORGANIZER')];

const CreateEventBody = z
  .object({
    title: z.string().trim().min(1).max(200).openapi({ example: 'Spring Gala' }),
    venue: z.string().trim().min(1).max(200).openapi({ example: 'Bashundhara Hall' }),
    startsAt: z.iso.datetime({ offset: true }).openapi({ example: '2027-03-01T18:00:00Z' }),
    vipPrice: z.number().int().positive().openapi({ description: 'paisa', example: 200000 }),
    regularPrice: z.number().int().positive().openapi({ description: 'paisa', example: 80000 }),
    rows: z.number().int().min(1).max(26).openapi({ example: 10 }),
    seatsPerRow: z.number().int().min(1).max(30).openapi({ example: 10 }),
    vipRows: z.number().int().min(0).max(26).openapi({ description: 'The first N rows are VIP', example: 2 }),
  })
  .refine((b) => b.vipRows <= b.rows, { message: 'vipRows cannot exceed rows', path: ['vipRows'] });

const PromoBody = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{1,50}$/, 'Letters, digits, _ and - only (max 50)')
      .openapi({ example: 'SPRING20' }),
    type: z.enum(['PERCENT', 'FIXED']),
    value: z.number().int().positive().openapi({ description: 'PERCENT: 1-100. FIXED: paisa.', example: 20 }),
    maxUses: z.number().int().positive().openapi({ example: 50 }),
    validTo: z.iso.datetime({ offset: true }).optional(),
  })
  .refine((b) => b.type !== 'PERCENT' || b.value <= 100, { message: 'PERCENT value must be 1-100', path: ['value'] });

const PromoSchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    type: z.enum(['PERCENT', 'FIXED']),
    value: z.number().int(),
    maxUses: z.number().int(),
    usedCount: z.number().int(),
    validTo: z.string().nullable(),
    active: z.boolean(),
  })
  .openapi('Promo');

const authErrors = { 401: ['UNAUTHORIZED'], 403: ['FORBIDDEN'] };

const router = newRouter();

router.openapi(
  createRoute({
    method: 'get',
    path: '/organizer/events',
    tags: ['Organizer'],
    summary: 'Your own events',
    description: 'Role: ORGANIZER.',
    security: bearer,
    middleware: organizerOnly,
    responses: { 200: jsonResponse(z.array(EventSchema), 'Your events'), ...errorResponses(authErrors) },
  }),
  async (c) => c.json(await service.listOwnEvents(currentUser(c).id), 200),
);

router.openapi(
  createRoute({
    method: 'post',
    path: '/organizer/events',
    tags: ['Organizer'],
    summary: 'Create an event and its seat grid',
    description: 'Role: ORGANIZER. Rows are labelled A, B, C...; the first vipRows rows are VIP. Max 26 x 30.',
    security: bearer,
    middleware: organizerOnly,
    request: jsonBody(CreateEventBody),
    responses: {
      201: jsonResponse(EventSchema, 'Created'),
      ...errorResponses({ 400: ['VALIDATION_ERROR'], ...authErrors, 422: ['START_IN_PAST'] }),
    },
  }),
  async (c) => c.json(await service.createEvent(currentUser(c).id, c.req.valid('json')), 201),
);

router.openapi(
  createRoute({
    method: 'post',
    path: '/organizer/events/{id}/promos',
    tags: ['Organizer'],
    summary: 'Add a promo code to your event',
    description: 'Role: ORGANIZER (event owner). Codes are stored uppercase and are unique per event.',
    security: bearer,
    middleware: organizerOnly,
    request: { params: EventIdParam, ...jsonBody(PromoBody) },
    responses: {
      201: jsonResponse(PromoSchema, 'Created'),
      ...errorResponses({
        400: ['VALIDATION_ERROR'],
        ...authErrors,
        404: ['EVENT_NOT_FOUND'],
        409: ['PROMO_CODE_TAKEN'],
      }),
    },
  }),
  async (c) =>
    c.json(await service.addPromo(currentUser(c).id, c.req.valid('param').id, c.req.valid('json')), 201),
);

router.openapi(
  createRoute({
    method: 'post',
    path: '/organizer/events/{id}/cancel',
    tags: ['Organizer'],
    summary: 'Cancel your event (everyone gets 100% back)',
    description:
      'Role: ORGANIZER (event owner). Every CONFIRMED booking is refunded 100% of totalPaid. ' +
      'Bookings the customer already cancelled keep their 90% refund. Calling it again returns 200 ' +
      'with refundedBookings = 0.',
    security: bearer,
    middleware: organizerOnly,
    request: { params: EventIdParam },
    responses: {
      200: jsonResponse(
        z.object({ event: EventSchema, refundedBookings: z.number().int(), refundedAmount: z.number().int() }),
        'Cancelled',
      ),
      ...errorResponses({ 400: ['VALIDATION_ERROR'], ...authErrors, 404: ['EVENT_NOT_FOUND'], 422: ['EVENT_CLOSED'] }),
    },
  }),
  async (c) => c.json(await service.cancelEvent(currentUser(c).id, c.req.valid('param').id), 200),
);

const ReportSchema = z
  .object({
    event: EventSchema,
    tiers: z.array(
      z.object({
        tier: z.enum(['VIP', 'REGULAR']),
        total: z.number().int(),
        sold: z.number().int().openapi({ description: 'ACTIVE tickets' }),
        lockedNow: z.number().int(),
        onRefundHold: z.number().int(),
        availableNow: z.number().int(),
      }),
    ),
    money: z.object({
      bookings: z.number().int(),
      confirmedBookings: z.number().int(),
      refundedBookings: z.number().int(),
      gross: z.number().int().openapi({ description: 'Sum of subtotals (paisa)' }),
      discounts: z.number().int(),
      totalPaid: z.number().int(),
      refunded: z.number().int(),
      kept: z.number().int().openapi({ description: 'totalPaid - refunded' }),
      platformFee: z.number().int().openapi({ description: '10% of kept, half-up' }),
      organizerPayout: z.number().int().openapi({ description: 'kept - platformFee' }),
    }),
  })
  .openapi('EventReport');

router.openapi(
  createRoute({
    method: 'get',
    path: '/organizer/events/{id}/report',
    tags: ['Organizer'],
    summary: 'Sales report for your event',
    description:
      'Role: ORGANIZER (event owner). Seats per tier (sold, locked now, on refund hold, available now) and ' +
      'event money: platform fee = 10% of (totalPaid - refunded), rounded half-up once on the total.',
    security: bearer,
    middleware: organizerOnly,
    request: { params: EventIdParam },
    responses: {
      200: jsonResponse(ReportSchema, 'Report'),
      ...errorResponses({ 400: ['VALIDATION_ERROR'], ...authErrors, 404: ['EVENT_NOT_FOUND'] }),
    },
  }),
  async (c) => c.json(await service.report(currentUser(c).id, c.req.valid('param').id), 200),
);

export default router;
