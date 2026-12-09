import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../../middleware/auth.js';
import { authLimiter } from '../../middleware/rateLimit.js';
import { AUTH_COOKIE, authCookieOptions, signAccessToken } from '../../lib/jwt.js';
import * as auth from './auth.service.js';

const email = z.string({ error: 'Email is required' }).trim().toLowerCase().email('Enter a valid email address').max(254);

const registerSchema = z.object({
  name: z.string({ error: 'Name is required' }).trim().min(1, 'Name is required').max(80),
  email,
  password: z
    .string({ error: 'Password is required' })
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password must be at most 128 characters')
    .regex(/[A-Za-z]/, 'Password must contain a letter')
    .regex(/\d/, 'Password must contain a number'),
});

const password = z
  .string({ error: 'Password is required' })
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters')
  .regex(/[A-Za-z]/, 'Password must contain a letter')
  .regex(/\d/, 'Password must contain a number');
const profileSchema = z.object({ name: z.string({ error: 'Name is required' }).trim().min(1, 'Name is required').max(80) });
const passwordSchema = z.object({ currentPassword: z.string().min(1, 'Current password is required').max(128), newPassword: password });
const deleteSchema = z.object({ password: z.string().min(1, 'Password is required').max(128) });

const loginSchema = z.object({ email, password: z.string({ error: 'Password is required' }).min(1, 'Password is required').max(128) });

function issueSession(res, user, status = 200) {
  const token = signAccessToken(user.id);
  res.cookie(AUTH_COOKIE, token, authCookieOptions());
  // Token also returned for non-browser API clients; the SPA relies on the httpOnly cookie.
  res.status(status).json({ user, token });
}

export const authRouter = Router();

authRouter.post('/register', authLimiter, validate(registerSchema), async (req, res) => {
  const user = await auth.register(req.body);
  issueSession(res, user, 201);
});

authRouter.post('/login', authLimiter, validate(loginSchema), async (req, res) => {
  const user = await auth.login(req.body);
  issueSession(res, user);
});

authRouter.post('/logout', (_req, res) => {
  const { maxAge: _ignored, ...opts } = authCookieOptions();
  res.clearCookie(AUTH_COOKIE, opts);
  res.status(204).end();
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

authRouter.patch('/me', requireAuth, validate(profileSchema), async (req, res) => {
  res.json({ user: await auth.updateProfile(req.user.id, req.body) });
});

// Revokes all sessions, then signs this browser back in.
authRouter.post('/password', authLimiter, requireAuth, validate(passwordSchema), async (req, res) => {
  await auth.changePassword(req.user.id, req.body);
  await new Promise((r) => setTimeout(r, 1000 - (Date.now() % 1000) + 5)); // next JWT second, so the new token postdates the revocation
  issueSession(res, req.user);
});

authRouter.post('/sessions/revoke', requireAuth, async (req, res) => {
  await auth.revokeSessions(req.user.id);
  await new Promise((r) => setTimeout(r, 1000 - (Date.now() % 1000) + 5));
  issueSession(res, req.user);
});

authRouter.delete('/me', authLimiter, requireAuth, validate(deleteSchema), async (req, res) => {
  await auth.deleteAccount(req.user.id, req.body);
  const { maxAge: _ignored, ...opts } = authCookieOptions();
  res.clearCookie(AUTH_COOKIE, opts);
  res.status(204).end();
});
