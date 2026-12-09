import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { env, features } from '../../config/env.js';
import { getUsage, pricingConfigured, pricingTable } from './usage.service.js';

export const usageRouter = Router();
usageRouter.use(requireAuth);

usageRouter.get('/', validate(z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }), 'query'), async (req, res) => {
  res.json(await getUsage(req.user.id, req.validatedQuery));
});

/** What is configured on the server (never the credentials themselves). */
export const systemRouter = Router();
systemRouter.get('/status', requireAuth, (_req, res) => {
  res.json({
    ai: { configured: features.ai, chatModel: env.GEMINI_CHAT_MODEL, embeddingModel: env.GEMINI_EMBEDDING_MODEL },
    github: { configured: features.github, callbackUrl: `${env.SERVER_URL}/api/github/callback` },
    webhooks: { configured: features.webhooks, url: `${env.SERVER_URL}/api/webhooks/github` },
    pricing: { configured: pricingConfigured(), models: Object.keys(pricingTable()) },
  });
});
