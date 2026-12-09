import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { prisma } from '../../lib/prisma.js';
import { toRepositoryDTO } from '../repositories/repositories.service.js';

export const dashboardRouter = Router();

dashboardRouter.get('/', requireAuth, async (req, res) => {
  const userId = req.user.id;
  const weekAgo = new Date(Date.now() - 7 * 864e5);

  const [repoAgg, readyCount, conversationCount, questionsThisWeek, recent, jobs, accounts] = await Promise.all([
    prisma.repository.aggregate({ where: { userId }, _count: true, _sum: { fileCount: true, chunkCount: true } }),
    prisma.repository.count({ where: { userId, status: 'READY' } }),
    prisma.conversation.count({ where: { userId } }),
    prisma.message.count({ where: { role: 'USER', createdAt: { gte: weekAgo }, conversation: { userId } } }),
    prisma.repository.findMany({
      where: { userId, lastAccessedAt: { not: null } },
      orderBy: { lastAccessedAt: 'desc' },
      take: 4,
      include: { _count: { select: { conversations: true } } },
    }),
    prisma.indexingJob.findMany({
      where: { repository: { userId } },
      orderBy: { createdAt: 'desc' },
      take: 6,
      include: { repository: { select: { id: true, fullName: true } } },
    }),
    prisma.gitHubAccount.count({ where: { userId } }),
  ]);

  res.json({
    stats: {
      repositories: repoAgg._count,
      readyRepositories: readyCount,
      filesIndexed: repoAgg._sum.fileCount ?? 0,
      chunksIndexed: repoAgg._sum.chunkCount ?? 0,
      conversations: conversationCount,
      questionsThisWeek,
      githubAccounts: accounts,
    },
    recentRepositories: recent.map(toRepositoryDTO),
    activity: jobs.map((j) => ({
      id: j.id,
      repository: j.repository,
      status: j.status,
      mode: j.mode,
      phase: j.phase,
      processedFiles: j.processedFiles,
      totalFiles: j.totalFiles,
      totalChunks: j.totalChunks,
      error: j.error,
      createdAt: j.createdAt,
      finishedAt: j.finishedAt,
    })),
  });
});
