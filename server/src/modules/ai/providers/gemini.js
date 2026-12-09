import { GoogleGenAI } from '@google/genai';
import { AppError } from '../../../lib/errors.js';
import { logger } from '../../../lib/logger.js';

const REQUEST_TIMEOUT_MS = 60_000;
const MAX_INLINE_WAIT_MS = 60_000;

/**
 * The two Gemini embedding generations take task intent differently (verified against
 * ai.google.dev docs and the @google/genai source, Dec 2026):
 * - gemini-embedding-001: `taskType` config (RETRIEVAL_DOCUMENT / CODE_RETRIEVAL_QUERY);
 *   truncated (non-3072) outputs are NOT normalised.
 * - gemini-embedding-2 (and later): `taskType` is rejected; intent goes in the text
 *   ("title: … | text: …" / "task: code retrieval | query: …"); output is auto-normalised.
 */
export const isLegacyEmbeddingModel = (model) => /(^|\/)(gemini-embedding-001|gemini-embedding-exp|text-embedding-)/.test(model);

export function formatForEmbedding(model, kind, { text, title }) {
  if (isLegacyEmbeddingModel(model)) {
    return kind === 'document' && title ? `${title}\n\n${text}` : text;
  }
  return kind === 'document' ? `title: ${title || 'none'} | text: ${text}` : `task: code retrieval | query: ${text}`;
}

function parseRetryDelayMs(message) {
  const m = /"retryDelay":\s*"(\d+(?:\.\d+)?)s"/.exec(message) ?? /retry in (\d+(?:\.\d+)?)s/i.exec(message);
  return m ? Math.ceil(Number(m[1]) * 1000) : null;
}

/**
 * The SDK's ApiError carries only `.status`; quota details (quotaId, retryDelay) are inside the
 * JSON message. A quotaId containing "PerDay" (e.g. GenerateRequestsPerDayPerProjectPerModel-FreeTier)
 * means the daily allowance is gone: retrying within minutes cannot help.
 */
function parseQuota(message) {
  const quotaId = /"quotaId":\s*"([^"]+)"/.exec(message)?.[1] ?? null;
  return { quotaId, daily: Boolean(quotaId && /PerDay/i.test(quotaId)) || /per[ _-]?day/i.test(message) };
}

