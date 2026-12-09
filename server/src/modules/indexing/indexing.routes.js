import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { getOwnedRepository } from '../repositories/repositories.service.js';
import * as indexing from './indexing.service.js';
import { loadStatusSnapshot, subscribeProgress } from './progress.js';

const HEARTBEAT_MS = 15_000;

/** Mounted under /api/repositories/:id */
export const indexingRouter = Router({ mergeParams: true });
indexingRouter.post('/index', requireAuth, async (req, res) => {
  const { job, created } = await indexing.startIndexing(req.user.id, req.params.id);
  res.status(created ? 202 : 200).json({ job, created });
});

indexingRouter.get('/index-status', requireAuth, async (req, res) => {
  res.json(await indexing.getIndexStatus(req.user.id, req.params.id));
});

indexingRouter.get('/files', requireAuth, async (req, res) => {
  res.json({ files: await indexing.listFiles(req.user.id, req.params.id) });
});

/**
 * Server-Sent Events: an initial snapshot from the database, then every progress update.
 * EventSource reconnects automatically and gets a fresh snapshot, so clients never drift.
 */
indexingRouter.get('/index-events', requireAuth, async (req, res) => {
  const repositoryId = req.params.id;
  await getOwnedRepository(req.user.id, repositoryId); // 404 for other users, before streaming

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();

  let eventId = 0;
  const send = (event, data) => {
    if (!res.writableEnded) res.write(`id: ${++eventId}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  // Subscribe first so nothing published while the snapshot loads is lost.
  const unsubscribe = subscribeProgress(repositoryId, (payload) => send('progress', payload));
  const heartbeat = setInterval(() => !res.writableEnded && res.write(': ping\n\n'), HEARTBEAT_MS);
  heartbeat.unref?.();
  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
  });

  res.write('retry: 3000\n\n');
  send('snapshot', await loadStatusSnapshot(repositoryId));
});
