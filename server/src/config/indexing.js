import { z } from 'zod';

const int = (def) => z.coerce.number().int().positive().default(def);

const parsed = z
  .object({
    INDEX_MAX_FILES: int(2000),
    INDEX_MAX_FILE_BYTES: int(200_000),
    INDEX_MAX_TOTAL_BYTES: int(30_000_000),
    INDEX_FETCH_CONCURRENCY: int(4),
    INDEX_GROUP_SIZE: int(24),
    INDEX_JOB_CONCURRENCY: int(2),
    INDEX_MAX_ATTEMPTS: int(3),
    INDEX_RETRY_BASE_MS: int(30_000),
    EMBED_BATCH_SIZE: int(50),
    EMBED_BATCH_MAX_CHARS: int(120_000),
  })
  .parse(process.env);

/**
 * Indexing limits and tuning. Mutable on purpose so tests can tighten limits
 * without re-importing modules.
 */
export const indexingConfig = {
  maxFiles: parsed.INDEX_MAX_FILES,
  maxFileBytes: parsed.INDEX_MAX_FILE_BYTES,
  maxTotalBytes: parsed.INDEX_MAX_TOTAL_BYTES,
  fetchConcurrency: parsed.INDEX_FETCH_CONCURRENCY,
  groupSize: parsed.INDEX_GROUP_SIZE,
  jobConcurrency: parsed.INDEX_JOB_CONCURRENCY,
  maxAttempts: parsed.INDEX_MAX_ATTEMPTS,
  retryBaseMs: parsed.INDEX_RETRY_BASE_MS,
  githubRetryBaseMs: 500,
  embedBatchSize: parsed.EMBED_BATCH_SIZE,
  embedBatchMaxChars: parsed.EMBED_BATCH_MAX_CHARS,
  embedRetryBaseMs: 1000,
};

/** pgvector column is vector(768); every embedding must match exactly. */
export const EMBEDDING_DIMENSIONS = 768;
/** Bump when chunking logic changes so existing files are re-chunked on next index. */
export const CHUNKER_VERSION = 'chunker-v1';