/** The human part of an API error, never the raw JSON payload. */
export function cleanApiMessage(message) {
  const text = String(message ?? '');
  const inner = /"message":\s*"((?:[^"\\]|\\.)*)"/.exec(text)?.[1];
  const out = (inner ?? text)
    .replace(/\\n/g, ' ')
    .replace(/\\"/g, '"')
    .replace(/\{[\s\S]*\}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return (out || 'no details').slice(0, 200);
}

export function classify(err) {
  const status = err?.status ?? err?.code;
  const message = String(err?.message ?? err);
  if (status === 429) {
    const { quotaId, daily } = parseQuota(message);
    return { retryable: !daily, status, message, delayMs: parseRetryDelayMs(message), quotaId, daily };
  }
  if ([500, 502, 503, 504].includes(status)) return { retryable: true, status, message };
  if (err?.name === 'AbortError' || err?.name === 'TimeoutError' || /fetch failed|ECONNRESET|ETIMEDOUT|socket hang up/i.test(message)) {
    return { retryable: true, status: 0, message };
  }
  return { retryable: false, status, message };
}

const KINDS = {
  embedding: { prefix: 'EMBEDDING', noun: 'embedding', envVar: 'GEMINI_EMBEDDING_MODEL', label: 'Embedding' },
  generation: { prefix: 'GENERATION', noun: 'generation', envVar: 'GEMINI_CHAT_MODEL', label: 'Generation' },
};

const inWords = (ms) => {
  const s = Math.ceil(ms / 1000);
  if (s < 90) return `${s} seconds`;
  if (s < 5400) return `${Math.round(s / 60)} minutes`;
  return `${Math.round(s / 3600)} hours`;
};

/** Maps a classified Gemini failure to a stable code and a message that is safe to show users. */
export function toAppError({ status, message, retryable, delayMs, daily, quotaId }, model, kind = 'embedding') {
  const k = KINDS[kind];
  const retryAt = delayMs ? new Date(Date.now() + delayMs).toISOString() : undefined;
  if (status === 429 && daily) {
    return new AppError(429, `The daily Gemini quota for the ${k.noun} model "${model}" is used up${delayMs ? `; it resets in about ${inWords(delayMs)}` : ''}.`, {
      code: `${k.prefix}_QUOTA_EXHAUSTED`,
      details: { retryable: false, retryAt, model, quotaId },
    });
  }
  if (status === 429) {
    return new AppError(429, `Gemini is rate-limiting ${k.noun} requests to "${model}"${delayMs ? `; try again in ${inWords(delayMs)}` : ''}.`, {
      code: `${k.prefix}_RATE_LIMITED`,
      details: { retryable: true, retryAt, model, quotaId },
    });
  }
  if (status === 503) {
    return new AppError(503, `The Gemini ${k.noun} model "${model}" is temporarily overloaded (Google returned 503). Please try again in a moment.`, {
      code: `${k.prefix}_OVERLOADED`,
      details: { retryable: true, model },
    });
  }
  if (status === 404) {
    return new AppError(502, `${k.label} model "${model}" was not found. Check ${k.envVar}.`, { code: `${k.prefix}_MODEL_NOT_FOUND`, details: { model } });
  }
  if (status === 400 || status === 401 || status === 403) {
    return new AppError(502, `Gemini rejected the ${k.noun} request (${status}): ${cleanApiMessage(message)}`, {
      code: `${k.prefix}_REQUEST_REJECTED`,
      details: { model },
    });
  }
  if (status === 0) {
    return new AppError(502, `Could not reach Gemini for ${k.noun} (network error or timeout). Please try again.`, {
      code: `${k.prefix}_FAILED`,
      details: { retryable, model },
    });
  }
  return new AppError(502, `${k.label} request failed${status ? ` (${status})` : ''}: ${cleanApiMessage(message)}`, {
    code: `${k.prefix}_FAILED`,
    details: { retryable, model },
  });
}

/**
 * Low-level embedder: one API call per batch, retried with backoff.
 * Returns raw vectors in input order (validation/normalisation happen in embeddings.js).
 */
export function createGeminiEmbedder({ apiKey, model, dimensions, retries = 4, retryBaseMs = 1000 }) {
  const ai = new GoogleGenAI({ apiKey });
  const legacy = isLegacyEmbeddingModel(model);

  async function embed(texts, kind) {
    const config = {
      outputDimensionality: dimensions,
      ...(legacy && { taskType: kind === 'document' ? 'RETRIEVAL_DOCUMENT' : 'CODE_RETRIEVAL_QUERY' }),
    };
    // One Content per text. A plain string[] would be aggregated into ONE embedding by
    // multimodal models (gemini-embedding-2).
    const contents = texts.map((text) => ({ role: 'user', parts: [{ text }] }));

    for (let attempt = 0; ; attempt++) {
      try {
        // Fresh timeout per attempt.
        const res = await ai.models.embedContent({ model, contents, config: { ...config, abortSignal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) } });
        return (res.embeddings ?? []).map((e) => e.values ?? []);
      } catch (err) {
        const info = classify(err);
        const wait = backoffMs(attempt, retryBaseMs, info.delayMs);
        if (!info.retryable || attempt >= retries || wait > MAX_INLINE_WAIT_MS) throw toAppError(info, model);
        logger.warn({ status: info.status, attempt, wait }, 'Embedding request retry');
        await sleep(wait);
      }
    }
  }

  return { model, dimensions, embed };
}

// Finish reasons meaning the model refused or was stopped by policy, not a normal end.
const BLOCKED_FINISH = new Set(['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY']);

/** Gemini 3+ models accept `thinkingLevel`; older ones use a token budget, so they are left at their default. */
export function thinkingConfigFor(model, level) {
  if (!level || level === 'DEFAULT' || !/(^|\/)gemini-([3-9]|\d\d)/.test(model)) return undefined;
  return { thinkingLevel: level };
}

/** Exponential backoff with jitter; a server-provided retryDelay is honoured (plus jitter). */
export const backoffMs = (attempt, baseMs, serverDelayMs) =>
  serverDelayMs ? serverDelayMs + Math.random() * baseMs : baseMs * 2 ** attempt * (0.5 + Math.random());

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal.reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Streaming text generation (verified against @google/genai 3.8.0: `models.generateContentStream`
 * with `config.systemInstruction` / `config.abortSignal` / `config.thinkingConfig`). Yields
 *   { type: 'status', state: 'retrying', … }  before each retry of a failed attempt,
 *   { type: 'text', text }                     for each answer fragment (thought parts are skipped),
 *   { type: 'finish', finishReason, usage, model } once.
 *
 * Reliability:
 * - 503 / per-minute 429 / network errors are retried with exponential backoff and jitter, honouring
 *   Gemini's retryDelay, but only while nothing has been streamed (a retry would duplicate text) and
 *   only if the wait is short; a daily-quota 429 is never retried (see toAppError).
 * - First-token timeout: a model that has produced nothing after `firstTokenTimeoutMs` is treated
 *   as unavailable (GENERATION_TIMEOUT), so a fallback model can take over quickly.
 * - Idle timeout: once streaming, a silence longer than `idleTimeoutMs` ends the answer.
 * Temperature is left at the model default (Gemini 3 models are tuned for it).
 */
