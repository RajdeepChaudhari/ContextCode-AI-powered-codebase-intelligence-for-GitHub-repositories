# ContextCode — Architecture

ContextCode lets a developer connect GitHub, index a repository into a vector store, and
hold grounded, cited conversations with that code.

## 1. System overview

```
┌──────────────────────────┐        HTTPS (cookie JWT)        ┌───────────────────────────────┐
│  React SPA (Vite)        │ ───────────────────────────────▶ │  Express API (Node.js)        │
│  - Dashboard             │   REST + SSE streams             │  ├─ auth        (JWT, bcrypt) │
│  - Repo workspace        │ ◀─────────────────────────────── │  ├─ github      (OAuth, REST) │
│    (explorer│chat│refs)  │                                  │  ├─ repositories / files      │
└──────────────────────────┘                                  │  ├─ indexing    (job queue)   │
                                                              │  ├─ chat        (RAG)         │
                                                              │  └─ ai          (provider)    │
                                                              └──────┬──────────┬─────────────┘
                                                                     │          │
                                       Prisma + raw SQL (pgvector)   │          │ HTTPS
                                                                     ▼          ▼
                                                     ┌──────────────────┐  ┌──────────────────┐
                                                     │ PostgreSQL 17    │  │ GitHub REST API  │
                                                     │ + pgvector       │  │ Gemini API       │
                                                     └──────────────────┘  └──────────────────┘
```

Key decisions:

