import { prisma } from '../../lib/prisma.js';
import { AppError, notFound } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { ragConfig } from '../../config/rag.js';
import { getOwnedRepository } from '../repositories/repositories.service.js';
import { getEmbeddingProvider } from '../ai/embeddings.js';
import { getGenerationProvider } from '../ai/generation.js';
import { assertSearchable, relatedFiles, retrieve } from '../ai/retrieval.js';
import { buildPrompt } from '../ai/prompt.js';
import { interpretationOf, understandQuestion } from '../ai/query.js';
import { getRepositoryProfile, profileVocabulary, renderProfile } from '../repositories/profile.js';
import { estimateTokens, recordUsage } from '../usage/usage.service.js';
import { relatedFromRetrieval, resolveCitations } from '../ai/citations.js';

const DEFAULT_TITLE = 'New conversation';

const isStale = (commitSha, repo) => Boolean(commitSha && repo.lastCommitSha && commitSha !== repo.lastCommitSha);

export function toMessageDTO(m, repo) {
  const meta = m.metadata ?? {};
  return {
    id: m.id,
    role: m.role,
    status: m.status,
    content: m.content,
    createdAt: m.createdAt,
    commitSha: m.commitSha,
    // Citations point at an older snapshot once the repository has been re-indexed.
    stale: isStale(m.commitSha, repo),
    citations: m.citations ?? [],
    relatedFiles: meta.relatedFiles ?? [],
    focus: meta.focus ?? null,
    mode: meta.mode ?? 'ask',
    model: meta.model ?? null,
    insufficientEvidence: meta.retrieval?.insufficientEvidence ?? false,
    truncated: meta.truncated ?? false,
    error: meta.error ?? null,
  };
}

export const toConversationDTO = (c) => ({
  id: c.id,
  repositoryId: c.repositoryId,
  title: c.title,
  createdAt: c.createdAt,
  updatedAt: c.updatedAt,
  ...(c._count && { messageCount: c._count.messages }),
});

/** Conversation access gate: owner of the conversation AND of its repository; 404 otherwise. */
export async function getOwnedConversation(userId, conversationId) {
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, userId, repository: { userId } },
    include: { repository: true },
  });
  if (!conversation) throw notFound('Conversation not found');
  return conversation;
}

export async function listConversations(userId, repositoryId) {
  await getOwnedRepository(userId, repositoryId);
  const rows = await prisma.conversation.findMany({
    where: { userId, repositoryId },
    orderBy: { updatedAt: 'desc' },
    include: { _count: { select: { messages: true } } },
  });
  return rows.map(toConversationDTO);
}

export async function createConversation(userId, repositoryId, { title } = {}) {
  await getOwnedRepository(userId, repositoryId);
  const c = await prisma.conversation.create({ data: { userId, repositoryId, title: title?.trim() || DEFAULT_TITLE } });
  return toConversationDTO({ ...c, _count: { messages: 0 } });
}

