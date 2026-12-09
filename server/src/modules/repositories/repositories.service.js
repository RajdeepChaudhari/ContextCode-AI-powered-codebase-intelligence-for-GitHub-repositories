import { prisma } from '../../lib/prisma.js';
import { notFound } from '../../lib/errors.js';
import { getAccountClient, toGitHubRepo } from '../github/github.service.js';

export const toRepositoryDTO = (r) => ({
  id: r.id,
  githubRepoId: String(r.githubRepoId),
  githubAccountId: r.githubAccountId,
  owner: r.owner,
  name: r.name,
  fullName: r.fullName,
  description: r.description,
  defaultBranch: r.defaultBranch,
  language: r.language,
  isPrivate: r.isPrivate,
  htmlUrl: r.htmlUrl,
  sizeKb: r.sizeKb,
  status: r.status,
  statusMessage: r.statusMessage,
  lastCommit: r.lastCommitSha
    ? { sha: r.lastCommitSha, message: r.lastCommitMessage, author: r.lastCommitAuthor, date: r.lastCommitDate }
    : null,
  lastIndexedAt: r.lastIndexedAt,
  indexedBranch: r.indexedBranch,
  embeddingModel: r.embeddingModel,
  fileCount: r.fileCount,
  chunkCount: r.chunkCount,
  lastAccessedAt: r.lastAccessedAt,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  ...(r._count && { conversationCount: r._count.conversations }),
});

/**
 * The single gate for repository access. Returns 404 (not 403) for other users'
 * repositories so their existence is not leaked.
 */
export async function getOwnedRepository(userId, repositoryId, args = {}) {
  const repo = await prisma.repository.findFirst({ where: { id: repositoryId, userId }, ...args });
  if (!repo) throw notFound('Repository not found');
  return repo;
}

export async function listRepositories(userId) {
  const repos = await prisma.repository.findMany({
    where: { userId },
    orderBy: [{ lastAccessedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
    include: { _count: { select: { conversations: true } } },
  });
  return repos.map(toRepositoryDTO);
}

/** Imports (or refreshes) a repository the user's GitHub account can read. Access is verified live. */
export async function importRepository(userId, { githubAccountId, fullName }) {
  const { account, client } = await getAccountClient(userId, githubAccountId);
  const remote = toGitHubRepo(await client.getRepository(fullName));
  const data = {
    githubAccountId: account.id,
    owner: remote.owner,
    name: remote.name,
    fullName: remote.fullName,
    description: remote.description,
    defaultBranch: remote.defaultBranch,
    language: remote.language,
    isPrivate: remote.isPrivate,
    htmlUrl: remote.htmlUrl,
    sizeKb: remote.sizeKb ?? 0,
  };
  const githubRepoId = BigInt(remote.githubRepoId);
  const repo = await prisma.repository.upsert({
    where: { userId_githubRepoId: { userId, githubRepoId } },
    create: { userId, githubRepoId, ...data, lastAccessedAt: new Date() },
    update: data,
  });
  return toRepositoryDTO(repo);
}

export async function getRepository(userId, repositoryId) {
  await getOwnedRepository(userId, repositoryId);
  const repo = await prisma.repository.update({
    where: { id: repositoryId },
    data: { lastAccessedAt: new Date() },
    include: { _count: { select: { conversations: true } } },
  });
  return toRepositoryDTO(repo);
}

export async function deleteRepository(userId, repositoryId) {
  await getOwnedRepository(userId, repositoryId);
  // Files, chunks, conversations, messages and jobs cascade.
  await prisma.repository.delete({ where: { id: repositoryId } });
}
