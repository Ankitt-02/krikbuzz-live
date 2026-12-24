import bcrypt from 'bcryptjs';
import type { PublicUser } from '@krikbuzz/shared';
import * as repo from '../db/repository';
import { getEnv } from '../config/env';
import { signAuthToken } from '../middleware/auth';
import { AppError } from '../utils/errors';

const SALT_ROUNDS = 10;

export interface AuthResponse {
  token: string;
  user: PublicUser;
}

export async function signupFan(input: {
  email: string;
  password: string;
  name: string;
}): Promise<AuthResponse> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const existing = await repo.findUserByEmail(normalizedEmail);
  if (existing) {
    throw new AppError(409, 'An account with this email already exists', 'EMAIL_EXISTS');
  }

  const passwordHash = await bcrypt.hash(input.password, SALT_ROUNDS);
  // Public signup is strictly locked to the 'fan' role
  const user = await repo.createUser({
    email: normalizedEmail,
    passwordHash,
    name: input.name.trim(),
    role: 'fan',
  });

  const token = signAuthToken(user);
  return { token, user };
}

export async function loginUser(input: {
  email: string;
  password: string;
}): Promise<AuthResponse> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const row = await repo.findUserByEmail(normalizedEmail);
  if (!row) {
    throw new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
  }

  const valid = await bcrypt.compare(input.password, row.password_hash);
  if (!valid) {
    throw new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
  }

  const user: PublicUser = {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
  };
  const token = signAuthToken(user);
  return { token, user };
}

export async function bootstrapAdminIfConfigured(): Promise<void> {
  const env = getEnv();
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) return;
  const passwordHash = await bcrypt.hash(env.ADMIN_PASSWORD, SALT_ROUNDS);
  await repo.ensureAdminUser(env.ADMIN_EMAIL, passwordHash, env.ADMIN_NAME);
}
