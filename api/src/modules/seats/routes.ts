import { createRoute, z } from '@hono/zod-openapi';
import { EventIdParam, EventSeatParams, SnapshotSchema } from '../../lib/schemas.js';
import { bearer, errorResponses, jsonResponse, newRouter } from '../../lib/router.js';
import { currentUser, optionalAuth, requireAuth, requireRole } from '../auth/middleware.js';
import * as service from './service.js';

const router = newRouter();

router.openapi(
  createRoute({
    method: 'get',
    path: '/events/{id}/seats',
    tags: ['Seats'],
    summary: 'Seat map snapshot',
    description:
      'Public; the token is optional. With a valid token your own live locks show as LOCKED_BY_ME. ' +
      'Never reveals who holds another lock.',
    security: [{}, ...bearer],
    middleware: [optionalAuth] as const,
    request: { params: EventIdParam },
    responses: {
      200: jsonResponse(SnapshotSchema, 'Snapshot'),
      ...errorResponses({ 400: ['VALIDATION_ERROR'], 401: ['UNAUTHORIZED'], 404: ['EVENT_NOT_FOUND'] }),
    },
  }),
  async (c) => {
    const user = c.get('user');
    c.header('Cache-Control', 'no-store');
    return c.json(await service.getSnapshot(c.req.valid('param').id, user?.id ?? null), 200);
  },
);

const LockResult = z
  .object({
    result: z.literal('LOCKED'),
    seatId: z.uuid(),
    lockedUntil: z.string(),
    snapshot: SnapshotSchema,
  })
  .openapi('LockResult');

router.openapi(
  createRoute({
    method: 'post',
    path: '/events/{id}/seats/{seatId}/lock',
    tags: ['Seats'],
    summary: 'Lock a seat for LOCK_MINUTES',
    description:
      'Role: CUSTOMER. Atomic. Re-locking your own live lock returns the same lockedUntil (no extension). ' +
      '409 carries details.snapshot.',
    security: bearer,
    middleware: [requireAuth, requireRole('CUSTOMER')] as const,
    request: { params: EventSeatParams },
    responses: {
      200: jsonResponse(LockResult, 'Locked'),
      ...errorResponses({
        400: ['VALIDATION_ERROR'],
        401: ['UNAUTHORIZED'],
        403: ['FORBIDDEN'],
        404: ['EVENT_NOT_FOUND', 'SEAT_NOT_FOUND'],
        409: ['SEAT_UNAVAILABLE'],
        422: ['EVENT_CLOSED'],
      }),
    },
  }),
  async (c) => {
    const { id, seatId } = c.req.valid('param');
    c.header('Cache-Control', 'no-store');
    return c.json(await service.lock(id, seatId, currentUser(c).id), 200);
  },
);

const UnlockResult = z
  .object({ result: z.literal('UNLOCKED'), seatId: z.uuid(), snapshot: SnapshotSchema })
  .openapi('UnlockResult');

router.openapi(
  createRoute({
    method: 'delete',
    path: '/events/{id}/seats/{seatId}/lock',
    tags: ['Seats'],
    summary: 'Release your own lock',
    description: 'Role: CUSTOMER. 404 LOCK_NOT_FOUND (with details.snapshot) if you hold no live lock on it.',
    security: bearer,
    middleware: [requireAuth, requireRole('CUSTOMER')] as const,
    request: { params: EventSeatParams },
    responses: {
      200: jsonResponse(UnlockResult, 'Unlocked'),
      ...errorResponses({
        400: ['VALIDATION_ERROR'],
        401: ['UNAUTHORIZED'],
        403: ['FORBIDDEN'],
        404: ['LOCK_NOT_FOUND', 'EVENT_NOT_FOUND'],
      }),
    },
  }),
  async (c) => {
    const { id, seatId } = c.req.valid('param');
    c.header('Cache-Control', 'no-store');
    return c.json(await service.unlock(id, seatId, currentUser(c).id), 200);
  },
);

export default router;
