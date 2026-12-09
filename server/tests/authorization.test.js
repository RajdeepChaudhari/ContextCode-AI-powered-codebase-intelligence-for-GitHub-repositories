import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, createRepository, createUser, resetDb } from './helpers.js';
import { prisma } from '../src/lib/prisma.js';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

describe('protected routes', () => {
  it.each([
    ['get', '/api/repositories'],
    ['post', '/api/repositories'],
    ['get', '/api/repositories/abc'],
    ['delete', '/api/repositories/abc'],
    ['get', '/api/dashboard'],
    ['get', '/api/github/status'],
    ['get', '/api/github/repositories'],
    ['get', '/api/github/connect'],
  ])('%s %s requires authentication', async (method, path) => {
    const res = await request(app)[method](path).expect(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });
});

describe('repository tenant isolation', () => {
  it('users only see their own repositories', async () => {
    const alice = await createUser();
    const bob = await createUser();
    const aliceRepo = await createRepository(alice.user.id);
    await createRepository(bob.user.id);

    const res = await alice.agent.get('/api/repositories').expect(200);
    expect(res.body.repositories.map((r) => r.id)).toEqual([aliceRepo.id]);
    expect(res.body.repositories[0].githubRepoId).toBe(String(aliceRepo.githubRepoId));
  });

  it("returns 404 (not 403) for another user's repository and never deletes it", async () => {
    const alice = await createUser();
    const bob = await createUser();
    const aliceRepo = await createRepository(alice.user.id);

    await bob.agent.get(`/api/repositories/${aliceRepo.id}`).expect(404);
    await bob.agent.delete(`/api/repositories/${aliceRepo.id}`).expect(404);
    expect(await prisma.repository.findUnique({ where: { id: aliceRepo.id } })).not.toBeNull();
  });

  it('owner can open (touching lastAccessedAt) and delete with cascade', async () => {
    const alice = await createUser();
    const repo = await createRepository(alice.user.id);
    await prisma.conversation.create({ data: { userId: alice.user.id, repositoryId: repo.id } });

    const res = await alice.agent.get(`/api/repositories/${repo.id}`).expect(200);
    expect(res.body.repository.lastAccessedAt).not.toBeNull();
    expect(res.body.repository.conversationCount).toBe(1);

    await alice.agent.delete(`/api/repositories/${repo.id}`).expect(204);
    expect(await prisma.conversation.count({ where: { repositoryId: repo.id } })).toBe(0);
  });

  it('dashboard aggregates only the current user data', async () => {
    const alice = await createUser();
    const bob = await createUser();
    await createRepository(alice.user.id, { status: 'READY', fileCount: 10, chunkCount: 40 });
    await createRepository(bob.user.id, { status: 'READY', fileCount: 99, chunkCount: 999 });

    const { body } = await alice.agent.get('/api/dashboard').expect(200);
    expect(body.stats).toMatchObject({ repositories: 1, readyRepositories: 1, filesIndexed: 10, chunksIndexed: 40 });
  });
});