export async function getConversation(userId, conversationId) {
  const c = await getOwnedConversation(userId, conversationId);
  const messages = await prisma.message.findMany({ where: { conversationId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  return { conversation: toConversationDTO(c), messages: messages.map((m) => toMessageDTO(m, c.repository)) };
}

export async function renameConversation(userId, conversationId, title) {
  await getOwnedConversation(userId, conversationId);
  const c = await prisma.conversation.update({ where: { id: conversationId }, data: { title: title.trim() } });
  return toConversationDTO(c);
}

export async function deleteConversation(userId, conversationId) {
  await getOwnedConversation(userId, conversationId);
  await prisma.conversation.delete({ where: { id: conversationId } }); // messages cascade
}

const titleFrom = (text) => {
  const line = text.split('\n').find((l) => l.trim()) ?? text;
  const t = line.trim().replace(/\s+/g, ' ');
  return t.length > 80 ? `${t.slice(0, 77)}…` : t;
};

/**
 * Everything that can fail cheaply happens here, BEFORE the SSE response starts, so the client
 * gets a normal HTTP error (404/409/429/503) and nothing is persisted: ownership, index state,
 * AI configuration, history and retrieval (fresh evidence for every question, follow-ups included).
 */
export async function prepareTurn(userId, conversationId, { content, focus, mode = 'ask' }) {
  const conversation = await getOwnedConversation(userId, conversationId);
  const repo = conversation.repository;
  assertSearchable(repo);
  const generator = getGenerationProvider();
  getEmbeddingProvider();

  const recent = await prisma.message.findMany({
    where: { conversationId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: ragConfig.historyMessages,
  });
  const history = recent.reverse().filter((m) => m.role === 'USER' || m.status === 'COMPLETE');

  let question = content?.trim();
  if (!question && !focus) throw new AppError(400, 'Message content is required', { code: 'BAD_REQUEST' });

  // Exact, deterministic facts about the snapshot (counts, stack, structure): computed from the
  // indexed files and manifests, never guessed by the model. Built lazily if missing or outdated.
  const profile = await getRepositoryProfile(repo);

  // What the user means: typos and shorthand normalised, intent and scope, follow-up detection and
  // references ("the first one") resolved against the previous answer's citations. Only a real
  // follow-up borrows the previous question for retrieval.
  const plan = question ? understandQuestion(question, { history, vocabulary: profileVocabulary(profile) }) : null;

  const retrieval = await retrieve(repo, {
    text: question ?? '',
    keywordText: plan?.keywordText ?? question ?? '',
    focus,
    plan,
    profile,
    usage: { userId, repositoryId: repo.id, operation: 'chat' },
  });

  const focusSource = retrieval.sources.find((s) => s.focus);
  if (!question) question = defaultQuestion(mode, focusSource);

  // Orientation for "where is X" / structure questions: the snapshot's file paths (not citable).
  // With a profile, other questions already get the structure in compact form.
  const needsFileList = !profile || !plan || plan.intents.some((i) => i === 'locate' || i === 'structure' || i === 'flow');
  const fileList = needsFileList
    ? await prisma.repositoryFile.findMany({
        where: { repositoryId: repo.id, commitSha: retrieval.commitSha },
        select: { path: true, lineCount: true },
        orderBy: { path: 'asc' },
      })
    : null;

  return { conversation, repo, generator, history, question, retrieval, focusSource, mode, fileList, userId, plan, profile };
}

const MODE_VERBS = {
  explain: 'Explain',
  review: 'Review for potential bugs:',
  document: 'Write documentation for',
  improve: 'Suggest improvements for',
};
function defaultQuestion(mode, focus) {
  const verb = MODE_VERBS[mode] ?? MODE_VERBS.explain;
  return `${verb} \`${focus.filePath}\` lines ${focus.startLine}-${focus.endLine}.`;
}

const sourceSummary = (s) => ({
  id: s.id,
  fileId: s.fileId,
  filePath: s.filePath,
  startLine: s.startLine,
  endLine: s.endLine,
  chunkIds: s.chunkIds,
  similarity: Number.isFinite(s.similarity) ? s.similarity : null,
  keywordMatch: s.keywordMatch,
  ...(s.focus && { focus: true }),
});

function publicError(err, timedOut) {
  if (timedOut) return { code: 'GENERATION_TIMEOUT', message: 'The AI took too long to answer. Please try again.' };
  if (err instanceof AppError) return { code: err.code ?? 'GENERATION_FAILED', message: err.message, retryAt: err.details?.retryAt };
  return { code: 'GENERATION_FAILED', message: 'The AI request failed. Please try again.' };
}

/**
 * Runs one question/answer turn and reports it through `emit(event, data)`:
 *   start → delta* → citations → done      on success
 *   start → delta* → citations → error     when Gemini fails (partial answer kept, status ERROR)
 * If the client disconnects (`signal` aborts), generation is cancelled and the partial
 * answer is stored as INCOMPLETE. Every delta is real model output, forwarded as it arrives.
 */
export async function streamTurn(turn, { signal, emit }) {
  const { conversation, repo, generator, history, question, retrieval, focusSource, mode = 'ask', fileList, userId, plan = null, profile = null } = turn;
  const started = Date.now();
  const focusMeta = focusSource && {
    fileId: focusSource.fileId,
    filePath: focusSource.filePath,
    startLine: focusSource.startLine,
    endLine: focusSource.endLine,
    truncated: focusSource.truncated,
  };

  const userMessage = await prisma.message.create({
    data: { conversationId: conversation.id, role: 'USER', content: question, commitSha: retrieval.commitSha, metadata: { mode, ...(focusMeta && { focus: focusMeta }) } },
  });
  await prisma.conversation.update({
    where: { id: conversation.id },
    data: conversation.title === DEFAULT_TITLE && history.length === 0 ? { title: titleFrom(question) } : { updatedAt: new Date() },
  });

  emit('start', {
    conversationId: conversation.id,
    userMessage: toMessageDTO(userMessage, repo),
    model: generator.model,
    commitSha: retrieval.commitSha,
    branch: retrieval.branch,
    sources: retrieval.sources.map(sourceSummary),
    insufficientEvidence: retrieval.insufficientEvidence,
  });

  const { system, contents } = buildPrompt({ retrieval, history, question, fileList, mode, plan, profile: renderProfile(profile) });
  const promptChars = system.length + contents.reduce((n, c) => n + c.parts[0].text.length, 0);
  const timeout = AbortSignal.timeout(ragConfig.generationTimeoutMs);
  const genSignal = AbortSignal.any([signal, timeout]);

  let raw = '';
  let finish = null;
  let model = generator.model; // changes if a fallback model answers
  let status = 'COMPLETE';
  let error = null;
  try {
    for await (const event of generator.stream({ system, contents, signal: genSignal, maxOutputTokens: ragConfig.maxOutputTokens })) {
      if (signal.aborted) break;
      if (event.type === 'text') {
        raw += event.text;
        emit('delta', { text: event.text });
      } else if (event.type === 'status') {
        // Retries and model fallbacks are shown to the user instead of a silent wait.
        if (event.state === 'fallback') model = event.model;
        emit('status', event);
      } else if (event.type === 'finish') {
        finish = event;
        if (event.model) model = event.model;
      }
    }
    if (signal.aborted) status = 'INCOMPLETE';
    else if (!raw.trim()) {
      status = 'ERROR';
      error = { code: 'GENERATION_EMPTY', message: 'The AI returned an empty answer. Please try again.' };
    }
  } catch (err) {
    if (signal.aborted) status = 'INCOMPLETE';
    else {
      status = 'ERROR';
      error = publicError(err, timeout.aborted);
      logger.warn({ err, conversationId: conversation.id, code: error.code }, 'Answer generation failed');
    }
  }

  // Bill what the provider reported; estimate when it reported nothing (e.g. aborted early).
  const reported = finish?.usage;
  await recordUsage(
    { userId, repositoryId: repo.id, operation: 'chat' },
    {
      kind: 'GENERATION',
      model,
      inputTokens: reported?.promptTokens ?? estimateTokens(promptChars),
      outputTokens: reported ? (reported.outputTokens ?? 0) + (reported.thoughtTokens ?? 0) : estimateTokens(raw.length),
      tokensEstimated: !reported,
    },
  );

  const { text, citations, invalidMarkers } = resolveCitations(raw, retrieval);
  const related = relatedFromRetrieval(retrieval, citations);
  const assistant = await prisma.message.create({
    data: {
      conversationId: conversation.id,
      role: 'ASSISTANT',
      status,
      content: text,
      commitSha: retrieval.commitSha,
      citations,
      metadata: {
        model,
        embeddingModel: retrieval.embeddingModel,
        branch: retrieval.branch,
        latencyMs: Date.now() - started,
        finishReason: finish?.finishReason ?? null,
        truncated: finish?.finishReason === 'MAX_TOKENS',
        usage: finish?.usage ?? null,
        error,
        focus: focusMeta ?? null,
        mode,
        invalidMarkers,
        relatedFiles: related,
        // Read back by the next question to understand follow-ups ("what about the backend?").
        interpretation: plan ? interpretationOf(plan) : null,
        retrieval: { ...retrieval.stats, insufficientEvidence: retrieval.insufficientEvidence, sources: retrieval.sources.map(sourceSummary) },
      },
    },
  });
  await prisma.conversation.update({ where: { id: conversation.id }, data: { updatedAt: new Date() } });

  if (status === 'INCOMPLETE') return; // nobody is listening
  const dto = toMessageDTO(assistant, repo);
  emit('citations', { citations, relatedFiles: related });
  if (status === 'ERROR') emit('error', { ...error, message: error.message, assistantMessage: dto });
  else emit('done', { message: dto });
}

// ── Workspace helpers ───────────────────────────────────────────────

export async function searchRepository(userId, repositoryId, { q, limit }) {
  const repo = await getOwnedRepository(userId, repositoryId);
  const result = await retrieve(repo, { text: q, usage: { userId, repositoryId, operation: 'search' } }, { topK: limit });
  return {
    commitSha: result.commitSha,
    branch: result.branch,
    insufficientEvidence: result.insufficientEvidence,
    stats: result.stats,
    results: result.sources.map((s) => ({ ...sourceSummary(s), language: s.language, symbols: s.symbols, content: s.content })),
  };
}

export async function getFile(userId, repositoryId, fileId) {
  const repo = await getOwnedRepository(userId, repositoryId);
  const file = await prisma.repositoryFile.findFirst({ where: { id: fileId, repositoryId } });
  if (!file) throw notFound('File not found');
  return {
    id: file.id,
    path: file.path,
    language: file.language,
    sizeBytes: file.sizeBytes,
    lineCount: file.lineCount,
    commitSha: file.commitSha,
    // The stored content belongs to a snapshot other than the active one (re-index in progress).
    stale: isStale(file.commitSha, repo),
    content: file.content,
  };
}

export async function getRelatedFiles(userId, repositoryId, fileId) {
  const repo = await getOwnedRepository(userId, repositoryId);
  return relatedFiles(repo, fileId);
}
