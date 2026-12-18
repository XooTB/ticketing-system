import { createMiddleware } from 'hono/factory';
import { db } from '../../db/knex.js';
import { AppError } from '../../lib/errors.js';
import { verifyToken, type Role } from '../../lib/jwt.js';
import type { AppEnv, AuthUser } from '../../lib/router.js';

async function loadUserFromHeader(header: string | undefined): Promise<AuthUser | null> {
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) throw new AppError(401, 'UNAUTHORIZED', 'Invalid authorization header');
  const userId = await verifyToken(token);
  if (!userId) throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired token');
  const user = await db('users').where({ id: userId }).first('id', 'name', 'email', 'role');
  if (!user) throw new AppError(401, 'UNAUTHORIZED', 'User no longer exists');
  return user;
}

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  const user = await loadUserFromHeader(c.req.header('Authorization'));
  if (!user) throw new AppError(401, 'UNAUTHORIZED', 'Login required');
  c.set('user', user);
  await next();
});

/** No token is fine; a bad token is still 401. */
export const optionalAuth = createMiddleware<AppEnv>(async (c, next) => {
  c.set('user', await loadUserFromHeader(c.req.header('Authorization')));
  await next();
});

/** Use after requireAuth. */
export const requireRole = (...roles: Role[]) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const user = c.get('user');
    if (!user || !roles.includes(user.role)) {
      throw new AppError(403, 'FORBIDDEN', `This action needs role: ${roles.join(' or ')}`);
    }
    await next();
  });

/** The signed-in user; only call in routes behind requireAuth. */
export function currentUser(c: { get: (key: 'user') => AuthUser | null }): AuthUser {
  const user = c.get('user');
  if (!user) throw new AppError(401, 'UNAUTHORIZED', 'Login required');
  return user;
}
