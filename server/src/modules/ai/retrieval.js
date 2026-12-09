import crypto from 'node:crypto';
import { Prisma } from '../../generated/prisma/index.js';
import { prisma } from '../../lib/prisma.js';
import { AppError, badRequest, notFound } from '../../lib/errors.js';
import { ragConfig } from '../../config/rag.js';
import { embedQueries, embeddingModelName } from './embeddings.js';
import { AREAS } from './query.js';

/**
 * Must stay identical to the expression of "CodeChunk_search_gin_idx"
 * (migration 20261208150000_phase3_rag), or Postgres cannot use the index.
 */
const CHUNK_TSVECTOR = Prisma.raw(
  `to_tsvector('simple'::regconfig, regexp_replace(coalesce(c."symbol", '') || ' ' || c."filePath" || ' ' || c."content", '[^[:alnum:]_]+', ' ', 'g'))`,
);

const CHUNK_COLUMNS = Prisma.raw(
  `c."id", c."fileId", c."filePath", c."content", c."startLine", c."endLine", c."language", c."symbol", c."commitSha"`,
);

// Words that carry no retrieval signal in questions about code.
const STOPWORDS = new Set(
  `a about above after again all also am an and any are as at be been before being below between both but by can could
  did do does doing done during each either else etc ever every few for from further get gets got had has have having he her
  here hers him his how i if in into is it its itself just let lets like make makes me more most much must my no nor not now
  of off on once one only or other our out over own please same shall she should show so some such tell than that the their
  them then there these they this those through to too under until up upon us use used uses using very via was way we were
  what when where whether which while who whom whose why will with within without would yes you your
  code codebase file files repo repository project app application explain describe work works working happen happens
  handle handled handles implement implemented implementation find look see does doesnt dont isnt thing things part parts`.split(/\s+/),
);

/**
 * Keyword terms for full-text search. Identifiers are kept whole and split on camelCase /
 * snake_case, so "registerUser" matches both `registerUser(` and "register user".
 * Output contains only [a-z0-9], so it is safe to join into a tsquery.
 */
export function keywordTerms(text, max = 16) {
  const terms = new Set();
  const add = (t) => {
    const w = t.toLowerCase();
    if (w.length >= 3 && w.length <= 40 && !STOPWORDS.has(w) && !/^\d+$/.test(w)) terms.add(w);
  };
  for (const token of String(text).match(/[A-Za-z0-9]+/g) ?? []) {
    add(token);
    const parts = token.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/);
    if (parts.length > 1) parts.forEach(add);
    if (terms.size >= max) break;
  }
  return [...terms].slice(0, max);
}

const toTsQuery = (terms) => terms.map((t) => `${t}:*`).join(' | ');
const vectorLiteral = (v) => `[${v.join(',')}]`;

/**
 * Guards every retrieval: the repository must have a READY snapshot, and the query must be
 * embedded with the same model that produced the stored vectors.
 * Returns the snapshot that retrieval is pinned to.
 */
export function assertSearchable(repo) {
  if (!repo.lastCommitSha || !repo.lastIndexedAt) {
    const running = repo.status === 'QUEUED' || repo.status === 'INDEXING';
    throw new AppError(
      409,
      running
        ? 'This repository is still being indexed. Questions can be asked once the first index completes.'
        : 'This repository has not been indexed yet. Index it before asking questions.',
      { code: 'REPOSITORY_NOT_INDEXED' },
    );
  }
  const model = embeddingModelName();
  if (repo.embeddingModel && repo.embeddingModel !== model) {
    throw new AppError(
      409,
      `This repository was indexed with "${repo.embeddingModel}" but the server now uses "${model}". ` +
        'Vectors from different models cannot be compared; re-index the repository.',
      { code: 'INDEX_MODEL_MISMATCH' },
    );
  }
  return { commitSha: repo.lastCommitSha, branch: repo.indexedBranch ?? repo.defaultBranch, embeddingModel: model };
}

/**
 * Vector candidates for every query vector (multi-part questions, follow-ups) plus keyword
 * candidates. A chunk found by several vectors keeps its best similarity and best rank.
 */