export function createGeminiGenerator({
  apiKey,
  model,
  retries = 3,
  retryBaseMs = 1000,
  maxRetryWaitMs = 20_000,
  firstTokenTimeoutMs = 45_000,
  idleTimeoutMs = 30_000,
  thinkingLevel = null,
}) {
  const ai = new GoogleGenAI({ apiKey });
  const thinkingConfig = thinkingConfigFor(model, thinkingLevel);

  async function* stream({ system, contents, signal, maxOutputTokens }) {
    for (let attempt = 0; ; attempt++) {
      if (signal?.aborted) throw signal.reason ?? Object.assign(new Error('aborted'), { name: 'AbortError' });
      // Per-attempt controller: the caller's signal OR our own stall timers.
      const ctrl = new AbortController();
      const onAbort = () => ctrl.abort(signal.reason);
      signal?.addEventListener('abort', onAbort, { once: true });
      let stalled = null;
      let timer = null;
      const arm = (ms, kind) => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          stalled = kind;
          ctrl.abort(Object.assign(new Error(`Gemini ${kind} timeout`), { name: 'TimeoutError' }));
        }, ms);
      };
      arm(firstTokenTimeoutMs, 'first-token');

      let yielded = false;
      let finishReason = null;
      let usage = null;
      try {
        const config = { systemInstruction: system, maxOutputTokens, abortSignal: ctrl.signal, ...(thinkingConfig && { thinkingConfig }) };
        const iterator = await ai.models.generateContentStream({ model, contents, config });
        for await (const chunk of iterator) {
          if (chunk.promptFeedback?.blockReason) {
            throw new AppError(422, `Gemini blocked the request (${chunk.promptFeedback.blockReason}).`, { code: 'GENERATION_BLOCKED' });
          }
          const candidate = chunk.candidates?.[0];
          for (const part of candidate?.content?.parts ?? []) {
            if (typeof part.text === 'string' && part.text && !part.thought) {
              yielded = true;
              arm(idleTimeoutMs, 'idle');
              yield { type: 'text', text: part.text };
            }
          }
          if (candidate?.finishReason) finishReason = candidate.finishReason;
          if (chunk.usageMetadata) usage = chunk.usageMetadata;
        }
        clearTimeout(timer);
        if (BLOCKED_FINISH.has(finishReason)) {
          throw new AppError(422, `Gemini stopped the answer (${finishReason}).`, { code: 'GENERATION_BLOCKED', details: { finishReason } });
        }
        yield {
          type: 'finish',
          finishReason,
          model,
          usage: usage && {
            promptTokens: usage.promptTokenCount ?? null,
            outputTokens: usage.candidatesTokenCount ?? null,
            thoughtTokens: usage.thoughtsTokenCount ?? null,
            totalTokens: usage.totalTokenCount ?? null,
          },
        };
        return;
      } catch (err) {
        clearTimeout(timer);
        if (signal?.aborted || err instanceof AppError) throw err;
        if (stalled === 'idle' || (stalled && yielded)) {
          throw new AppError(504, 'The AI stopped responding in the middle of the answer. The partial answer was kept; please try again.', {
            code: 'GENERATION_TIMEOUT',
            details: { model, stage: 'idle' },
          });
        }
        if (stalled) {
          throw new AppError(504, `The Gemini model "${model}" did not start answering within ${Math.round(firstTokenTimeoutMs / 1000)} seconds.`, {
            code: 'GENERATION_TIMEOUT',
            details: { model, stage: 'first-token', retryable: true },
          });
        }
        const info = classify(err);
        if (yielded) {
          // Never retried: the user already has part of this answer.
          throw new AppError(502, 'The connection to Gemini broke in the middle of the answer. The partial answer was kept; please try again.', {
            code: 'GENERATION_FAILED',
            details: { model, status: info.status, stage: 'stream' },
          });
        }
        const wait = backoffMs(attempt, retryBaseMs, info.delayMs);
        if (!info.retryable || attempt >= retries || wait > maxRetryWaitMs) throw toAppError(info, model, 'generation');
        logger.warn({ status: info.status, attempt, wait, model }, 'Generation request retry');
        yield { type: 'status', state: 'retrying', model, attempt: attempt + 1, waitMs: Math.round(wait), reason: info.status === 503 ? 'overloaded' : info.status === 429 ? 'rate_limited' : 'network' };
        await sleep(wait, signal);
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      }
    }
  }

  return { model, stream };
}
