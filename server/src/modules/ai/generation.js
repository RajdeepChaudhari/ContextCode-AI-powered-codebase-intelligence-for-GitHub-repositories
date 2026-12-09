import { env, features } from '../../config/env.js';
import { ragConfig } from '../../config/rag.js';
import { AppError, unavailable } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { createGeminiGenerator } from './providers/gemini.js';

/**
 * Provider-agnostic text generation. A provider only needs
 * `{ model, stream({ system, contents, signal, maxOutputTokens }) }` as an async generator
 * yielding `{ type: 'text', text }`, optionally `{ type: 'status', … }`, and finally
 * `{ type: 'finish', finishReason, usage, model? }`.
 *
 * Deliberately separate from the embedding provider: the chat model (GEMINI_CHAT_MODEL)
 * and the embedding model (GEMINI_EMBEDDING_MODEL) are different models with different APIs.
 */
let provider = null;

export function getGenerationProvider() {
  if (provider) return provider;
  if (!features.ai) throw unavailable('Gemini is not configured. Set GEMINI_API_KEY in server/.env.', 'AI_NOT_CONFIGURED');
  const models = [env.GEMINI_CHAT_MODEL, ...env.GEMINI_FALLBACK_CHAT_MODEL.split(',').map((m) => m.trim()).filter(Boolean)];
  const generators = [...new Set(models)].map((model) =>
    createGeminiGenerator({
      apiKey: env.GEMINI_API_KEY,
      model,
      retries: ragConfig.generationRetries,
      firstTokenTimeoutMs: ragConfig.firstTokenTimeoutMs,
      idleTimeoutMs: ragConfig.idleTimeoutMs,
      thinkingLevel: env.GEMINI_THINKING_LEVEL,
    }),
  );
  provider = withFallback(generators);
  return provider;
}

/** Test hook: swap in a fake provider (or null to restore the real one). */
export function setGenerationProvider(p) {
  provider = p;
}

// Failures that say "this model cannot answer right now", where another model may.
const FALLBACK_CODES = new Set([
  'GENERATION_QUOTA_EXHAUSTED',
  'GENERATION_RATE_LIMITED',
  'GENERATION_OVERLOADED',
  'GENERATION_FAILED',
  'GENERATION_TIMEOUT',
  'GENERATION_MODEL_NOT_FOUND',
]);

/**
 * Per-process memory of models that cannot answer for a while (daily quota used up, rate limited,
 * unknown model), so later questions skip them instead of spending a request and a few seconds
 * on a known failure. Keyed by model; holds the error to report and when to try again.
 */
const cooldowns = new Map();
export const resetGenerationCooldowns = () => cooldowns.clear();

function cooldownFor(err) {
  const retryAt = err.details?.retryAt ? Date.parse(err.details.retryAt) : null;
  switch (err.code) {
    case 'GENERATION_QUOTA_EXHAUSTED':
      return retryAt ?? Date.now() + 60 * 60_000;
    case 'GENERATION_RATE_LIMITED':
      return retryAt ?? Date.now() + 60_000;
    case 'GENERATION_MODEL_NOT_FOUND':
      return Date.now() + 10 * 60_000;
    default:
      return null; // overload / timeouts are transient: try the model again next time
  }
}

/**
 * Chains generators: the first is the configured chat model, the rest are fallbacks
 * (GEMINI_FALLBACK_CHAT_MODEL). A model is abandoned only BEFORE it streams any text, so an answer
 * never mixes two models; the switch is announced as `{ type: 'status', state: 'fallback' }`.
 * If every model fails, the most informative error is thrown: nothing is ever made up.
 */
export function withFallback(generators) {
  const [primary] = generators;
  return {
    model: primary.model,
    models: generators.map((g) => g.model),
    async *stream(req) {
      let lastErr = null;
      let previous = null;
      for (const g of generators) {
        const cooled = cooldowns.get(g.model);
        if (cooled && cooled.until > Date.now()) {
          lastErr = pickError(lastErr, cooled.error);
          previous = g.model;
          continue;
        }
        if (previous) {
          yield { type: 'status', state: 'fallback', from: previous, model: g.model, reason: lastErr?.code ?? null };
        }
        let yielded = false;
        try {
          for await (const event of g.stream(req)) {
            if (event.type === 'text') yielded = true;
            yield event.type === 'finish' ? { model: g.model, ...event } : event;
          }
          cooldowns.delete(g.model);
          return;
        } catch (err) {
          if (yielded || req.signal?.aborted || !(err instanceof AppError) || !FALLBACK_CODES.has(err.code)) throw err;
          const until = cooldownFor(err);
          if (until) cooldowns.set(g.model, { until, error: err });
          logger.warn({ model: g.model, code: err.code }, 'Generation model unavailable');
          lastErr = pickError(lastErr, err);
          previous = g.model;
        }
      }
      throw lastErr ?? new AppError(503, 'No AI model is available right now. Please try again later.', { code: 'GENERATION_UNAVAILABLE' });
    },
  };
}

// When several models fail, report the one that tells the user most: a quota that resets later
// beats a transient overload, which beats a generic failure.
const ERROR_RANK = { GENERATION_QUOTA_EXHAUSTED: 4, GENERATION_RATE_LIMITED: 3, GENERATION_OVERLOADED: 2, GENERATION_TIMEOUT: 2 };
function pickError(a, b) {
  if (!a) return b;
  const ra = ERROR_RANK[a.code] ?? 1;
  const rb = ERROR_RANK[b.code] ?? 1;
  if (rb !== ra) return rb > ra ? b : a;
  // Same kind: the earliest retry time is the useful one.
  const ta = Date.parse(a.details?.retryAt ?? '') || Infinity;
  const tb = Date.parse(b.details?.retryAt ?? '') || Infinity;
  return tb < ta ? b : a;
}
