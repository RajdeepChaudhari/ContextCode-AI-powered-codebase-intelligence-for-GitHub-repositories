/**
 * Structure-aware code chunking without a full parser.
 *
 * 1. Assign every line a nesting level (bracket depth for C-like languages, indentation
 *    for Python). Strings and comments are skipped so braces inside them don't count.
 * 2. Split into top-level "units" wherever a non-blank line sits at the base level and
 *    follows a blank line, a closed block, or a finished statement. Comments/decorators
 *    directly above a declaration stay with it.
 * 3. Pack consecutive small units into chunks of ~targetLines; split oversized units one
 *    level deeper (e.g. a class into its methods); fall back to overlapping line windows.
 *
 * Line numbers are 1-based and inclusive, and `content` is exactly lines[start..end].
 */

export const DEFAULT_CHUNK_OPTIONS = { targetLines: 60, maxLines: 120, maxChars: 4000, overlapLines: 5 };

const BRACE_LANGS = new Set(['JavaScript', 'TypeScript', 'Java', 'Go', 'PHP', 'CSS', 'JSON', 'SQL', 'Rust', 'C#', 'Kotlin', 'Swift', 'C', 'C++', 'MQL', 'Prisma', 'GraphQL']);
const LINE_COMMENTS = {
  JavaScript: ['//'], TypeScript: ['//'], Java: ['//'], Go: ['//'], PHP: ['//', '#'], SQL: ['--'], JSON: [], CSS: [],
  Rust: ['//'], 'C#': ['//'], Kotlin: ['//'], Swift: ['//'], C: ['//'], 'C++': ['//'], MQL: ['//'], Prisma: ['//'], GraphQL: ['#'],
};
const BLOCK_COMMENT_LANGS = new Set(['JavaScript', 'TypeScript', 'Java', 'Go', 'PHP', 'CSS', 'SQL', 'Rust', 'C#', 'Kotlin', 'Swift', 'C', 'C++', 'MQL']);
// Indentation-structured formats are chunked like Python (by indentation level).
const INDENT_LANGS = new Set(['Python', 'YAML']);
const OPEN = new Set(['{', '[', '(']);
const CLOSE = new Set(['}', ']', ')']);

const isBlank = (line) => line.trim() === '';

/** Bracket depth at the start of each line, skipping strings and comments. */
function braceLevels(lines, language) {
  const lineComments = LINE_COMMENTS[language] ?? ['//'];
  const blockComments = BLOCK_COMMENT_LANGS.has(language);
  const levels = new Array(lines.length);
  let depth = 0;
  let state = null; // null | 'block' | '`' (multi-line template literal)

  for (let i = 0; i < lines.length; i++) {
    levels[i] = depth;
    const line = lines[i];
    let quote = null; // single-line ' or "
    for (let j = 0; j < line.length; j++) {
      const c = line[j];
      if (state === 'block') {
        if (c === '*' && line[j + 1] === '/') {
          state = null;
          j++;
        }
        continue;
      }
      if (state === '`' || quote) {
        if (c === '\\') j++;
        else if (c === (quote ?? '`')) {
          if (quote) quote = null;
          else state = null;
        }
        continue;
      }
      if (blockComments && c === '/' && line[j + 1] === '*') {
        state = 'block';
        j++;
        continue;
      }
      if (lineComments.some((p) => line.startsWith(p, j))) break;
      if (c === '"' || c === "'") quote = c;
      else if (c === '`' && (language === 'JavaScript' || language === 'TypeScript')) state = '`';
      else if (OPEN.has(c)) depth++;
      else if (CLOSE.has(c)) depth = Math.max(0, depth - 1);
    }
  }
  return levels;
}

/** Indentation level per line for Python; continuation lines (inside brackets) nest deeper. */
function pythonLevels(lines) {
  const levels = new Array(lines.length).fill(0);
  const stack = [0];
  let parens = 0;
  let inTriple = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (inTriple || parens > 0) {
      levels[i] = stack.length; // continuation: never a boundary
    } else if (!isBlank(line)) {
      const indent = line.match(/^[ \t]*/)[0].replace(/\t/g, '    ').length;
      while (indent < stack[stack.length - 1]) stack.pop();
      if (indent > stack[stack.length - 1]) stack.push(indent);
      levels[i] = stack.length - 1;
    } else {
      levels[i] = Infinity;
    }
    // Track brackets / triple-quoted strings to detect continuation lines.
    for (let j = 0; j < line.length; j++) {
      if (inTriple) {
        if (line.startsWith(inTriple, j)) {
          inTriple = null;
          j += 2;
        }
        continue;
      }
      const c = line[j];
      if (c === '#') break;
      if ((c === '"' || c === "'") && line.startsWith(c.repeat(3), j)) {
        inTriple = c.repeat(3);
        j += 2;
      } else if (c === '"' || c === "'") {
        const end = line.indexOf(c, j + 1);
        if (end === -1) break;
        j = end;
      } else if (OPEN.has(c)) parens++;
      else if (CLOSE.has(c)) parens = Math.max(0, parens - 1);
    }
  }
  return levels;
}

