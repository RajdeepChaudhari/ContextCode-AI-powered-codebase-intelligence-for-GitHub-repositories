import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createUser, resetDb } from './helpers.js';
import { prisma } from '../src/lib/prisma.js';
import { AppError } from '../src/lib/errors.js';
import { indexingConfig } from '../src/config/indexing.js';
import { ragConfig } from '../src/config/rag.js';
import { setEmbeddingProvider } from '../src/modules/ai/embeddings.js';
import { resetGenerationCooldowns, setGenerationProvider, withFallback } from '../src/modules/ai/generation.js';
import { onIdle, recoverJobs, stopQueue } from '../src/modules/indexing/queue.js';
import { createSemanticEmbedder } from './fixtures/fakeEmbeddings.js';
import { createFakeGenerator, promptSources } from './fixtures/fakeGenerator.js';
import { ask, createIndexedRepo, resetGitHubRoutes } from './fixtures/indexedRepo.js';
import { loadFixture } from './fixtures/mockGitHub.js';

// End-to-end through the real pipeline (index → profile → interpret → retrieve → prompt → SSE),
// with a fake embedder and a scripted generator so prompts can be inspected exactly.

const indexingDefaults = { ...indexingConfig };
const ragDefaults = { ...ragConfig };
let generator;
let respond;

const files = () => ({
  ...loadFixture(),
  Dockerfile: 'FROM node:22\nWORKDIR /app\nCOPY . .\nCMD ["node", "src/server.js"]\n',
  'deploy/app.yml': 'service: store\ndatabase:\n  password: hunter2hunter2\n  host: db\n',
});

beforeEach(async () => {
  stopQueue();
  await onIdle();
  await resetDb();
  await recoverJobs();
  resetGenerationCooldowns();
  Object.assign(indexingConfig, indexingDefaults, { retryBaseMs: 20, githubRetryBaseMs: 1 });
  Object.assign(ragConfig, ragDefaults, { minSimilarity: 0.12, relativeWindow: 0.3 });
  setEmbeddingProvider(createSemanticEmbedder());
  // Default answer: cite every source, in order, so follow-ups have citations to refer to.
  respond = (req) => ({ chunks: [promptSources(req).map((s) => `See \`${s.path}\` [${s.id}].`).join(' ') || 'Nothing found.'] });
  generator = createFakeGenerator({ model: 'gemini-test-chat', respond: (...a) => respond(...a) });
  setGenerationProvider(generator);
  resetGitHubRoutes();
});
afterEach(() => {
  vi.unstubAllGlobals();
  setEmbeddingProvider(null);
  setGenerationProvider(null);
});
afterAll(async () => {
  Object.assign(ragConfig, ragDefaults);
  stopQueue();
  await onIdle();
  await prisma.$disconnect();
});

async function newConversation(agent, repoId) {
  return (await agent.post(`/api/repositories/${repoId}/conversations`).send({}).expect(201)).body.conversation;
}
const turnText = (req) => req.contents.at(-1).parts[0].text;