async function searchCandidates({ repositoryId, commitSha, vectors, terms, limit }) {
  const [primary] = vectors;
  const lit = vectorLiteral(primary);
  return prisma.$transaction(async (tx) => {
    // pgvector >= 0.8: keep scanning the HNSW graph until enough rows pass the WHERE filter,
    // so a filtered search over one repository still returns `limit` rows.
    await tx.$executeRawUnsafe(`SET LOCAL hnsw.iterative_scan = 'relaxed_order'`);
    await tx.$executeRawUnsafe(`SET LOCAL hnsw.ef_search = ${Math.max(40, Math.min(1000, limit * 2))}`);
    const byId = new Map();
    for (const vector of vectors) {
      const vl = vectorLiteral(vector);
      const rows = await tx.$queryRaw`
        SELECT ${CHUNK_COLUMNS}, 1 - (c."embedding" <=> ${vl}::vector) AS similarity
        FROM "CodeChunk" c
        WHERE c."repositoryId" = ${repositoryId} AND c."commitSha" = ${commitSha} AND c."embedding" IS NOT NULL
        ORDER BY c."embedding" <=> ${vl}::vector
        LIMIT ${limit}`;
      rows.forEach((row, i) => {
        const prev = byId.get(row.id);
        const similarity = Number(row.similarity);
        if (!prev) byId.set(row.id, { row: { ...row, similarity }, rank: i });
        else {
          prev.row.similarity = Math.max(prev.row.similarity, similarity);
          prev.rank = Math.min(prev.rank, i);
        }
      });
    }
    const vectorRows = [...byId.values()].sort((a, b) => a.rank - b.rank || b.row.similarity - a.row.similarity).map((e) => e.row);
    const keywordRows = terms.length
      ? await tx.$queryRaw`
          SELECT ${CHUNK_COLUMNS}, 1 - (c."embedding" <=> ${lit}::vector) AS similarity, ts_rank_cd(${CHUNK_TSVECTOR}, q) AS rank
          FROM "CodeChunk" c, to_tsquery('simple'::regconfig, ${toTsQuery(terms)}) q
          WHERE c."repositoryId" = ${repositoryId} AND c."commitSha" = ${commitSha} AND c."embedding" IS NOT NULL
            AND ${CHUNK_TSVECTOR} @@ q
          ORDER BY rank DESC, c."id"
          LIMIT ${limit}`
      : [];
    return { vectorRows, keywordRows };
  });
}

/**
 * Hybrid scoring of vector + keyword candidates, then relevance filtering.
 *
 * score = cosine similarity + keywordBoost / sqrt(keywordRank)
 * Similarity is available for every candidate (both queries compute it), so it stays the
 * primary signal; an exact keyword match nudges a chunk up (+0.08 for the top keyword hit,
 * decaying with rank). Pure reciprocal-rank fusion was rejected: it discards similarity
 * magnitudes and ties a 0.40 match with a 0.17 one when their ranks mirror each other.
 */
export function fuseAndFilter(vectorRows, keywordRows, cfg = ragConfig) {
  const byId = new Map();
  const entry = (row) => {
    let e = byId.get(row.id);
    if (!e) {
      e = { ...row, similarity: Number(row.similarity), vectorRank: null, keywordRank: null, score: 0 };
      delete e.rank;
      byId.set(row.id, e);
    }
    return e;
  };
  vectorRows.forEach((row, i) => {
    entry(row).vectorRank = i + 1;
  });
  keywordRows.forEach((row, i) => {
    entry(row).keywordRank = i + 1;
  });

  const all = [...byId.values()];
  for (const e of all) {
    e.score = e.similarity + (e.keywordRank ? cfg.keywordBoost / Math.sqrt(e.keywordRank) : 0);
  }
  const best = all.reduce((m, e) => Math.max(m, e.similarity), -1);
  const floor = Math.max(cfg.minSimilarity, best - cfg.relativeWindow);
  const kept = all.filter((e) => e.similarity >= floor || (e.keywordRank && e.similarity >= floor - cfg.keywordSimilarityMargin));
  kept.sort((a, b) => b.score - a.score || b.similarity - a.similarity);
  return { kept, bestSimilarity: all.length ? best : null, floor };
}

