import { z } from 'zod';

const int = (def) => z.coerce.number().int().positive().default(def);
const num = (def) => z.coerce.number().min(-1).max(1).default(def);

const parsed = z
  .object({
    RAG_TOP_K: int(8),
    RAG_CANDIDATES: int(40),
    RAG_MIN_SIMILARITY: num(0.45),
    RAG_RELATIVE_WINDOW: num(0.2),
    RAG_MAX_CHUNKS_PER_FILE: int(3),
    RAG_MAX_CONTEXT_CHARS: int(28_000),
    RAG_HISTORY_MESSAGES: int(8),
    RAG_MAX_OUTPUT_TOKENS: int(8192),
    RAG_GENERATION_TIMEOUT_MS: int(150_000),
    RAG_BROAD_TOP_K: int(14),
    RAG_BROAD_MAX_CONTEXT_CHARS: int(36_000),
    RAG_FIRST_TOKEN_TIMEOUT_MS: int(45_000),
    RAG_IDLE_TIMEOUT_MS: int(30_000),
    RAG_GENERATION_RETRIES: z.coerce.number().int().min(0).max(6).default(3),
  })
  .parse(process.env);

/**
 * Retrieval and generation tuning. Mutable on purpose so tests can adjust limits.
 *
 * Similarity is cosine similarity (1 - pgvector cosine distance) between unit vectors.
 * A chunk is kept if it clears `minSimilarity` AND is within `relativeWindow` of the best
 * match. Keyword (full-text) hits may come in up to 0.1 below `minSimilarity`, because an
 * exact identifier match is strong evidence even when the embedding is only moderately close.
 */
export const ragConfig = {
  topK: parsed.RAG_TOP_K,
  candidates: parsed.RAG_CANDIDATES,
  minSimilarity: parsed.RAG_MIN_SIMILARITY,
  relativeWindow: parsed.RAG_RELATIVE_WINDOW,
  keywordSimilarityMargin: 0.1,
  maxChunksPerFile: parsed.RAG_MAX_CHUNKS_PER_FILE,
  maxContextChars: parsed.RAG_MAX_CONTEXT_CHARS,
  historyMessages: parsed.RAG_HISTORY_MESSAGES,
  maxOutputTokens: parsed.RAG_MAX_OUTPUT_TOKENS,
  /** Hard cap for one whole answer (all attempts and fallbacks). */
  generationTimeoutMs: parsed.RAG_GENERATION_TIMEOUT_MS,
  /** Broad / cross-file questions (overview, architecture, flows) get more, more diverse sources. */
  broadTopK: parsed.RAG_BROAD_TOP_K,
  broadMaxContextChars: parsed.RAG_BROAD_MAX_CONTEXT_CHARS,
  /** A model that has not produced its first token by then is treated as unavailable (retry / fallback). */
  firstTokenTimeoutMs: parsed.RAG_FIRST_TOKEN_TIMEOUT_MS,
  /** Longest silence allowed between streamed tokens once an answer has started. */
  idleTimeoutMs: parsed.RAG_IDLE_TIMEOUT_MS,
  /** Retries per model for transient errors (503 / 429 per-minute / network), before falling back. */
  generationRetries: parsed.RAG_GENERATION_RETRIES,
  /** Score bonus for the best keyword (full-text) hit; decays with 1/sqrt(rank). */
  keywordBoost: 0.08,
  /** Longest excerpt stored with a citation. */
  maxExcerptLines: 40,
};
