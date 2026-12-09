import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { randomToken, safeEqual } from '../../lib/crypto.js';
import { env, features, isProd } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import * as github from './github.service.js';

const STATE_COOKIE = 'cc_gh_state';
const stateCookieOptions = { httpOnly: true, secure: isProd, sameSite: 'lax', path: '/api/github', maxAge: 10 * 60_000 };

export const githubRouter = Router();

githubRouter.get('/status', requireAuth, async (req, res) => {
  res.json({ configured: features.github, accounts: await github.listAccounts(req.user.id) });
});

// Browser navigates here (top-level) → redirected to GitHub's consent screen.
githubRouter.get('/connect', requireAuth, (req, res) => {
  if (!features.github) return res.redirect(`${env.CLIENT_URL}/settings?github=error&reason=not_configured`);
  const state = randomToken();
  res.cookie(STATE_COOKIE, state, stateCookieOptions);
  res.redirect(github.authorizeUrl(state));
});

// GitHub redirects back here. Always answers with a redirect to the SPA, never JSON.
githubRouter.get('/callback', async (req, res) => {
  const back = (params) => res.redirect(`${env.CLIENT_URL}/settings?${new URLSearchParams(params)}`);
  const expectedState = req.cookies?.[STATE_COOKIE];
  res.clearCookie(STATE_COOKIE, { path: stateCookieOptions.path });

  try {
    await requireAuth(req, res, () => {}); // throws if the session cookie is missing/invalid
  } catch {
    return res.redirect(`${env.CLIENT_URL}/login?next=/settings`);
  }

  const { code, state, error } = req.query;
  if (error) return back({ github: 'error', reason: String(error).slice(0, 100) });
  if (typeof code !== 'string' || typeof state !== 'string' || !expectedState || !safeEqual(state, expectedState)) {
    return back({ github: 'error', reason: 'invalid_state' });
  }

  try {
    const token = await github.exchangeCode(code);
    const account = await github.connectAccount(req.user.id, token);
    back({ github: 'connected', login: account.login });
  } catch (err) {
    req.log?.warn({ err: err.message }, 'GitHub OAuth callback failed');
    back({ github: 'error', reason: err instanceof AppError ? err.code || 'oauth_failed' : 'oauth_failed' });
  }
});

githubRouter.delete('/accounts/:accountId', requireAuth, async (req, res) => {
  await github.disconnectAccount(req.user.id, req.params.accountId);
  res.status(204).end();
});

const listSchema = z.object({
  accountId: z.string().max(64).optional(),
  q: z.string().trim().max(100).optional(),
});

githubRouter.get('/repositories', requireAuth, validate(listSchema, 'query'), async (req, res) => {
  res.json(await github.listRemoteRepositories(req.user.id, req.validatedQuery));
});
