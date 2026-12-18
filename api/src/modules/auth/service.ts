import bcrypt from 'bcryptjs';
import { AppError, isUniqueViolation } from '../../lib/errors.js';
import { signToken } from '../../lib/jwt.js';
import type { AuthUser } from '../../lib/router.js';
import * as repo from './repo.js';

const BCRYPT_COST = 10;

function publicUser(u: AuthUser): AuthUser {
  return { id: u.id, name: u.name, email: u.email, role: u.role };
}

export async function register(name: string, email: string, password: string) {
  const hash = await bcrypt.hash(password, BCRYPT_COST);
  try {
    const user = await repo.insertCustomer(name, email.toLowerCase(), hash);
    return { token: await signToken(user.id, user.role), user: publicUser(user) };
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError(409, 'EMAIL_TAKEN', 'This email is already registered');
    throw err;
  }
}

export async function login(email: string, password: string) {
  const user = await repo.findByEmail(email.toLowerCase());
  // Same answer for an unknown email and a wrong password.
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
  }
  return { token: await signToken(user.id, user.role), user: publicUser(user) };
}
