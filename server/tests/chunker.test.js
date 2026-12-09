import { describe, expect, it } from 'vitest';
import { chunkFile } from '../src/modules/indexing/chunker.js';
import { loadFixture } from './fixtures/mockGitHub.js';

const fixture = loadFixture();

/** Every chunk's content must be exactly the file's lines in its range. */
function expectExactLines(text, chunks) {
  const lines = text.split('\n');
  for (const c of chunks) {
    expect(c.startLine).toBeGreaterThanOrEqual(1);
    expect(c.endLine).toBeGreaterThanOrEqual(c.startLine);
    expect(c.content).toBe(lines.slice(c.startLine - 1, c.endLine).join('\n'));
  }
}

/** Every non-blank line is covered by at least one chunk. */
function expectFullCoverage(text, chunks) {
  text.split('\n').forEach((line, i) => {
    if (!line.trim()) return;
    expect(chunks.some((c) => c.startLine <= i + 1 && i + 1 <= c.endLine), `line ${i + 1} uncovered`).toBe(true);
  });
}

describe('chunkFile', () => {
  it('keeps JS functions intact and preserves exact line numbers', () => {
    const text = fixture['src/auth/login.js'];
    const chunks = chunkFile(text, { language: 'JavaScript' }, { targetLines: 12 });
    expectExactLines(text, chunks);
    expectFullCoverage(text, chunks);

    const loginFn = chunks.find((c) => c.symbol?.includes('login') && c.content.includes('async function login'));
    expect(loginFn.content).toContain('/**'); // doc comment stays with its function
    expect(loginFn.content).toContain('return ok ? createSession(user) : null;\n}');
    const route = chunks.find((c) => c.content.includes("loginRouter.post('/login'"));
    expect(route.content.trimEnd().endsWith('});')).toBe(true);
  });

  it('never splits inside a function when it fits', () => {
    const text = fixture['src/db/users.js'];
    const chunks = chunkFile(text, { language: 'JavaScript' }, { targetLines: 6 });
    expectExactLines(text, chunks);
    const insert = chunks.find((c) => c.content.includes('insertUser'));
    expect(insert.content).toMatch(/export async function insertUser[\s\S]*return rows\[0\];\n}/);
    expect(insert.symbol).toBe('insertUser');
  });

  it('splits an oversized class at method boundaries', () => {
    const methods = Array.from({ length: 12 }, (_, i) => `  method${i}(x) {\n    const y = x + ${i};\n    return y * 2;\n  }\n`).join('\n');
    const text = `export class Big {\n${methods}}\n`;
    const chunks = chunkFile(text, { language: 'TypeScript' }, { targetLines: 15, maxLines: 20 });
    expectExactLines(text, chunks);
    expectFullCoverage(text, chunks);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.endLine - c.startLine + 1).toBeLessThanOrEqual(20);
      // Each method body is complete inside a single chunk.
      for (const m of c.content.matchAll(/method(\d+)\(x\) \{/g)) {
        expect(c.content).toContain(`return y * 2;\n  }`);
        expect(m).toBeTruthy();
      }
    }
  });

  it('ignores braces inside strings and comments', () => {
    const text = "const a = '{';\n// }\nconst b = \"}\";\n\nfunction f() {\n  return `${a}{`;\n}\n";
    const chunks = chunkFile(text, { language: 'JavaScript' }, { targetLines: 3 });
    expectExactLines(text, chunks);
    expect(chunks.find((c) => c.symbol === 'f').content).toBe('function f() {\n  return `${a}{`;\n}');
  });

  it('chunks Python by def/class and keeps decorators and multi-line calls together', () => {
    const text = fixture['scripts/seed.py'];
    const chunks = chunkFile(text, { language: 'Python' }, { targetLines: 5 });
    expectExactLines(text, chunks);
    const seed = chunks.find((c) => c.symbol?.startsWith('seed_users'));
    expect(seed.content.startsWith('@retry(times=3)\ndef seed_users(conn):')).toBe(true);
    expect(seed.content).toContain('("demo@example.com",),\n    )');
    expect(chunks.find((c) => c.symbol?.startsWith('Seeder')).content).toContain('def run(self):');
  });

  it('splits Markdown at headings', () => {
    const text = fixture['README.md'];
    const chunks = chunkFile(text, { language: 'Markdown' }, { targetLines: 3 });
    expect(chunks.map((c) => c.symbol)).toEqual(['Sample Store', 'Authentication', 'Database']);
  });

  it('does not treat # inside fenced code as a heading', () => {
    const text = '# Title\n\n```bash\n# not a heading\necho hi\n```\n\n## Next\ntext\n';
    const chunks = chunkFile(text, { language: 'Markdown' }, { targetLines: 2 });
    expect(chunks.map((c) => c.symbol)).toEqual(['Title', 'Next']);
  });

  it('splits SQL by statement and extracts table names', () => {
    const chunks = chunkFile(fixture['src/db/schema.sql'], { language: 'SQL' }, { targetLines: 4 });
    expect(chunks.map((c) => c.symbol)).toEqual(['users', 'orders']);
  });

  it('handles CSS url(//) without losing brace depth', () => {
    const chunks = chunkFile(fixture['client/src/styles.css'], { language: 'CSS' }, { targetLines: 3 });
    expect(chunks.map((c) => [c.startLine, c.endLine])).toEqual([[1, 4], [6, 8]]);
  });

  it('falls back to bounded windows for one giant block', () => {
    const body = Array.from({ length: 400 }, (_, i) => `  x${i} = ${i};`).join('\n');
    const text = `function huge() {\n${body}\n}`;
    const chunks = chunkFile(text, { language: 'JavaScript' }, { maxLines: 100, maxChars: 4000 });
    expectExactLines(text, chunks);
    expectFullCoverage(text, chunks);
    for (const c of chunks) {
      expect(c.endLine - c.startLine + 1).toBeLessThanOrEqual(100);
      expect(c.content.length).toBeLessThanOrEqual(4000);
    }
  });

  it('returns no chunks for empty or whitespace-only files, and handles CRLF', () => {
    expect(chunkFile('', { language: 'JavaScript' })).toEqual([]);
    expect(chunkFile('\n  \n\t\n', { language: 'Python' })).toEqual([]);
    const crlf = chunkFile('const a = 1;\r\nconst b = 2;\r\n', { language: 'JavaScript' });
    expect(crlf).toEqual([{ startLine: 1, endLine: 2, content: 'const a = 1;\nconst b = 2;', symbol: null }]);
  });

  it('chunks every fixture file with exact line ranges', () => {
    const langs = { js: 'JavaScript', jsx: 'JavaScript', py: 'Python', md: 'Markdown', sql: 'SQL', css: 'CSS', json: 'JSON' };
    for (const [path, text] of Object.entries(fixture)) {
      const lang = langs[path.split('.').pop()];
      if (!lang) continue;
      const chunks = chunkFile(text, { language: lang });
      expectExactLines(text.replace(/\n$/, ''), chunks);
      expectFullCoverage(text, chunks);
    }
  });
});
