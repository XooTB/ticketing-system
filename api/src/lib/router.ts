import { OpenAPIHono, z } from '@hono/zod-openapi';
import type { Role } from './jwt.js';

export type AuthUser = { id: string; name: string; email: string; role: Role };
export type AppEnv = { Variables: { user: AuthUser | null } };

/** Every router uses the same hook, so zod errors always become 400 VALIDATION_ERROR. */
export function newRouter() {
  return new OpenAPIHono<AppEnv>({
    defaultHook: (result, c) => {
      if (!result.success) {
        return c.json(
          {
            code: 'VALIDATION_ERROR',
            message: 'Request validation failed',
            details: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
          },
          400,
        );
      }
    },
  });
}

export const ErrorSchema = z
  .object({
    code: z.string().openapi({ example: 'SEAT_UNAVAILABLE' }),
    message: z.string(),
    details: z.any().optional(),
  })
  .openapi('Error');

const STATUS_TEXT: Record<number, string> = {
  400: 'Validation error',
  401: 'Missing or invalid token',
  402: 'Payment failed',
  403: 'Wrong role',
  404: 'Not found',
  409: 'Conflict',
  410: 'Lock expired',
  422: 'Business rule',
};

/** Builds the error part of a route's `responses`, listing the codes for each status. */
export function errorResponses(errors: Partial<Record<400 | 401 | 402 | 403 | 404 | 409 | 410 | 422, string[]>>) {
  const out: Record<string, { description: string; content: { 'application/json': { schema: typeof ErrorSchema } } }> = {};
  for (const [status, codes] of Object.entries(errors)) {
    out[status] = {
      description: `${STATUS_TEXT[Number(status)]}: ${codes!.join(', ')}`,
      content: { 'application/json': { schema: ErrorSchema } },
    };
  }
  return out;
}

export const bearer = [{ Bearer: [] as string[] }];

export function jsonBody<T extends z.ZodType>(schema: T) {
  return { body: { required: true, content: { 'application/json': { schema } } } };
}

export function jsonResponse<T extends z.ZodType>(schema: T, description: string) {
  return { content: { 'application/json': { schema } }, description };
}
