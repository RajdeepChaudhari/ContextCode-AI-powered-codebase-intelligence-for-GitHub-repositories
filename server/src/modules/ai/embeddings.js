import { env, features } from '../../config/env.js';
import { EMBEDDING_DIMENSIONS, indexingConfig } from '../../config/indexing.js';
import { AppError, unavailable } from '../../lib/errors.js';
import { createGeminiEmbedder, formatForEmbedding } from './providers/gemini.js';
import { estimateTokens, recordUsage } from '../usage/usage.service.js';

/**
 * Provider-agnostic embedding service. A provider only needs
 * `{ model, embed(texts: string[], kind: 'document'|'query') => number[][] }`.
 */
let provider = null;

export function getEmbeddingProvider() {
  if (provider) return provider;
  if (!features.ai) throw unavailable('Gemini is not configured. Set GEMINI_API_KEY in server/.env.', 'AI_NOT_CONFIGURED');
  provider = createGeminiEmbedder({
    apiKey: env.GEMINI_API_KEY,
    model: env.GEMINI_EMBEDDING_MODEL,
    dimensions: EMBEDDING_DIMENSIONS,
    retryBaseMs: indexingConfig.embedRetryBaseMs,
  });
  return provider;
}

/** Test hook: swap in a fake provider (or null to restore the real one). */
export function setEmbeddingProvider(p) {
  provider = p;
  verified = null;
}

export const embeddingModelName = () => getEmbeddingProvider().model;

export function normalize(vector) {
  let sum = 0;
  for (const v of vector) sum += v * v;
  const norm = Math.sqrt(sum);
  if (!Number.isFinite(norm) || norm === 0) {
    throw new AppError(502, 'Embedding model returned an empty or invalid vector', { code: 'EMBEDDING_INVALID' });
  }
  return vector.map((v) => v / norm);
}

function validate(vectors, expectedCount, model) {
  if (!Array.isArray(vectors) || vectors.length !== expectedCount) {
    throw new AppError(502, `Embedding model "${model}" returned ${vectors?.length ?? 0} vectors for ${expectedCount} inputs`, {
      code: 'EMBEDDING_COUNT_MISMATCH',
    });
  }
  for (const v of vectors) {
    if (v.length !== EMBEDDING_DIMENSIONS) {
      throw new AppError(
        502,
        `Embedding model "${model}" returned ${v.length}-dimensional vectors, but the database stores vector(${EMBEDDING_DIMENSIONS}).`,
        { code: 'EMBEDDING_DIMENSION_MISMATCH' },
      );
    }
  }
}

/**
 * @param usage optional { userId, repositoryId?, operation } — each successful API call is recorded.
 * The Gemini Developer API returns no token counts for embeddings, so tokens are estimated.
 */
async function embedValidated(texts, kind, usage) {
  const p = getEmbeddingProvider();
  const vectors = await p.embed(texts, kind);
  await recordUsage(usage, {
    kind: 'EMBEDDING',
    model: p.model,
    inputTokens: estimateTokens(texts.reduce((n, t) => n + t.length, 0)),
    tokensEstimated: true,
  });
  validate(vectors, texts.length, p.model);
  return vectors.map(normalize);
}

/** Splits items into API batches bounded by count and total characters. */
export function batchItems(items, { size = indexingConfig.embedBatchSize, maxChars = indexingConfig.embedBatchMaxChars } = {}) {
  const batches = [];
  let cur = [];
  let chars = 0;
  for (const item of items) {
    if (cur.length && (cur.length >= size || chars + item.length > maxChars)) {
      batches.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(item);
    chars += item.length;
  }
  if (cur.length) batches.push(cur);
  return batches;
}

/**
 * @param {{ text: string, title: string }[]} docs
 * @returns {Promise<number[][]>} unit-length vectors, same order as `docs`
 */
export async function embedDocuments(docs, usage) {
  const { model } = getEmbeddingProvider();
  const texts = docs.map((d) => formatForEmbedding(model, 'document', d));
  const out = [];
  for (const batch of batchItems(texts)) out.push(...(await embedValidated(batch, 'document', usage)));
  return out;
}

export async function embedQuery(text, usage) {
  const { model } = getEmbeddingProvider();
  const [vector] = await embedValidated([formatForEmbedding(model, 'query', { text })], 'query', usage);
  return vector;
}

/** Several query texts (multi-part questions, follow-ups) embedded in ONE API request. */
export async function embedQueries(texts, usage) {
  const { model } = getEmbeddingProvider();
  return embedValidated(texts.map((text) => formatForEmbedding(model, 'query', { text })), 'query', usage);
}

let verified = null;
/**
 * Live contract check before indexing: the configured model must return exactly one
 * vector per input with EMBEDDING_DIMENSIONS values. Cached per process on success.
 */
export async function verifyEmbeddingModel(usage) {
  const p = getEmbeddingProvider();
  if (verified === p.model) return;
  await embedValidated(['function add(a, b) { return a + b; }', 'export class Probe {}'], 'document', usage);
  verified = p.model;
}