function levelsFor(lines, language) {
  if (INDENT_LANGS.has(language)) return pythonLevels(lines);
  if (BRACE_LANGS.has(language)) return braceLevels(lines, language);
  return new Array(lines.length).fill(0); // HTML / unknown: paragraphs only
}

/** Splits [from, to] into units whose first line sits at `level`. */
function segment(lines, levels, from, to, level, language) {
  const boundaries = [from];
  let prev = -1; // previous non-blank line
  for (let i = from; i <= to; i++) {
    if (isBlank(lines[i])) continue;
    if (prev !== -1 && i !== from && levels[i] === level) {
      const afterBlank = isBlank(lines[i - 1]);
      const afterDeeper = levels[prev] > level; // previous line was inside a block that has closed
      const afterStatement = language !== 'Python' && /;\s*$/.test(lines[prev]) && levels[prev] === level;
      const markdownHeading = language === 'Markdown' && /^#{1,6}\s/.test(lines[i]);
      if (afterBlank || afterDeeper || afterStatement || markdownHeading) boundaries.push(i);
    }
    prev = i;
  }
  return boundaries.map((start, k) => {
    let end = k + 1 < boundaries.length ? boundaries[k + 1] - 1 : to;
    while (end > start && isBlank(lines[end])) end--;
    return { start, end };
  });
}

/** Markdown levels: fenced code blocks must not produce heading boundaries. */
function markdownLevels(lines) {
  let fenced = false;
  return lines.map((line) => {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      return 1;
    }
    return fenced ? 1 : 0;
  });
}

function sizeOf(lines, start, end) {
  let chars = 0;
  for (let i = start; i <= end; i++) chars += lines[i].length + 1;
  return { lines: end - start + 1, chars };
}

function windows(lines, start, end, opts) {
  const out = [];
  let s = start;
  while (s <= end) {
    let e = s;
    let chars = lines[s].length + 1;
    while (e < end && e - s + 1 < opts.maxLines && chars + lines[e + 1].length + 1 <= opts.maxChars) {
      e++;
      chars += lines[e].length + 1;
    }
    out.push({ start: s, end: e });
    if (e >= end) break;
    s = Math.max(e + 1 - opts.overlapLines, s + 1);
  }
  return out;
}

function fits(size, opts) {
  return size.lines <= opts.maxLines && size.chars <= opts.maxChars;
}

/** Breaks a too-large unit into pieces that fit, going one level deeper when possible. */
function splitUnit(lines, levels, unit, level, language, opts, depth = 0) {
  if (fits(sizeOf(lines, unit.start, unit.end), opts)) return [unit];
  if (depth < 3) {
    const sub = segment(lines, levels, unit.start, unit.end, level + 1, language);
    if (sub.length > 1) {
      return pack(lines, levels, sub, level + 1, language, opts, depth + 1);
    }
  }
  return windows(lines, unit.start, unit.end, opts);
}

/** Greedily merges consecutive units up to targetLines; oversized units are split. */
function pack(lines, levels, units, level, language, opts, depth = 0) {
  const out = [];
  let cur = null;
  const flush = () => {
    if (cur) out.push(cur);
    cur = null;
  };
  for (const unit of units) {
    const size = sizeOf(lines, unit.start, unit.end);
    if (!fits(size, opts)) {
      flush();
      out.push(...splitUnit(lines, levels, unit, level, language, opts, depth));
      continue;
    }
    if (cur) {
      const merged = sizeOf(lines, cur.start, unit.end);
      if (merged.lines <= opts.targetLines && fits(merged, opts)) {
        cur = { start: cur.start, end: unit.end };
        continue;
      }
      flush();
    }
    cur = { ...unit };
  }
  flush();
  return out;
}

