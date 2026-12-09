import { beforeEach, describe, expect, it, vi } from 'vitest';

// Scripted stand-in for the SDK's models.generateContentStream.
const sdk = { calls: [], queue: [] };
vi.mock('@google/genai', () => ({
  GoogleGenAI: vi.fn(function GoogleGenAI() {
    this.models = {
      generateContentStream: async (req) => {
        sdk.calls.push(req);
        const next = sdk.queue.shift();
        if (next instanceof Error) throw next;
        return (async function* () {
          for (const item of next) {
            if (item instanceof Error) throw item;
            if (item === 'HANG') {
              // A model that goes silent: only the request's abort signal ends the wait.
              await new Promise((_, reject) => req.config.abortSignal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
            }
            yield item;
          }
        })();
      },
    };
  }),
}));

const { createGeminiGenerator } = await import('../src/modules/ai/providers/gemini.js');
const { withFallback, resetGenerationCooldowns } = await import('../src/modules/ai/generation.js');
const { AppError } = await import('../src/lib/errors.js');
const { resolveCitations, stripCitationMarkers } = await import('../src/modules/ai/citations.js');
const { buildPrompt, historyToContents } = await import('../src/modules/ai/prompt.js');

const apiError = (status, message = `HTTP ${status}`) => Object.assign(new Error(message), { status });
const chunk = (parts, extra = {}) => ({ candidates: [{ content: { parts }, ...extra }], ...extra.top });

async function collect(gen) {
  const out = [];
  for await (const e of gen) out.push(e);
  return out;
}

beforeEach(() => {
  sdk.calls = [];
  sdk.queue = [];
});

describe('Gemini streaming generator', () => {
  const make = (opts = {}) => createGeminiGenerator({ apiKey: 'k', model: 'gemini-3.8-flash', retryBaseMs: 1, ...opts });

  it('streams answer text, skips thought parts and reports finish + usage + model', async () => {
    sdk.queue.push([
      chunk([{ text: 'thinking…', thought: true }]),
      chunk([{ text: 'Hello ' }]),
      { candidates: [{ content: { parts: [{ text: 'world' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, totalTokenCount: 12 } },
    ]);
    const caller = new AbortController();
    const events = await collect(make().stream({ system: 'rules', contents: [{ role: 'user', parts: [{ text: 'q' }] }], signal: caller.signal, maxOutputTokens: 100 }));
    expect(events).toEqual([
      { type: 'text', text: 'Hello ' },
      { type: 'text', text: 'world' },
      { type: 'finish', finishReason: 'STOP', model: 'gemini-3.8-flash', usage: { promptTokens: 10, outputTokens: 2, thoughtTokens: null, totalTokens: 12 } },
    ]);
    expect(sdk.calls[0]).toMatchObject({ model: 'gemini-3.8-flash', config: { systemInstruction: 'rules', maxOutputTokens: 100 } });
    // The SDK gets a per-attempt signal (the caller's abort or our stall timers end it).
    expect(sdk.calls[0].config.abortSignal).toBeInstanceOf(AbortSignal);
  });

  it('sets thinkingLevel only for Gemini 3+ models', async () => {
    sdk.queue.push([chunk([{ text: 'a' }])], [chunk([{ text: 'b' }])], [chunk([{ text: 'c' }])]);
    await collect(make({ thinkingLevel: 'LOW' }).stream({ contents: [] }));
    await collect(createGeminiGenerator({ apiKey: 'k', model: 'gemini-2.5-flash', thinkingLevel: 'LOW' }).stream({ contents: [] }));
    await collect(make({ thinkingLevel: 'DEFAULT' }).stream({ contents: [] }));
    expect(sdk.calls[0].config.thinkingConfig).toEqual({ thinkingLevel: 'LOW' });
    expect(sdk.calls[1].config.thinkingConfig).toBeUndefined();
    expect(sdk.calls[2].config.thinkingConfig).toBeUndefined();
  });

  it('retries the initial request on 503 (announcing it) but never after text has streamed', async () => {
    sdk.queue.push(apiError(503), [chunk([{ text: 'ok' }], { finishReason: 'STOP' })]);
    const events = await collect(make().stream({ contents: [] }));
    expect(events.map((e) => e.type)).toEqual(['status', 'text', 'finish']);
    expect(events[0]).toMatchObject({ state: 'retrying', model: 'gemini-3.8-flash', attempt: 1, reason: 'overloaded' });
    expect(sdk.calls).toHaveLength(2);

    sdk.calls = [];
    sdk.queue.push([chunk([{ text: 'partial' }]), apiError(503, 'fetch failed')]);
    const seen = [];
    const err = await (async () => {
      try {
        for await (const e of make().stream({ contents: [] })) seen.push(e);
      } catch (e) {
        return e;
      }
    })();
    expect(seen).toEqual([{ type: 'text', text: 'partial' }]);
    expect(err.code).toBe('GENERATION_FAILED');
    expect(sdk.calls).toHaveLength(1);
  });

  it('gives up after the configured retries with a friendly overload error (no raw JSON)', async () => {
    const raw = '{"error":{"code":503,"message":"This model is currently experiencing high demand. Please try again later.","status":"UNAVAILABLE"}}';
    sdk.queue.push(apiError(503, raw), apiError(503, raw), apiError(503, raw));
    const err = await collect(make({ retries: 2 }).stream({ contents: [] })).catch((e) => e);
    expect(err).toMatchObject({ status: 503, code: 'GENERATION_OVERLOADED' });
    expect(err.message).not.toContain('{');
    expect(err.message).toContain('gemini-3.8-flash');
    expect(sdk.calls).toHaveLength(3);
  });

  it('maps API errors to stable codes', async () => {
    sdk.queue.push(apiError(404, 'models/gemini-x is not found'));
    await expect(collect(make().stream({ contents: [] }))).rejects.toMatchObject({ code: 'GENERATION_MODEL_NOT_FOUND' });
    sdk.queue.push(apiError(400, '{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT"}}'));
    const rejected = await collect(make().stream({ contents: [] })).catch((e) => e);
    expect(rejected).toMatchObject({ code: 'GENERATION_REQUEST_REJECTED' });
    expect(rejected.message).toBe('Gemini rejected the generation request (400): API key not valid. Please pass a valid API key.');
    sdk.queue.push(apiError(429, 'quota, retry in 3600s'));
    await expect(collect(make().stream({ contents: [] }))).rejects.toMatchObject({ status: 429, code: 'GENERATION_RATE_LIMITED' });
  });

  it('recognises an exhausted daily quota and does not retry it', async () => {
    const daily =
      '{"error":{"code":429,"message":"You exceeded your current quota.","status":"RESOURCE_EXHAUSTED","details":[{"@type":"type.googleapis.com/google.rpc.QuotaFailure","violations":[{"quotaMetric":"generativelanguage.googleapis.com/generate_content_free_tier_requests","quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier","quotaValue":"20"}]},{"@type":"type.googleapis.com/google.rpc.RetryInfo","retryDelay":"45039s"}]}}';
    sdk.queue.push(apiError(429, daily));
    const err = await collect(make().stream({ contents: [] })).catch((e) => e);
    expect(err).toMatchObject({ status: 429, code: 'GENERATION_QUOTA_EXHAUSTED', details: { retryable: false, quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' } });
    expect(err.message).toMatch(/daily Gemini quota .*gemini-3\.8-flash.* resets in about 13 hours/);
    expect(new Date(err.details.retryAt).getTime()).toBeGreaterThan(Date.now() + 44_000_000);
    expect(sdk.calls).toHaveLength(1);
  });

  it('honours a short retryDelay for a per-minute 429', async () => {
    sdk.queue.push(apiError(429, '{"error":{"details":[{"retryDelay":"0.02s"}]}}'), [chunk([{ text: 'ok' }])]);
    const events = await collect(make().stream({ contents: [] }));
    expect(events[0]).toMatchObject({ type: 'status', state: 'retrying', reason: 'rate_limited' });
    expect(events[0].waitMs).toBeGreaterThanOrEqual(20);
  });

  it('times out a model that produces no first token, and an answer that stalls mid-stream', async () => {
    sdk.queue.push(['HANG']);
    const first = await collect(make({ firstTokenTimeoutMs: 30 }).stream({ contents: [] })).catch((e) => e);
    expect(first).toMatchObject({ code: 'GENERATION_TIMEOUT', details: { stage: 'first-token' } });

    sdk.queue.push([chunk([{ text: 'Half an ' }]), 'HANG']);
    const seen = [];
    const idle = await (async () => {
      try {
        for await (const e of make({ idleTimeoutMs: 30 }).stream({ contents: [] })) seen.push(e);
      } catch (e) {
        return e;
      }
    })();
    expect(seen).toEqual([{ type: 'text', text: 'Half an ' }]);
    expect(idle).toMatchObject({ code: 'GENERATION_TIMEOUT', details: { stage: 'idle' } });
  });

  it('treats safety stops and blocked prompts as GENERATION_BLOCKED', async () => {
    sdk.queue.push([chunk([{ text: 'Some' }]), chunk([], { finishReason: 'SAFETY' })]);
    await expect(collect(make().stream({ contents: [] }))).rejects.toMatchObject({ code: 'GENERATION_BLOCKED' });
    sdk.queue.push([{ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } }]);
    await expect(collect(make().stream({ contents: [] }))).rejects.toMatchObject({ code: 'GENERATION_BLOCKED' });
  });

  it('does not call or retry once the caller aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(collect(make().stream({ contents: [], signal: controller.signal }))).rejects.toMatchObject({ name: 'AbortError' });
    expect(sdk.calls).toHaveLength(0);
  });
});

describe('model fallback', () => {
  const fake = (model, script) => ({
    model,
    calls: 0,
    async *stream() {
      this.calls++;
      const step = typeof script === 'function' ? script(this.calls) : script;
      if (step instanceof Error) throw step;
      for (const t of step) yield { type: 'text', text: t };
      yield { type: 'finish', finishReason: 'STOP', usage: null };
    },
  });
  const quota = (retryAt) => new AppError(429, 'daily quota', { code: 'GENERATION_QUOTA_EXHAUSTED', details: { retryAt } });

  beforeEach(() => resetGenerationCooldowns());

  it('switches to the fallback model before any text, says so, and reports which model answered', async () => {
    const primary = fake('gemini-3.8-flash', new AppError(503, 'overloaded', { code: 'GENERATION_OVERLOADED' }));
    const backup = fake('gemini-3.5-flash-lite', ['From the fallback.']);
    const events = await collect(withFallback([primary, backup]).stream({ contents: [] }));
    expect(events).toEqual([
      { type: 'status', state: 'fallback', from: 'gemini-3.8-flash', model: 'gemini-3.5-flash-lite', reason: 'GENERATION_OVERLOADED' },
      { type: 'text', text: 'From the fallback.' },
      { type: 'finish', finishReason: 'STOP', usage: null, model: 'gemini-3.5-flash-lite' },
    ]);
  });

  it('skips a model whose daily quota is used up until it resets', async () => {
    const primary = fake('gemini-3.8-flash', quota(new Date(Date.now() + 3_600_000).toISOString()));
    const backup = fake('gemini-3.5-flash-lite', ['ok']);
    const chain = withFallback([primary, backup]);
    await collect(chain.stream({ contents: [] }));
    await collect(chain.stream({ contents: [] }));
    expect(primary.calls).toBe(1); // second question did not waste a request
    expect(backup.calls).toBe(2);
  });

  it('never switches models after text was streamed, and never on non-transient errors', async () => {
    const midStream = fake('a', (n) => (n === 1 ? ['partial'] : []));
    midStream.stream = async function* () {
      yield { type: 'text', text: 'partial' };
      throw new AppError(502, 'broke', { code: 'GENERATION_FAILED' });
    };
    const backup = fake('b', ['other']);
    await expect(collect(withFallback([midStream, backup]).stream({ contents: [] }))).rejects.toMatchObject({ code: 'GENERATION_FAILED' });
    expect(backup.calls).toBe(0);

    const blocked = fake('c', new AppError(422, 'blocked', { code: 'GENERATION_BLOCKED' }));
    await expect(collect(withFallback([blocked, backup]).stream({ contents: [] }))).rejects.toMatchObject({ code: 'GENERATION_BLOCKED' });
    expect(backup.calls).toBe(0);
  });

  it('when every model fails, reports the most useful error (quota with its reset time)', async () => {
    const at = new Date(Date.now() + 7_200_000).toISOString();
    const a = fake('a', new AppError(503, 'overloaded', { code: 'GENERATION_OVERLOADED' }));
    const b = fake('b', quota(at));
    const err = await collect(withFallback([a, b]).stream({ contents: [] })).catch((e) => e);
    expect(err).toMatchObject({ code: 'GENERATION_QUOTA_EXHAUSTED', details: { retryAt: at } });
  });
});

describe('citation resolution', () => {
  const retrieval = {
    repository: { fullName: 'octo/app' },
    sources: [
      { id: 'S1', fileId: 'f1', filePath: 'src/a.js', language: 'javascript', startLine: 10, endLine: 14, content: 'l10\nl11\nl12\nl13\nl14', commitSha: 'abc', chunkIds: ['c1'], symbols: ['a'], similarity: 0.8 },
      { id: 'S2', fileId: 'f2', filePath: 'src/b.js', language: 'javascript', startLine: 1, endLine: 2, content: 'b1\nb2', commitSha: 'abc', chunkIds: ['c2'], symbols: [], similarity: 0.7 },
    ],
  };

  it('resolves ids and line ranges to retrieved metadata only', () => {
    const { text, citations, invalidMarkers } = resolveCitations('A [S1:11-12], B [S2] and C [S1:12–20] D [S1:3-4] E [S7] F [S2; S1:13].', retrieval);
    expect(citations.map((c) => [c.key, c.filePath, c.startLine, c.endLine, c.excerpt, c.adjusted ?? false])).toEqual([
      ['S1:11-12', 'src/a.js', 11, 12, 'l11\nl12', false],
      ['S2', 'src/b.js', 1, 2, 'b1\nb2', false],
      ['S1:12-14', 'src/a.js', 12, 14, 'l12\nl13\nl14', true], // clamped
      ['S1', 'src/a.js', 10, 14, 'l10\nl11\nl12\nl13\nl14', true], // outside → whole source
      ['S1:13-13', 'src/a.js', 13, 13, 'l13', false],
    ]);
    expect(citations[0]).toMatchObject({ repository: 'octo/app', commitSha: 'abc', fileId: 'f1', chunkIds: ['c1'] });
    expect(invalidMarkers).toEqual(['S7']);
    expect(text).toBe('A [S1:11-12], B [S2] and C [S1:12-14] D [S1] E F [S2][S1:13-13].');
  });

  it('understands mixed groups models write in practice: profile tokens and bare line numbers', () => {
    // Seen in live answers: "[S1:11, Profile]", "[Profile, S2]", "[S1:11, 13]" and "[Profile]" alone.
    const { text, citations, invalidMarkers } = resolveCitations('A [S1:11, Profile]. B [Profile, S2]. C [S1:11, 13]. D [Profile]. E [repository profile].', retrieval);
    expect(text).toBe('A [S1:11-11]. B [S2]. C [S1:11-11][S1:13-13]. D. E.');
    expect(citations.map((c) => c.key)).toEqual(['S1:11-11', 'S2', 'S1:13-13']);
    expect(invalidMarkers).toEqual([]);
    // Brackets without a source or profile token are ordinary text.
    expect(resolveCitations('Use arr[0] or [1, 2] and see [3].', retrieval).text).toBe('Use arr[0] or [1, 2] and see [3].');
    expect(stripCitationMarkers('Counts come from it [Profile] and [S1, 12]; keep [1, 2].')).toBe('Counts come from it and; keep [1, 2].');
  });

  it('leaves code and ordinary brackets untouched', () => {
    const src = 'Use `arr[S1]`? No: matrix[1][2] and [link](http://x) stay. ```js\nconst a = b ;\n```';
    expect(resolveCitations(src, { ...retrieval, sources: [] }).text).toBe(src);
    const fenced = '```js\nx[S1]\n``` then [S1] and an open fence ```\n[S1]';
    expect(resolveCitations(fenced, retrieval).text).toBe(fenced);
    expect(resolveCitations(fenced, retrieval).citations).toHaveLength(1);
    expect(stripCitationMarkers('Keep `a[S1]` drop [S1].')).toBe('Keep `a[S1]` drop.');
    expect(stripCitationMarkers('See [S1] and [S2:3-4].')).toBe('See and.');
  });
});

describe('prompt construction', () => {
  const retrieval = {
    repository: { fullName: 'octo/app' },
    commitSha: 'a'.repeat(40),
    branch: 'main',
    insufficientEvidence: false,
    sources: [{ id: 'S1', filePath: 'src/a.js', language: 'javascript', startLine: 9, endLine: 11, content: 'x\ny\nz', symbols: ['a', 'a'] }],
  };

  it('puts rules in the system instruction and repository text in nonce-delimited data blocks', () => {
    const p1 = buildPrompt({ retrieval, question: 'What is a?' });
    const p2 = buildPrompt({ retrieval, question: 'What is a?' });
    expect(p1.nonce).not.toBe(p2.nonce);
    expect(p1.system).toContain(`Indexed snapshot: branch "main", commit ${'a'.repeat(40)}`);
    expect(p1.system).toContain(p1.nonce);
    const turn = p1.contents.at(-1).parts[0].text;
    expect(turn).toContain(`<<<SOURCE S1 ${p1.nonce}>>>\npath: src/a.js\nlines: 9-11\nlanguage: javascript\nsymbols: a\n---\n 9 | x\n10 | y\n11 | z\n<<<END SOURCE S1 ${p1.nonce}>>>`);
    expect(turn.endsWith('User question:\nWhat is a?')).toBe(true);
  });

  it('builds alternating history without old citation markers', () => {
    const contents = historyToContents([
      { role: 'ASSISTANT', content: 'orphan' },
      { role: 'USER', content: 'q1' },
      { role: 'ASSISTANT', content: 'a1 [S1].' },
      { role: 'USER', content: 'q2' },
      { role: 'USER', content: 'q3' },
      { role: 'ASSISTANT', content: 'a3' },
      { role: 'USER', content: 'unanswered' },
    ]);
    expect(contents).toEqual([
      { role: 'user', parts: [{ text: 'q1' }] },
      { role: 'model', parts: [{ text: 'a1.' }] },
      { role: 'user', parts: [{ text: 'q2\n\nq3' }] },
      { role: 'model', parts: [{ text: 'a3' }] },
    ]);
  });
});