const contentKey = (text) => crypto.createHash('sha1').update(text.replace(/\s+/g, ' ').trim()).digest('hex');

/**
 * Picks the final chunks: drops duplicated code (same text in several files), overlapping
 * ranges, chunks beyond the per-file cap and anything past the context budget.
 */
export function selectChunks(ranked, { topK = ragConfig.topK, maxPerFile = ragConfig.maxChunksPerFile, maxChars = ragConfig.maxContextChars } = {}) {
  const chosen = [];
  const seenContent = new Set();
  const perFile = new Map();
  let chars = 0;
  for (const c of ranked) {
    if (chosen.length >= topK) break;
    const key = contentKey(c.content);
    if (seenContent.has(key)) continue;
    if (chosen.some((o) => o.fileId === c.fileId && o.startLine <= c.endLine && c.startLine <= o.endLine)) continue;
    if ((perFile.get(c.fileId) ?? 0) >= maxPerFile) continue;
    if (chars + c.content.length > maxChars) continue;
    seenContent.add(key);
    perFile.set(c.fileId, (perFile.get(c.fileId) ?? 0) + 1);
    chars += c.content.length;
    chosen.push(c);
  }
  return chosen;
}

/**
 * Merges contiguous chunks of the same file into one source (a function split across two
 * chunks reads as one passage). Chunk content is always the file's exact lines, so line
 * arrays can be stitched without the file body.
 */
export function mergeIntoSources(chunks) {
  const byFile = new Map();
  for (const c of chunks) {
    if (!byFile.has(c.fileId)) byFile.set(c.fileId, []);
    byFile.get(c.fileId).push(c);
  }
  const sources = [];
  for (const list of byFile.values()) {
    list.sort((a, b) => a.startLine - b.startLine);
    let cur = null;
    for (const c of list) {
      if (cur && c.startLine <= cur.endLine + 1) {
        const lines = c.content.split('\n');
        const skip = cur.endLine + 1 - c.startLine; // overlapping lines already present
        if (c.endLine > cur.endLine) {
          cur.content += `\n${lines.slice(skip).join('\n')}`;
          cur.endLine = c.endLine;
        }
        cur.chunkIds.push(c.id);
        if (c.symbol) cur.symbols.push(c.symbol);
        cur.similarity = Math.max(cur.similarity, c.similarity);
        cur.score = Math.max(cur.score, c.score);
        cur.keywordMatch ||= Boolean(c.keywordRank);
        continue;
      }
      cur = {
        fileId: c.fileId,
        filePath: c.filePath,
        language: c.language,
        startLine: c.startLine,
        endLine: c.endLine,
        content: c.content,
        commitSha: c.commitSha,
        chunkIds: [c.id],
        symbols: c.symbol ? [c.symbol] : [],
        similarity: c.similarity,
        score: c.score,
        keywordMatch: Boolean(c.keywordRank),
      };
      sources.push(cur);
    }
  }
  sources.sort((a, b) => b.score - a.score || b.similarity - a.similarity);
  return sources;
}

const MAX_FOCUS_LINES = 300;
const MAX_FOCUS_CHARS = 16_000;

/**
 * Loads the exact code a user selected for "explain", from the indexed snapshot. Line numbers
 * are clamped to the file; very long selections are cut and flagged as truncated.
 */
