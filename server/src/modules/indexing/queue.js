import { prisma } from '../../lib/prisma.js';
import { logger } from '../../lib/logger.js';
import { AppError } from '../../lib/errors.js';
import { indexingConfig } from '../../config/indexing.js';
import { JobCancelled, runIndexingJob } from './pipeline.js';
import { publishSnapshot } from './progress.js';

/**
 * In-process job queue. The database is the source of truth: a job only runs after it is
 * atomically claimed (QUEUED → RUNNING), so a duplicate enqueue can never run it twice.
 * On boot, recoverJobs() requeues anything interrupted by a crash or restart.
 */
const pending = [];
const running = new Map(); // jobId → AbortController
const timers = new Set();
let idleWaiters = [];
let stopped = false;

function checkIdle() {
  if (running.size === 0 && pending.length === 0) {
    idleWaiters.forEach((resolve) => resolve());
    idleWaiters = [];
  }
}

/** Resolves once no job is running or waiting to start (scheduled retries excluded). */
export const onIdle = () => new Promise((resolve) => {
  idleWaiters.push(resolve);
  checkIdle();
});

export function enqueue(jobId) {
  if (stopped || running.has(jobId) || pending.includes(jobId)) return;
  pending.push(jobId);
  drain();
}

function drain() {
  while (!stopped && running.size < indexingConfig.jobConcurrency && pending.length) {
    const jobId = pending.shift();
    const controller = new AbortController();
    running.set(jobId, controller);
    runOne(jobId, controller.signal)
      .catch((err) => logger.error({ err, jobId }, 'Indexing runner crashed'))
      .finally(() => {
        running.delete(jobId);
        drain();
        checkIdle();
      });
  }
}

export function scheduleRetry(jobId, delayMs) {
  const timer = setTimeout(() => {
    timers.delete(timer);
    enqueue(jobId);
  }, Math.max(0, delayMs));
  timer.unref?.();
  timers.add(timer);
}

export function isRetryable(err) {
  if (err instanceof AppError) return err.details?.retryable === true;
  // Prisma connectivity / pool timeouts.
  if (typeof err?.code === 'string' && /^P10\d\d$|^P2024$/.test(err.code)) return true;
  return /ECONNRESET|ECONNREFUSED|ETIMEDOUT|fetch failed|socket hang up/i.test(String(err?.message));
}

async function runOne(jobId, signal) {
  const claimed = await prisma.indexingJob.updateMany({
    where: { id: jobId, status: 'QUEUED' },
    data: { status: 'RUNNING', phase: 'starting', startedAt: new Date(), attempts: { increment: 1 }, nextRetryAt: null },
  });
  if (!claimed.count) return; // already taken, finished or deleted

  const job = await prisma.indexingJob.findUnique({ where: { id: jobId } });
  if (!job) return;
  await prisma.repository.updateMany({ where: { id: job.repositoryId }, data: { status: 'INDEXING', statusMessage: null } });
  await publishSnapshot(job.repositoryId);

  try {
    const result = await runIndexingJob(jobId, { signal });
    logger.info({ jobId, repositoryId: job.repositoryId, ...result }, 'Indexing completed');
  } catch (err) {
    await handleFailure(jobId, job.repositoryId, err);
    return;
  }
  await startRequestedSync(job.repositoryId);
}

/** A push arrived while this job ran: index again so the newest commit is picked up. */
async function startRequestedSync(repositoryId) {
  if (stopped) return;
  const repo = await prisma.repository.findUnique({ where: { id: repositoryId }, select: { syncRequested: true } });
  if (!repo?.syncRequested) return;
  // Imported lazily: indexing.service imports this module.
  const { requestIndexing } = await import('./indexing.service.js');
  const { job } = await requestIndexing(repositoryId, { trigger: 'sync' });
  logger.info({ repositoryId, jobId: job.id }, 'Starting follow-up sync requested during the previous run');
}

async function handleFailure(jobId, repositoryId, err) {
  if (err instanceof JobCancelled) {
    logger.info({ jobId }, 'Indexing job cancelled (job or repository removed)');
    return;
  }
  const job = await prisma.indexingJob.findUnique({ where: { id: jobId } });
  if (!job) return;

  const message = err instanceof AppError ? err.message : 'Unexpected error while indexing';
  if (!(err instanceof AppError)) logger.error({ err, jobId }, 'Indexing failed');
  else logger.warn({ code: err.code, jobId, message }, 'Indexing failed');

  if (isRetryable(err) && job.attempts < indexingConfig.maxAttempts && !stopped) {
    const backoff = indexingConfig.retryBaseMs * 2 ** (job.attempts - 1);
    const retryAt = err.details?.retryAt ? new Date(err.details.retryAt).getTime() : 0;
    const delay = Math.max(backoff, retryAt - Date.now());
    const nextRetryAt = new Date(Date.now() + delay);
    await prisma.$transaction([
      prisma.indexingJob.update({ where: { id: jobId }, data: { status: 'QUEUED', phase: 'waiting_retry', error: message, nextRetryAt } }),
      prisma.repository.update({
        where: { id: repositoryId },
        data: { status: 'QUEUED', statusMessage: `Indexing hit a temporary problem and will retry automatically: ${message}` },
      }),
    ]).catch(() => {});
    scheduleRetry(jobId, delay);
  } else {
    // Progress already written is kept: the next run reuses every completed file.
    await prisma.$transaction([
      prisma.indexingJob.update({ where: { id: jobId }, data: { status: 'FAILED', phase: 'failed', error: message, finishedAt: new Date() } }),
      prisma.repository.update({ where: { id: repositoryId }, data: { status: 'FAILED', statusMessage: message } }),
    ]).catch(() => {});
  }
  await publishSnapshot(repositoryId).catch(() => {});
}

/** Boot-time recovery: interrupted RUNNING jobs go back to QUEUED and resume. */
export async function recoverJobs() {
  stopped = false;
  const interrupted = await prisma.indexingJob.updateMany({
    where: { status: 'RUNNING' },
    data: { status: 'QUEUED', phase: 'requeued_after_restart' },
  });
  const queued = await prisma.indexingJob.findMany({ where: { status: 'QUEUED' }, orderBy: { createdAt: 'asc' } });
  for (const job of queued) {
    const wait = job.nextRetryAt ? job.nextRetryAt.getTime() - Date.now() : 0;
    if (wait > 0) scheduleRetry(job.id, wait);
    else enqueue(job.id);
  }
  if (interrupted.count || queued.length) logger.info({ interrupted: interrupted.count, queued: queued.length }, 'Recovered indexing jobs');
  return { interrupted: interrupted.count, queued: queued.length };
}

/** Stops accepting work; running jobs are aborted and will be recovered on next boot. */
export function stopQueue() {
  stopped = true;
  pending.length = 0;
  timers.forEach(clearTimeout);
  timers.clear();
  running.forEach((c) => c.abort());
}

export const queueState = () => ({ running: [...running.keys()], pending: [...pending], scheduled: timers.size, stopped });
