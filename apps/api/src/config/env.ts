import dotenv from 'dotenv';
import path from 'path';
import { z } from 'zod';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).optional(),
  JWT_SECRET: z.string().min(16).default('dev-only-jwt-secret-change-in-production'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD: z.string().min(8).optional(),
  ADMIN_NAME: z.string().default('Match Admin'),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
  GEMINI_COMMENTARY_MODE: z.enum(['selective', 'all', 'off']).default('selective'),
  GEMINI_COMMENTARY_MIN_INTERVAL_MS: z.coerce.number().int().min(0).max(300_000).default(12000),
  REDIS_URL: z.string().url().optional(),
  VAPID_PUBLIC_KEY: z.string().min(1).optional(),
  VAPID_PRIVATE_KEY: z.string().min(1).optional(),
  VAPID_SUBJECT: z.string().default('mailto:admin@krikbuzz.live'),
  SIMULATOR_ENABLED: z
    .string()
    .default('true')
    .transform((v) => v === 'true' || v === '1'),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(1000).max(3000).default(2500),
});

export type EnvConfig = z.infer<typeof envSchema>;

let cachedEnv: EnvConfig | null = null;

export function getEnv(): EnvConfig {
  if (!cachedEnv) {
    const parsed = envSchema.parse(process.env);
    if (
      parsed.NODE_ENV === 'production' &&
      (!process.env.JWT_SECRET || parsed.JWT_SECRET === 'dev-only-jwt-secret-change-in-production')
    ) {
      throw new Error('JWT_SECRET must be explicitly configured in production');
    }
    cachedEnv = parsed;
  }
  return cachedEnv;
}

export function getAllowedOrigins(): string[] {
  return getEnv()
    .CORS_ORIGIN.split(',')
    .map((o) => o.trim())
    .filter(Boolean);
}
