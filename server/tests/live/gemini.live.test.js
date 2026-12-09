import { describe, expect, it } from 'vitest';
import { env } from '../../src/config/env.js';
import { createGeminiEmbedder, createGeminiGenerator, formatForEmbedding } from '../../src/modules/ai/providers/gemini.js';
import { EMBEDDING_DIMENSIONS } from '../../src/config/indexing.js';

/**
 * LIVE: real requests to the Gemini API with GEMINI_API_KEY from server/.env.
 * Skipped (not passed) when no key is configured.
 */
const hasKey = Boolean(env.GEMINI_API_KEY);
const live = hasKey ? describe : describe.skip;
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const norm = (a) => Math.sqrt(dot(a, a));
const cosine = (a, b) => dot(a, b) / (norm(a) * norm(b));

live(`Gemini embeddings (${env.GEMINI_EMBEDDING_MODEL})`, () => {
  const embedder = createGeminiEmbedder({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_EMBEDDING_MODEL, dimensions: EMBEDDING_DIMENSIONS });
  // The provider embeds strings; task intent and titles are put into the text exactly as the app does.
  const doc = (d) => formatForEmbedding(env.GEMINI_EMBEDDING_MODEL, 'document', d);
  const query = (text) => formatForEmbedding(env.GEMINI_EMBEDDING_MODEL, 'query', { text });

  it('returns vectors with the dimension the database column expects', async () => {
    const [v] = await embedder.embed([doc({ text: 'export function add(a, b) { return a + b; }', title: 'src/math.js' })], 'document');
    expect(v).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(v.every(Number.isFinite)).toBe(true);
  });

  it('places a code query closer to the relevant code than to unrelated code', async () => {
    const docs = await embedder.embed(
      [
        { title: 'src/auth/login.js', text: 'export async function login(email, password) { const user = await db.users.findByEmail(email); if (!user || !(await bcrypt.compare(password, user.hash))) throw new Error("Invalid credentials"); return issueSession(user); }' },
        { title: 'src/styles/theme.css', text: ':root { --primary: #3366ff; --radius: 8px; } .button { background: var(--primary); border-radius: var(--radius); }' },
      ].map(doc),
      'document',
    );
    const [q] = await embedder.embed([query('how is the user password checked when logging in?')], 'query');
    expect(cosine(q, docs[0])).toBeGreaterThan(cosine(q, docs[1]));
  });
});

live(`Gemini generation (${env.GEMINI_CHAT_MODEL})`, () => {
  const generator = createGeminiGenerator({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_CHAT_MODEL });

  it('streams text and reports token usage', async () => {
    const events = [];
    for await (const e of generator.stream({
      system: 'Answer in one short sentence.',
      contents: [{ role: 'user', parts: [{ text: 'What does the HTTP status code 404 mean?' }] }],
      maxOutputTokens: 1024,
      signal: AbortSignal.timeout(60_000),
    })) {
      events.push(e);
    }
    const text = events.filter((e) => e.type === 'text').map((e) => e.text).join('');
    expect(text.length).toBeGreaterThan(0);
    const finish = events.at(-1);
    expect(finish.type).toBe('finish');
    expect(finish.usage?.promptTokens).toBeGreaterThan(0);
  });
});

// Error handling against the real endpoint: needs network access but no valid key.
describe('Gemini error handling (live endpoint, invalid key)', () => {
  it('maps a rejected API key to a non-retryable application error', async () => {
    const embedder = createGeminiEmbedder({ apiKey: 'invalid-key-for-testing', model: env.GEMINI_EMBEDDING_MODEL, dimensions: EMBEDDING_DIMENSIONS, retries: 0 });
    const err = await embedder.embed(['hello'], 'query').then(
      () => null,
      (e) => e,
    );
    expect(err).not.toBeNull();
    if (err.code === 'EMBEDDING_FAILED' && err.details?.retryable) {
      // No network route to the API from this machine: say so instead of passing silently.
      throw new Error(`Gemini endpoint unreachable from this environment: ${err.message}`);
    }
    expect(err.code).toBe('EMBEDDING_REQUEST_REJECTED');
    expect(err.message).not.toContain('invalid-key-for-testing');
  });
});