const SYMBOL_PATTERNS = {
  JavaScript: [
    /^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/,
    /^\s*(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/,
    /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:function|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>|\(|\w+\()/,
    /^\s*(?:export\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)/,
    /^\s+(?:(?:static|async|get|set|public|private|protected|readonly|override)\s+)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::\s*[^{]+)?\{\s*$/,
    /^\s*([A-Za-z_$][\w$]*)\.(?:get|post|put|patch|delete|use)\(\s*['"`]([^'"`]+)/,
  ],
  Python: [/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/, /^\s*class\s+([A-Za-z_]\w*)/],
  Java: [
    /^\s*(?:(?:public|private|protected|abstract|final|static|sealed)\s+)*(?:class|interface|enum|record)\s+(\w+)/,
    /^\s*(?:(?:public|private|protected|static|final|abstract|synchronized|default)\s+)+[\w<>[\],.?\s]+?\s+(\w+)\s*\([^)]*\)\s*(?:throws\s+[\w.,\s]+)?\{?\s*$/,
  ],
  Go: [/^func\s+(?:\([^)]*\)\s*)?(\w+)/, /^type\s+(\w+)/],
  PHP: [/^\s*(?:(?:public|private|protected|static|abstract|final)\s+)*function\s+(\w+)/, /^\s*(?:abstract\s+|final\s+)?(?:class|interface|trait|enum)\s+(\w+)/],
  SQL: [/^\s*create\s+(?:or\s+replace\s+)?(?:unique\s+)?(?:table|view|function|procedure|index|trigger|type)\s+(?:if\s+not\s+exists\s+)?([\w."]+)/i],
  Markdown: [/^#{1,6}\s+(.+?)\s*#*\s*$/],
  Rust: [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)/, /^\s*(?:pub\s+)?(?:struct|enum|trait|mod)\s+(\w+)/, /^\s*impl(?:<[^>]*>)?\s+(?:\w+\s+for\s+)?(\w+)/],
  'C#': [/^\s*(?:(?:public|private|protected|internal|static|abstract|sealed|partial)\s+)*(?:class|interface|enum|record|struct)\s+(\w+)/],
  Kotlin: [/^\s*(?:(?:private|public|internal|suspend|override|data|open)\s+)*(?:fun|class|object|interface)\s+(\w+)/],
  Swift: [/^\s*(?:(?:public|private|internal|static|final)\s+)*(?:func|class|struct|enum|protocol)\s+(\w+)/],
  Prisma: [/^\s*(?:model|enum|generator|datasource)\s+(\w+)/],
  GraphQL: [/^\s*(?:type|input|enum|interface|query|mutation)\s+(\w+)/],
  YAML: [/^([A-Za-z_][\w.-]*):/],
  Dockerfile: [/^\s*FROM\s+(\S+)/i],
};
SYMBOL_PATTERNS.MQL = [/^\s*(?:[\w<>]+\s+)+(\w+)\s*\([^)]*\)\s*\{?\s*$/];
SYMBOL_PATTERNS.C = SYMBOL_PATTERNS.MQL;
SYMBOL_PATTERNS['C++'] = SYMBOL_PATTERNS.MQL;
SYMBOL_PATTERNS.TypeScript = SYMBOL_PATTERNS.JavaScript;
const NOT_SYMBOLS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'else', 'do', 'try', 'with']);

export function extractSymbols(chunkLines, language, max = 3) {
  const patterns = SYMBOL_PATTERNS[language];
  if (!patterns) return null;
  const found = [];
  let fenced = false;
  for (const line of chunkLines) {
    if (language === 'Markdown' && /^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) continue;
    for (const re of patterns) {
      const m = re.exec(line);
      if (m) {
        const name = m[2] ? `${m[1]} ${m[2]}` : m[1];
        if (!NOT_SYMBOLS.has(name) && !found.includes(name)) found.push(name.slice(0, 120));
        break;
      }
    }
    if (found.length >= max) break;
  }
  return found.length ? found.join(', ') : null;
}

/**
 * @param {string} text  file content (LF or CRLF)
 * @param {{ language: string }} meta
 * @returns {{ startLine: number, endLine: number, content: string, symbol: string|null }[]}
 */
export function chunkFile(text, { language }, options = {}) {
  const opts = { ...DEFAULT_CHUNK_OPTIONS, ...options };
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop(); // trailing newline
  if (!lines.some((l) => !isBlank(l))) return [];

  const levels = language === 'Markdown' ? markdownLevels(lines) : levelsFor(lines, language);
  let first = 0;
  while (isBlank(lines[first])) first++;
  let last = lines.length - 1;
  while (isBlank(lines[last])) last--;

  const units = segment(lines, levels, first, last, 0, language);
  return pack(lines, levels, units, 0, language, opts).map(({ start, end }) => {
    const slice = lines.slice(start, end + 1);
    return {
      startLine: start + 1,
      endLine: end + 1,
      content: slice.join('\n'),
      symbol: extractSymbols(slice, language),
    };
  });
}