describe('repository profile', () => {
  it('is computed at the end of indexing from the stored snapshot, with exact counts', async () => {
    const { agent, repo } = await createIndexedRepo({ files: files() });
    const stored = await prisma.repositoryFile.findMany({ where: { repositoryId: repo.id, commitSha: repo.lastCommitSha } });
    const lines = stored.reduce((n, f) => n + f.lineCount, 0);

    expect(repo.summary).toMatchObject({ version: 4, commitSha: repo.lastCommitSha });
    expect(repo.summary.totals).toMatchObject({ indexedFiles: stored.length, indexedLines: lines, chunks: repo.chunkCount });
    // Git-tree statistics recorded during the scan: files that exist but were not indexed are counted.
    expect(repo.summary.totals.treeFiles).toBeGreaterThan(stored.length);
    expect(repo.summary.totals.notIndexed).toBe(repo.summary.totals.treeFiles - stored.length);

    const tech = repo.summary.technologies.map((t) => t.name);
    expect(tech).toEqual(expect.arrayContaining(['Express', 'Docker', 'JavaScript', 'Python']));
    expect(repo.summary.technologies.find((t) => t.name === 'Express').declaredIn).toEqual(['package.json']);

    const { body } = await agent.get(`/api/repositories/${repo.id}/profile`).expect(200);
    expect(body.profile.totals.indexedFiles).toBe(stored.length);
  });

  it('is private to the repository owner', async () => {
    const { repo } = await createIndexedRepo({ files: files() });
    const other = await createUser();
    await other.agent.get(`/api/repositories/${repo.id}/profile`).expect(404);
  });

  it('secrets in indexed config files are redacted before storage', async () => {
    const { repo } = await createIndexedRepo({ files: files() });
    const yml = await prisma.repositoryFile.findFirst({ where: { repositoryId: repo.id, path: 'deploy/app.yml' } });
    expect(yml.content).not.toContain('hunter2hunter2');
    expect(yml.content).toContain('password: [REDACTED]');
  });

  it('is rebuilt lazily when missing or outdated', async () => {
    const { agent, repo } = await createIndexedRepo({ files: files() });
    await prisma.repository.update({ where: { id: repo.id }, data: { summary: { version: 1, commitSha: 'old' } } });
    const conv = await newConversation(agent, repo.id);
    await ask(agent, conv.id, 'how many files r there?');
    const updated = await prisma.repository.findUnique({ where: { id: repo.id } });
    expect(updated.summary).toMatchObject({ version: 4, commitSha: repo.lastCommitSha });
  });
});

describe('answering repository-level questions', () => {
  it('gives the model exact counts from the profile, not from excerpts', async () => {
    const { agent, repo } = await createIndexedRepo({ files: files() });
    const conv = await newConversation(agent, repo.id);
    const count = await prisma.repositoryFile.count({ where: { repositoryId: repo.id } });
    const { events } = await ask(agent, conv.id, 'how many files r there n what languages');
    expect(events.at(-1).event).toBe('done');

    const turn = turnText(generator.calls[0]);
    expect(turn).toMatch(/<<<PROFILE [0-9a-f]{12}>>>/);
    expect(turn).toContain(`Indexed: ${count} files`);
    expect(turn).toContain('Programming languages (indexed files): JavaScript');
    expect(turn).toContain('ContextCode read the question as: "how many files are there and what languages"');
    expect(generator.calls[0].system).toContain('Exact numbers may ONLY come from the profile');

    const msg = await prisma.message.findFirst({ where: { conversationId: conv.id, role: 'ASSISTANT' } });
    expect(msg.metadata.interpretation).toMatchObject({ intents: expect.arrayContaining(['structure', 'stack']), scope: 'broad' });
  });

  it('covers the whole project for broad questions (README, manifest, entry point …), not one chunk', async () => {
    const { agent, repo } = await createIndexedRepo({ files: files() });
    const conv = await newConversation(agent, repo.id);
    const { events } = await ask(agent, conv.id, 'explain the architechture of this project');
    const paths = events[0].data.sources.map((s) => s.filePath);
    expect(paths).toEqual(expect.arrayContaining(['README.md', 'src/server.js', 'src/db/schema.sql', 'client/src/LoginForm.jsx', 'Dockerfile']));
    expect(events[0].data.insufficientEvidence).toBe(false);
  });

  it('loads files the question names', async () => {
    const { agent, repo } = await createIndexedRepo({ files: files() });
    const conv = await newConversation(agent, repo.id);
    const { events } = await ask(agent, conv.id, 'whats in schema.sql');
    expect(events[0].data.sources[0].filePath).toBe('src/db/schema.sql');
  });
});

