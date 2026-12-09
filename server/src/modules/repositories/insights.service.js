import { prisma } from '../../lib/prisma.js';
import { env, features } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { getAccountClient } from '../github/github.service.js';
import { getOwnedRepository } from './repositories.service.js';
import { toJobDTO } from '../indexing/progress.js';

const durationMs = (j) => (j.startedAt && j.finishedAt ? j.finishedAt.getTime() - j.startedAt.getTime() : null);

/**
 * Repository analytics computed from the indexed snapshot (files and chunks actually stored)
 * and from indexing job history. Nothing is estimated or sampled.
 */
export async function getAnalytics(userId, repositoryId) {
  const repo = await getOwnedRepository(userId, repositoryId);
  const where = { repositoryId };
  const [byLanguage, chunksByLanguage, totals, largest, directories, jobs] = await Promise.all([
    prisma.repositoryFile.groupBy({ by: ['language'], where, _count: { _all: true }, _sum: { sizeBytes: true, lineCount: true } }),
    prisma.codeChunk.groupBy({ by: ['language'], where, _count: { _all: true } }),
    prisma.repositoryFile.aggregate({ where, _count: { _all: true }, _sum: { sizeBytes: true, lineCount: true } }),
    prisma.repositoryFile.findMany({ where, orderBy: { lineCount: 'desc' }, take: 8, select: { id: true, path: true, language: true, lineCount: true, sizeBytes: true } }),
    prisma.$queryRaw`
      SELECT CASE WHEN position('/' in "path") > 0 THEN split_part("path", '/', 1) ELSE '(root)' END AS dir,
             COUNT(*)::int AS files, COALESCE(SUM("lineCount"), 0)::int AS lines
      FROM "RepositoryFile" WHERE "repositoryId" = ${repositoryId}
      GROUP BY 1 ORDER BY files DESC, dir LIMIT 12`,
    prisma.indexingJob.findMany({ where, orderBy: { createdAt: 'desc' }, take: 10 }),
  ]);

  const chunkMap = new Map(chunksByLanguage.map((c) => [c.language, c._count._all]));
  const lastCompleted = jobs.find((j) => j.status === 'COMPLETED');
  return {
    snapshot: {
      commitSha: repo.lastCommitSha,
      branch: repo.indexedBranch,
      indexedAt: repo.lastIndexedAt,
      embeddingModel: repo.embeddingModel,
    },
    totals: {
      files: totals._count._all,
      chunks: await prisma.codeChunk.count({ where }),
      lines: totals._sum.lineCount ?? 0,
      bytes: totals._sum.sizeBytes ?? 0,
      repositorySizeKb: repo.sizeKb,
    },
    languages: byLanguage
      .map((l) => ({
        language: l.language,
        files: l._count._all,
        lines: l._sum.lineCount ?? 0,
        bytes: l._sum.sizeBytes ?? 0,
        chunks: chunkMap.get(l.language) ?? 0,
      }))
      .sort((a, b) => b.lines - a.lines || b.files - a.files),
    directories: directories.map((d) => ({ name: d.dir, files: Number(d.files), lines: Number(d.lines) })),
    largestFiles: largest,
    lastIndexing: lastCompleted
      ? {
          ...toJobDTO(lastCompleted),
          durationMs: durationMs(lastCompleted),
        }
      : null,
    jobs: jobs.map((j) => ({ ...toJobDTO(j), trigger: j.trigger, durationMs: durationMs(j), createdAt: j.createdAt })),
  };
}

/**
 * Compares the indexed snapshot with the branch head on GitHub (one live API call), and reports
 * webhook state. Used for the manual "Sync" flow when webhooks are not set up.
 */
export async function getSyncStatus(userId, repositoryId) {
  const repo = await getOwnedRepository(userId, repositoryId);
  const branch = repo.indexedBranch ?? repo.defaultBranch;
  const [activeJob, lastDelivery] = await Promise.all([
    prisma.indexingJob.findFirst({ where: { repositoryId, status: { in: ['QUEUED', 'RUNNING'] } } }),
    prisma.webhookDelivery.findFirst({ where: { githubRepoId: repo.githubRepoId }, orderBy: { receivedAt: 'desc' } }),
  ]);

  let remote = null;
  let remoteError = null;
  if (!repo.githubAccountId) {
    remoteError = { code: 'GITHUB_NOT_CONNECTED', message: 'This repository is not linked to a connected GitHub account.' };
  } else {
    try {
      const { client } = await getAccountClient(userId, repo.githubAccountId);
      const c = await client.getCommit(repo.fullName, branch);
      remote = { sha: c.sha, message: c.commit?.message?.split('\n')[0] ?? '', author: c.commit?.author?.name ?? null, date: c.commit?.author?.date ?? null };
    } catch (err) {
      remoteError = { code: err instanceof AppError ? err.code : 'GITHUB_ERROR', message: err instanceof AppError ? err.message : 'Could not reach GitHub.' };
    }
  }

  return {
    branch,
    indexedCommitSha: repo.lastCommitSha,
    remote,
    remoteError,
    upToDate: remote && repo.lastCommitSha ? remote.sha === repo.lastCommitSha : null,
    activeJob: activeJob ? toJobDTO(activeJob) : null,
    syncRequested: repo.syncRequested,
    webhook: {
      configured: features.webhooks,
      url: `${env.SERVER_URL}/api/webhooks/github`,
      lastReceivedAt: repo.lastWebhookAt,
      lastDelivery: lastDelivery && { event: lastDelivery.event, outcome: lastDelivery.outcome, receivedAt: lastDelivery.receivedAt },
    },
  };
}
