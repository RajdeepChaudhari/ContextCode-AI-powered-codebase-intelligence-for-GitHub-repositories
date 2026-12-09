import crypto from 'node:crypto';
import express, { Router } from 'express';
import { env, features } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';
import { logger } from '../../lib/logger.js';
import { AppError, unavailable } from '../../lib/errors.js';
import { requestIndexing } from '../indexing/indexing.service.js';

/**
 * GitHub webhook receiver (configure in the repository: Settings → Webhooks →
 *   Payload URL  {SERVER_URL}/api/webhooks/github
 *   Content type application/json, Secret = GITHUB_WEBHOOK_SECRET, events: "Just the push event").
 *
 * - Every request must carry a valid X-Hub-Signature-256 (HMAC-SHA256 of the raw body);
 *   without a configured secret, webhooks are disabled rather than accepted unsigned.
 * - X-GitHub-Delivery ids are stored with a unique constraint, so redeliveries are no-ops.
 * - A push to an indexed repository's branch starts an incremental re-index of that
 *   repository for every user who imported it. The pipeline re-fetches and re-embeds only files
 *   whose blob changed, removes deleted files, and switches retrieval to the new commit atomically
 *   when the run finalises. A push during a running job is deferred, not dropped.
 */
export function verifySignature(rawBody, header, secret) {
  if (!header || !header.startsWith('sha256=') || !secret) return false;
  const expected = Buffer.from(`sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`);
  const given = Buffer.from(header);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

/** GitHub repository ids are positive integers; anything else is treated as absent. */
const repoIdOf = (payload) => {
  const id = payload?.repository?.id;
  return Number.isSafeInteger(id) && id > 0 ? BigInt(id) : null;
};

const isUniqueViolation = (err) => err?.code === 'P2002' || /unique constraint/i.test(String(err?.message));

/** Files touched by the pushed commits (informational; the pipeline diffs blob SHAs itself). */
function summarizeCommits(commits = []) {
  const added = new Set();
  const modified = new Set();
  const removed = new Set();
  for (const c of commits) {
    c.added?.forEach((p) => added.add(p));
    c.modified?.forEach((p) => modified.add(p));
    c.removed?.forEach((p) => removed.add(p));
  }
  return { added: added.size, modified: modified.size, removed: removed.size };
}

async function handlePush(payload) {
  const githubRepoId = repoIdOf(payload);
  const ref = String(payload.ref ?? '');
  if (payload.deleted) return { outcome: 'ignored', detail: 'branch deleted' };
  if (!githubRepoId) return { outcome: 'ignored', detail: 'no repository id' };

  const repos = await prisma.repository.findMany({ where: { githubRepoId, githubAccountId: { not: null } } });
  if (!repos.length) return { outcome: 'ignored', detail: 'repository not imported' };

  const started = [];
  for (const repo of repos) {
    const branch = repo.indexedBranch ?? repo.defaultBranch;
    if (ref !== `refs/heads/${branch}`) continue;
    // Only keep repositories in sync that the user has chosen to index.
    const everIndexed = repo.lastIndexedAt || (await prisma.indexingJob.count({ where: { repositoryId: repo.id } })) > 0;
    if (!everIndexed) continue;
    await prisma.repository.update({ where: { id: repo.id }, data: { lastWebhookAt: new Date() } });
    const { job, created, deferred } = await requestIndexing(repo.id, { trigger: 'webhook', whenBusy: 'defer' });
    started.push({ repositoryId: repo.id, jobId: job.id, created, deferred: Boolean(deferred) });
  }
  if (!started.length) return { outcome: 'ignored', detail: `no indexed repository tracks ${ref}` };
  return { outcome: 'processed', detail: JSON.stringify({ files: summarizeCommits(payload.commits), jobs: started }) };
}

export const webhooksRouter = Router();

// Raw body: the signature is computed over the exact bytes GitHub sent.
webhooksRouter.post('/github', express.raw({ type: '*/*', limit: '5mb' }), async (req, res) => {
  if (!features.webhooks) throw unavailable('GitHub webhooks are not configured. Set GITHUB_WEBHOOK_SECRET.', 'WEBHOOKS_NOT_CONFIGURED');
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!verifySignature(raw, req.get('x-hub-signature-256'), env.GITHUB_WEBHOOK_SECRET)) {
    logger.warn({ delivery: req.get('x-github-delivery') }, 'Rejected webhook with an invalid signature');
    throw new AppError(401, 'Invalid webhook signature', { code: 'INVALID_SIGNATURE' });
  }

  const event = req.get('x-github-event') ?? 'unknown';
  const deliveryId = req.get('x-github-delivery');
  if (!deliveryId || deliveryId.length > 100) throw new AppError(400, 'Missing or invalid X-GitHub-Delivery header', { code: 'BAD_REQUEST' });

  let payload;
  try {
    payload = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new AppError(400, 'Malformed JSON payload', { code: 'BAD_JSON' });
  }

  // Claim the delivery first: a concurrent or repeated delivery hits the unique constraint.
  let delivery;
  try {
    delivery = await prisma.webhookDelivery.create({
      data: {
        deliveryId,
        event: event.slice(0, 50),
        githubRepoId: repoIdOf(payload),
        ref: typeof payload.ref === 'string' ? payload.ref.slice(0, 255) : null,
        afterSha: typeof payload.after === 'string' ? payload.after.slice(0, 64) : null,
        outcome: 'received',
      },
    });
  } catch (err) {
    if (isUniqueViolation(err)) return res.status(200).json({ ok: true, duplicate: true });
    throw err;
  }

  let result;
  if (event === 'ping') result = { outcome: 'processed', detail: 'ping' };
  else if (event === 'push') result = await handlePush(payload);
  else result = { outcome: 'ignored', detail: `event "${event}" is not handled` };

  await prisma.webhookDelivery.update({ where: { id: delivery.id }, data: result });
  logger.info({ deliveryId, event, ...result }, 'GitHub webhook handled');
  res.status(result.outcome === 'processed' ? 202 : 200).json({ ok: true, outcome: result.outcome, detail: result.detail });
});