describe('follow-up conversations', () => {
  it('resolves "the first one" to the first file cited in the previous answer', async () => {
    const { agent, repo } = await createIndexedRepo({ files: files() });
    const conv = await newConversation(agent, repo.id);
    const first = await ask(agent, conv.id, 'Explain the architecture');
    const cited = first.events.find((e) => e.event === 'citations').data.citations;
    const firstCited = cited[0].filePath;

    await ask(agent, conv.id, 'Explain the first one.');
    const req = generator.calls[1];
    expect(promptSources(req)[0].path).toBe(firstCited);
    expect(turnText(req)).toContain(`most likely means \`${firstCited}\``);
    // History tells the model which files were cited, in order.
    expect(req.contents[1].parts[0].text).toContain(`(Files cited in this answer, in order: 1. ${firstCited}`);
  });

  it('keeps the topic for "what about …" and switches area', async () => {
    const { agent, repo } = await createIndexedRepo({ files: files() });
    const conv = await newConversation(agent, repo.id);
    await ask(agent, conv.id, 'Explain the architecture');
    await ask(agent, conv.id, 'what about the db?');
    const msgs = await prisma.message.findMany({ where: { conversationId: conv.id, role: 'ASSISTANT' }, orderBy: { createdAt: 'asc' } });
    expect(msgs[1].metadata.interpretation).toMatchObject({ followUp: true, intents: expect.arrayContaining(['architecture']), areas: ['database'] });
    expect(turnText(generator.calls[1])).toContain('This is a follow-up to the previous question: "Explain the architecture"');
    expect(promptSources(generator.calls[1]).map((s) => s.path)).toContain('src/db/schema.sql');
  });

  it('conversation context never crosses conversations', async () => {
    const { agent, repo } = await createIndexedRepo({ files: files() });
    const a = await newConversation(agent, repo.id);
    const b = await newConversation(agent, repo.id);
    await ask(agent, a.id, 'Explain the architecture');
    await ask(agent, b.id, 'Explain the first one.');
    const req = generator.calls[1];
    expect(req.contents).toHaveLength(1); // no history from conversation A
    expect(turnText(req)).not.toContain('most likely means');
  });
});

describe('generation reliability', () => {
  it('falls back to the next model before any text, tells the client, and records the model that answered', async () => {
    const primary = createFakeGenerator({
      model: 'gemini-primary',
      respond: () => ({ error: new AppError(429, 'daily', { code: 'GENERATION_QUOTA_EXHAUSTED', details: { retryAt: new Date(Date.now() + 3_600_000).toISOString() } }) }),
    });
    const backup = createFakeGenerator({ model: 'gemini-backup', respond: (req) => respond(req) });
    setGenerationProvider(withFallback([primary, backup]));

    const { agent, user, repo } = await createIndexedRepo({ files: files() });
    const conv = await newConversation(agent, repo.id);
    const { events } = await ask(agent, conv.id, 'How does login work?');
    const status = events.find((e) => e.event === 'status');
    expect(status.data).toMatchObject({ state: 'fallback', from: 'gemini-primary', model: 'gemini-backup', reason: 'GENERATION_QUOTA_EXHAUSTED' });
    expect(events.at(-1)).toMatchObject({ event: 'done', data: { message: { model: 'gemini-backup', status: 'COMPLETE' } } });

    const usage = await prisma.aiUsageEvent.findMany({ where: { userId: user.id, kind: 'GENERATION' } });
    expect(usage.map((u) => u.model)).toEqual(['gemini-backup']);

    // The exhausted model is skipped (no wasted request) on the next question.
    await ask(agent, conv.id, 'And registration?');
    expect(primary.calls).toHaveLength(1);
    expect(backup.calls).toHaveLength(2);
  });

  it('reports a clear error, never an invented answer, when every model fails', async () => {
    const down = (model) =>
      createFakeGenerator({ model, respond: () => ({ error: new AppError(503, `The Gemini generation model "${model}" is temporarily overloaded`, { code: 'GENERATION_OVERLOADED' }) }) });
    setGenerationProvider(withFallback([down('a'), down('b')]));
    const { agent, repo } = await createIndexedRepo({ files: files() });
    const conv = await newConversation(agent, repo.id);
    const { events } = await ask(agent, conv.id, 'How does login work?');
    const err = events.at(-1);
    expect(err.event).toBe('error');
    expect(err.data).toMatchObject({ code: 'GENERATION_OVERLOADED' });
    expect(err.data.message).not.toMatch(/[{}]/);
    expect(err.data.assistantMessage).toMatchObject({ status: 'ERROR', content: '' });
  });
});
