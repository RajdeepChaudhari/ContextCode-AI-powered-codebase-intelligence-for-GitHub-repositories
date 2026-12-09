import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Plain stub (not vi.fn): records calls and runs a swappable implementation.
const embedContent = Object.assign(
  async (req) => {
    embedContent.calls.push(req);
    const impl = embedContent.queue.length ? embedContent.queue.shift() : embedContent.impl;
    return impl(req);
  },
  {
    calls: [],
    queue: [],
    impl: async () => ({ embeddings: [] }),
    reset() {
      this.calls = [];
      this.queue = [];
      this.impl = async () => ({ embeddings: [] });
      return this;
    },
    always(fn) {
      this.impl = fn;
      return this;
    },
    once(fn) {
      this.queue.push(fn);
      return this;
    },
  },
);
vi.mock('@google/genai', () => ({
  GoogleGenAI: vi.fn(function GoogleGenAI() {
    this.models = { embedContent };
  }),
}));

const { createGeminiEmbedder, formatForEmbedding, isLegacyEmbeddingModel } = await import('../src/modules/ai/providers/gemini.js');
const embeddings = await import('../src/modules/ai/embeddings.js');
const { setEmbeddingProvider, embedDocuments, embedQuery, verifyEmbeddingModel, batchItems, normalize } = embeddings;

const vec = (n, fill = 1) => Array.from({ length: n }, () => fill);
const apiError = (status, message = 'error') => Object.assign(new Error(message), { status });

// Block body: a function returned from beforeEach would be run by Vitest as a cleanup hook.
beforeEach(() => {
  embedContent.reset();
});
afterEach(() => setEmbeddingProvider(null));

describe('Gemini embedding request shape', () => {
  it('gemini-embedding-2: one Content per text, prompt-based task, no taskType', async () => {
    embedContent.always(async () => ({ embeddings: [{ values: vec(768) }, { values: vec(768) }] }));
    const e = createGeminiEmbedder({ apiKey: 'k', model: 'gemini-embedding-2', dimensions: 768 });
    await e.embed(['a', 'b'], 'document');

    const req = embedContent.calls[0];
    expect(req.model).toBe('gemini-embedding-2');
    // A string[] would be aggregated into ONE vector by this model; each text must be its own Content.
    expect(req.contents).toEqual([{ role: 'user', parts: [{ text: 'a' }] }, { role: 'user', parts: [{ text: 'b' }] }]);
    expect(req.config.outputDimensionality).toBe(768);
    expect(req.config.taskType).toBeUndefined();
    expect(req.config.abortSignal).toBeInstanceOf(AbortSignal);
  });

  it('gemini-embedding-001: uses taskType for documents and code queries', async () => {
    embedContent.always(async () => ({ embeddings: [{ values: vec(768) }] }));
    const e = createGeminiEmbedder({ apiKey: 'k', model: 'gemini-embedding-001', dimensions: 768 });
    await e.embed(['doc'], 'document');
    await e.embed(['q'], 'query');
    expect(embedContent.calls[0].config.taskType).toBe('RETRIEVAL_DOCUMENT');
    expect(embedContent.calls[1].config.taskType).toBe('CODE_RETRIEVAL_QUERY');
  });

  it('formats task intent per model generation', () => {
    expect(isLegacyEmbeddingModel('gemini-embedding-001')).toBe(true);
    expect(isLegacyEmbeddingModel('models/gemini-embedding-2')).toBe(false);
    expect(formatForEmbedding('gemini-embedding-2', 'document', { title: 'src/a.js', text: 'code' })).toBe('title: src/a.js | text: code');
    expect(formatForEmbedding('gemini-embedding-2', 'query', { text: 'where is login?' })).toBe('task: code retrieval | query: where is login?');
    expect(formatForEmbedding('gemini-embedding-001', 'document', { title: 'src/a.js', text: 'code' })).toBe('src/a.js\n\ncode');
  });
});

