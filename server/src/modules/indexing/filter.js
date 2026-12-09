import ignore from 'ignore';

/**
 * Decides which repository files may be indexed, and sanitises the ones that are.
 * Ordering matters: secret checks run before anything else so a secret file is never
 * fetched from GitHub, let alone stored or embedded.
 */

export const LANGUAGES = {
  js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
  ts: 'TypeScript', tsx: 'TypeScript', mts: 'TypeScript', cts: 'TypeScript',
  py: 'Python',
  java: 'Java',
  go: 'Go',
  php: 'PHP',
  html: 'HTML', htm: 'HTML',
  css: 'CSS',
  json: 'JSON',
  md: 'Markdown', mdx: 'Markdown',
  sql: 'SQL',
  // Configuration and dependency files: needed to understand the stack, build and deployment.
  yml: 'YAML', yaml: 'YAML',
  toml: 'TOML',
  prisma: 'Prisma',
  graphql: 'GraphQL', gql: 'GraphQL',
  sh: 'Shell', bash: 'Shell',
  // Other common source languages.
  vue: 'Vue', svelte: 'Svelte',
  scss: 'CSS', sass: 'CSS', less: 'CSS',
  rb: 'Ruby', rs: 'Rust', cs: 'C#', kt: 'Kotlin', swift: 'Swift',
  c: 'C', h: 'C', cpp: 'C++', cc: 'C++', hpp: 'C++',
  mq4: 'MQL', mq5: 'MQL', mqh: 'MQL',
};

// Extension-less (or special) file names that carry build, dependency or deployment information.
const SPECIAL_FILES = [
  [/^dockerfile([.-][\w.-]+)?$|\.dockerfile$/i, 'Dockerfile'],
  [/^(makefile|gnumakefile)$/i, 'Makefile'],
  [/^requirements[\w.-]*\.txt$/i, 'Requirements'],
  [/^(constraints|runtime)\.txt$/i, 'Requirements'],
  [/^go\.mod$/, 'Go Module'],
  [/^(gemfile|rakefile)$/i, 'Ruby'],
  [/^pipfile$/i, 'TOML'],
  [/^procfile$/i, 'Procfile'],
  [/^pom\.xml$/i, 'XML'],
];

// Any path segment equal to one of these excludes the file.
const IGNORED_DIRS = new Set([
  'node_modules', 'bower_components', 'jspm_packages', 'vendor', '.git', '.svn', '.hg',
  // Not 'bin': Node CLIs keep real source there.
  'dist', 'build', 'out', 'coverage', '.nyc_output', 'target',
  '.next', '.nuxt', '.svelte-kit', '.output', '.vercel', '.netlify', '.turbo', '.parcel-cache',
  '.cache', '.yarn', '.pnpm-store', 'storybook-static', '.docusaurus', '.expo',
  '__pycache__', '.venv', 'venv', 'site-packages', '.pytest_cache', '.mypy_cache', '.tox', '.eggs',
  '.gradle', '.idea', '.vscode', '.terraform', '.serverless', '.aws', '.ssh', '.gnupg',
]);

const LOCK_FILES = new Set([
  'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'bun.lock',
  'composer.lock', 'poetry.lock', 'pipfile.lock', 'gemfile.lock', 'cargo.lock', 'go.sum', 'packages.lock.json',
]);

// File names / patterns that commonly hold credentials. Matched case-insensitively on the basename.
const SECRET_NAME_PATTERNS = [
  /^\.env($|\.)/, // .env, .env.local, .env.production, .env.example (examples too: they often hold real values)
  /\.env$/, // prod.env
  /^\.?(npmrc|pypirc|netrc|htpasswd|pgpass|dockercfg|git-credentials)$/,
  /\.(pem|key|p12|pfx|jks|keystore|crt|cer|der|p8|asc|gpg|ovpn|kdbx|tfstate|tfvars)$/,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/,
  /^(credentials|secrets?|service[-_]?account|client[-_]secret)[^/]*\.(json|ya?ml|js|ts|py|php)$/,
  /firebase-adminsdk.*\.json$/,
  /^google-services\.json$/,
  /^master\.key$/,
  /^\.?secrets?\./,
];

const GENERATED_NAME_PATTERNS = [
  /\.min\.(js|css|mjs)$/, /\.bundle\.js$/, /\.chunk\.js$/, /[.-]generated\.\w+$/, /\.g\.(ts|dart)$/,
  /_pb2(_grpc)?\.py$/, /\.pb\.go$/, /\.pb\.(ts|js)$/, /_generated\.go$/,
];

export function languageFor(path) {
  const base = path.split('/').pop();
  for (const [re, language] of SPECIAL_FILES) if (re.test(base)) return language;
  const dot = base.lastIndexOf('.');
  if (dot <= 0 && !base.startsWith('.')) return null;
  return LANGUAGES[base.slice(dot + 1).toLowerCase()] ?? null;
}

/**
 * Path/metadata check for a git tree entry, before any content is fetched.
 * @returns {{ ok: true, language: string } | { ok: false, reason: string }}
 */
export function classifyPath(path, size = 0, maxFileBytes = Infinity) {
  const segments = path.split('/');
  const base = segments[segments.length - 1].toLowerCase();

  if (SECRET_NAME_PATTERNS.some((re) => re.test(base))) return { ok: false, reason: 'secret' };
  if (segments.slice(0, -1).some((s) => IGNORED_DIRS.has(s.toLowerCase()))) return { ok: false, reason: 'excluded_dir' };
  if (LOCK_FILES.has(base)) return { ok: false, reason: 'lockfile' };
  if (GENERATED_NAME_PATTERNS.some((re) => re.test(base))) return { ok: false, reason: 'generated' };

  const language = languageFor(path);
  if (!language) return { ok: false, reason: 'unsupported' };
  if (size > maxFileBytes) return { ok: false, reason: 'too_large' };
  return { ok: true, language };
}

