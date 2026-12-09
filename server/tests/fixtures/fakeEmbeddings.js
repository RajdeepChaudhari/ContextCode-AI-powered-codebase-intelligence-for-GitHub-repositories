import crypto from 'node:crypto';

/** Deterministic pseudo-embedding: same text → same vector. Not normalised on purpose. */
export function fakeVector(text, dims = 768) {
  const out = new Array(dims);
  let seed = crypto.createHash('sha256').update(text).digest();
  for (let i = 0; i < dims; i++) {
    if (i % 32 === 0 && i) seed = crypto.createHash('sha256').update(seed).digest();
    out[i] = (seed[i % 32] - 128) / 64;
  }
  return out;
}

/**
 * Stand-in for the Gemini provider (same interface). Records every call; optional
 * `onEmbed(texts, kind, callIndex)` hook can throw or return custom vectors.
 */
export function createFakeEmbedder({ model = 'fake-embedding', dims = 768, onEmbed } = {}) {
  const calls = [];
  return {
    model,
    calls,
    embeddedTexts: () => calls.filter((c) => c.kind === 'document' && !c.probe).flatMap((c) => c.texts),
    async embed(texts, kind) {
      const probe = texts.some((t) => t.includes('export class Probe {}'));
      calls.push({ texts, kind, probe });
      const custom = onEmbed?.(texts, kind, calls.length - 1);
      if (custom) return custom;
      return texts.map((t) => fakeVector(t, dims));
    },
  };
}

const STOP = new Set('the and for with from this that what does how where which when are was were into your you our use uses used using its it is be by of to in on an a or as at'.split(' '));

/**
 * Bag-of-words pseudo-embedding: tokens (identifiers split on camelCase/snake_case, crudely
 * stemmed to 5 letters) are hashed into dimensions, so texts sharing vocabulary are close.
 * Lets retrieval tests assert real ranking behaviour without a network model.
 * The Gemini format prefixes ("title: … | text:", "task: … | query:") are stripped first.
 */
export function semanticVector(text, dims = 768) {
  const body = String(text)
    .replace(/^title: (.*?) \| text: /s, '$1 ')
    .replace(/^task: code retrieval \| query: /, '');
  const v = new Array(dims).fill(0);
  const tokens = (body.match(/[A-Za-z][A-Za-z0-9]*/g) ?? []).flatMap((t) => [t, ...t.split(/(?<=[a-z0-9])(?=[A-Z])/)]);
  for (const raw of tokens) {
    const t = raw.toLowerCase();
    if (t.length < 3 || STOP.has(t)) continue;
    const h = crypto.createHash('sha1').update(t.slice(0, 5)).digest();
    v[h.readUInt32BE(0) % dims] += h[4] & 1 ? 1 : -1;
  }
  if (v.every((x) => x === 0)) v[dims - 1] = 1;
  return v;
}

export function createSemanticEmbedder({ model = 'gemini-embedding-2', dims = 768 } = {}) {
  const calls = [];
  return {
    model,
    calls,
    queries: () => calls.filter((c) => c.kind === 'query').flatMap((c) => c.texts),
    async embed(texts, kind) {
      calls.push({ texts, kind });
      return texts.map((t) => semanticVector(t, dims));
    },
  };
}
