import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';

export const app = createApp();

export async function resetDb() {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "AiUsageEvent", "WebhookDelivery", "Message", "Conversation", "CodeChunk", "RepositoryFile", "IndexingJob", "Repository", "GitHubAccount", "User" CASCADE',
  );
}

let counter = 0;
/** Registers a user and returns a supertest agent that carries the session cookie. */
export async function createUser(overrides = {}) {
  counter += 1;
  const body = { name: `User ${counter}`, email: `user${counter}-${Date.now()}@example.com`, password: 'Passw0rd!', ...overrides };
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/register').send(body).expect(201);
  return { agent, user: res.body.user, token: res.body.token, password: body.password };
}

export function createRepository(userId, overrides = {}) {
  counter += 1;
  return prisma.repository.create({
    data: {
      userId,
      githubRepoId: BigInt(1000 + counter),
      owner: 'acme',
      name: `repo-${counter}`,
      fullName: `acme/repo-${counter}`,
      defaultBranch: 'main',
      htmlUrl: `https://github.com/acme/repo-${counter}`,
      ...overrides,
    },
  });
}

/** Builds a fetch Response for mocked GitHub calls. */
export const jsonResponse = (data, { status = 200, headers = {} } = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } });
