import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app, createUser, resetDb } from './helpers.js';
import { prisma } from '../src/lib/prisma.js';
import { env, features } from '../src/config/env.js';
import { indexingConfig } from '../src/config/indexing.js';
import { ragConfig } from '../src/config/rag.js';
import { setEmbeddingProvider } from '../src/modules/ai/embeddings.js';
import { setGenerationProvider } from '../src/modules/ai/generation.js';
import { setPricing } from '../src/modules/usage/usage.service.js';
import { verifySignature } from '../src/modules/webhooks/webhooks.routes.js';
import { onIdle, recoverJobs, stopQueue } from '../src/modules/indexing/queue.js';
import { clientStatic } from '../src/static.js';
import { createSemanticEmbedder } from './fixtures/fakeEmbeddings.js';
import { createFakeGenerator, promptSources } from './fixtures/fakeGenerator.js';
import { ask, createIndexedRepo, resetGitHubRoutes, waitForJob } from './fixtures/indexedRepo.js';
import { loadFixture } from './fixtures/mockGitHub.js';

const indexingDefaults = { ...indexingConfig };
const ragDefaults = { ...ragConfig };
const SECRET = 'test-webhook-secret';
let embedder;
let generator;

beforeEach(async () => {
  stopQueue();
  await onIdle();
  await resetDb();
  await recoverJobs();
  Object.assign(indexingConfig, indexingDefaults, { retryBaseMs: 20, githubRetryBaseMs: 1 });
  Object.assign(ragConfig, ragDefaults, { minSimilarity: 0.12, relativeWindow: 0.3 });
  embedder = createSemanticEmbedder();
  setEmbeddingProvider(embedder);
  generator = createFakeGenerator({
    model: 'gemini-test-chat',
    respond: (req) => {
      const [s1] = promptSources(req);
      return { chunks: [s1 ? `See [${s1.id}].` : 'Not found.'], usage: true };
    },
  });
  setGenerationProvider(generator);
  setPricing({});
  resetGitHubRoutes();
  env.GITHUB_WEBHOOK_SECRET = SECRET;
  features.webhooks = true;
});
afterEach(() => {
  vi.unstubAllGlobals();
  setEmbeddingProvider(null);
  setGenerationProvider(null);
  setPricing(null);
  env.GITHUB_WEBHOOK_SECRET = '';
  features.webhooks = false;
});
afterAll(async () => {
  Object.assign(ragConfig, ragDefaults);
  stopQueue();
  await onIdle();
  await prisma.$disconnect();
});

const newConversation = async (agent, repoId) => (await agent.post(`/api/repositories/${repoId}/conversations`).send({}).expect(201)).body.conversation;

describe('AI usage tracking', () => {
  it('records embedding and generation calls with tokens, model and operation', async () => {
    const { agent, repo, user } = await createIndexedRepo();
    const indexEvents = await prisma.aiUsageEvent.findMany({ where: { userId: user.id, operation: 'index' } });
    expect(indexEvents.length).toBeGreaterThan(0);
    expect(indexEvents.every((e) => e.kind === 'EMBEDDING' && e.model === 'gemini-embedding-2' && e.tokensEstimated && e.inputTokens > 0)).toBe(true);
    expect(indexEvents.every((e) => e.repositoryId === repo.id && e.estimatedCostUsd === null)).toBe(true);

    const conv = await newConversation(agent, repo.id);
    await ask(agent, conv.id, 'How does user registration work?');
    const chat = await prisma.aiUsageEvent.findMany({ where: { userId: user.id, operation: 'chat' }, orderBy: { kind: 'asc' } });
    expect(chat.map((e) => e.kind)).toEqual(['EMBEDDING', 'GENERATION']);
    // The fake provider reports usage (1 prompt + 1 output token): reported values are used as-is.
    expect(chat[1]).toMatchObject({ model: 'gemini-test-chat', inputTokens: 1, outputTokens: 1, tokensEstimated: false });

    await agent.get(`/api/repositories/${repo.id}/search?q=password`).expect(200);
    expect(await prisma.aiUsageEvent.count({ where: { userId: user.id, operation: 'search' } })).toBe(1);
  });

  it('estimates cost only from configured prices and summarises per user', async () => {
    setPricing({ 'gemini-test-chat': { input: 1_000_000, output: 2_000_000 } }); // $1 per input token, $2 per output token
    const { agent, repo } = await createIndexedRepo();
    const conv = await newConversation(agent, repo.id);
    await ask(agent, conv.id, 'How does login work?');

    const res = await agent.get('/api/usage?days=7').expect(200);
    expect(res.body.pricingConfigured).toBe(true);
    const gen = res.body.models.find((m) => m.kind === 'GENERATION');
    expect(gen).toMatchObject({ model: 'gemini-test-chat', requests: 1, inputTokens: 1, outputTokens: 1, estimatedCostUsd: 3 });
    const emb = res.body.models.find((m) => m.kind === 'EMBEDDING');
    expect(emb.estimatedCostUsd).toBeNull(); // no price configured for the embedding model
    expect(res.body.totals).toMatchObject({ generationRequests: 1, estimatedCostUsd: 3, costIncomplete: true });
    expect(res.body.totals.embeddingRequests).toBeGreaterThan(1);
    expect(res.body.recent[0]).toHaveProperty('repository.fullName', repo.fullName);
    expect(res.body.daily.length).toBeGreaterThan(0);

    const other = await createUser();
    const empty = await other.agent.get('/api/usage').expect(200);
    expect(empty.body.models).toEqual([]);
    expect(empty.body.totals.estimatedCostUsd).toBeNull();
    await request(app).get('/api/usage').expect(401);
  });
});

describe('assistant modes', () => {
  it('adds mode-specific instructions, a default question and the snapshot file list', async () => {
    const { agent, repo } = await createIndexedRepo();
    const conv = await newConversation(agent, repo.id);
    const file = await prisma.repositoryFile.findFirst({ where: { repositoryId: repo.id, path: 'src/auth/login.js' } });

    const { events } = await ask(agent, conv.id, { focus: { fileId: file.id, startLine: 11, endLine: 18 }, mode: 'review' });
    expect(events[0].data.userMessage).toMatchObject({ content: 'Review for potential bugs: `src/auth/login.js` lines 11-18.', mode: 'review' });
    const req = generator.calls[0];
    const turn = req.contents.at(-1).parts[0].text;
    expect(turn).toContain('Review the code for concrete defects');
    expect(req.system).toContain('Never claim to have run, tested, modified or committed code');
    // File list: every indexed path, inside nonce markers, flagged as orientation only.
    const nonce = /<<<SOURCE S\d+ ([0-9a-f]{12})>>>/.exec(turn)[1];
    const list = new RegExp(String.raw`<<<FILE LIST ${nonce}>>>\n([\s\S]*?)\n<<<END FILE LIST ${nonce}>>>`).exec(turn)[1];
    const paths = (await prisma.repositoryFile.findMany({ where: { repositoryId: repo.id }, orderBy: { path: 'asc' } })).map((f) => `${f.path} (${f.lineCount} lines)`);
    expect(list.split('\n')).toEqual(paths);

    await ask(agent, conv.id, { focus: { fileId: file.id }, mode: 'document' });
    expect(generator.calls[1].contents.at(-1).parts[0].text).toContain('Write developer documentation in Markdown');
    const bad = await ask(agent, conv.id, { content: 'x', mode: 'execute' });
    expect(bad.status).toBe(400);
  });
});