export async function loadFocus(repositoryId, commitSha, { fileId, startLine, endLine }) {
  const file = await prisma.repositoryFile.findFirst({ where: { id: fileId, repositoryId } });
  if (!file) throw notFound('File not found in this repository');
  if (file.commitSha !== commitSha) {
    throw new AppError(409, 'This file is being re-indexed. Try again when indexing completes.', { code: 'FILE_SNAPSHOT_CHANGED' });
  }
  const lines = file.content.split('\n');
  const total = file.content.endsWith('\n') ? lines.length - 1 : lines.length;
  if (total === 0) throw badRequest('This file is empty.');
  const start = Math.min(Math.max(1, startLine ?? 1), total);
  let end = Math.min(Math.max(start, endLine ?? total), total);
  let truncated = false;
  if (end - start + 1 > MAX_FOCUS_LINES) {
    end = start + MAX_FOCUS_LINES - 1;
    truncated = true;
  }
  let content = lines.slice(start - 1, end).join('\n');
  if (content.length > MAX_FOCUS_CHARS) {
    // Keep whole lines only, so the line range stays exact.
    const kept = [];
    let size = 0;
    for (const line of content.split('\n')) {
      if (size + line.length + 1 > MAX_FOCUS_CHARS && kept.length) break;
      kept.push(line);
      size += line.length + 1;
    }
    end = start + kept.length - 1;
    content = kept.join('\n');
    truncated = true;
  }
  return {
    fileId: file.id,
    filePath: file.path,
    language: file.language,
    startLine: start,
    endLine: end,
    content,
    commitSha: file.commitSha,
    chunkIds: [],
    symbols: [],
    similarity: 1,
    score: Infinity,
    keywordMatch: false,
    focus: true,
    truncated,
  };
}

/** Loads a file of the current snapshot (by path) as a source, e.g. "explain the first one". */
async function loadReferencedFile(repositoryId, commitSha, { filePath, ranges = [] }) {
  const file = await prisma.repositoryFile.findFirst({ where: { repositoryId, path: filePath, commitSha }, select: { id: true, lineCount: true } });
  if (!file || !file.lineCount) return null;
  // Small files whole; large ones around what was cited before (or from the top).
  let startLine = 1;
  let endLine = file.lineCount;
  if (file.lineCount > MAX_FOCUS_LINES && ranges.length) {
    startLine = Math.max(1, Math.min(...ranges.map((r) => r.startLine)) - 20);
    endLine = startLine + MAX_FOCUS_LINES - 1;
  }
  const source = await loadFocus(repositoryId, commitSha, { fileId: file.id, startLine, endLine }).catch(() => null);
  return source && { ...source, focus: false, reference: true };
}

