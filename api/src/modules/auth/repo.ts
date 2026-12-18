import { db } from '../../db/knex.js';
import type { AuthUser } from '../../lib/router.js';

export async function insertCustomer(name: string, email: string, passwordHash: string): Promise<AuthUser> {
  const [user] = await db('users')
    .insert({ name, email, password_hash: passwordHash, role: 'CUSTOMER' })
    .returning(['id', 'name', 'email', 'role']);
  return user;
}

export async function findByEmail(email: string): Promise<(AuthUser & { password_hash: string }) | undefined> {
  return db('users').where({ email }).first('id', 'name', 'email', 'role', 'password_hash');
}
