import { createRoute, z } from '@hono/zod-openapi';
import { EventIdParam, EventSchema } from '../../lib/schemas.js';
import { errorResponses, jsonResponse, newRouter } from '../../lib/router.js';
import * as service from './service.js';

const router = newRouter();

router.openapi(
  createRoute({
    method: 'get',
    path: '/events',
    tags: ['Events'],
    summary: 'List events',
    description: 'Public. Bookable events first (by start time), then past and cancelled ones.',
    responses: { 200: jsonResponse(z.array(EventSchema), 'Events') },
  }),
  async (c) => c.json(await service.list(), 200),
);

router.openapi(
  createRoute({
    method: 'get',
    path: '/events/{id}',
    tags: ['Events'],
    summary: 'Get one event',
    description: 'Public.',
    request: { params: EventIdParam },
    responses: {
      200: jsonResponse(EventSchema, 'The event'),
      ...errorResponses({ 400: ['VALIDATION_ERROR'], 404: ['EVENT_NOT_FOUND'] }),
    },
  }),
  async (c) => c.json(await service.get(c.req.valid('param').id), 200),
);

export default router;
