import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { signToken } from '../src/lib/jwt.js';
import { api, db, makeUser, truncateAll } from './helpers.js';

beforeEach(truncateAll);
afterAll(() => db.destroy());

describe('auth', () => {
  it('registers a customer, logs in and reads /me', async () => {
    const reg = await api('POST', '/api/v1/auth/register', {
      body: { name: 'Ana', email: 'Ana@Example.com', password: 'password123' },
    });
    expect(reg.status).toBe(201);
    expect(reg.body.user).toMatchObject({ name: 'Ana', email: 'ana@example.com', role: 'CUSTOMER' });
    expect(reg.body.token).toBeTypeOf('string');

    const login = await api('POST', '/api/v1/auth/login', {
      body: { email: 'ANA@example.com', password: 'password123' },
    });
    expect(login.status).toBe(200);

    const me = await api('GET', '/api/v1/auth/me', { token: login.body.token });
    expect(me.status).toBe(200);
    expect(me.body.email).toBe('ana@example.com');
    expect(me.body).not.toHaveProperty('password_hash');
  });

  it('rejects a duplicate email with 409', async () => {
    const body = { name: 'A', email: 'dup@example.com', password: 'password123' };
    expect((await api('POST', '/api/v1/auth/register', { body })).status).toBe(201);
    const again = await api('POST', '/api/v1/auth/register', { body: { ...body, email: 'DUP@example.com' } });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('EMAIL_TAKEN');
  });

  it('validates the body with zod (400 VALIDATION_ERROR)', async () => {
    const res = await api('POST', '/api/v1/auth/register', {
      body: { name: '', email: 'not-an-email', password: 'short' },
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(res.body.details.map((d: any) => d.path).sort()).toEqual(['email', 'name', 'password']);
  });

  it('gives the same 401 for an unknown email and a wrong password', async () => {
    await makeUser('known@example.com');
    const wrong = await api('POST', '/api/v1/auth/login', {
      body: { email: 'known@example.com', password: 'wrongpassword' },
    });
    const unknown = await api('POST', '/api/v1/auth/login', {
      body: { email: 'nobody@example.com', password: 'wrongpassword' },
    });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
    expect(wrong.body.code).toBe('INVALID_CREDENTIALS');
  });

  it('returns 401 without a token or with an invalid one', async () => {
    expect((await api('GET', '/api/v1/auth/me')).status).toBe(401);
    expect((await api('GET', '/api/v1/auth/me', { token: 'garbage' })).status).toBe(401);
    const forged = await signToken('00000000-0000-0000-0000-000000000000', 'CUSTOMER');
    expect((await api('GET', '/api/v1/auth/me', { token: forged })).status).toBe(401);
  });

  it('serves the OpenAPI spec with a Bearer scheme', async () => {
    const res = await api('GET', '/api/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.components.securitySchemes.Bearer).toMatchObject({ type: 'http', scheme: 'bearer' });
    const paths = Object.entries(res.body.paths).flatMap(([p, ops]: [string, any]) =>
      Object.keys(ops).map((m) => `${m.toUpperCase()} ${p}`),
    );
    expect(paths.sort()).toEqual(
      [
        'POST /api/v1/auth/register',
        'POST /api/v1/auth/login',
        'GET /api/v1/auth/me',
        'GET /api/v1/events',
        'GET /api/v1/events/{id}',
        'GET /api/v1/events/{id}/seats',
        'POST /api/v1/events/{id}/seats/{seatId}/lock',
        'DELETE /api/v1/events/{id}/seats/{seatId}/lock',
        'POST /api/v1/events/{id}/checkout',
        'GET /api/v1/my/bookings',
        'POST /api/v1/bookings/{id}/cancel',
        'GET /api/v1/organizer/events',
        'POST /api/v1/organizer/events',
        'POST /api/v1/organizer/events/{id}/promos',
        'POST /api/v1/organizer/events/{id}/cancel',
        'GET /api/v1/organizer/events/{id}/report',
        'GET /api/health',
      ].sort(),
    );
  });
});