/**
 * Builds a matcher from every .gitignore in the tree (root and nested).
 * Nested files apply relative to their own directory, as git does; `!negation` is supported.
 * @param {{ path: string, content: string }[]} files
 */
export function buildGitignoreMatcher(files) {
  const scopes = files
    .map(({ path, content }) => {
      const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
      return { dir, ig: ignore().add(content) };
    })
    .sort((a, b) => a.dir.length - b.dir.length);

  return (filePath) => {
    let ignored = false;
    for (const { dir, ig } of scopes) {
      if (!filePath.startsWith(dir)) continue;
      const rel = filePath.slice(dir.length);
      const res = ig.test(rel);
      if (res.ignored) ignored = true;
      else if (res.unignored) ignored = false;
    }
    return ignored;
  };
}

const PRIVATE_KEY_RE = /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----/;
const GENERATED_HEADER_RE = /@generated\b|\bDO NOT EDIT\b|auto-?generated (?:file|code|by)|This file (?:is|was) (?:automatically )?generated/i;

/**
 * Content check after fetching. Rejects binaries, private keys, generated and minified files.
 */
export function inspectContent(text) {
  if (text.includes('\u0000')) return { ok: false, reason: 'binary' };
  // Many U+FFFD replacement chars mean the blob was not valid UTF-8 text.
  const replacements = text.match(/\uFFFD/g)?.length ?? 0;
  if (replacements > 8 && replacements / text.length > 0.001) return { ok: false, reason: 'binary' };
  if (PRIVATE_KEY_RE.test(text)) return { ok: false, reason: 'secret' };

  const head = text.slice(0, 1500);
  if (GENERATED_HEADER_RE.test(head)) return { ok: false, reason: 'generated' };

  const lines = text.split('\n');
  const longest = lines.reduce((m, l) => Math.max(m, l.length), 0);
  const avg = text.length / Math.max(lines.length, 1);
  if (longest > 5000 || (avg > 300 && lines.length > 3)) return { ok: false, reason: 'generated' };

  if (!text.trim()) return { ok: true, empty: true };
  return { ok: true };
}

// Inline credentials inside otherwise normal source. Each match is replaced on the same line,
// so line numbers are preserved exactly.
const SECRET_VALUE_PATTERNS = [
  /\bAKIA[0-9A-Z]{16}\b/g, // AWS access key id
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/g, // GitHub tokens
  /\bgithub_pat_[A-Za-z0-9_]{60,}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, // Slack
  /\bAIza[0-9A-Za-z_-]{35}\b/g, // Google API key
  /\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,}\b/g, // Stripe
  /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{32,}\b/g, // OpenAI / Anthropic style
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, // JWT
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@'"]+:[^\s@'"]{3,}@/gi, // credentials in connection URLs
];
// key = "literal" assignments for secret-looking names; the value is redacted, the name kept.
const ASSIGNMENT_RE =
  /(\b[\w.-]*(?:password|passwd|pwd|secret|api[_-]?key|apikey|access[_-]?key|auth[_-]?token|private[_-]?key|client[_-]?secret)[\w.-]*['"]?\s*[:=]\s*)(['"`])([^'"`\n]{6,})\2/gi;

// Configuration formats (YAML, TOML, env-style, Dockerfile ENV, shell) often hold secrets WITHOUT quotes:
//   POSTGRES_PASSWORD: hunter2   |   ENV API_KEY=abc123   |   export DB_PASSWORD=abc   |   token = "x"
// Applied only to these formats: in code, `password = hashPassword(x)` is not a literal secret.
const CONFIG_LANGUAGES = new Set(['YAML', 'TOML', 'Dockerfile', 'Shell', 'Makefile', 'Procfile']);
const UNQUOTED_ASSIGNMENT_RE =
  /^(\s*(?:-\s*)?(?:export\s+|ENV\s+|ARG\s+)?["']?[\w.-]*(?:password|passwd|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|client[_-]?secret|credentials?)[\w.-]*["']?\s*[:=]\s*)([^\s'"`#][^\s#]*)/gim;
const NOT_A_SECRET = /^(your|change|example|xxx|placeholder|<|\$\{|\$\(|\$[A-Z_]|\*+$|true$|false$|null$|none$|~$|\[|\{|""|''|required$|optional$)/i;

export const REDACTED = '[REDACTED]';

export function redactSecrets(text, language = null) {
  let count = 0;
  let out = text;
  for (const re of SECRET_VALUE_PATTERNS) {
    out = out.replace(re, (m) => {
      count += 1;
      // Keep the scheme of connection strings readable.
      return m.includes('://') ? `${m.slice(0, m.indexOf('://') + 3)}${REDACTED}@` : REDACTED;
    });
  }
  out = out.replace(ASSIGNMENT_RE, (m, prefix, quote, value) => {
    // Don't redact obvious placeholders/references (process.env.X is not a literal anyway).
    if (/^(your|change|example|xxx|placeholder|<|\$\{|\*+$)/i.test(value) || value === REDACTED) return m;
    count += 1;
    return `${prefix}${quote}${REDACTED}${quote}`;
  });
  if (CONFIG_LANGUAGES.has(language)) {
    out = out.replace(UNQUOTED_ASSIGNMENT_RE, (m, prefix, value) => {
      if (value.length < 4 || NOT_A_SECRET.test(value) || value === REDACTED) return m;
      count += 1;
      return `${prefix}${REDACTED}`;
    });
  }
  return { text: out, redactions: count };
}
