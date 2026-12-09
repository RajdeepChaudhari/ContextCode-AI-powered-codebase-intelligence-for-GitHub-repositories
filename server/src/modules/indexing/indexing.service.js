import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../lib/errors.js';
import { getEmbeddingProvider } from '../ai/embeddings.js';
import { getOwnedRepository } from '../repositories/repositories.service.js';
import { enqueue } from './queue.js';
import { loadStatusSnapshot, publishSnapshot, toJobDTO } from './progress.js';

const ACTIVE = ['QUEUED', 'RUNNING'];

const isUniqueViolation = (err) => err?.code === 'P2002' || /unique constraint/i.test(String(err?.message));

/**
 * Creates a job for a repository, or returns the job already in progress. Safe under concurrent
 * calls: the partial unique index allows one QUEUED/RUNNING job per repository.
 * With `whenBusy: 'defer'` (webhooks), a request that arrives while a job is running sets
 * `syncRequested`, and the queue starts another run when the current one finishes, so a push
 * landing mid-index is never lost.
 */
export async function requestIndexing(repositoryId, { trigger = 'manual', whenBusy = 'join' } = {}) {
  const active = await prisma.indexingJob.findFirst({ where: { repositoryId, status: { in: ACTIVE } } });
  if (active) {
    if (whenBusy === 'defer' && active.status === 'RUNNING') {
      await prisma.repository.update({ where: { id: repositoryId }, data: { syncRequested: true } });
      return { job: toJobDTO(active), created: false, deferred: true };
    }
    return { job: toJobDTO(active), created: false };
  }

  const hasSnapshot = (await prisma.repositoryFile.count({ where: { repositoryId } })) > 0;
  let job;
  try {
    job = await prisma.indexingJob.create({
      data: { repositoryId, status: 'QUEUED', phase: 'queued', mode: hasSnapshot ? 'INCREMENTAL' : 'FULL', trigger },
    });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const winner = await prisma.indexingJob.findFirst({ where: { repositoryId, status: { in: ACTIVE } } });
    if (winner) return { job: toJobDTO(winner), created: false };
    throw err;
  }
  await prisma.repository.update({ where: { id: repositoryId }, data: { status: 'QUEUED', statusMessage: null, syncRequested: false } });
  await publishSnapshot(repositoryId);
  enqueue(job.id);
  return { job: toJobDTO(job), created: true };
}

/** User-initiated index / re-index / sync (incremental when a snapshot exists). */
export async function startIndexing(userId, repositoryId) {
  const repo = await getOwnedRepository(userId, repositoryId);
  getEmbeddingProvider(); // throws AI_NOT_CONFIGURED when Gemini is not set up
  if (!repo.githubAccountId) {
    throw new AppError(409, 'This repository is not linked to a connected GitHub account.', { code: 'GITHUB_NOT_CONNECTED' });
  }
  return requestIndexing(repositoryId, { trigger: 'manual' });
}

export async function getIndexStatus(userId, repositoryId) {
  await getOwnedRepository(userId, repositoryId);
  return loadStatusSnapshot(repositoryId);
}

export async function listFiles(userId, repositoryId) {
  await getOwnedRepository(userId, repositoryId);
  const files = await prisma.repositoryFile.findMany({
    where: { repositoryId },
    orderBy: { path: 'asc' },
    select: { id: true, path: true, language: true, sizeBytes: true, lineCount: true, commitSha: true, _count: { select: { chunks: true } } },
  });
  return files.map(({ _count, ...f }) => ({ ...f, chunkCount: _count.chunks }));
}
