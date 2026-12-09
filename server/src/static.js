import fs from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';
import { logger } from './lib/logger.js';

/**
 * Serves the production React build from the API's origin when CLIENT_DIST_DIR points at it
 * (the Docker image does this). Same origin means the auth cookie, SSE and the CSP all work
 * without cross-site configuration. Unknown non-API GETs fall back to index.html (SPA routes).
 */
export function clientStatic(dir = process.env.CLIENT_DIST_DIR) {
  if (!dir) return null;
  const root = path.resolve(dir);
  const index = path.join(root, 'index.html');
  if (!fs.existsSync(index)) {
    logger.warn({ root }, 'CLIENT_DIST_DIR has no index.html; not serving the client');
    return null;
  }
  const router = Router();
  // Hashed assets are immutable; index.html must always be revalidated.
  router.use('/assets', express.static(path.join(root, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
  router.use(express.static(root, { index: false, maxAge: '1h' }));
  router.get(/^\/(?!api\/).*/, (_req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.sendFile(index);
  });
  return router;
}