const sign = (body, secret = SECRET) => `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
function sendWebhook(payload, { event = 'push', delivery = crypto.randomUUID(), signature } = {}) {
  const body = JSON.stringify(payload);
  return request(app)
    .post('/api/webhooks/github')
    .set('content-type', 'application/json')
    .set('x-github-event', event)
    .set('x-github-delivery', delivery)
    .set('x-hub-signature-256', signature ?? sign(body))
    .send(body);
}
const pushPayload = (repo, gh, extra = {}) => ({
  ref: 'refs/heads/main',
  after: gh.commitSha,
  repository: { id: Number(repo.githubRepoId), full_name: repo.fullName },
  commits: [{ added: ['src/new.js'], modified: ['src/auth/register.js'], removed: ['scripts/seed.py'] }],
  ...extra,
});
const latestJob = (repositoryId) => prisma.indexingJob.findFirst({ where: { repositoryId }, orderBy: { createdAt: 'desc' } });

describe('GitHub webhooks', () => {
  it('verifies signatures in constant time and rejects anything unsigned', async () => {
    expect(verifySignature(Buffer.from('{}'), sign('{}'), SECRET)).toBe(true);
    expect(verifySignature(Buffer.from('{}'), sign('{}', 'other'), SECRET)).toBe(false);
    expect(verifySignature(Buffer.from('{}'), 'sha1=abc', SECRET)).toBe(false);
    expect(verifySignature(Buffer.from('{}'), undefined, SECRET)).toBe(false);

    const { repo, gh } = await createIndexedRepo();
    const payload = pushPayload(repo, gh);
    await sendWebhook(payload, { signature: sign(JSON.stringify(payload), 'wrong') }).expect(401);
    await sendWebhook(payload, { signature: '' }).expect(401);
    // Tampered body with a signature for the original body.
    const body = JSON.stringify(payload);
    await request(app).post('/api/webhooks/github').set('content-type', 'application/json').set('x-github-event', 'push')
      .set('x-github-delivery', 'd1').set('x-hub-signature-256', sign(body)).send(body.replace('main', 'evil')).expect(401);
    expect(await prisma.webhookDelivery.count()).toBe(0);

    features.webhooks = false;
    const off = await sendWebhook(payload).expect(503);
    expect(off.body.error.code).toBe('WEBHOOKS_NOT_CONFIGURED');
  });

  it('re-indexes only changed files on push, removes deleted files and switches to the new commit', async () => {
    const { repo, gh } = await createIndexedRepo();
    const oldSha = repo.lastCommitSha;
    gh.setFile('src/auth/register.js', `${loadFixture()['src/auth/register.js']}\nexport const registrationOpen = true;\n`);
    gh.setFile('src/new.js', 'export function brandNew() {\n  return 42;\n}\n');
    gh.deleteFile('scripts/seed.py');
    const newSha = gh.commit();
    const embeddedBefore = embedder.calls.filter((c) => c.kind === 'document').flatMap((c) => c.texts).length;

    const res = await sendWebhook(pushPayload(repo, gh)).expect(202);
    expect(res.body.outcome).toBe('processed');
    const job = await waitForJob((await latestJob(repo.id)).id);
    expect(job).toMatchObject({ status: 'COMPLETED', trigger: 'webhook', mode: 'INCREMENTAL', commitSha: newSha });

    // Only the two changed/added files were embedded (plus the cached model probe: none).
    const newlyEmbedded = embedder.calls.filter((c) => c.kind === 'document').flatMap((c) => c.texts).slice(embeddedBefore);
    expect(new Set(newlyEmbedded.map((t) => /^title: (.*?) \|/.exec(t)[1]))).toEqual(new Set(['src/auth/register.js', 'src/new.js']));

    const files = await prisma.repositoryFile.findMany({ where: { repositoryId: repo.id } });
    expect(files.map((f) => f.path)).not.toContain('scripts/seed.py');
    expect(files.every((f) => f.commitSha === newSha)).toBe(true);
    const staleChunks = await prisma.codeChunk.count({ where: { repositoryId: repo.id, commitSha: { not: newSha } } });
    expect(staleChunks).toBe(0);
    const updated = await prisma.repository.findUnique({ where: { id: repo.id } });
    expect(updated).toMatchObject({ lastCommitSha: newSha, status: 'READY' });
    expect(updated.lastWebhookAt).toBeInstanceOf(Date);
    expect(oldSha).not.toBe(newSha);

    const delivery = await prisma.webhookDelivery.findFirst();
    expect(JSON.parse(delivery.detail).files).toEqual({ added: 1, modified: 1, removed: 1 });
  });

  it('ignores redelivered webhooks, other branches, unindexed repositories and unknown events', async () => {
    const { repo, gh } = await createIndexedRepo();
    gh.setFile('src/new.js', 'export const a = 1;\n');
    gh.commit();
    const payload = pushPayload(repo, gh);
    await sendWebhook(payload, { delivery: 'same-id' }).expect(202);
    const dup = await sendWebhook(payload, { delivery: 'same-id' }).expect(200);
    expect(dup.body).toMatchObject({ duplicate: true });
    await waitForJob((await latestJob(repo.id)).id);
    expect(await prisma.indexingJob.count({ where: { repositoryId: repo.id, trigger: 'webhook' } })).toBe(1);

    const branch = await sendWebhook({ ...payload, ref: 'refs/heads/feature' }).expect(200);
    expect(branch.body.outcome).toBe('ignored');
    const deleted = await sendWebhook({ ...payload, deleted: true }).expect(200);
    expect(deleted.body.outcome).toBe('ignored');
    expect((await sendWebhook({}, { event: 'issues' }).expect(200)).body.outcome).toBe('ignored');
    expect((await sendWebhook({ zen: 'hi' }, { event: 'ping' }).expect(202)).body.outcome).toBe('processed');
    // Malformed (but signed) payloads are ignored, not 500s.
    expect((await sendWebhook({ ref: 'refs/heads/main', repository: { id: 'not-a-number' } }).expect(200)).body.outcome).toBe('ignored');
    expect((await sendWebhook([1, 2, 3]).expect(200)).body.outcome).toBe('ignored');
    await sendWebhook(payload, { delivery: 'x'.repeat(101) }).expect(400);

    const unindexed = await createIndexedRepo({ index: false });
    const res = await sendWebhook(pushPayload(unindexed.repo, unindexed.gh)).expect(200);
    expect(res.body.outcome).toBe('ignored');
    expect(await prisma.indexingJob.count({ where: { repositoryId: unindexed.repo.id } })).toBe(0);
  });

  it('defers a push that arrives mid-index and runs a follow-up sync to the newest commit', async () => {
    const { repo, gh, agent } = await createIndexedRepo();
    gh.setFile('src/a.js', 'export const a = 1;\n');
    gh.commit();
    // Hold the next blob fetch so the job stays RUNNING while the webhook arrives.
    let release;
    const hold = new Promise((r) => {
      release = r;
    });
    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (url, init) => {
      if (String(url).includes('/git/blobs/')) await hold;
      return realFetch(url, init);
    });
    const first = (await agent.post(`/api/repositories/${repo.id}/index`).expect(202)).body.job;
    for (let i = 0; i < 200 && (await prisma.indexingJob.findUnique({ where: { id: first.id } })).status !== 'RUNNING'; i++) await new Promise((r) => setTimeout(r, 10));

    gh.setFile('src/b.js', 'export const b = 2;\n');
    const latest = gh.commit();
    const res = await sendWebhook(pushPayload(repo, gh)).expect(202);
    expect(JSON.parse(res.body.detail).jobs[0]).toMatchObject({ deferred: true, created: false });
    expect((await prisma.repository.findUnique({ where: { id: repo.id } })).syncRequested).toBe(true);

    release();
    await waitForJob(first.id);
    let followUp;
    for (let i = 0; i < 300; i++) {
      followUp = await prisma.indexingJob.findFirst({ where: { repositoryId: repo.id, trigger: 'sync' } });
      if (followUp && ['COMPLETED', 'FAILED'].includes(followUp.status)) break;
      await new Promise((r) => setTimeout(r, 15));
    }
    expect(followUp).toMatchObject({ status: 'COMPLETED', commitSha: latest });
    const final = await prisma.repository.findUnique({ where: { id: repo.id } });
    expect(final).toMatchObject({ lastCommitSha: latest, syncRequested: false });
    expect(await prisma.repositoryFile.count({ where: { repositoryId: repo.id, path: 'src/b.js' } })).toBe(1);
  });
});

describe('repository insights', () => {
  it('reports analytics computed from the stored snapshot and job history', async () => {
    const { agent, repo } = await createIndexedRepo();
    const res = await agent.get(`/api/repositories/${repo.id}/analytics`).expect(200);
    const files = await prisma.repositoryFile.findMany({ where: { repositoryId: repo.id } });
    expect(res.body.totals).toMatchObject({
      files: files.length,
      chunks: await prisma.codeChunk.count({ where: { repositoryId: repo.id } }),
      lines: files.reduce((a, f) => a + f.lineCount, 0),
      bytes: files.reduce((a, f) => a + f.sizeBytes, 0),
    });
    expect(res.body.languages.reduce((a, l) => a + l.files, 0)).toBe(files.length);
    expect(res.body.languages.find((l) => l.language === 'JavaScript')).toMatchObject({ files: files.filter((f) => f.language === 'JavaScript').length });
    expect(res.body.directories.find((d) => d.name === 'src').files).toBe(files.filter((f) => f.path.startsWith('src/')).length);
    expect(res.body.largestFiles[0].lineCount).toBe(Math.max(...files.map((f) => f.lineCount)));
    expect(res.body.lastIndexing).toMatchObject({ status: 'COMPLETED', trigger: 'manual' });
    expect(res.body.lastIndexing.durationMs).toBeGreaterThanOrEqual(0);
    expect(res.body.snapshot).toMatchObject({ commitSha: repo.lastCommitSha, branch: 'main', embeddingModel: 'gemini-embedding-2' });

    const other = await createUser();
    await other.agent.get(`/api/repositories/${repo.id}/analytics`).expect(404);
  });

  it('compares the indexed commit with the GitHub branch head', async () => {
    const { agent, repo, gh } = await createIndexedRepo();
    let res = await agent.get(`/api/repositories/${repo.id}/sync-status`).expect(200);
    expect(res.body).toMatchObject({ branch: 'main', upToDate: true, indexedCommitSha: repo.lastCommitSha, remote: { sha: repo.lastCommitSha } });
    expect(res.body.webhook).toMatchObject({ configured: true, url: `${env.SERVER_URL}/api/webhooks/github` });

    const next = gh.commit();
    res = await agent.get(`/api/repositories/${repo.id}/sync-status`).expect(200);
    expect(res.body).toMatchObject({ upToDate: false, remote: { sha: next } });

    gh.setRepoStatus(500);
    const other = await createUser();
    await other.agent.get(`/api/repositories/${repo.id}/sync-status`).expect(404);
  });
});

describe('account management', () => {
  it('updates the profile and validates input', async () => {
    const { agent } = await createUser();
    const res = await agent.patch('/api/auth/me').send({ name: '  Grace Hopper ' }).expect(200);
    expect(res.body.user.name).toBe('Grace Hopper');
    await agent.patch('/api/auth/me').send({ name: '' }).expect(400);
  });

  it('changes the password, revoking every other session', async () => {
    const { agent, token, user, password } = await createUser();
    await agent.post('/api/auth/password').send({ currentPassword: 'wrong-Passw0rd', newPassword: 'NewPassw0rd' }).expect(400);
    await agent.post('/api/auth/password').send({ currentPassword: password, newPassword: 'short' }).expect(400);
    await agent.post('/api/auth/password').send({ currentPassword: password, newPassword: 'NewPassw0rd' }).expect(200);

    await request(app).get('/api/auth/me').set('authorization', `Bearer ${token}`).expect(401); // old session
    await agent.get('/api/auth/me').expect(200); // this browser got a fresh cookie
    await request(app).post('/api/auth/login').send({ email: user.email, password }).expect(401);
    await request(app).post('/api/auth/login').send({ email: user.email, password: 'NewPassw0rd' }).expect(200);
  });

  it('signs out everywhere', async () => {
    const { agent, token } = await createUser();
    await agent.post('/api/auth/sessions/revoke').expect(200);
    await request(app).get('/api/auth/me').set('authorization', `Bearer ${token}`).expect(401);
    await agent.get('/api/auth/me').expect(200);
  });

  it('deletes the account and everything it owns', async () => {
    const { agent, repo, user, password } = await createIndexedRepo();
    await agent.delete('/api/auth/me').send({ password: 'nope-nope-1' }).expect(400);
    await agent.delete('/api/auth/me').send({ password }).expect(204);
    expect(await prisma.user.count({ where: { id: user.id } })).toBe(0);
    expect(await prisma.repository.count({ where: { id: repo.id } })).toBe(0);
    expect(await prisma.codeChunk.count({ where: { repositoryId: repo.id } })).toBe(0);
    expect(await prisma.gitHubAccount.count({ where: { userId: user.id } })).toBe(0);
    await agent.get('/api/auth/me').expect(401);
  });
});

describe('system status and production serving', () => {
  it('reports configuration without exposing credentials', async () => {
    const { agent } = await createUser();
    const res = await agent.get('/api/system/status').expect(200);
    expect(res.body).toMatchObject({
      ai: { configured: false, chatModel: env.GEMINI_CHAT_MODEL, embeddingModel: env.GEMINI_EMBEDDING_MODEL },
      github: { configured: true },
      webhooks: { configured: true },
      pricing: { configured: false },
    });
    const text = JSON.stringify(res.body);
    for (const secret of [SECRET, env.GITHUB_CLIENT_SECRET, env.JWT_SECRET]) expect(text).not.toContain(secret);
    await request(app).get('/api/system/status').expect(401);
  });

  it('serves the SPA with history fallback while API 404s stay JSON', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-dist-'));
    fs.mkdirSync(path.join(dir, 'assets'));
    fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>ContextCode</title>');
    fs.writeFileSync(path.join(dir, 'assets', 'app-123.js'), 'console.log(1)');
    const web = express();
    web.use(clientStatic(dir));
    web.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND' } }));

    const page = await request(web).get('/repositories/abc/chat').expect(200);
    expect(page.text).toContain('<title>ContextCode</title>');
    expect(page.headers['cache-control']).toBe('no-cache');
    const asset = await request(web).get('/assets/app-123.js').expect(200);
    expect(asset.headers['cache-control']).toContain('immutable');
    await request(web).get('/assets/missing.js').expect(404);
    await request(web).get('/api/nope').expect(404);
    expect(clientStatic(path.join(dir, 'missing'))).toBeNull();
    expect(clientStatic(undefined)).toBeNull();
  });
});
