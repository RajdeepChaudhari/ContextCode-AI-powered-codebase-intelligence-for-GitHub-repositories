# ContextCode

**AI-powered codebase intelligence for GitHub repositories.** Connect GitHub, index a repository into
PostgreSQL + pgvector, and ask questions about it in plain English. Every answer is grounded in
retrieved code and cites the exact files and line ranges it relies on, from the commit that was indexed.

![Landing page](docs/screenshots/01-landing.png)

## Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Tech stack](#tech-stack)
- [Architecture](#architecture)
- [Installation](#installation)
- [Environment variables](#environment-variables)
- [Database setup](#database-setup)
- [Running locally](#running-locally)
- [Testing](#testing)
- [Deployment](#deployment)
- [API documentation](#api-documentation)
- [Security](#security)
- [Known limitations](#known-limitations)

## Features

**Repository intelligence**
- Import repositories from a connected GitHub account (public and private) and index a branch.
- Filtering (dependencies, build output, lock files, binaries, `.gitignore`, secret files), inline credential
  redaction, structure-aware chunking, Gemini embeddings stored in pgvector. Live progress over SSE.
- Repository overview with **analytics computed from the stored snapshot**: files, chunks, lines, indexed size,
  language distribution, top-level directories, largest files, last indexing duration and job history.
- **Code explorer**: directory tree of the indexed snapshot, path filter, semantic code search, file viewer
  with line selection, and related files ranked by embedding similarity.

**AI assistant**
- Questions about architecture, flows (auth, API requests, database access), specific files, functions and classes.
- Modes from any file or selection: **Explain**, **Find bugs** (review), **Document**, **Suggest improvements**.
- Hybrid retrieval (vector + full-text) over the current indexed commit only; sources passed to the model as
  delimited, untrusted data. Citations are rebuilt on the server, so invented ones are dropped; when nothing
  relevant is retrieved, the assistant says the evidence is insufficient. It never claims to run or change code.

**Conversations**
- History per repository, new, rename, delete; follow-up questions with context; streaming with **Stop**;
  retry on error; partial answers kept. Citation chips open the cited lines; a Sources panel lists them.
  Everything is persisted and restored on reload.

**Staying in sync**
- **GitHub push webhooks** (HMAC-SHA256 verified, deduplicated by delivery id) re-index only the files that
  changed, remove deleted files and switch to the new commit atomically. A push during a running job is
  queued as a follow-up run, not dropped.
- Without webhooks: the repository page compares the indexed commit with GitHub and offers **Sync now**.

**AI usage tracking**
- Every embedding and generation request: model, operation, input/output tokens, timestamp, repository.
  Daily chart, per-model table, recent requests. Cost estimates from configurable prices (`AI_PRICING`), never hardcoded.

**Account and settings**
- Profile, password change (signs out other sessions), sign out other sessions, account deletion,
  GitHub connect/disconnect, and a server configuration panel that explains any missing setup.

## Screenshots

The screenshots come from the end-to-end harness: the real app and database, with GitHub and the Gemini
models **simulated** (no credentials were available), so answer text is labelled "Simulated answer".

| | |
|---|---|
| ![Repository overview](docs/screenshots/02-repository.png) Repository overview, sync and analytics | ![Code explorer](docs/screenshots/04-explorer.png) Code explorer with related files |
| ![Review answer](docs/screenshots/05-review-answer.png) "Find bugs" on a selection, with cited sources | ![AI usage](docs/screenshots/06-usage.png) AI usage |
| ![Settings](docs/screenshots/07-settings.png) Settings and server configuration | ![Mobile](docs/screenshots/m-chat-list.png) Mobile conversation list |

## Tech stack

| Layer | Tech |
|---|---|
| Frontend | React 19, Vite, Tailwind CSS 4, React Router, Axios, Lucide, React Markdown (JavaScript) |
| Backend | Node.js ≥22, Express 5, JWT in httpOnly cookies, bcrypt, Zod, Pino, Helmet |
| Data | PostgreSQL 17 + pgvector (HNSW), Prisma 7 |
| AI | Google Gemini via `@google/genai`: `gemini-embedding-2` (embeddings), `gemini-3.8-flash` (answers) |
| Integrations | GitHub OAuth + REST API, GitHub webhooks, Server-Sent Events |

## Architecture

```
Browser (React SPA) ──/api (same origin, cookie)──▶ Express API ──▶ PostgreSQL + pgvector
                                                     │   ├─ in-process job queue (indexing)
                                                     │   └─ SSE: indexing progress, chat streaming
                                                     ├──▶ GitHub REST (per-user encrypted OAuth token)
GitHub push webhook ──HMAC──▶ /api/webhooks/github   └──▶ Gemini (embeddings, generation)
```

Full design: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (data model, indexing pipeline, RAG pipeline,
sync, usage tracking, assistant modes).

## Installation

Prerequisites: Node.js 22+, Docker (for PostgreSQL).

```bash
git clone <your fork> contextcode && cd contextcode
docker compose up -d postgres            # Postgres 17 + pgvector, also creates contextcode_test
cd server && npm install                 # also runs `prisma generate`
cp .env.example .env                     # fill in the values below
npx prisma migrate deploy
cd ../client && npm install
```

## Environment variables

`server/.env` (template: [server/.env.example](server/.env.example)):

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | Postgres connection string |
| `JWT_SECRET` | yes | ≥32 random characters (command in the template) |
| `TOKEN_ENCRYPTION_KEY` | yes | 32 bytes base64; encrypts GitHub tokens at rest |
| `CLIENT_URL`, `SERVER_URL` | yes | `http://localhost:5173` and `http://localhost:4000` locally |
| `GEMINI_API_KEY` | for indexing and chat | <https://aistudio.google.com/apikey> |
| `GEMINI_CHAT_MODEL`, `GEMINI_EMBEDDING_MODEL` | no | Defaults `gemini-3.8-flash`, `gemini-embedding-2` |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | for GitHub | OAuth App, callback `http://localhost:4000/api/github/callback` |
| `GITHUB_WEBHOOK_SECRET` | no | Enables push webhooks |
| `AI_PRICING` | no | USD per 1M tokens per model, for cost estimates |
| `CLIENT_DIST_DIR` | no | Serve the built SPA from the API (production) |
| `INDEX_*`, `RAG_*` | no | Indexing limits and retrieval tuning (documented in the template) |

**GitHub OAuth App:** GitHub → Settings → Developer settings → OAuth Apps → New. Homepage
`http://localhost:5173`, callback `http://localhost:4000/api/github/callback`. Copy the ID and secret into
`server/.env`, restart the API, then **Settings → Connect GitHub** in the app. The `repo` scope is requested
so private repositories can be indexed.

**Gemini:** the chat and embedding models are configured separately. Changing the embedding model requires
re-indexing (the chat refuses to search an index built with a different model).

Missing configuration never crashes the app: **Settings → Server configuration** shows what is set and what to add.

## Database setup

- Local: `docker compose up -d postgres` starts Postgres 17 with pgvector and creates `contextcode` and
  `contextcode_test` (see [docker/init-db.sql](docker/init-db.sql)).
- Apply migrations: `cd server && npx prisma migrate deploy` (test DB: `npm run db:test:deploy`).
- All migrations are additive. Prisma can't model the pgvector HNSW index, so new migrations need one manual
  edit: [server/prisma/MIGRATIONS.md](server/prisma/MIGRATIONS.md).

## Running locally

```bash
docker compose up -d postgres
cd server && npm run dev        # API on http://localhost:4000
cd client && npm run dev        # app on http://localhost:5173 (proxies /api to the API)
```

Open <http://localhost:5173>, create an account, connect GitHub, import a repository.

Production-like run on one port: `cd client && npm run build`, then
`cd server && NODE_ENV=production CLIENT_DIST_DIR=../client/dist CLIENT_URL=http://localhost:4000 npm start`.

## Testing

```bash
cd server && npm test           # 188 tests: Vitest + Supertest against the contextcode_test database
cd client && npm test           # 43 tests: Vitest + Testing Library (jsdom)
cd server && npm run test:live  # live Gemini / GitHub checks; skipped without credentials
```

- **Automated tests use simulated external services.** GitHub is served by an in-memory mock of the REST API,
  and Gemini is replaced by deterministic fake embedding and chat providers. Everything else is real: Express,
  Prisma, PostgreSQL + pgvector, the job queue, SSE, retrieval, prompt building and citation validation.
- **Live tests** (`tests/live`) call the real APIs with credentials from `server/.env` (`GEMINI_API_KEY`) or
  `GITHUB_TEST_TOKEN`. Tests without a credential are reported as skipped.
- The backend tests need the Docker database running.

## Deployment

A multi-stage [Dockerfile](Dockerfile) builds the client and runs the API, which serves the SPA from the same
origin, applies migrations on start and exposes `/api/health`.
[docker-compose.prod.yml](docker-compose.prod.yml) adds Postgres. Step-by-step guide, reverse proxy (SSE),
GitHub webhook setup and operations: **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**.

```bash
cp .env.production.example .env.production    # fill in secrets; git-ignored
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```

## API documentation

REST and SSE reference: [docs/API.md](docs/API.md), covering auth and account, GitHub, repositories, indexing,
analytics and sync status, chat streaming and modes, code search, webhooks, usage and system status.

## Security

- Passwords hashed with bcrypt (12 rounds); login timing equalised for unknown emails.
- JWT in an `httpOnly`, `SameSite=Lax` cookie (`Secure` in production); password change and "sign out other
  sessions" revoke existing tokens server-side.
- GitHub tokens encrypted with AES-256-GCM; never sent to the browser, the logs or the AI model.
  The GitHub client refuses to send the token to any host other than api.github.com.
- Every query is scoped to the owner; other users' repositories, files and conversations return 404.
- Repository content is untrusted: it reaches the model only inside nonce-delimited source blocks, with
  instructions to treat it as data. Repository code is never executed. Markdown is rendered without raw HTML,
  and links get `rel="noopener noreferrer nofollow"`.
- Webhooks: HMAC-SHA256 over the raw body with constant-time comparison; disabled unless a secret is set;
  deliveries deduplicated.
- Helmet (CSP allowing only same-origin scripts and GitHub avatars), single-origin CORS, rate limits on auth
  (20/15 min), API (300/min) and AI requests (20/min per user), Zod validation on every input.

## Known limitations

- **Live verification pending:** no Gemini API key or GitHub OAuth App was configured while this was built.
  The Gemini and GitHub integrations are implemented against the official APIs and covered by simulated tests,
  and a live test confirmed that the Gemini endpoint is reachable and that an invalid key is reported correctly.
  Real embedding, generation and OAuth runs still need verifying: `npm run test:live` plus the manual checks
  in [docs/DEPLOYMENT.md §6](docs/DEPLOYMENT.md#6-verifying-the-integrations).
- Retrieval thresholds (`RAG_MIN_SIMILARITY` 0.45, relative window 0.2) have not been tuned against real
  `gemini-embedding-2` output yet; adjust them in `server/.env` if answers miss relevant code or include unrelated code.
- The job queue and SSE progress are in-process: run a single API instance.
- One branch per repository (the default branch at import). Repositories whose git tree GitHub truncates
  (>100k entries) are rejected.
- Chunking is heuristic (brackets and indentation), not a full parser; line ranges are always exact.
- The file viewer has no syntax highlighting, and there are no AI-written repository summaries.
- Embedding token counts are estimates (the embedding API does not report them); costs appear only for models
  with a configured price.
- During a re-index, chat answers from the last completed snapshot; files already rewritten by the running job
  are briefly missing from retrieval until it finishes.
