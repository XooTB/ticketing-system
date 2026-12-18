import { createRoute, z } from '@hono/zod-openapi';
import { swaggerUI } from '@hono/swagger-ui';
import { HTTPException } from 'hono/http-exception';
import { logger } from 'hono/logger';
import { db } from './db/knex.js';
import { AppError } from './lib/errors.js';
import { jsonResponse, newRouter } from './lib/router.js';
import authRoutes from './modules/auth/routes.js';
import eventRoutes from './modules/events/routes.js';
import seatRoutes from './modules/seats/routes.js';
import checkoutRoutes from './modules/checkout/routes.js';
import organizerRoutes from './modules/organizer/routes.js';
import bookingRoutes from './modules/bookings/routes.js';

export const app = newRouter();

if (process.env.NODE_ENV !== 'test') app.use('*', logger());

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/health',
    tags: ['Health'],
    summary: 'Health check (API and database)',
    description: 'Public.',
    responses: { 200: jsonResponse(z.object({ status: z.literal('ok') }), 'Healthy') },
  }),
  async (c) => {
    await db.raw('select 1');
    return c.json({ status: 'ok' as const }, 200);
  },
);

app.route('/api/v1', authRoutes);
app.route('/api/v1', eventRoutes);
app.route('/api/v1', seatRoutes);
app.route('/api/v1', checkoutRoutes);
app.route('/api/v1', bookingRoutes);
app.route('/api/v1', organizerRoutes);

app.openAPIRegistry.registerComponent('securitySchemes', 'Bearer', {
  type: 'http',
  scheme: 'bearer',
  bearerFormat: 'JWT',
});
app.doc31('/api/openapi.json', {
  openapi: '3.1.0',
  info: {
    title: 'Event Ticketing API',
    version: '1.0.0',
    description:
      'Seat-lock ticketing. Log in with /auth/login, copy the token, then press "Authorize". ' +
      'Money is in paisa (1 ৳ = 100 paisa).',
  },
});
app.get('/api/docs', swaggerUI({ url: '/api/openapi.json', persistAuthorization: true }));

app.notFound((c) => c.json({ code: 'NOT_FOUND', message: 'Route not found' }, 404));

app.onError((err, c) => {
  if (err instanceof AppError) {
    const body: Record<string, unknown> = { code: err.code, message: err.message };
    if (err.details !== undefined) body.details = err.details;
    return c.json(body, err.status);
  }
  if (err instanceof HTTPException) {
    // e.g. malformed JSON body
    const code = err.status === 400 ? 'VALIDATION_ERROR' : 'HTTP_ERROR';
    return c.json({ code, message: err.message }, err.status);
  }
  console.error(err);
  return c.json({ code: 'INTERNAL_ERROR', message: 'Something went wrong' }, 500);
});