/** Files of the snapshot whose path ends with what the user typed ("login.js", "src/auth/login.js"). */
async function findMentionedFiles(repositoryId, commitSha, mentioned) {
  if (!mentioned?.length) return [];
  const found = [];
  for (const m of mentioned.slice(0, 4)) {
    const clean = m.replace(/^\.?\//, '');
    const rows = await prisma.repositoryFile.findMany({
      where: { repositoryId, commitSha, OR: [{ path: clean }, { path: { endsWith: `/${clean}` } }] },
      select: { path: true },
      orderBy: { path: 'asc' },
      take: 3,
    });
    found.push(...rows.map((r) => r.path));
  }
  return [...new Set(found)];
}

/** Chunks that define a symbol the user named ("what does registerUser do"). */
async function findSymbolChunks(repositoryId, commitSha, identifiers, vector) {
  if (!identifiers?.length) return [];
  const lit = vectorLiteral(vector);
  const rows = [];
  for (const ident of identifiers.slice(0, 3)) {
    const pattern = `%${ident.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    rows.push(
      ...(await prisma.$queryRaw`
        SELECT ${CHUNK_COLUMNS}, 1 - (c."embedding" <=> ${lit}::vector) AS similarity
        FROM "CodeChunk" c
        WHERE c."repositoryId" = ${repositoryId} AND c."commitSha" = ${commitSha} AND c."embedding" IS NOT NULL
          AND c."symbol" ILIKE ${pattern}
        ORDER BY c."embedding" <=> ${lit}::vector
        LIMIT 3`),
    );
  }
  return rows.map((r) => ({ ...r, similarity: Number(r.similarity) }));
}

const COVERAGE_ROLES = {
  overview: ['readme', 'documentation', 'manifest', 'entry point'],
  stack: ['manifest', 'infrastructure', 'configuration', 'readme'],
  structure: ['readme', 'manifest', 'entry point'],
  architecture: ['readme', 'entry point', 'API route / controller', 'middleware', 'database schema / migration', 'service / business logic', 'UI page / component', 'infrastructure', 'documentation'],
  flow: ['entry point', 'API route / controller', 'middleware', 'service / business logic', 'UI page / component'],
  evaluate: ['readme', 'entry point', 'test', 'infrastructure', 'service / business logic'],
  rationale: ['readme', 'documentation', 'manifest', 'infrastructure', 'configuration'],
};
const FIRST_CHUNK_ROLES = new Set(['readme', 'manifest', 'infrastructure', 'configuration']);
const DOC_HINT = /architecture|overview|design|structure|setup|getting[-_ ]started|readme/i;

/**
 * Representative files for broad questions, chosen from the repository profile by intent and area:
 * an architecture question gets entry points, routes, middleware, schema and services, not just the
 * single chunk most similar to the word "architecture".
 */
export function coverageFiles(profile, plan, { max = 10 } = {}) {
  if (!profile?.keyFiles?.length || !plan?.intents?.length) return [];
  const roles = [...new Set(plan.intents.flatMap((i) => COVERAGE_ROLES[i] ?? []))];
  if (!roles.length) return [];
  const areaRes = (plan.areas ?? []).map((a) => AREAS[a]).filter(Boolean);
  const componentRole = new Map((profile.components ?? []).map((c) => [c.path, c.role ?? '']));
  const inArea = (path) => {
    if (!areaRes.length) return true;
    const top = path.includes('/') ? path.split('/')[0] : '(root)';
    const hay = `${path.replace(/[/_.-]/g, ' ')} ${componentRole.get(top) ?? ''}`.toLowerCase();
    return areaRes.some((re) => re.test(hay));
  };
  const picked = [];
  const take = (k) => {
    if (picked.length < max && !picked.some((p) => p.path === k.path)) picked.push(k);
  };
  // The root README (or the top-most one) frames every broad answer.
  const readme = profile.keyFiles
    .filter((k) => k.role === 'readme')
    .sort((a, b) => a.path.split('/').length - b.path.split('/').length)[0];
  if (readme && roles.includes('readme')) take(readme);
  for (const role of roles) {
    let candidates = profile.keyFiles.filter((k) => k.role === role);
    if (role === 'documentation') candidates = candidates.filter((k) => DOC_HINT.test(k.path));
    const scoped = candidates.filter((k) => inArea(k.path));
    const list = (scoped.length ? scoped : areaRes.length ? [] : candidates).slice(0, role === 'manifest' ? 4 : 2);
    list.forEach(take);
  }
  return picked;
}

async function coverageChunks(repositoryId, commitSha, files, vector) {
  if (!files.length) return [];
  const lit = vectorLiteral(vector);
  const first = files.filter((f) => FIRST_CHUNK_ROLES.has(f.role)).map((f) => f.path);
  const best = files.filter((f) => !FIRST_CHUNK_ROLES.has(f.role)).map((f) => f.path);
  const rows = [];
  if (first.length) {
    rows.push(
      ...(await prisma.$queryRaw`
        SELECT DISTINCT ON (c."fileId") ${CHUNK_COLUMNS}, 1 - (c."embedding" <=> ${lit}::vector) AS similarity
        FROM "CodeChunk" c
        WHERE c."repositoryId" = ${repositoryId} AND c."commitSha" = ${commitSha} AND c."embedding" IS NOT NULL
          AND c."filePath" IN (${Prisma.join(first)})
        ORDER BY c."fileId", c."startLine"`),
    );
  }
  if (best.length) {
    rows.push(
      ...(await prisma.$queryRaw`
        SELECT DISTINCT ON (c."fileId") ${CHUNK_COLUMNS}, 1 - (c."embedding" <=> ${lit}::vector) AS similarity
        FROM "CodeChunk" c
        WHERE c."repositoryId" = ${repositoryId} AND c."commitSha" = ${commitSha} AND c."embedding" IS NOT NULL
          AND c."filePath" IN (${Prisma.join(best)})
        ORDER BY c."fileId", c."embedding" <=> ${lit}::vector`),
    );
  }
  const order = new Map(files.map((f, i) => [f.path, i]));
  return rows
    .map((r) => ({ ...r, similarity: Number(r.similarity), coverage: true }))
    .sort((a, b) => order.get(a.filePath) - order.get(b.filePath));
}

/**
 * Hybrid retrieval over ONE repository snapshot.
 *
 * - Scope: `repositoryId` AND `commitSha = repository.lastCommitSha`. During a re-index,
 *   rewritten files carry the new commit until the run finalises, so they are excluded rather
 *   than mixed in: results always come from a single snapshot.
 * - Candidates: pgvector cosine search for every search text of the plan (one embedding request),
 *   plus Postgres full-text search, filtered by an absolute and a relative similarity floor.
 * - Plan-driven sources (see ai/query.js): files the conversation refers to ("the first one"),
 *   files and symbols the question names, and for broad questions representative files chosen from
 *   the repository profile (README, manifests, entry points, routes, schema …), so an architecture
 *   question is not answered from one random chunk.
 * - Output: sources S1..Sn with exact line ranges; `insufficientEvidence` when a specific question
 *   found nothing relevant.
 *
 * @param repo  Repository row (ownership already verified by the caller).
 * @param query { text, keywordText?, focus?, usage?, plan?, profile? }
 */
export async function retrieve(repo, { text, keywordText, focus, usage, plan, profile } = {}, overrides = {}) {
  const broad = plan?.scope === 'broad';
  const crossFile = broad || Boolean(plan?.intents?.some((i) => i === 'flow' || i === 'architecture'));
  const cfg = {
    ...ragConfig,
    ...(crossFile && {
      topK: ragConfig.broadTopK,
      maxChunksPerFile: Math.min(ragConfig.maxChunksPerFile, 2),
      maxContextChars: ragConfig.broadMaxContextChars,
      relativeWindow: Math.max(ragConfig.relativeWindow, 0.25),
    }),
    ...overrides,
  };
  const snapshot = assertSearchable(repo);
  const focusSource = focus ? await loadFocus(repo.id, snapshot.commitSha, focus) : null;

  const baseTexts = plan?.searchTexts?.length ? plan.searchTexts : [text];
  const queryTexts = baseTexts.map((t, i) => (i === 0 && focusSource ? `${t}\n\n${focusSource.content.slice(0, 2000)}` : t));
  const vectors = await embedQueries(queryTexts, usage);
  const terms = keywordTerms(keywordText ?? text);
  const { vectorRows, keywordRows } = await searchCandidates({
    repositoryId: repo.id,
    commitSha: snapshot.commitSha,
    vectors,
    terms,
    limit: cfg.candidates,
  });

  const { kept, bestSimilarity } = fuseAndFilter(vectorRows, keywordRows, cfg);

  // Sources the plan requires regardless of rank.
  const referenced = [];
  for (const f of plan?.referencedFiles ?? []) {
    if (focusSource && focusSource.filePath === f.filePath) continue;
    const s = await loadReferencedFile(repo.id, snapshot.commitSha, f);
    if (s) referenced.push(s);
  }
  const mentionedPaths = await findMentionedFiles(repo.id, snapshot.commitSha, plan?.mentionedPaths);
  for (const path of mentionedPaths.slice(0, 2)) {
    if (referenced.some((r) => r.filePath === path) || focusSource?.filePath === path) continue;
    const s = await loadReferencedFile(repo.id, snapshot.commitSha, { filePath: path });
    if (s) referenced.push(s);
  }
  const symbolRows = await findSymbolChunks(repo.id, snapshot.commitSha, plan?.mentionedIdentifiers, vectors[0]);
  const coverage = crossFile ? coverageFiles(profile, plan) : [];
  const coverageRows = await coverageChunks(repo.id, snapshot.commitSha, coverage, vectors[0]);

  const pinned = [focusSource, ...referenced].filter(Boolean);
  const overlapsPinned = (c) => pinned.some((p) => c.fileId === p.fileId && c.startLine <= p.endLine && p.startLine <= c.endLine);
  const boost = (rows, extra) => rows.map((r) => ({ ...r, score: (r.similarity ?? 0) + extra, vectorRank: null, keywordRank: null }));
  // Forced rows first (named symbols, then coverage files), then the ranked candidates.
  const ranked = [...boost(symbolRows, 1), ...boost(coverageRows, 0.5), ...kept].filter((c) => !overlapsPinned(c));
  const pinnedChars = pinned.reduce((n, p) => n + p.content.length, 0);
  const chosen = selectChunks(ranked, {
    topK: Math.max(1, cfg.topK - pinned.length),
    maxPerFile: cfg.maxChunksPerFile,
    maxChars: Math.max(2000, cfg.maxContextChars - pinnedChars),
  });
  const merged = mergeIntoSources(chosen);
  const sources = [...pinned, ...merged].map((s, i) => ({ id: `S${i + 1}`, ...s }));

  return {
    repository: { id: repo.id, fullName: repo.fullName },
    ...snapshot,
    sources,
    // Broad questions are answered from the repository profile and representative files, so
    // "nothing similar enough" is not a reason to refuse them.
    insufficientEvidence:
      kept.length === 0 && !focusSource && !referenced.length && !symbolRows.length && !(broad && (coverageRows.length || profile)),
    stats: {
      vectorCandidates: vectorRows.length,
      keywordCandidates: keywordRows.length,
      relevantCandidates: kept.length,
      bestSimilarity,
      keywordTerms: terms,
      queries: queryTexts.length,
      coverageFiles: coverage.map((c) => c.path),
      referencedFiles: referenced.map((r) => r.filePath),
      symbolMatches: symbolRows.length,
    },
  };
}

/**
 * Files related to a file, by vector similarity between its chunks and other files' chunks
 * in the same snapshot. Every result carries the chunk that matched, so it is evidence-backed.
 */
export async function relatedFiles(repo, fileId, { limit = 8 } = {}) {
  const snapshot = assertSearchable(repo);
  const file = await prisma.repositoryFile.findFirst({ where: { id: fileId, repositoryId: repo.id }, select: { id: true, path: true } });
  if (!file) throw notFound('File not found in this repository');

  // pgvector's avg(vector) gives the file's centroid; re-normalising is unnecessary for cosine.
  const [centroid] = await prisma.$queryRaw`
    SELECT avg(c."embedding")::text AS v FROM "CodeChunk" c
    WHERE c."fileId" = ${fileId} AND c."commitSha" = ${snapshot.commitSha} AND c."embedding" IS NOT NULL`;
  if (!centroid?.v) return { file, ...snapshot, related: [] };

  const rows = await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL hnsw.iterative_scan = 'relaxed_order'`);
    return tx.$queryRaw`
      SELECT c."fileId", c."filePath", c."language", c."startLine", c."endLine", c."symbol",
             1 - (c."embedding" <=> ${centroid.v}::vector) AS similarity
      FROM "CodeChunk" c
      WHERE c."repositoryId" = ${repo.id} AND c."commitSha" = ${snapshot.commitSha}
        AND c."fileId" <> ${fileId} AND c."embedding" IS NOT NULL
      ORDER BY c."embedding" <=> ${centroid.v}::vector
      LIMIT ${ragConfig.candidates}`;
  });

  const best = new Map();
  for (const r of rows) {
    const similarity = Number(r.similarity);
    if (similarity < ragConfig.minSimilarity) continue;
    const prev = best.get(r.fileId);
    if (!prev || similarity > prev.similarity) {
      best.set(r.fileId, {
        fileId: r.fileId,
        filePath: r.filePath,
        language: r.language,
        similarity,
        evidence: { startLine: r.startLine, endLine: r.endLine, symbol: r.symbol },
      });
    }
  }
  const related = [...best.values()].sort((a, b) => b.similarity - a.similarity).slice(0, limit);
  return { file, ...snapshot, related };
}
