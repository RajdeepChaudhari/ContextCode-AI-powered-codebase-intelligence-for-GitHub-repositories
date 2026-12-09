import dotenv from 'dotenv';
import { z } from 'zod';

// Tests use a separate database and keys (server/.env.test). Real env vars always win.
dotenv.config({ path: process.env.NODE_ENV === 'test' ? '.env.test' : '.env', quiet: true });

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  CLIENT_URL: z.string().url().default('http://localhost:5173'),
  SERVER_URL: z.string().url().default('http://localhost:4000'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  TOKEN_ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'TOKEN_ENCRYPTION_KEY must be 32 bytes, base64-encoded'),
  GITHUB_CLIENT_ID: z.string().optional().default(''),
  GITHUB_CLIENT_SECRET: z.string().optional().default(''),
  GITHUB_WEBHOOK_SECRET: z.string().optional().default(''),
  GEMINI_API_KEY: z.string().optional().default(''),
  GEMINI_CHAT_MODEL: z.string().default('gemini-3.8-flash'),
  GEMINI_EMBEDDING_MODEL: z.string().default('gemini-embedding-2'),
  // Comma-separated chat models tried, in order, when GEMINI_CHAT_MODEL cannot answer
  // (daily quota used up, rate limited, overloaded, no first token in time). Empty = no fallback.
  GEMINI_FALLBACK_CHAT_MODEL: z.string().optional().default(''),
  // Reasoning effort for Gemini 3+ chat models. LOW keeps answers fast; DEFAULT leaves the model default.
  GEMINI_THINKING_LEVEL: z.enum(['DEFAULT', 'MINIMAL', 'LOW', 'MEDIUM', 'HIGH']).default('LOW'),
  LOG_LEVEL: z.string().optional(),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  throw new Error(`Invalid environment configuration:\n${issues}\nSee server/.env.example`);
}

export const env = parsed.data;
export const isProd = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
export const features = {
  github: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET),
  ai: Boolean(env.GEMINI_API_KEY),
  webhooks: Boolean(env.GITHUB_WEBHOOK_SECRET),
};
