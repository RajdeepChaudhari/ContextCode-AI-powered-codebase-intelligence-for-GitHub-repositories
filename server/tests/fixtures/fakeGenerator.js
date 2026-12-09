const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    });
  });

/** Parses the sources ContextCode put in the final user turn: [{ id, path, startLine, endLine }]. */
export function promptSources(req) {
  const text = req.contents.at(-1).parts[0].text;
  const out = [];
  const re = /<<<SOURCE (S\d+) [0-9a-f]+>>>\npath: (.+)\nlines: (\d+)-(\d+)/g;
  for (let m; (m = re.exec(text)); ) out.push({ id: m[1], path: m[2], startLine: Number(m[3]), endLine: Number(m[4]) });
  return out;
}

/**
 * Stand-in for the Gemini generation provider (same interface). `respond(req, callIndex)`
 * returns a script: { chunks: string[], error?, errorAfter?, delayMs?, finishReason? }.
 * Records every request so tests can inspect the exact prompt.
 */
export function createFakeGenerator({ model = 'fake-chat', respond } = {}) {
  const calls = [];
  return {
    model,
    calls,
    async *stream(req) {
      calls.push(req);
      const plan = (await respond?.(req, calls.length - 1)) ?? { chunks: ['No answer scripted.'] };
      if (plan.error && !plan.errorAfter) throw plan.error;
      let i = 0;
      for (const text of plan.chunks ?? []) {
        if (plan.delayMs) await sleep(plan.delayMs, req.signal);
        if (req.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
        yield { type: 'text', text };
        if (plan.error && ++i === plan.errorAfter) throw plan.error;
      }
      yield { type: 'finish', finishReason: plan.finishReason ?? 'STOP', usage: { promptTokens: 1, outputTokens: 1, thoughtTokens: null, totalTokens: 2 } };
    },
  };
}