| Concern | Decision | Why |
|---|---|---|
| Auth transport | JWT in an `httpOnly`, `SameSite=Lax` cookie (Bearer header also accepted) | Token is never readable by page JS (XSS-resistant); works with streaming fetch and OAuth redirects. |
| GitHub tokens | Encrypted at rest with AES-256-GCM, decrypted only server-side | Tokens never reach the browser or the LLM. |
| Realtime | Server-Sent Events over `fetch` streams | One-directional (progress, token streaming) — no need for a Socket.IO dependency. |
| Background jobs | In-process queue with bounded concurrency, persisted in `IndexingJob` | No Redis needed for v1; pending jobs are resumed on boot. Swappable for BullMQ later. |
| Vector store | pgvector in the same Postgres, HNSW cosine index | One database, transactional consistency between files and chunks. |
| Embeddings | `gemini-embedding-2` (default) or `gemini-embedding-001`, `outputDimensionality: 768`, L2-normalised | Fits HNSW limits, a quarter of the storage of 3072 dims. Each job first verifies the live model returns 768-d vectors; files record the model so a model change forces re-embedding (the two models' spaces are incompatible). |
| AI provider | `ai/providers/*`: an embedder (`embed()`) and a generator (`stream()`) configured separately | Gemini today; another provider is one new file. The chat model and embedding model are independent settings. |
| Model names | Read from env with sensible defaults | Nothing deprecated is hardcoded in logic. |

## 2. Folder structure

```
ContextCode/
├── docker-compose.yml          # Postgres + pgvector
├── docs/                       # ARCHITECTURE.md, API.md
├── server/
│   ├── prisma/
│   │   ├── schema.prisma
│   │   └── migrations/         # includes raw SQL for vector column + HNSW index
│   ├── src/
│   │   ├── app.js              # express app factory (testable, no listen)
│   │   ├── index.js            # boot: listen, resume jobs
│   │   ├── config/env.js       # validated env (zod)
│   │   ├── lib/                # prisma, logger, errors, crypto, jwt
│   │   ├── middleware/         # auth, validate, rate limits, error handler
│   │   └── modules/
│   │       ├── auth/           # routes · service
│   │       ├── github/         # OAuth + API client (retry, pagination, rate limits)
│   │       ├── repositories/   # CRUD, files, analytics
│   │       ├── indexing/       # filter · chunker · queue · pipeline
│   │       ├── chat/           # conversations, messages, RAG orchestration
│   │       └── ai/             # providers/gemini · embeddings · retrieval · prompt · citations
│   └── tests/                  # vitest + supertest; fixtures/sample-repo
└── client/
    └── src/
        ├── api/                # axios instance + SSE helper
        ├── components/ui/      # design system (Button, Card, Input, Badge, …)
        ├── components/         # layout, explorer, chat, references
        ├── context/            # AuthContext
        ├── components/chat/    # Markdown (safe), messages, composer, sources, files, file viewer
        ├── pages/              # Login, Register, Dashboard, Repositories, Repository, Workspace (chat)
        └── styles/
```

## 3. Data model

```
User 1───* GitHubAccount 1───* Repository 1───* RepositoryFile 1───* CodeChunk
 │                                  │  │
 │                                  │  └───* IndexingJob
 └──────────────* Conversation *────┘
                       │
                       1───* Message   (assistant messages store citations JSON)
```

- `Repository` is owned by a `User` (unique on `userId + githubRepoId`), linked to the
  `GitHubAccount` whose token can read it. Every query filters by `userId` → tenant isolation.
- `RepositoryFile` stores the content **as indexed** (path, sha, language, size, commitSha), so the
  explorer shows exactly what the AI saw, even after the GitHub repo moves on.
- `CodeChunk` stores chunk text plus line range and a `vector(768)` embedding. File content is
  stored once per file; chunks only duplicate the small slices needed for prompts.
- `IndexingJob` records status, progress counters, error, timings and its `trigger` (`manual`, `webhook`, `sync`).
- `WebhookDelivery` stores each GitHub delivery id once (unique), which makes redeliveries no-ops.
- `AiUsageEvent` records every embedding/generation call: user, repository, operation, model, requests,
  tokens (estimated for embeddings), and a cost estimate only when `AI_PRICING` has a price for the model.
- `User.tokensValidAfter` revokes every JWT issued before it (password change, "sign out other sessions").

## 4. RAG pipeline (implemented in Phase 3)

```
POST /conversations/:id/messages { content, focus? }
  ── before streaming (fail as JSON, nothing stored) ─────────────────────────────────────────────
  ownership (conversation + repository) → snapshot check (READY commit exists, same embedding model)
  → retrieval: embedQuery(previous question + question)            [ai/embeddings.js, query format]
               ├─ pgvector  ORDER BY embedding <=> q   ┐ both: WHERE repositoryId = $repo
               └─ full-text ts_rank_cd(tsvector, q)    ┘       AND commitSha = repo.lastCommitSha
               → score = similarity + 0.08/√keywordRank; floors: absolute (0.45) and relative (best − 0.2)
               → drop duplicate code, overlapping ranges, >3 chunks/file, over-budget → top 8
               → merge contiguous chunks → sources S1..Sn (exact file lines)
  ── SSE stream ──────────────────────────────────────────────────────────────────────────────────
  store user message → start
  → prompt: system rules + history (old [S#] markers stripped) + nonce-delimited sources + question
  → Gemini generateContentStream (GEMINI_CHAT_MODEL) → delta …            [ai/providers/gemini.js]
  → citations: [Sn] / [Sn:a-b] markers → validated against sources, ranges clamped,
               unknown ids removed; metadata (path, lines, excerpt, commit) from retrieval only
  → store assistant message (COMPLETE | ERROR | INCOMPLETE) → citations → done | error
```

| Module | Role |
|---|---|
| `ai/retrieval.js` | Snapshot guard, hybrid search, filtering, dedupe, source merging, "explain" focus, related files |
| `ai/prompt.js` | System instruction, source rendering (numbered lines, per-request nonce), history |
| `ai/citations.js` | Marker parsing (prose only, code untouched), validation, related files from retrieval |
| `ai/generation.js` | Provider registry for text generation (separate from embeddings) |
| `chat/chat.service.js` | Conversations, `prepareTurn` (everything that can fail early) and `streamTurn` |

**Grounding and snapshots.** Retrieval reads exactly one snapshot: `repositoryId` plus the repository's
`lastCommitSha`. During a re-index, files the job has rewritten carry the new commit until finalisation, so they
are excluded rather than mixed in. Each assistant message stores its `commitSha`; once the repository moves to a
new commit, the message (and its citations) is reported as `stale`. Query vectors always come from the model
that built the index (`INDEX_MODEL_MISMATCH` otherwise).

**Insufficient evidence.** If no candidate clears the similarity floors, the prompt says *no relevant sources
were found* and the model must say the repository does not contain the answer; the message is flagged
`insufficientEvidence`. A citation to a non-existent source is impossible because citations are built server-side.

**Prompt-injection defence.**
- Rules live only in the system instruction; repository text is in the user turn inside
  `<<<SOURCE Sn nonce>>> … <<<END SOURCE Sn nonce>>>` blocks with a random per-request nonce, so text in a file
  cannot forge the end of a block.
- The instruction states that excerpts are data, may not change the rules, and may be reported as findings.
- No secrets reach the model: secret files are never indexed, inline secrets are redacted at index time, and
  the prompt contains only repository text, the repository name, commit and branch (tests assert that the JWT
  secret, encryption key, OAuth secret, database URL and GitHub token never appear in model requests).
- Markdown from the model is rendered without raw HTML, with unsafe URL schemes removed and images not loaded.

**Failures.** Retries happen only before the first streamed token (a retry afterwards would duplicate
text). A failure mid-answer keeps the partial text (`ERROR`); internal error details are not exposed. Client
disconnects abort the Gemini request (`INCOMPLETE`). Generation times out after 120 s.

**Retrieval quality notes.** Similarity-dominant scoring was chosen over pure reciprocal-rank fusion, which
ignores similarity magnitude: in testing, RRF tied a 0.40 match with a 0.17 one. Keyword search uses the `simple`
configuration with punctuation split, so `bcrypt.hash` and `src/auth/login.js` are searchable, and identifiers
are split on camelCase in queries (`registerUser` → `registeruser`, `register`, `user`).

## 5. Indexing pipeline (implemented in Phase 2)

```
POST /repositories/:id/index ─▶ IndexingJob(QUEUED) ─▶ queue claims it atomically (QUEUED→RUNNING)
                                                          │
  1 validating_model  embed a probe; require 1 vector per input × 768 dims (fail fast, no GitHub calls)
  2 resolving         refresh repo metadata; pin default-branch HEAD → commit SHA + tree SHA
  3 scanning          recursive tree at that commit → selectFiles():
                        secrets (by name) → excluded dirs → lock files → generated names →
                        supported extension → size limit → .gitignore (root + nested, negation) →
                        priority sort (README, source, tests/docs, data) → file/byte caps
                      reuse files whose blobSha + indexSignature(model:dims:chunker) match
  4 indexing          groups of N files: fetch blobs (p-limit) → content checks (binary, private key,
                      generated/minified) → redact inline secrets (line-preserving) → chunk →
                      embed in batches → per-file transaction: upsert file, replace its chunks
  5 finalizing        one transaction: delete files no longer present, stamp commitSha/branch on every
                      file and chunk, verify no chunk lacks an embedding, set READY + counts
```

**Idempotency.** A file's chunks are replaced (delete + insert) in the same transaction as the file row,
so re-running any step cannot duplicate chunks. A partial unique index allows only one active job per
repository, so concurrent "start" requests return the same job.

**Resumability.** Completed files survive failures. Retries, restarts and later runs skip files whose blob
SHA and index signature are unchanged, so recovery and incremental re-indexing are the same mechanism.
Files rejected after fetching (binaries, embedded private keys, generated code) are never stored, so they
are re-checked on each run (a few API calls, no embeddings).

**Failure handling.**

| Failure | Behaviour |
|---|---|
| Transient GitHub/Gemini error (5xx, network, short 429) | Retried in place with exponential backoff |
| One file keeps failing | Other files continue; the job then fails (retryable) and is retried automatically |
| GitHub rate limit with a distant reset | Job parked as `QUEUED` with `nextRetryAt` = reset time |
| Revoked token, missing repo, wrong embedding dimension, too-large tree | Fails immediately, no retry |
| Process crash/restart | `RUNNING` jobs are requeued on boot and resume |
| Repository deleted mid-run | Job row cascades away; the worker notices and stops |

A repository is `READY` only after the finalizing transaction commits. Until then it is `QUEUED`,
`INDEXING` or `FAILED`, and the previous `lastCommitSha`/`lastIndexedAt` are left untouched.

**Progress (SSE).** `GET /repositories/:id/index-events` streams a database snapshot on connect, then
`progress` events (throttled to ~5/s) from an in-process event bus. `EventSource` reconnects automatically
and gets a fresh snapshot. The bus is per-process; multiple API instances would need Redis or
Postgres `LISTEN/NOTIFY`.

**Chunking.** Each line gets a nesting level (bracket depth with strings/comments skipped for C-like
languages, JSON, CSS and SQL; indentation for Python; headings for Markdown). Top-level units start where
nesting returns to zero after a blank line, a closed block or a finished statement, and comments and
decorators stay with their declaration. Units are packed to about 60 lines (max 120 lines or 4,000 chars);
oversized units split one level deeper (class → methods), then fall back to overlapping windows.
Chunk content is always the file's exact lines `startLine..endLine`.

## 5a. Keeping the index in sync (webhooks and manual sync)

```
GitHub push ──HMAC-SHA256──▶ POST /api/webhooks/github
                               │ verify X-Hub-Signature-256 over the raw body (timingSafeEqual)
                               │ claim X-GitHub-Delivery (unique row; duplicates → 200, no-op)
                               ▼
              repos with this githubRepoId, tracking refs/heads/<indexed branch>, indexed before
                               │
              requestIndexing(trigger: webhook, whenBusy: defer)
                 ├─ no active job → new INCREMENTAL job (only changed blobs are fetched and embedded)
                 └─ job RUNNING  → syncRequested = true → queue starts a "sync" job when it finishes
```

- The pipeline compares blob SHAs with the stored snapshot, removes deleted files and switches the
  repository to the new commit in the finalising transaction. Retrieval always filters on
  `repositoryId + lastCommitSha`, so chunks from an older commit never appear in answers or search.
- Without webhooks, the repository page compares the indexed commit with the branch head on GitHub
  (`/sync-status`) and offers **Sync now**, which runs the same incremental job.

## 5b. AI usage tracking

`embeddings.js` and the chat service record an `AiUsageEvent` after each provider call
(`recordUsage` never throws, so accounting can't break indexing or chat). Generation tokens come from
Gemini's usage metadata (thinking tokens count as output); embedding tokens are estimated (4 chars/token)
and flagged. Prices are configuration (`AI_PRICING`, USD per 1M tokens), never hardcoded.

## 5c. Assistant modes

`ask`, `explain`, `review`, `document`, `improve` share one pipeline (retrieval → prompt → stream →
citation validation) and differ only in a short instruction block. Every prompt also carries the
snapshot's file list (≤300 paths, nonce-delimited, marked non-citable) so architecture questions can
see the project's shape, while claims still need retrieved sources. The system instruction forbids
claiming to have run, tested or modified code.

## 6. External dependencies

| Service | Used for | Credential |
|---|---|---|
| GitHub OAuth App | User authorises repo access (`repo` scope for private repos, `read:user`) | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` |
| GitHub REST API | Repos list, trees, blobs, commits | Per-user OAuth token (encrypted) |
| Gemini API | Embeddings + generation | `GEMINI_API_KEY` |
| PostgreSQL + pgvector | Data + vectors | `DATABASE_URL` |

## 7. Production deployment

One container serves the API and the built SPA (`CLIENT_DIST_DIR`) from the same origin, so cookies are
first-party and CORS is a single origin. It runs `prisma migrate deploy` on start, exposes
`/api/health` for health checks, logs JSON with pino, and keeps the job queue in-process (run one
instance). See [DEPLOYMENT.md](DEPLOYMENT.md).

## 8. Roadmap (completed)

| Phase | Scope |
|---|---|
| 1 | Monorepo, Docker Postgres, Prisma schema, auth, design system, dashboard, GitHub OAuth + repo list |
| 2 | Repo import, tree fetch, filtering, chunking, embeddings, vector storage, job queue, SSE progress |
| 3 | Retrieval, prompt construction, Gemini streaming, conversations, citations |
| 4 | Code explorer, citation navigation, analytics, sync status, webhooks, AI usage, account settings |
| 5 | Explain / review / document / improve modes, related files, incremental re-indexing |
| 6 | Session revocation, tests, Docker image, deployment docs, README |

Not built: syntax highlighting in the viewer and AI-written repository summaries (see README limitations).
