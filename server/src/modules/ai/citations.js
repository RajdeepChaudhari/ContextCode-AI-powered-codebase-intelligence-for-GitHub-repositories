import { ragConfig } from '../../config/rag.js';

// One reference: S3, S3:12 or S3:12-20.
const REF = String.raw`S\d{1,3}(?::\d{1,7}(?:\s*[-–]\s*\d{1,7})?)?`;
// A bracketed marker holding one or more references: [S1], [S1:4-9], [S1, S3:2-5].
// Leading spaces/tabs are captured so a removed marker does not leave "word ." behind.
// Models also write mixed groups seen in live answers: [S9:1, Profile], [S12:193, 201] (a bare line
// continues the previous source) and [Profile] alone (a repository-profile fact, which has no source).
const PROFILE_TOKEN = String.raw`(?:repository\s+)?profile`;
const LINES = String.raw`\d{1,7}(?:\s*[-–]\s*\d{1,7})?`;
const TOKEN = String.raw`(?:${REF}|${PROFILE_TOKEN}|${LINES})`;
const MARKER = new RegExp(String.raw`([ \t]*)\[\s*(${TOKEN}(?:\s*[,;]\s*${TOKEN})*)\s*\]`, 'gi');
const PARSE_REF = /^S(\d{1,3})(?::(\d{1,7})(?:\s*[-–]\s*(\d{1,7}))?)?$/;
const IS_PROFILE = new RegExp(`^${PROFILE_TOKEN}$`, 'i');
const IS_LINES = new RegExp(`^${LINES}$`);
const splitGroup = (inner) => inner.split(/\s*[,;]\s*/).map((t) => t.trim());
// Only groups that name a source or the profile are markers; "[3]" or "[1, 2]" in prose is not.
const isMarkerGroup = (inner) => splitGroup(inner).some((t) => /^S\d/.test(t) || IS_PROFILE.test(t));

// Fenced blocks (possibly unterminated) and inline code spans: never rewritten.
const CODE = /(```[\s\S]*?(?:```|$)|`[^`\n]*`)/;

/** Applies `fn` to the prose parts of Markdown, leaving code untouched. */
const mapProse = (text, fn) =>
  String(text)
    .split(CODE)
    .map((part, i) => (i % 2 ? part : fn(part)))
    .join('');

/** Removes every citation marker (used for history, where source ids no longer apply). */
export const stripCitationMarkers = (text) => mapProse(text, (t) => t.replace(MARKER, (whole, space, inner) => (isMarkerGroup(inner) ? '' : whole)));

function excerptFor(source, startLine, endLine) {
  const lines = source.content.split('\n').slice(startLine - source.startLine, endLine - source.startLine + 1);
  const truncated = lines.length > ragConfig.maxExcerptLines;
  return { excerpt: lines.slice(0, ragConfig.maxExcerptLines).join('\n'), excerptTruncated: truncated };
}

/**
 * Turns the model's [Sn] / [Sn:a-b] markers into citations built ONLY from retrieved sources.
 * - Unknown ids (e.g. [S9] when there are 4 sources) are removed from the text.
 * - Line ranges are clamped to the source's lines; a range entirely outside it falls back to
 *   the whole source. All metadata (repository, path, lines, excerpt, commit) comes from the
 *   retrieval result, never from the model's text.
 *
 * @returns {{ text: string, citations: object[], invalidMarkers: string[] }}
 */
export function resolveCitations(text, retrieval) {
  const byId = new Map(retrieval.sources.map((s) => [s.id, s]));
  const citations = new Map();
  const invalidMarkers = [];

  const cleaned = mapProse(text, (prose) => prose.replace(MARKER, (whole, space, inner) => {
    if (!isMarkerGroup(inner)) return whole;
    const out = [];
    let previous = null;
    for (const token of splitGroup(inner)) {
      if (IS_PROFILE.test(token)) continue; // a profile fact: stated in prose, nothing to link
      // "201" after "S12:193" means S12 line 201.
      const ref = IS_LINES.test(token) && previous ? `${previous}:${token}` : token;
      const m = PARSE_REF.exec(ref);
      if (m) previous = `S${Number(m[1])}`;
      const source = m && byId.get(`S${Number(m[1])}`);
      if (!source) {
        invalidMarkers.push(ref.trim());
        continue;
      }
      let start = source.startLine;
      let end = source.endLine;
      let adjusted = false;
      if (m[2]) {
        let a = Number(m[2]);
        let b = Number(m[3] ?? m[2]);
        if (a > b) [a, b] = [b, a];
        if (b < source.startLine || a > source.endLine) {
          adjusted = true; // outside the excerpt: the model's lines cannot be trusted
        } else {
          start = Math.max(a, source.startLine);
          end = Math.min(b, source.endLine);
          adjusted = start !== a || end !== b;
        }
      }
      const wholeSource = start === source.startLine && end === source.endLine;
      const key = wholeSource ? source.id : `${source.id}:${start}-${end}`;
      if (!citations.has(key)) {
        citations.set(key, {
          key,
          sourceId: source.id,
          repository: retrieval.repository.fullName,
          filePath: source.filePath,
          fileId: source.fileId,
          language: source.language,
          startLine: start,
          endLine: end,
          ...excerptFor(source, start, end),
          commitSha: source.commitSha,
          chunkIds: source.chunkIds,
          symbols: source.symbols,
          similarity: Number.isFinite(source.similarity) ? source.similarity : null,
          ...(adjusted && { adjusted: true }),
        });
      }
      out.push(`[${key}]`);
    }
    return out.length ? space + out.join('') : '';
  }));

  return {
    text: cleaned,
    citations: [...citations.values()],
    invalidMarkers,
  };
}

/** Files that retrieval surfaced for this answer: the only "related files" we claim. */
export function relatedFromRetrieval(retrieval, citations) {
  const cited = new Set(citations.map((c) => c.fileId));
  const files = new Map();
  for (const s of retrieval.sources) {
    const f = files.get(s.fileId) ?? {
      fileId: s.fileId,
      filePath: s.filePath,
      language: s.language,
      similarity: null,
      cited: cited.has(s.fileId),
      ranges: [],
    };
    if (Number.isFinite(s.similarity) && !s.focus) f.similarity = Math.max(f.similarity ?? -1, s.similarity);
    f.ranges.push({ sourceId: s.id, startLine: s.startLine, endLine: s.endLine });
    files.set(s.fileId, f);
  }
  return [...files.values()];
}
