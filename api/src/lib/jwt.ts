import { sign, verify } from 'hono/jwt';
import { config } from './config.js';

export type Role = 'CUSTOMER' | 'ORGANIZER';

const TOKEN_HOURS = 24;

// Token iat/exp use the app clock: this is auth, not a business rule.
export async function signToken(userId: string, role: Role): Promise<string> {
  const iat = Math.floor(Date.now() / 1000);
  return sign({ sub: userId, role, iat, exp: iat + TOKEN_HOURS * 3600 }, config.jwtSecret, 'HS256');
}

/** Returns the user id, or null when the token is invalid or expired. */
export async function verifyToken(token: string): Promise<string | null> {
  try {
    const payload = await verify(token, config.jwtSecret, 'HS256');
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch {
    return null;
  }
}
