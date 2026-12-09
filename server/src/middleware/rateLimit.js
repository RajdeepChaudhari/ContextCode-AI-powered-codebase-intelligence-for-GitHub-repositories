import rateLimit from 'express-rate-limit';
import { isTest } from '../config/env.js';

const base = {
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => isTest,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many requests, please slow down.' } },
};

export const apiLimiter = rateLimit({ ...base, windowMs: 60_000, limit: 300 });
export const authLimiter = rateLimit({ ...base, windowMs: 15 * 60_000, limit: 20 });
// AI endpoints are the expensive ones; keyed per user when authenticated.
export const aiLimiter = rateLimit({
  ...base,
  windowMs: 60_000,
  limit: 20,
  keyGenerator: (req) => req.user?.id ?? rateLimit.ipKeyGenerator(req.ip),
});
