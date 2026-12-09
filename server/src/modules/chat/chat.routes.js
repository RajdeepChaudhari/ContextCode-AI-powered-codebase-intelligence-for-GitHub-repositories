import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { aiLimiter } from '../../middleware/rateLimit.js';
import { logger } from '../../lib/logger.js';
import * as chat from './chat.service.js';
import { MODES } from '../ai/prompt.js';

const HEARTBEAT_MS = 15_000;

const id = z.string().min(1).max(64);
const titleSchema = z.object({ title: z.string().trim().min(1, 'Title is required').max(120) });
const createSchema = z.object({ title: z.string().trim().max(120).optional() });
const focusSchema = z
  .object({
    fileId: id,
    startLine: z.number().int().positive().optional(),
    endLine: z.number().int().positive().optional(),
  })
  .refine((f) => !f.startLine || !f.endLine || f.startLine <= f.endLine, 'startLine must not be after endLine');
const messageSchema = z
  .object({
    content: z.string().trim().max(8000, 'Message is too long (max 8000 characters)').optional(),
    focus: focusSchema.optional(),
    mode: z.enum(MODES).default('ask'),
  })
  .refine((b) => b.content || b.focus, { message: 'Message content is required', path: ['content'] });
const searchSchema = z.object({
  q: z.string().trim().min(2, 'Search query is too short').max(500),
  limit: z.coerce.number().int().min(1).max(20).default(8),
});

/** Mounted under /api/repositories/:id — repository-scoped workspace endpoints. */
// Auth is per route (not router.use) because this router shares its mount path with others.
export const repositoryChatRouter = Router({ mergeParams: true });

repositoryChatRouter.get('/conversations', requireAuth, async (req, res) => {
  res.json({ conversations: await chat.listConversations(req.user.id, req.params.id) });
});

repositoryChatRouter.post('/conversations', requireAuth, validate(createSchema), async (req, res) => {
  res.status(201).json({ conversation: await chat.createConversation(req.user.id, req.params.id, req.body) });
});

repositoryChatRouter.get('/search', requireAuth, aiLimiter, validate(searchSchema, 'query'), async (req, res) => {
  res.json(await chat.searchRepository(req.user.id, req.params.id, req.validatedQuery));
});

repositoryChatRouter.get('/files/:fileId', requireAuth, async (req, res) => {
  res.json({ file: await chat.getFile(req.user.id, req.params.id, req.params.fileId) });
});

repositoryChatRouter.get('/files/:fileId/related', requireAuth, async (req, res) => {
  res.json(await chat.getRelatedFiles(req.user.id, req.params.id, req.params.fileId));
});

/** Mounted under /api/conversations. */
export const conversationsRouter = Router();
conversationsRouter.use(requireAuth);

conversationsRouter.get('/:conversationId', async (req, res) => {
  res.json(await chat.getConversation(req.user.id, req.params.conversationId));
});

conversationsRouter.patch('/:conversationId', validate(titleSchema), async (req, res) => {
  res.json({ conversation: await chat.renameConversation(req.user.id, req.params.conversationId, req.body.title) });
});

conversationsRouter.delete('/:conversationId', async (req, res) => {
  await chat.deleteConversation(req.user.id, req.params.conversationId);
  res.status(204).end();
});

/**
 * Asks a question (or explains a code selection via `focus`) and streams the answer as SSE
 * over the POST response: start → delta* → citations → done | error.
 * Validation, ownership, index state and retrieval happen first and fail as normal JSON errors.
 */
conversationsRouter.post('/:conversationId/messages', aiLimiter, validate(messageSchema), async (req, res) => {
  const turn = await chat.prepareTurn(req.user.id, req.params.conversationId, req.body);

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();

  let eventId = 0;
  const emit = (event, data) => {
    if (!res.writableEnded && !res.destroyed) res.write(`id: ${++eventId}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  // `res` (not `req`) 'close' fires when the client goes away; req 'close' fires once the body is read.
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) controller.abort();
  });
  const heartbeat = setInterval(() => !res.writableEnded && res.write(': ping\n\n'), HEARTBEAT_MS);
  heartbeat.unref?.();

  try {
    await chat.streamTurn(turn, { signal: controller.signal, emit });
  } catch (err) {
    // Headers are already sent, so the error handler cannot answer: report it in-stream.
    logger.error({ err, conversationId: req.params.conversationId }, 'Chat stream failed');
    emit('error', { code: 'INTERNAL', message: 'Something went wrong while answering. Please try again.' });
  } finally {
    clearInterval(heartbeat);
    if (!res.writableEnded) res.end();
  }
});
