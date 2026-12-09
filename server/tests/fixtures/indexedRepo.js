import { vi } from 'vitest';
import { createUser } from '../helpers.js';
import { prisma } from '../../src/lib/prisma.js';
import { encrypt } from '../../src/lib/crypto.js';
import { createMockGitHub, loadFixture } from './mockGitHub.js';

let repoCounter = 0;

/** Routes each mocked GitHub repository by its API path, so several can coexist in one test. */
const routes = new Map();
function installFetch() {
  vi.stubGlobal('fetch', async (url, init) => {
    const path = new URL(String(url)).pathname;
    for (const [prefix, gh] of routes) if (path === prefix || path.startsWith(`${prefix}/`)) return gh.fetch(url, init);
    throw new Error(`Unmocked request: ${url}`);
  });
}
export function resetGitHubRoutes() {
  routes.clear();
}

export async function waitForJob(jobId, timeoutMs = 15_000) {
  const start = Date.now();
  for (;;) {
    const job = await prisma.indexingJob.findUnique({ where: { id: jobId } });
    if (!job || ['COMPLETED', 'FAILED'].includes(job.status)) return job;
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for job ${jobId} (${job.status}/${job.phase})`);
    await new Promise((r) => setTimeout(r, 15));
  }
}

export async function indexRepo(agent, repoId) {
  const res = await agent.post(`/api/repositories/${repoId}/index`);
  if (res.status !== 202) throw new Error(`index start failed: ${res.status} ${JSON.stringify(res.body)}`);
  const job = await waitForJob(res.body.job.id);
  if (job.status !== 'COMPLETED') throw new Error(`index failed: ${job.error}`);
  return job;
}

/**
 * A user with a GitHub account and an imported repository served by an in-memory GitHub,
 * indexed through the real pipeline (with whatever embedding provider the test installed).
 */
export async function createIndexedRepo({ files = loadFixture(), user, index = true } = {}) {
  repoCounter += 1;
  const name = `sample${repoCounter}`;
  const gh = createMockGitHub({ owner: 'octo', name, files });
  routes.set(`/repos/octo/${name}`, gh);
  installFetch();

  const ctx = user ?? (await createUser());
  const account =
    (await prisma.gitHubAccount.findFirst({ where: { userId: ctx.user.id } })) ??
    (await prisma.gitHubAccount.create({
      data: { userId: ctx.user.id, githubUserId: BigInt(500 + repoCounter), login: `octo${repoCounter}`, accessTokenEnc: encrypt('gho_test_token'), scopes: 'repo' },
    }));
  const repo = await prisma.repository.create({
    data: {
      userId: ctx.user.id,
      githubAccountId: account.id,
      githubRepoId: BigInt(9000 + repoCounter),
      owner: 'octo',
      name,
      fullName: `octo/${name}`,
      defaultBranch: 'main',
      htmlUrl: `https://github.com/octo/${name}`,
    },
  });
  if (index) await indexRepo(ctx.agent, repo.id);
  return { ...ctx, gh, repo: await prisma.repository.findUnique({ where: { id: repo.id } }) };
}

/** Reads an SSE body into [{ event, data }]. */
export function parseSse(body) {
  return String(body)
    .split('\n\n')
    .map((frame) => {
      const event = /^event: (.+)$/m.exec(frame)?.[1];
      const data = /^data: (.+)$/m.exec(frame)?.[1];
      return event && data ? { event, data: JSON.parse(data) } : null;
    })
    .filter(Boolean);
}

/** POSTs a chat message and returns { status, events, body } (body is JSON for non-stream errors). */
export async function ask(agent, conversationId, payload) {
  const res = await agent
    .post(`/api/conversations/${conversationId}/messages`)
    .send(typeof payload === 'string' ? { content: payload } : payload)
    .buffer(true)
    .parse((r, cb) => {
      let d = '';
      r.setEncoding('utf8');
      r.on('data', (c) => {
        d += c;
      });
      r.on('end', () => cb(null, d));
    });
  const isStream = String(res.headers['content-type']).startsWith('text/event-stream');
  return { status: res.status, events: isStream ? parseSse(res.body) : [], body: isStream ? null : JSON.parse(res.body || '{}') };
}