describe('Gemini error handling', () => {
  it('retries 429 using the server-provided retryDelay, then succeeds', async () => {
    embedContent
      .once(async () => {
        throw apiError(429, '{"error":{"details":[{"retryDelay":"0.01s"}]}}');
      })
      .once(async () => {
        throw apiError(503);
      })
      .always(async () => ({ embeddings: [{ values: vec(768) }] }));
    const e = createGeminiEmbedder({ apiKey: 'k', model: 'gemini-embedding-2', dimensions: 768, retryBaseMs: 1 });
    await expect(e.embed(['a'], 'document')).resolves.toHaveLength(1);
    expect(embedContent.calls).toHaveLength(3);
  });

  it('gives up on a long 429 with a retryable error carrying retryAt', async () => {
    embedContent.always(async () => {
      throw apiError(429, 'quota exceeded, retry in 3600s');
    });
    const e = createGeminiEmbedder({ apiKey: 'k', model: 'gemini-embedding-2', dimensions: 768, retryBaseMs: 1 });
    const err = await e.embed(['a'], 'document').catch((x) => x);
    expect(err.code).toBe('EMBEDDING_RATE_LIMITED');
    expect(err.details.retryable).toBe(true);
    expect(new Date(err.details.retryAt).getTime()).toBeGreaterThan(Date.now() + 3_000_000);
    expect(embedContent.calls).toHaveLength(1);
  });

  it('does not retry invalid requests or unknown models', async () => {
    embedContent.always(async () => {
      throw apiError(404, 'model not found');
    });
    const e = createGeminiEmbedder({ apiKey: 'k', model: 'gemini-embedding-9', dimensions: 768, retryBaseMs: 1 });
    await expect(e.embed(['a'], 'document')).rejects.toMatchObject({ code: 'EMBEDDING_MODEL_NOT_FOUND' });
    expect(embedContent.calls).toHaveLength(1);

    embedContent.reset().always(async () => {
      throw apiError(400, 'API key not valid');
    });
    await expect(e.embed(['a'], 'document')).rejects.toMatchObject({ code: 'EMBEDDING_REQUEST_REJECTED' });
    expect(embedContent.calls).toHaveLength(1);
  });
});

describe('embedding contract validation', () => {
  const provider = (embed, model = 'test-model') => setEmbeddingProvider({ model, embed });

  it('normalises vectors to unit length', async () => {
    provider(async (texts) => texts.map(() => vec(768, 3)));
    const [v] = await embedDocuments([{ title: 'a.js', text: 'x' }]);
    expect(Math.hypot(...v)).toBeCloseTo(1, 10);
    expect(() => normalize(vec(768, 0))).toThrow(/invalid vector/);
  });

  it('rejects vectors that do not match vector(768)', async () => {
    provider(async (texts) => texts.map(() => vec(3072)));
    await expect(verifyEmbeddingModel()).rejects.toMatchObject({ code: 'EMBEDDING_DIMENSION_MISMATCH' });
    await expect(embedQuery('q')).rejects.toThrow(/3072-dimensional.*vector\(768\)/);
  });

  it('rejects aggregated responses (fewer vectors than inputs)', async () => {
    provider(async () => [vec(768)]);
    await expect(embedDocuments([{ title: 'a', text: '1' }, { title: 'b', text: '2' }])).rejects.toMatchObject({ code: 'EMBEDDING_COUNT_MISMATCH' });
  });

  it('batches by count and by total characters', () => {
    expect(batchItems(['a', 'b', 'c', 'd', 'e'], { size: 2, maxChars: 100 })).toEqual([['a', 'b'], ['c', 'd'], ['e']]);
    expect(batchItems(['aaaa', 'bbbb', 'cc'], { size: 10, maxChars: 6 })).toEqual([['aaaa'], ['bbbb', 'cc']]);
  });

  it('embeds queries with the query task format', async () => {
    const seen = [];
    provider(async (texts, kind) => {
      seen.push({ texts, kind });
      return texts.map(() => vec(768));
    }, 'gemini-embedding-2');
    await embedQuery('where is auth?');
    expect(seen[0]).toEqual({ texts: ['task: code retrieval | query: where is auth?'], kind: 'query' });
  });
});
