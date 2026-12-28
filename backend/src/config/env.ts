import dotenv from 'dotenv';
import crypto from 'node:crypto';
import path from 'path';
import { z } from 'zod';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  FRONTEND_URL: z.string().default('http://localhost:5173'),
  BACKEND_PUBLIC_URL: z.string().default('http://localhost:4000'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),

  DATABASE_URL: z.string().min(1),
  DIRECT_URL: z.string().optional(),

  REDIS_URL: z.string().default('redis://localhost:6379'),
  REDIS_HOST: z.string().default('localhost'),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
  REDIS_PASSWORD: z.string().optional().default(''),

  JWT_SECRET: z.string().min(16).default(crypto.randomBytes(32).toString('base64url')),
  JWT_EXPIRES_IN: z.string().default('7d'),
  JWT_REFRESH_SECRET: z.string().min(16).default(crypto.randomBytes(32).toString('base64url')),
  JWT_REFRESH_EXPIRES_IN: z.string().default('30d'),
  TOKEN_ENCRYPTION_KEY: z.string().optional().default(''),
  BCRYPT_ROUNDS: z.coerce.number().int().min(8).max(15).default(10),

  GEMINI_API_KEY: z.string().optional().default(''),
  GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),

  GOOGLE_CLIENT_ID: z.string().optional().default(''),
  GOOGLE_CLIENT_SECRET: z.string().optional().default(''),
  GOOGLE_REDIRECT_URI: z.string().default('http://localhost:4000/api/integrations/gmail/callback'),

  SERPER_API_KEY: z.string().optional().default(''),
  SERPAPI_KEY: z.string().optional().default(''),
  IMPORTYETI_API_KEY: z.string().optional().default(''),
  IMPORTYETI_ENABLED: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  DISCOVERY_MAX_RESULTS_PER_RUN: z.coerce.number().int().positive().default(25),
  DISCOVERY_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
  DISCOVERY_MIN_CONFIDENCE_SCORE: z.coerce.number().int().min(0).max(100).default(60),
  DISCOVERY_MAX_HTML_BYTES: z.coerce.number().int().positive().default(524288),
  DISCOVERY_CLASSIFICATION_BATCH_SIZE: z.coerce.number().int().min(1).max(20).default(8),

  GEI_RECOVERY_SENDER: z.union([z.literal(''), z.string().email()]).default(''),
  EMAIL_DAILY_LIMIT: z.coerce.number().int().positive().default(50),
  EMAIL_RATE_LIMIT_PER_HOUR: z.coerce.number().int().positive().default(15),

  SUPABASE_URL: z.string().optional().default(''),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional().default(''),
  SUPABASE_STORAGE_BUCKET: z.string().default('gei-reports'),
  GEI_REPORT_STORAGE: z.enum(['disk', 'postgres']).default('disk'),
  GEI_FRONTEND_RELEASE: z.enum(['source', 'paper']).default('source'),
  GEI_SERVE_FRONTEND: z.enum(['true', 'false']).default('false'),
  REPORTS_DIR: z.string().default('./storage/reports'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Environment validation failed');
}

export const env = parsed.data;

if (env.NODE_ENV === 'production') {
  const insecureSecrets = [
    !process.env.JWT_SECRET,
    !process.env.JWT_REFRESH_SECRET,
  ];
  if (insecureSecrets.some(Boolean)) {
    throw new Error('Production requires explicitly configured JWT_SECRET and JWT_REFRESH_SECRET');
  }
}

export const integrationAvailability = {
  gemini: Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 0),
  gmail: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.TOKEN_ENCRYPTION_KEY),
  serper: Boolean(env.SERPER_API_KEY && env.SERPER_API_KEY.trim().length > 0),
  serpapi: Boolean(env.SERPAPI_KEY && env.SERPAPI_KEY.trim().length > 0),
  importyeti: Boolean(env.IMPORTYETI_ENABLED && env.IMPORTYETI_API_KEY && env.IMPORTYETI_API_KEY.trim().length > 0),
  supabase: Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY),
};
