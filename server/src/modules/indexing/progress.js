import { EventEmitter } from 'node:events';
import { prisma } from '../../lib/prisma.js';

/**
 * In-process pub/sub for indexing progress, consumed by the SSE endpoint.
 * Single-instance only: running several API instances would need Redis/PG LISTEN.
 */
const bus = new EventEmitter();
bus.setMaxListeners(0);

const channel = (repositoryId) => `repo:${repositoryId}`;

export function publishProgress(repositoryId, payload) {
  bus.emit(channel(repositoryId), payload);
}

export function subscribeProgress(repositoryId, listener) {
  bus.on(channel(repositoryId), listener);
  return () => bus.off(channel(repositoryId), listener);
}

export const TERMINAL_JOB_STATUSES = new Set(['COMPLETED', 'FAILED']);

export const toJobDTO = (j) =>
  j && {
    id: j.id,
    status: j.status,
    mode: j.mode,
    trigger: j.trigger,
    phase: j.phase,
    branch: j.branch,
    commitSha: j.commitSha,
    totalFiles: j.totalFiles,
    processedFiles: j.processedFiles,
    reusedFiles: j.reusedFiles,
    skippedFiles: j.skippedFiles,
    skipReasons: j.skipReasons ?? {},
    totalChunks: j.totalChunks,
    attempts: j.attempts,
    error: j.error,
    nextRetryAt: j.nextRetryAt,
    startedAt: j.startedAt,
    finishedAt: j.finishedAt,
    createdAt: j.createdAt,
  };

export const toRepoStatusDTO = (r) => ({
  id: r.id,
  status: r.status,
  statusMessage: r.statusMessage,
  fileCount: r.fileCount,
  chunkCount: r.chunkCount,
  lastIndexedAt: r.lastIndexedAt,
  indexedBranch: r.indexedBranch,
  embeddingModel: r.embeddingModel,
  lastCommit: r.lastCommitSha
    ? { sha: r.lastCommitSha, message: r.lastCommitMessage, author: r.lastCommitAuthor, date: r.lastCommitDate }
    : null,
});

/** Current repository status + latest job, read from the database (source of truth). */
export async function loadStatusSnapshot(repositoryId) {
  const [repository, job] = await Promise.all([
    prisma.repository.findUnique({ where: { id: repositoryId } }),
    prisma.indexingJob.findFirst({ where: { repositoryId }, orderBy: { createdAt: 'desc' } }),
  ]);
  if (!repository) return null;
  return { repository: toRepoStatusDTO(repository), job: toJobDTO(job) };
}

/** Reads the snapshot from the DB and pushes it to subscribers. */
export async function publishSnapshot(repositoryId) {
  const snapshot = await loadStatusSnapshot(repositoryId);
  if (snapshot) publishProgress(repositoryId, snapshot);
  return snapshot;
}
