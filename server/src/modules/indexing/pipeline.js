import crypto from 'node:crypto';
import pLimit from 'p-limit';
import { Prisma } from '../../generated/prisma/index.js';
import { prisma } from '../../lib/prisma.js';
import { logger } from '../../lib/logger.js';
import { AppError } from '../../lib/errors.js';
import { CHUNKER_VERSION, EMBEDDING_DIMENSIONS, indexingConfig } from '../../config/indexing.js';
import { getAccountClient } from '../github/github.service.js';
import { embedDocuments, embeddingModelName, verifyEmbeddingModel } from '../ai/embeddings.js';
import { buildGitignoreMatcher, classifyPath, inspectContent, redactSecrets } from './filter.js';
import { chunkFile } from './chunker.js';
import { publishProgress, toJobDTO, toRepoStatusDTO } from './progress.js';
import { profileFromDb } from '../repositories/profile.js';

/** Raised when the job or its repository disappeared mid-run (e.g. repository deleted). */
export class JobCancelled extends Error {}

const nonRetryable = (status, message, code) => new AppError(status, message, { code, details: { retryable: false } });

// Errors that will hit every remaining request; the rest are treated as per-file.
const ABORT_RUN_CODES = new Set(['GITHUB_RATE_LIMITED', 'GITHUB_REAUTH_REQUIRED', 'GITHUB_UNREACHABLE', 'GITHUB_FORBIDDEN']);

const TEST_DIRS = /(^|\/)(tests?|__tests__|spec|specs|fixtures|examples?|docs?|e2e)\//i;

/** Lower sorts first: root README, source code, tests/docs, then data files. */
function priority(path, language) {
  if (/^readme\.mdx?$/i.test(path)) return -1; // best single description of the project
  let p = 0;
  if (TEST_DIRS.test(path)) p += 2;
  if (language === 'Markdown' || language === 'JSON') p += 3;
  return p;
}

const bump = (reasons, reason, n = 1) => {
  reasons[reason] = (reasons[reason] ?? 0) + n;
};

/**
 * Picks the files to index from a git tree.
 * @returns {{ selected: {path, sha, size, language}[], skipReasons: Record<string, number>, limited: boolean }}
 */
export function selectFiles(treeEntries, isGitignored, { maxFiles, maxFileBytes, maxTotalBytes }) {
  const skipReasons = {};
  const eligible = [];
  for (const entry of treeEntries) {
    if (entry.type === 'commit') {
      bump(skipReasons, 'submodule');
      continue;
    }
    if (entry.type !== 'blob') continue;
    if (entry.mode === '120000') {
      bump(skipReasons, 'symlink');
      continue;
    }
    const verdict = classifyPath(entry.path, entry.size ?? 0, maxFileBytes);
    if (!verdict.ok) {
      bump(skipReasons, verdict.reason);
      continue;
    }
    if (isGitignored(entry.path)) {
      bump(skipReasons, 'gitignored');
      continue;
    }
    eligible.push({ path: entry.path, sha: entry.sha, size: entry.size ?? 0, language: verdict.language });
  }

  eligible.sort(
    (a, b) =>
      priority(a.path, a.language) - priority(b.path, b.language) ||
      a.path.split('/').length - b.path.split('/').length ||
      a.path.localeCompare(b.path),
  );

  const selected = [];
  let bytes = 0;
  for (const file of eligible) {
    if (selected.length >= maxFiles || bytes + file.size > maxTotalBytes) {
      bump(skipReasons, 'limit');
      continue;
    }
    selected.push(file);
    bytes += file.size;
  }
  return { selected, skipReasons, limited: (skipReasons.limit ?? 0) > 0 };
}

/** Fetched text → sanitised content + chunks, or a skip reason. */
export function prepareFile(file, rawText) {
  const text = rawText.replace(/\r\n?/g, '\n');
  const verdict = inspectContent(text);
  if (!verdict.ok) return { skip: verdict.reason };
  const { text: content, redactions } = redactSecrets(text, file.language);
  const chunks = verdict.empty ? [] : chunkFile(content, { language: file.language });
  const lineCount = content === '' ? 0 : content.split('\n').length - (content.endsWith('\n') ? 1 : 0);
  return { content, chunks, redactions, lineCount };
}

const vectorLiteral = (v) => `[${v.join(',')}]`;

