import { createRoute, z } from '@hono/zod-openapi';
import { bearer, errorResponses, jsonBody, jsonResponse, newRouter } from '../../lib/router.js';
import { currentUser, requireAuth } from './middleware.js';
import * as service from './service.js';

export const UserSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    email: z.string(),
    role: z.enum(['CUSTOMER', 'ORGANIZER']),
  })
  .openapi('User');

const AuthResult = z.object({ token: z.string(), user: UserSchema }).openapi('AuthResult');

const RegisterBody = z.object({
  name: z.string().trim().min(1).max(100).openapi({ example: 'Rahim Uddin' }),
  email: z.email().openapi({ example: 'rahim@example.com' }),
  password: z.string().min(8).openapi({ example: 'password123' }),
});

const LoginBody = z.object({
  email: z.email().openapi({ example: 'customer@demo.com' }),
  password: z.string().min(1).openapi({ example: 'password123' }),
});

const router = newRouter();

router.openapi(
  createRoute({
    method: 'post',
    path: '/auth/register',
    tags: ['Auth'],
    summary: 'Register a new customer',
    description: 'Public. Creates a CUSTOMER account and returns a 24 h token.',
    request: jsonBody(RegisterBody),
    responses: {
      201: jsonResponse(AuthResult, 'Registered'),
      ...errorResponses({ 400: ['VALIDATION_ERROR'], 409: ['EMAIL_TAKEN'] }),
    },
  }),
  async (c) => {
    const { name, email, password } = c.req.valid('json');
    return c.json(await service.register(name, email, password), 201);
  },
);

router.openapi(
  createRoute({
    method: 'post',
    path: '/auth/login',
    tags: ['Auth'],
    summary: 'Log in',
    description: 'Public. Returns a 24 h token.',
    request: jsonBody(LoginBody),
    responses: {
      200: jsonResponse(AuthResult, 'Logged in'),
      ...errorResponses({ 400: ['VALIDATION_ERROR'], 401: ['INVALID_CREDENTIALS'] }),
    },
  }),
  async (c) => {
    const { email, password } = c.req.valid('json');
    return c.json(await service.login(email, password), 200);
  },
);

router.openapi(
  createRoute({
    method: 'get',
    path: '/auth/me',
    tags: ['Auth'],
    summary: 'The current user',
    description: 'Role: any logged-in user.',
    security: bearer,
    middleware: [requireAuth] as const,
    responses: {
      200: jsonResponse(UserSchema, 'The current user'),
      ...errorResponses({ 401: ['UNAUTHORIZED'] }),
    },
  }),
  (c) => c.json(currentUser(c), 200),
);

export default router;
