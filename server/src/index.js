import { createApp } from './app.js';
import { env, features } from './config/env.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { recoverJobs, stopQueue } from './modules/indexing/queue.js';

const app = createApp();
const server = app.listen(env.PORT, () => {
  logger.info(`ContextCode API listening on http://localhost:${env.PORT}`);
  if (!features.github) logger.warn('GitHub OAuth not configured (GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET)');
  if (!features.ai) logger.warn('Gemini not configured (GEMINI_API_KEY) — indexing and chat are disabled');
  // Resume jobs interrupted by a crash/restart. Resumption is cheap: finished files are reused.
  recoverJobs().catch((err) => logger.error({ err }, 'Job recovery failed'));
});

async function shutdown(signal) {
  logger.info({ signal }, 'Shutting down');
  stopQueue(); // running jobs stay RUNNING in the DB and are recovered on next boot
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
