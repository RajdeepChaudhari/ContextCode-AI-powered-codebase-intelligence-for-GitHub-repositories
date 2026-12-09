import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import { env, features, isProd } from './config/env.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { apiLimiter } from './middleware/rateLimit.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { githubRouter } from './modules/github/github.routes.js';
import { repositoriesRouter } from './modules/repositories/repositories.routes.js';
import { dashboardRouter } from './modules/dashboard/dashboard.routes.js';
import { indexingRouter } from './modules/indexing/indexing.routes.js';
import { conversationsRouter, repositoryChatRouter } from './modules/chat/chat.routes.js';
import { webhooksRouter } from './modules/webhooks/webhooks.routes.js';
import { systemRouter, usageRouter } from './modules/usage/usage.routes.js';
import { clientStatic } from './static.js';

export function createApp() {
  const app = express();

  if (isProd) app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          // GitHub avatars are the only third-party resource the SPA loads.
          'img-src': ["'self'", 'data:', 'https://avatars.githubusercontent.com'],
          'connect-src': ["'self'"],
        },
      },
    }),
  );
  app.use(cors({ origin: env.CLIENT_URL, credentials: true }));
  app.use(
    pinoHttp({
      logger,
      serializers: {
        req: (req) => ({ id: req.id, method: req.method, url: req.url }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
      autoLogging: { ignore: (req) => req.url === '/api/health' },
      customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
    }),
  );

  app.get('/api/health', async (_req, res) => {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ok', features });
  });

  app.use('/api', apiLimiter);
  // Webhooks need the raw body for signature verification, so they are mounted before express.json().
  app.use('/api/webhooks', webhooksRouter);
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use('/api/auth', authRouter);
  app.use('/api/github', githubRouter);
  app.use('/api/repositories/:id', indexingRouter);
  app.use('/api/repositories/:id', repositoryChatRouter);
  app.use('/api/repositories', repositoriesRouter);
  app.use('/api/conversations', conversationsRouter);
  app.use('/api/usage', usageRouter);
  app.use('/api/system', systemRouter);
  app.use('/api/dashboard', dashboardRouter);

  // Production: serve the built SPA from the same origin (optional, see CLIENT_DIST_DIR).
  const spa = clientStatic();
  if (spa) app.use(spa);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