async function writeFile(ctx, file, prepared, vectors) {
  const { repositoryId, commitSha, branch, signature } = ctx;
  await prisma.$transaction(
    async (tx) => {
      const data = {
        language: file.language,
        sizeBytes: Buffer.byteLength(prepared.content),
        lineCount: prepared.lineCount,
        blobSha: file.sha,
        commitSha,
        indexSignature: signature,
        content: prepared.content,
      };
      const row = await tx.repositoryFile.upsert({
        where: { repositoryId_path: { repositoryId, path: file.path } },
        create: { repositoryId, path: file.path, ...data },
        update: data,
      });
      // Replace, never append: re-running this write can't duplicate chunks.
      await tx.codeChunk.deleteMany({ where: { fileId: row.id } });
      if (!prepared.chunks.length) return;
      const values = prepared.chunks.map(
        (c, i) => Prisma.sql`(${crypto.randomUUID()}, ${repositoryId}, ${row.id}, ${file.path}, ${c.content}, ${c.startLine}, ${c.endLine},
          ${file.language}, ${c.symbol}, ${commitSha}, ${branch}, ${vectorLiteral(vectors[i])}::vector, NOW())`,
      );
      await tx.$executeRaw`
        INSERT INTO "CodeChunk" ("id", "repositoryId", "fileId", "filePath", "content", "startLine", "endLine",
          "language", "symbol", "commitSha", "branch", "embedding", "createdAt")
        VALUES ${Prisma.join(values)}`;
    },
    { timeout: 30_000 },
  );
}

/** Only things the user must know; per-reason counts are shown from job.skipReasons. */
function summary(skipReasons, limited, maxFiles) {
  return limited ? `${skipReasons.limit} eligible files were skipped because of the ${maxFiles}-file / size limit.` : null;
}

/**
 * Runs one indexing job to completion. The queue has already marked it RUNNING.
 * Throws on failure; the queue decides whether to retry.
 */
export async function runIndexingJob(jobId, { signal } = {}) {
  const cfg = { ...indexingConfig };
  const job = await prisma.indexingJob.findUnique({ where: { id: jobId }, include: { repository: true } });
  if (!job) throw new JobCancelled();
  const repo = job.repository;
  const repositoryId = repo.id;

  const progress = { ...job, skipReasons: {}, totalChunks: 0, processedFiles: 0, reusedFiles: 0 };
  let lastPublish = 0;
  const emit = (force = false) => {
    const now = Date.now();
    if (!force && now - lastPublish < 200) return;
    lastPublish = now;
    publishProgress(repositoryId, { job: toJobDTO(progress), repository: { ...toRepoStatusDTO(repo), status: 'INDEXING' } });
  };
  const save = async (fields = {}) => {
    Object.assign(progress, fields);
    const { count } = await prisma.indexingJob.updateMany({
      where: { id: jobId, status: 'RUNNING' },
      data: {
        phase: progress.phase,
        commitSha: progress.commitSha,
        branch: progress.branch,
        totalFiles: progress.totalFiles,
        processedFiles: progress.processedFiles,
        reusedFiles: progress.reusedFiles,
        skippedFiles: progress.skippedFiles,
        skipReasons: progress.skipReasons,
        totalChunks: progress.totalChunks,
      },
    });
    if (!count) throw new JobCancelled();
    emit(true);
  };
  const checkAbort = () => {
    if (signal?.aborted) throw new JobCancelled();
  };

  // 1. Embedding contract: fail fast, before any GitHub traffic, if the model is misconfigured.
  await save({ phase: 'validating_model' });
  await verifyEmbeddingModel({ userId: repo.userId, repositoryId, operation: 'index' });
  const model = embeddingModelName();
  const signature = `${model}:${EMBEDDING_DIMENSIONS}:${CHUNKER_VERSION}`;

  // 2. Resolve the snapshot: refresh metadata, pin the default branch HEAD commit.
  await save({ phase: 'resolving' });
  if (!repo.githubAccountId) {
    throw nonRetryable(409, 'No GitHub account is linked to this repository. Reconnect GitHub and re-add it.', 'GITHUB_NOT_CONNECTED');
  }
  const { client } = await getAccountClient(repo.userId, repo.githubAccountId, { retryBaseMs: cfg.githubRetryBaseMs });
  let remote;
  try {
    remote = await client.getRepository(repo.fullName);
  } catch (err) {
    if (err.status === 404) throw nonRetryable(404, 'The repository no longer exists on GitHub, or this account lost access to it.', 'REPOSITORY_INACCESSIBLE');
    throw err;
  }
  const fullName = remote.full_name;
  const branch = remote.default_branch;
  Object.assign(
    repo,
    await prisma.repository.update({
      where: { id: repositoryId },
      data: {
        owner: remote.owner?.login ?? repo.owner,
        name: remote.name,
        fullName,
        description: remote.description,
        defaultBranch: branch,
        language: remote.language,
        isPrivate: remote.private,
        htmlUrl: remote.html_url,
        sizeKb: remote.size ?? repo.sizeKb,
      },
    }),
  );

  let commit = null;
  try {
    commit = await client.getCommit(fullName, branch);
  } catch (err) {
    if (err.code !== 'GITHUB_REPO_EMPTY') throw err;
  }
  const ctx = { repositoryId, branch, signature, commitSha: commit?.sha ?? null };
  await save({ commitSha: ctx.commitSha, branch });

  // 3. Scan the tree at that exact commit and decide what to index.
  await save({ phase: 'scanning' });
  let selected = [];
  let skipReasons = {};
  let limited = false;
  let treeStats = null;
  if (commit) {
    const tree = await client.getTree(fullName, commit.commit.tree.sha);
    if (tree.truncated) {
      throw nonRetryable(413, 'This repository is too large for the current version: GitHub truncated its file listing.', 'REPOSITORY_TOO_LARGE');
    }
    const entries = tree.tree ?? [];
    const blobs = entries.filter((e) => e.type === 'blob');
    // Whole-repository facts for the repository profile ("how many files are there?").
    treeStats = { files: blobs.length, directories: entries.filter((e) => e.type === 'tree').length, paths: blobs.map((e) => e.path) };
    const gitignoreEntries = entries.filter((e) => e.type === 'blob' && /(^|\/)\.gitignore$/.test(e.path) && (e.size ?? 0) < 100_000).slice(0, 100);
    const limit = pLimit(cfg.fetchConcurrency);
    const gitignores = await Promise.all(
      gitignoreEntries.map((e) => limit(async () => ({ path: e.path, content: await client.getBlobText(fullName, e.sha) }))),
    );
    ({ selected, skipReasons, limited } = selectFiles(entries, buildGitignoreMatcher(gitignores), cfg));
  }

  const existing = await prisma.repositoryFile.findMany({
    where: { repositoryId },
    select: { path: true, blobSha: true, indexSignature: true, _count: { select: { chunks: true } } },
  });
  const existingByPath = new Map(existing.map((f) => [f.path, f]));
  const keep = new Set();
  const toProcess = [];
  let reusedChunks = 0;
  for (const file of selected) {
    const prev = existingByPath.get(file.path);
    if (prev && prev.blobSha === file.sha && prev.indexSignature === signature) {
      keep.add(file.path);
      reusedChunks += prev._count.chunks;
    } else {
      toProcess.push(file);
    }
  }
  const treeSkipped = Object.values(skipReasons).reduce((a, b) => a + b, 0);
  await save({
    phase: 'indexing',
    totalFiles: selected.length,
    reusedFiles: keep.size,
    processedFiles: keep.size,
    skippedFiles: treeSkipped,
    skipReasons,
    totalChunks: reusedChunks,
  });

  // 4. Fetch → sanitise → chunk → embed → write, in bounded groups (memory stays flat).
  const limit = pLimit(cfg.fetchConcurrency);
  const failedFiles = [];
  for (let g = 0; g < toProcess.length; g += cfg.groupSize) {
    checkAbort();
    const group = toProcess.slice(g, g + cfg.groupSize);
    // allSettled: files that did fetch are still written below, so a retry resumes after them.
    const settled = await Promise.allSettled(
      group.map((file) =>
        limit(async () => {
          const raw = await client.getBlobText(fullName, file.sha);
          try {
            return { file, ...prepareFile(file, raw) };
          } catch (err) {
            logger.warn({ err: err.message, path: file.path }, 'File could not be processed; skipping');
            return { file, skip: 'unprocessable' };
          }
        }),
      ),
    );
    const fetchError = settled.find((s) => s.status === 'rejected')?.reason;
    const prepared = settled.filter((s) => s.status === 'fulfilled').map((s) => s.value);

    const ready = prepared.filter((p) => !p.skip);
    const docs = ready.flatMap((p) => p.chunks.map((c) => ({ title: p.file.path, text: c.content })));
    const vectors = docs.length ? await embedDocuments(docs, { userId: repo.userId, repositoryId, operation: 'index' }) : [];

    let offset = 0;
    for (const p of ready) {
      checkAbort();
      const slice = vectors.slice(offset, offset + p.chunks.length);
      offset += p.chunks.length;
      await writeFile(ctx, p.file, p, slice);
      keep.add(p.file.path);
      progress.processedFiles += 1;
      progress.totalChunks += p.chunks.length;
      emit();
    }
    for (const p of prepared.filter((x) => x.skip)) {
      bump(progress.skipReasons, p.skip);
      progress.skippedFiles += 1;
      progress.processedFiles += 1;
    }
    await save();
    if (fetchError) {
      // Problems that affect every request: stop now instead of hammering GitHub.
      if (ABORT_RUN_CODES.has(fetchError.code)) throw fetchError;
      // A single bad file: keep going so the retry only has to redo the failures.
      settled.forEach((s, i) => s.status === 'rejected' && failedFiles.push({ path: group[i].path, error: s.reason }));
    }
  }
  if (failedFiles.length) {
    const first = failedFiles[0].error;
    const names = failedFiles.slice(0, 3).map((f) => f.path).join(', ');
    throw new AppError(first.status ?? 502, `${failedFiles.length} file(s) could not be fetched (${names}${failedFiles.length > 3 ? ', …' : ''}): ${first.message}`, {
      code: 'FILES_FAILED',
      details: { retryable: first instanceof AppError ? first.details?.retryable !== false : true },
    });
  }

  // 5. Finalise atomically: drop files no longer present, stamp the snapshot, mark READY.
  checkAbort();
  await save({ phase: 'finalizing' });
  const final = await prisma.$transaction(
    async (tx) => {
      await tx.repositoryFile.deleteMany({ where: { repositoryId, path: { notIn: [...keep] } } });
      if (ctx.commitSha) {
        await tx.$executeRaw`UPDATE "RepositoryFile" SET "commitSha" = ${ctx.commitSha} WHERE "repositoryId" = ${repositoryId}`;
        await tx.$executeRaw`UPDATE "CodeChunk" SET "commitSha" = ${ctx.commitSha}, "branch" = ${branch} WHERE "repositoryId" = ${repositoryId}`;
      }
      const [fileCount, chunkCount, [{ missing }]] = await Promise.all([
        tx.repositoryFile.count({ where: { repositoryId } }),
        tx.codeChunk.count({ where: { repositoryId } }),
        tx.$queryRaw`SELECT COUNT(*)::int AS missing FROM "CodeChunk" WHERE "repositoryId" = ${repositoryId} AND "embedding" IS NULL`,
      ]);
      if (missing > 0) throw new AppError(500, `${missing} chunks are missing embeddings`, { code: 'INDEX_INCOMPLETE', details: { retryable: true } });

      const job = await tx.indexingJob.updateMany({
        where: { id: jobId, status: 'RUNNING' },
        data: { status: 'COMPLETED', phase: 'completed', finishedAt: new Date(), totalChunks: chunkCount, error: null, nextRetryAt: null },
      });
      if (!job.count) throw new JobCancelled();

      // Deterministic repository profile (exact counts, stack, structure) for the chat, built from
      // the snapshot just stamped, in the same transaction that makes it READY.
      let profile = null;
      if (commit && fileCount) {
        const tree = treeStats && { ...treeStats, skipReasons: progress.skipReasons };
        profile = await profileFromDb(tx, repositoryId, { commitSha: ctx.commitSha, branch, chunkCount, tree });
      }

      let statusMessage = summary(progress.skipReasons, limited, cfg.maxFiles);
      if (!commit) statusMessage = 'The repository is empty, so there was nothing to index.';
      else if (!fileCount) statusMessage = 'No supported source files were found in this repository.';

      return tx.repository.update({
        where: { id: repositoryId },
        data: {
          status: 'READY',
          statusMessage,
          lastIndexedAt: new Date(),
          indexedBranch: branch,
          embeddingModel: model,
          fileCount,
          chunkCount,
          lastCommitSha: commit?.sha ?? null,
          lastCommitMessage: commit?.commit?.message?.split('\n')[0].slice(0, 300) ?? null,
          lastCommitAuthor: commit?.commit?.author?.name ?? commit?.author?.login ?? null,
          lastCommitDate: commit?.commit?.author?.date ? new Date(commit.commit.author.date) : null,
          summary: profile ?? Prisma.DbNull,
          summaryUpdatedAt: profile ? new Date() : null,
        },
      });
    },
    { timeout: 60_000 },
  );

  progress.status = 'COMPLETED';
  progress.phase = 'completed';
  progress.finishedAt = new Date();
  progress.totalChunks = final.chunkCount;
  publishProgress(repositoryId, { job: toJobDTO(progress), repository: toRepoStatusDTO(final) });
  return { fileCount: final.fileCount, chunkCount: final.chunkCount };
}
