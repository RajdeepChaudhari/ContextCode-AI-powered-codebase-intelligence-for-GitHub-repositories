# ContextCode — Complete Project Guide

> **Audience:** the developer and owner of ContextCode.
> **Purpose:** understand what every part of the project is, why it exists, how the parts connect, and how to run and operate it.
> **Source of truth:** this guide was written by inspecting the actual repository on 9 December 2026. Every file path, endpoint, table and environment variable below exists in the code. No secret values are reproduced anywhere.

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Complete System Architecture](#2-complete-system-architecture)
3. [Complete Folder and File Structure](#3-complete-folder-and-file-structure)
4. [Frontend Architecture](#4-frontend-architecture)
5. [Backend Architecture](#5-backend-architecture)
6. [Database Architecture](#6-database-architecture)
7. [Understanding RAG and AI](#7-understanding-rag-and-ai)
8. [GitHub Integration and OAuth](#8-github-integration-and-oauth)
9. [Gemini API Integration](#9-gemini-api-integration)
10. [Environment Variables and Secrets](#10-environment-variables-and-secrets)
11. [Complete API Documentation](#11-complete-api-documentation)
12. [How to Install and Run ContextCode (Windows)](#12-how-to-install-and-run-contextcode-windows)
13. [Docker and Deployment](#13-docker-and-deployment)
14. [Testing and Quality](#14-testing-and-quality)
15. [Troubleshooting](#15-troubleshooting)
16. [Interview Preparation](#16-interview-preparation)

---

## 1. Project Overview

### 1.1 What ContextCode is

ContextCode is a web application that lets you **have a conversation with a GitHub repository**. You connect your GitHub account, pick a repository, and ContextCode reads ("indexes") its source code into a database. After that you can ask questions in plain English, such as *"How does login work?"* or *"Where are database queries made?"*, and get an answer that **quotes and links the exact files and line numbers** it is based on.

### 1.2 The problem it solves

Understanding an unfamiliar codebase is slow. You search for keywords, open dozens of files, and try to piece together how things connect. General AI chatbots can't help much, because they have never seen *your* private code, and when they guess they can invent functions that don't exist.

ContextCode solves this by:

- **Reading the actual repository** (including private ones you have access to).
- **Finding the relevant pieces of code** for each question automatically.
- **Giving those pieces to an AI model** and telling it to answer only from them.
- **Showing citations**, so you can click and check every claim against the real code.

### 1.3 Who would use it

| User | Typical use |
|---|---|
| A developer joining a new team | "Explain the architecture", "Where is authentication handled?" |
| A developer reviewing code | "Find bugs" mode on a file or selected lines |
| A student or job-seeker reading open-source code | Learning how a project is structured |
| A maintainer writing docs | "Document" mode on a function or file |
| Anyone debugging | "Which files touch the `users` table?" |

### 1.4 What makes it different from a normal AI chatbot

| Normal chatbot | ContextCode |
|---|---|
| Answers from what it learned during training | Answers from **your repository's code**, retrieved for each question |
| Has never seen your private code | Reads private repos through your GitHub OAuth token |
| Can invent file names and functions | Is instructed to answer only from supplied excerpts; **citations are rebuilt on the server**, so a citation to a non-existent source is impossible |
| No way to verify answers | Every citation opens the exact lines from the exact commit that was indexed |
| Doesn't know when the code changed | Tracks commits; GitHub webhooks or **Sync now** re-index only changed files; old answers are marked *stale* |
| Says something even when it doesn't know | When retrieval finds nothing relevant, it says the evidence is insufficient |

### 1.5 Main features (all implemented)

- Email/password accounts with secure sessions (JWT in an httpOnly cookie).
- GitHub OAuth connection; list and import your repositories (public and private).
- Indexing pipeline: file filtering, secret redaction, chunking, Gemini embeddings, storage in PostgreSQL + pgvector, live progress over Server-Sent Events (SSE).
- Repository overview with analytics (languages, directories, largest files, job history).
- Code explorer: directory tree, path filter, semantic code search, file viewer, related files.
- AI chat with streaming answers, citations, a Sources panel, follow-up questions, conversation history (create, rename, delete).
- Assistant modes: **Ask**, **Explain**, **Find bugs** (`review`), **Document**, **Suggest improvements** (`improve`).
- Keeping in sync: GitHub push webhooks (signature verified) and a manual **Sync now** button.
- AI usage tracking: every embedding and generation call, with token counts and optional cost estimates.
- Settings: profile, password change, sign out other sessions, delete account, GitHub connect/disconnect, server configuration status.

**Not implemented** (stated in the README): syntax highlighting in the file viewer, and AI-written repository summaries.

### 1.6 The complete user journey

1. **Register** at `/register` (name, email, password). You're signed in immediately.
2. **Connect GitHub** from Settings (or the dashboard). You're sent to GitHub, approve access, and come back to `/settings?github=connected`.
3. **Import a repository**: Repositories → Import → pick one from your GitHub list.
4. **Index it**: indexing starts right after import. The repository page shows a live progress panel (scanning → indexing → finalizing).
5. When the status becomes **Ready**, click **Ask questions** to open the chat workspace.
6. **Ask a question.** The answer streams in word by word with citation chips such as `[S2:14-20]`.
7. **Click a citation** to open the file viewer at those lines; the **Sources** panel lists all evidence.
8. **Ask follow-ups** ("where is that called?"). ContextCode includes the previous question when searching.
9. **Push new code** to GitHub. With a webhook configured, ContextCode re-indexes just the changed files. Otherwise click **Sync now** on the repository page.
10. Check **AI usage** to see how many embedding and generation requests you've used.

### 1.7 A practical example

You join a team and get access to `acme/shop-api`. In ContextCode:

- You import `acme/shop-api`. Indexing selects about 400 source files, skips `node_modules`, lock files and `.env` files, splits the code into chunks and embeds them.
- You ask: *"How are passwords stored when a user registers?"*
- ContextCode turns the question into a vector, finds the closest chunks (for example `src/auth/register.js` lines 10–42 and `src/db/users.js` lines 5–30), and sends them to Gemini as numbered sources S1 and S2.
- Gemini answers: *"Passwords are hashed with bcrypt before insert [S1:18-22] and the hash is stored in the `password_hash` column [S2:12]."*
- You click `[S1:18-22]` and see exactly those lines in the file viewer.
- You select lines 18–22 and choose **Find bugs**. ContextCode runs a review-mode answer about that selection.

---

## 2. Complete System Architecture

### 2.1 Technologies and their responsibilities

| Technology | Where | Responsibility | Why it was chosen |
|---|---|---|---|
| **React 19** | `client/` | Builds the user interface as components (pages, chat, explorer) | Standard, component-based UI library |
| **Vite 8** | `client/vite.config.js` | Dev server with hot reload, production bundler; proxies `/api` to the backend in development | Fast startup and builds; the proxy makes the API same-origin so cookies just work |
| **Tailwind CSS 4** | `client/src/styles/index.css`, via `@tailwindcss/vite` | Styling with utility classes | Consistent design without hand-written CSS files per component |
| **React Router 8** | `client/src/App.jsx` | Maps URLs (`/dashboard`, `/repositories/:id/chat`) to pages | Client-side navigation |
| **Axios** | `client/src/api/client.js` | HTTP calls to the REST API | Interceptors for global 401 handling |
| **Node.js (≥22)** | `server/` | Runs the backend JavaScript | Same language front and back |
| **Express 5** | `server/src/app.js` | HTTP server, routing, middleware | Minimal, well-known; Express 5 forwards async errors automatically |
| **REST APIs** | `server/src/modules/*/*.routes.js` | JSON endpoints under `/api` | Simple request/response model |
| **PostgreSQL 17** | Docker container | Stores users, repos, files, chunks, conversations, jobs, usage | Reliable relational database |
| **pgvector** | Postgres extension | Stores embeddings as `vector(768)` and searches them by similarity (HNSW index) | Vectors live in the same DB as everything else: one system, transactional consistency |
| **Prisma 7** | `server/prisma/`, `server/src/lib/prisma.js` | Schema, migrations, type-safe queries (plus raw SQL for vector search) | Clear schema file and migration history |
| **Gemini API** (`@google/genai`) | `server/src/modules/ai/providers/gemini.js` | Embeddings (`gemini-embedding-2`) and answer generation (`gemini-3.8-flash`) | One provider for both jobs; models configurable |
| **GitHub REST API** | `server/src/modules/github/github.client.js` | List repos, read commits, trees and file blobs | Source of the code |
| **GitHub OAuth** | `server/src/modules/github/github.routes.js` + `.service.js` | Lets a user grant ContextCode access to their repos | Users never share passwords; access can be revoked |
| **GitHub Webhooks** | `server/src/modules/webhooks/webhooks.routes.js` | GitHub notifies ContextCode on every push | Automatic re-indexing |
| **Server-Sent Events** | indexing progress + chat streaming | One-way live updates from server to browser | Simpler than WebSockets; no extra library |
| **In-process job queue** | `server/src/modules/indexing/queue.js` | Runs indexing jobs in the background, with retries | No Redis needed; jobs are persisted in the `IndexingJob` table and resumed after restart |
| **Docker** | `docker-compose.yml`, `Dockerfile`, `docker-compose.prod.yml` | Runs Postgres locally; packages the whole app for production | Same environment everywhere |
| **Zod** | env config and request validation | Validates environment variables and request bodies | Clear error messages, rejects bad input early |
| **Pino** | `server/src/lib/logger.js` | Structured logging (pretty in dev, JSON in prod) with secret redaction | Fast, structured logs |
| **Helmet / CORS / express-rate-limit** | `server/src/app.js`, `middleware/rateLimit.js` | Security headers, single allowed origin, request limits | Basic web security |

### 2.2 High-level system architecture

```mermaid
flowchart LR
    subgraph Browser
        SPA["React SPA (Vite build)"]
    end

    subgraph Server["Node.js + Express API (port 4000)"]
        MW["Middleware: helmet, cors, rate limits, auth, validation"]
        AUTH["auth module"]
        GH["github module"]
        REPO["repositories module"]
        IDX["indexing module + job queue"]
        CHAT["chat module (RAG)"]
        AI["ai module (embeddings, retrieval, prompt, citations)"]
        WH["webhooks module"]
        USE["usage + system module"]
    end

    DB[("PostgreSQL 17 + pgvector")]
    GITHUB["GitHub (OAuth + REST API)"]
    GEMINI["Google Gemini API"]

    SPA -->|"REST /api + cookie"| MW
    SPA -->|"SSE streams"| MW
    MW --> AUTH & GH & REPO & IDX & CHAT & USE
    GH --> GITHUB
    IDX --> GITHUB
    IDX --> AI
    CHAT --> AI
    AI --> GEMINI
    AUTH & GH & REPO & IDX & CHAT & AI & USE & WH --> DB
    GITHUB -->|"push webhook (HMAC signed)"| WH
    WH --> IDX
```

### 2.3 Frontend-to-backend communication

There are three communication styles:

1. **Normal REST calls** through Axios (`client/src/api/client.js`, base URL `/api`, `withCredentials: true`).
2. **GET SSE** for indexing progress using the browser's `EventSource` (`client/src/hooks/useIndexingProgress.js`).
3. **POST SSE** for chat answers using `fetch` and a stream reader (`client/src/api/sse.js`), because `EventSource` cannot send a POST body.

In development, Vite (port 5173) proxies `/api` to Express (port 4000). In production, Express serves the built React app itself, so it is always same-origin and the session cookie is sent automatically.

```mermaid
sequenceDiagram
    participant U as User
    participant R as React page
    participant A as Axios / fetch / EventSource
    participant V as Vite proxy (dev only)
    participant E as Express API
    participant D as PostgreSQL

    U->>R: clicks a button
    R->>A: repositoriesApi.get(id)
    A->>V: GET /api/repositories/:id (cookie cc_token)
    V->>E: forwards to localhost:4000
    E->>E: rate limit, requireAuth (verify JWT), validate
    E->>D: Prisma query scoped by userId
    D-->>E: rows
    E-->>A: 200 JSON
    A-->>R: data, React re-renders
    Note over A,E: Errors return an error object with code and message. A 401 clears the session in AuthContext.
```

### 2.4 Repository indexing pipeline

```mermaid
flowchart TD
    A["POST /api/repositories/:id/index"] --> B["indexing.service.requestIndexing: create IndexingJob (QUEUED)"]
    B --> C["queue.enqueue: claim job atomically QUEUED to RUNNING"]
    C --> P1["1 validating_model: embed a probe, require 768 dims"]
    P1 --> P2["2 resolving: read repo + default-branch HEAD commit from GitHub"]
    P2 --> P3["3 scanning: fetch recursive git tree, selectFiles() filters"]
    P3 --> R{"Unchanged blobSha and indexSignature?"}
    R -->|yes| REUSE["Reuse stored file + chunks (no download, no embedding)"]
    R -->|no| P4["4 indexing: download blob, inspect content, redact secrets, chunk"]
    P4 --> EMB["Gemini embedDocuments in batches"]
    EMB --> SAVE["Per-file transaction: upsert RepositoryFile, replace CodeChunks with vectors"]
    REUSE --> P5
    SAVE --> P5["5 finalizing: delete removed files, stamp commitSha, set Repository READY"]
    P5 --> DONE["Job COMPLETED"]
    C -. "every step" .-> SSE["progress.publishProgress to SSE /index-events"]
```

### 2.5 RAG question-answering pipeline

```mermaid
sequenceDiagram
    participant UI as WorkspacePage
    participant API as chat.routes (POST /conversations/:cid/messages)
    participant S as chat.service
    participant RT as ai/retrieval
    participant G as Gemini
    participant DB as PostgreSQL

    UI->>API: {content, focus?, mode}
    API->>S: prepareTurn()
    S->>DB: check ownership, load last 8 messages
    S->>RT: retrieve(question + previous question)
    RT->>G: embedQuery (gemini-embedding-2)
    G-->>RT: 768-dim vector
    RT->>DB: vector search (HNSW) + keyword search (GIN), same commit only
    DB-->>RT: candidate chunks
    RT-->>S: sources S1..Sn (filtered, merged)
    API-->>UI: SSE start (sources)
    S->>G: generateContentStream(system rules + sources + question)
    loop each text fragment
        G-->>S: text
        S-->>UI: SSE delta
    end
    S->>S: resolveCitations: validate [Sn] markers
    S->>DB: save USER + ASSISTANT messages, AiUsageEvent
    S-->>UI: SSE citations, then done
```

### 2.6 GitHub OAuth authentication flow

```mermaid
sequenceDiagram
    participant B as Browser
    participant API as Express /api/github
    participant GH as github.com
    participant DB as PostgreSQL

    B->>API: GET /api/github/connect (cc_token cookie)
    API->>API: create random state, set cc_gh_state cookie (10 min)
    API-->>B: 302 to github.com/login/oauth/authorize?client_id&redirect_uri&scope=read:user repo&state
    B->>GH: user approves
    GH-->>B: 302 to /api/github/callback?code&state
    B->>API: GET /api/github/callback
    API->>API: verify session and compare state with cookie (constant time)
    API->>GH: POST /login/oauth/access_token (client_id, client_secret, code)
    GH-->>API: access_token, scope
    API->>GH: GET /user with the token
    API->>DB: upsert GitHubAccount (token encrypted AES-256-GCM)
    API-->>B: 302 to CLIENT_URL/settings?github=connected&login=...
```

### 2.7 GitHub webhook synchronization flow

```mermaid
sequenceDiagram
    participant GH as GitHub
    participant W as POST /api/webhooks/github
    participant DB as PostgreSQL
    participant Q as indexing service + queue

    GH->>W: push event, raw JSON body, X-Hub-Signature-256, X-GitHub-Delivery
    W->>W: no GITHUB_WEBHOOK_SECRET? 503
    W->>W: HMAC-SHA256(raw body) must match (timingSafeEqual) else 401
    W->>DB: insert WebhookDelivery(deliveryId unique)
    alt duplicate delivery
        W-->>GH: 200 duplicate true
    else new push to the indexed branch
        W->>Q: requestIndexing(trigger webhook, whenBusy defer)
        alt no active job
            Q->>DB: new INCREMENTAL IndexingJob
        else a job is RUNNING
            Q->>DB: Repository.syncRequested = true (follow-up "sync" job later)
        end
        W-->>GH: 202 processed
    end
```

### 2.8 Database interaction flow

```mermaid
flowchart LR
    R["Route handler"] --> S["Service function"]
    S -->|"normal reads/writes"| PC["Prisma Client (src/generated/prisma)"]
    S -->|"vector + full-text search"| RAW["prisma.$queryRaw (raw SQL)"]
    PC --> AD["@prisma/adapter-pg (node-postgres driver)"]
    RAW --> AD
    AD --> PG[("PostgreSQL + pgvector")]
    MIG["prisma/migrations/*.sql"] -->|"prisma migrate deploy"| PG
```

Every service query is scoped by the signed-in user's id (for example `getOwnedRepository(userId, repositoryId)`), so other users' data is returned as **404 Not Found**.

---

## 3. Complete Folder and File Structure

### 3.1 Project tree

Excluded: `node_modules/`, `.git/`, `client/dist/`, coverage output, and the generated Prisma client contents.

```text
ContextCode/
├── .dockerignore
├── .env.production.example
├── .gitignore
├── Dockerfile
├── README.md
├── app                                  (empty 0-byte file, not used by anything)
├── docker-compose.yml
├── docker-compose.prod.yml
├── package.json
├── docker/
│   ├── init-db.sql
│   └── init-prod.sql
├── docs/
│   ├── API.md
│   ├── ARCHITECTURE.md
│   ├── DEPLOYMENT.md
│   ├── CONTEXTCODE_COMPLETE_GUIDE.md    (this file)
│   └── screenshots/  01-landing.png, 02-repository.png, 04-explorer.png,
│                     05-review-answer.png, 06-usage.png, 07-settings.png,
│                     m-chat-list.png, m-repository.png
├── client/
│   ├── index.html
│   ├── package.json / package-lock.json
│   ├── vite.config.js
│   ├── public/favicon.svg
│   └── src/
│       ├── main.jsx
│       ├── App.jsx
│       ├── api/        client.js, endpoints.js, sse.js
│       ├── context/    AuthContext.jsx
│       ├── hooks/      useAsync.js, useIndexingProgress.js
│       ├── lib/        format.js
│       ├── styles/     index.css
│       ├── pages/      LandingPage, LoginPage, RegisterPage, DashboardPage,
│       │               RepositoriesPage, RepositoryPage, WorkspacePage,
│       │               CodeExplorerPage, UsagePage, SettingsPage, NotFoundPage (.jsx)
│       ├── components/
│       │   ├── auth/          AuthLayout.jsx
│       │   ├── layout/        AppShell.jsx, RouteGuards.jsx
│       │   ├── repositories/  ImportRepositoryModal.jsx, IndexingPanel.jsx,
│       │   │                  RepositoryCard.jsx, RepositoryInsights.jsx
│       │   ├── chat/          ChatMessage.jsx, Composer.jsx, ConversationSidebar.jsx,
│       │   │                  FileViewer.jsx, FilesPanel.jsx, Markdown.jsx, SourcesPanel.jsx
│       │   └── ui/            Badge, Button, Card, EmptyState, Input, Logo, Modal,
│       │                      Spinner, Toast (.jsx), index.js
│       └── test/       setup.js, utils.jsx, auth.test.jsx, indexing.test.jsx,
│                       platform.test.jsx, repositories.test.jsx, workspace.test.jsx
└── server/
    ├── .env                (your real secrets: git-ignored, never commit)
    ├── .env.example
    ├── .env.test
    ├── package.json / package-lock.json
    ├── prisma.config.js
    ├── vitest.config.js
    ├── vitest.live.config.js
    ├── prisma/
    │   ├── schema.prisma
    │   ├── MIGRATIONS.md
    │   └── migrations/
    │       ├── migration_lock.toml
    │       ├── 20261208081315_init/migration.sql
    │       ├── 20261208120000_phase2_indexing/migration.sql
    │       ├── 20261208150000_phase3_rag/migration.sql
    │       ├── 20261209090000_phase4_sync_usage/migration.sql
    │       └── 20261209090100_session_revocation/migration.sql
    ├── src/
    │   ├── index.js
    │   ├── app.js
    │   ├── static.js
    │   ├── config/      env.js, indexing.js, rag.js
    │   ├── lib/         crypto.js, errors.js, jwt.js, logger.js, prisma.js
    │   ├── middleware/  auth.js, errorHandler.js, rateLimit.js, validate.js
    │   ├── generated/prisma/   (generated by `prisma generate`; git-ignored)
    │   └── modules/
    │       ├── auth/          auth.routes.js, auth.service.js
    │       ├── github/        github.routes.js, github.service.js, github.client.js
    │       ├── repositories/  repositories.routes.js, repositories.service.js, insights.service.js
    │       ├── indexing/      indexing.routes.js, indexing.service.js, queue.js, pipeline.js,
    │       │                  filter.js, chunker.js, progress.js
    │       ├── ai/            embeddings.js, generation.js, retrieval.js, prompt.js, citations.js,
    │       │                  providers/gemini.js
    │       ├── chat/          chat.routes.js, chat.service.js
    │       ├── webhooks/      webhooks.routes.js
    │       ├── usage/         usage.routes.js, usage.service.js
    │       └── dashboard/     dashboard.routes.js
    └── tests/
        ├── helpers.js
        ├── auth.test.js, authorization.test.js, chat.test.js, chunker.test.js,
        │   embeddings.test.js, filter.test.js, generation.test.js, github.test.js,
        │   indexing.test.js, platform.test.js, retrieval.test.js
        ├── live/        gemini.live.test.js, github.live.test.js
        └── fixtures/    fakeEmbeddings.js, fakeGenerator.js, indexedRepo.js, mockGitHub.js,
                         sample-repo/ (a small fake repository used by indexing tests)
```

> **Important architecture note:** there is **no separate `controllers/` folder**. Each module's `*.routes.js` file plays the controller role (it validates input, calls the service, and sends the response), and the `*.service.js` file holds the business logic. This is a "module per feature" layout.

### 3.2 Root-level files

| Path | Type | What it does / why it exists | Used by / connects to |
|---|---|---|---|
| `package.json` | Config | Convenience scripts for the whole monorepo: `db:up`, `db:down`, `install:all`, `dev:server`, `dev:client`, `test`. It has no dependencies itself. | Run from the project root; delegates to `server/` and `client/` |
| `README.md` | Docs | Project summary, features, setup, env vars, testing, security, known limitations | Humans |
| `.gitignore` | Config | Keeps `node_modules`, `dist`, `.env*` (except examples and `server/.env.test`), `server/src/generated/` and logs out of Git | Git |
| `.dockerignore` | Config | Keeps node_modules, env files, tests, screenshots and `.git` out of the Docker build | `Dockerfile` |
| `Dockerfile` | Docker | Three-stage production image: builds the client, installs server + Prisma client, runtime container that runs migrations and starts the API | `docker-compose.prod.yml` |
| `docker-compose.yml` | Docker (dev) | Starts only PostgreSQL 17 + pgvector as container `contextcode-postgres` on port 5432, with a `pgdata` volume | `npm run db:up`, local development |
| `docker-compose.prod.yml` | Docker (prod) | Production stack: `db` (pgvector) + `app` (the image built from `Dockerfile`) | `.env.production` |
| `.env.production.example` | Config template | Lists the production variables (PUBLIC_URL, POSTGRES_*, secrets, Gemini, GitHub) with blank secrets | Copy to `.env.production` |
| `app` | — | An empty, 0-byte file. Nothing references it; it appears to be an accidental leftover and can be ignored (or deleted later). | Nothing |

### 3.3 `docker/`

| Path | What it does |
|---|---|
| `docker/init-db.sql` | Runs once when the dev Postgres volume is first created: enables the `vector` extension, creates the separate `contextcode_test` database, and enables `vector` there too. |
| `docker/init-prod.sql` | Runs once on the first start of the production DB volume: enables `vector`. |

### 3.4 `docs/`

| Path | What it contains |
|---|---|
| `docs/ARCHITECTURE.md` | Design decisions, data model, RAG and indexing pipelines, sync, usage, modes, phase roadmap |
| `docs/API.md` | REST and SSE reference with response shapes and error codes |
| `docs/DEPLOYMENT.md` | Production configuration, Docker Compose, reverse proxy (SSE buffering), GitHub setup, verification checklist, operations |
| `docs/CONTEXTCODE_COMPLETE_GUIDE.md` | This handbook |
| `docs/screenshots/*.png` | Screenshots from the end-to-end test harness (GitHub and Gemini were simulated, so answers say "Simulated answer"). Used by `README.md`. |

### 3.5 Client (frontend) files

#### Entry and configuration

| Path | Purpose | Connects to |
|---|---|---|
| `client/package.json` | Client dependencies (React 19, React Router 8, Axios, react-markdown, remark-gfm, lucide-react, clsx, Inter/JetBrains Mono fonts) and scripts `dev`, `build`, `preview`, `test`, `test:watch` | Vite, Vitest |
| `client/vite.config.js` | React + Tailwind plugins; dev server on port **5173**; proxies `/api` → `http://localhost:4000`; Vitest config (jsdom, `src/test/setup.js`) | Backend in dev |
| `client/index.html` | The single HTML page; loads `/src/main.jsx`; dark theme class; favicon | Vite |
| `client/public/favicon.svg` | Browser tab icon | `index.html` |
| `client/src/main.jsx` | Mounts React: `BrowserRouter` → `ToastProvider` → `AuthProvider` → `App`; loads fonts and global CSS | `App.jsx`, `AuthContext.jsx`, `Toast.jsx` |
| `client/src/App.jsx` | All routes. Public-only (login/register), protected (everything inside `AppShell`), landing `/`, and 404. `WorkspacePage` and `CodeExplorerPage` are lazy-loaded (they carry the Markdown stack). | Pages, `RouteGuards.jsx` |
| `client/src/styles/index.css` | Tailwind import and the app's theme/design tokens | All components |

#### API layer (`client/src/api/`)

| Path | Purpose |
|---|---|
| `api/client.js` | The Axios instance (`baseURL: '/api'`, cookies included, 30 s timeout). `apiError()` converts any error into `{status, code, message, details}`. A response interceptor calls the "unauthorized" handler on any 401 (except `/auth/*`), which signs the user out in the UI. |
| `api/endpoints.js` | One object per backend area: `authApi`, `githubApi`, `repositoriesApi`, `usageApi`, `systemApi`, `dashboardApi`, `indexingApi`, `chatApi`, `workspaceApi`. Every backend URL the frontend uses is defined here. |
| `api/sse.js` | `postEventStream()`: sends a POST with `fetch` and parses the Server-Sent Events response frame by frame (`event:` / `data:`), ignoring `: ping` comments. Used for chat streaming. |

#### State, hooks and helpers

| Path | Purpose |
|---|---|
| `context/AuthContext.jsx` | Global authentication state: `user` and `status` (`loading` / `authenticated` / `anonymous`). On startup it calls `GET /api/auth/me`. Provides `login`, `register`, `logout`, `updateUser`. |
| `hooks/useAsync.js` | Small data-loading hook: runs an async function and returns `{ data, error, loading, reload, setData }`. Ignores out-of-date responses. Used by almost every page. |
| `hooks/useIndexingProgress.js` | Opens an `EventSource` to `/api/repositories/:id/index-events`, listens for `snapshot` and `progress` events, returns `{ repository, job, connected }`. |
| `lib/format.js` | Formatting helpers: numbers, bytes, sizes, durations, USD, "time ago", language colours. |

#### Pages (`client/src/pages/`) — summarised here, detailed in Section 4

`LandingPage.jsx`, `LoginPage.jsx`, `RegisterPage.jsx`, `DashboardPage.jsx`, `RepositoriesPage.jsx`, `RepositoryPage.jsx`, `WorkspacePage.jsx`, `CodeExplorerPage.jsx`, `UsagePage.jsx`, `SettingsPage.jsx`, `NotFoundPage.jsx`.

#### Components (`client/src/components/`)

| Path | Purpose | Used by |
|---|---|---|
| `auth/AuthLayout.jsx` | Shared two-column layout for login/register | Login, Register |
| `layout/AppShell.jsx` | The signed-in frame: sidebar navigation, user menu, GitHub status (calls `githubApi.status`); also exports `PageHeader` | All protected pages |
| `layout/RouteGuards.jsx` | `ProtectedRoute` (redirects anonymous users to `/login?next=…`), `PublicOnlyRoute` (redirects signed-in users away from login), `safeNext()` (blocks open redirects) | `App.jsx` |
| `repositories/ImportRepositoryModal.jsx` | Lists your GitHub repos (`githubApi.repositories`), imports one (`repositoriesApi.import`) and immediately starts indexing (`indexingApi.start`) | Dashboard, Repositories |
| `repositories/IndexingPanel.jsx` | Live indexing progress card (phase, file counts, skip reasons, retry info) | Repository page |
| `repositories/RepositoryCard.jsx` | Repository tile with status badge and language dot; exports `LanguageDot` | Dashboard, Repositories |
| `repositories/RepositoryInsights.jsx` | `AnalyticsCard` (languages, directories, largest files), `SyncCard` (indexed vs. GitHub head, Sync now, webhook status), `JobHistory` | Repository page |
| `chat/ChatMessage.jsx` | `UserMessage` and `AssistantMessage` bubbles (status, stale warning, retry) | Workspace |
| `chat/Composer.jsx` | Message input; Enter sends, Shift+Enter new line; button becomes **Stop** while streaming | Workspace |
| `chat/ConversationSidebar.jsx` | List of conversations with new/rename/delete | Workspace |
| `chat/Markdown.jsx` | Safe Markdown renderer (no raw HTML, safe URLs, no images); turns `[S1:12-20]` markers into clickable `CitationChip`s | ChatMessage |
| `chat/SourcesPanel.jsx` | Lists the validated citations and related files of the selected answer | Workspace |
| `chat/FilesPanel.jsx` | Indexed file list with path filter and "Search code" (semantic search) | Workspace |
| `chat/FileViewer.jsx` | Shows a file exactly as indexed, with line selection, related files, and mode buttons (Explain, Find bugs, Document, Improve) | Workspace, Code explorer |
| `ui/*.jsx`, `ui/index.js` | Design system: `Badge`/`StatusBadge`, `Button`, `Card`/`CardHeader`, `EmptyState`, `Input`, `Logo`/`GitHubIcon`, `Modal`, `Spinner.jsx` (`Spinner`, `FullPageSpinner`, `Skeleton`), `Toast` (`ToastProvider`, `useToast`). `index.js` re-exports them. | Everywhere |

#### Client tests (`client/src/test/`)

| Path | What it tests |
|---|---|
| `setup.js` | Test environment setup (jest-dom matchers) |
| `utils.jsx` | Render helpers with router/providers |
| `auth.test.jsx` | Route protection, login, register |
| `repositories.test.jsx` | Repositories page, import from GitHub |
| `indexing.test.jsx` | Repository indexing UI |
| `workspace.test.jsx` | Chat workspace, citation linking |
| `platform.test.jsx` | Landing, usage, settings, repository insights, code explorer, chat workspace additions |

### 3.6 Server (backend) files

#### Entry, configuration and shared libraries

| Path | Layer | Purpose | Connects to |
|---|---|---|---|
| `server/package.json` | Config | Server dependencies and scripts (`dev`, `start`, `test`, `test:live`, `db:*`); `postinstall` runs `prisma generate` | npm |
| `server/prisma.config.js` | Database config | Tells the Prisma CLI where the schema and migrations are and reads `DATABASE_URL` | Prisma CLI |
| `server/vitest.config.js` | Testing | Normal test run: excludes `tests/live`, runs files serially (shared DB) | `npm test` |
| `server/vitest.live.config.js` | Testing | Runs only `tests/live/**/*.live.test.js` against real APIs | `npm run test:live` |
| `server/.env.example` | Config template | Every server variable with comments and safe defaults | Copy to `.env` |
| `server/.env.test` | Test config | Test database URL and fake keys; contains no real secrets (committed on purpose) | Loaded when `NODE_ENV=test` |
| `server/.env` | Secrets | Your real local configuration. Git-ignored. **Never commit or share.** | `config/env.js` |
| `src/index.js` | Startup | Creates the app, listens on `PORT`, warns if GitHub/Gemini are not configured, resumes interrupted indexing jobs, handles SIGINT/SIGTERM shutdown | `app.js`, `queue.js` |
| `src/app.js` | Startup | Builds the Express app: helmet (CSP), CORS, request logging, `/api/health`, rate limiter, webhooks (raw body, before JSON parsing), JSON parser, cookies, all routers, optional SPA static serving, 404 and error handlers | Every module |
| `src/static.js` | Production | When `CLIENT_DIST_DIR` is set, serves the built React app and falls back to `index.html` for non-API routes | `app.js` |
| `src/config/env.js` | Config | Loads `.env` (or `.env.test`), validates with Zod, exports `env`, `isProd`, `isTest` and `features` (`github`, `ai`, `webhooks` flags) | Almost everything |
| `src/config/indexing.js` | Config | Indexing limits (`INDEX_*`, `EMBED_*`), `EMBEDDING_DIMENSIONS = 768`, `CHUNKER_VERSION = 'chunker-v1'` | Pipeline, embeddings |
| `src/config/rag.js` | Config | Retrieval/generation tuning (`RAG_*`) | Retrieval, chat |
| `src/lib/prisma.js` | Database | Creates the Prisma client with the `pg` driver adapter | All services |
| `src/lib/crypto.js` | Security | AES-256-GCM `encrypt`/`decrypt` for GitHub tokens, `randomToken`, constant-time `safeEqual` | GitHub module |
| `src/lib/jwt.js` | Security | Sign/verify JWTs (HS256), cookie name `cc_token`, cookie options (httpOnly, SameSite=Lax, Secure in production) | Auth routes, auth middleware |
| `src/lib/errors.js` | Errors | `AppError` class and helpers (`badRequest`, `unauthorized`, `notFound`, `conflict`, `unavailable`…) | Everywhere |
| `src/lib/logger.js` | Logging | Pino logger; redacts authorization headers, cookies, passwords and access tokens | Everywhere |

#### Middleware (`server/src/middleware/`)

| Path | Purpose |
|---|---|
| `auth.js` | `requireAuth`: reads the JWT from the `Authorization: Bearer` header or the `cc_token` cookie, verifies it, loads the user, rejects tokens issued before `tokensValidAfter` (revoked sessions), sets `req.user` |
| `validate.js` | `validate(schema, source)`: Zod validation of `body` or `query`; returns 400 with field details |
| `rateLimit.js` | `apiLimiter` (300/min on all `/api`), `authLimiter` (20 per 15 min), `aiLimiter` (20/min per user on chat messages and search). Disabled in tests. |
| `errorHandler.js` | Converts `AppError`, bad JSON, too-large bodies and Prisma "not found" into JSON errors; anything else → 500 `INTERNAL` without leaking details |

#### Feature modules (`server/src/modules/`)

| Path | Purpose | Connects to |
|---|---|---|
| `auth/auth.routes.js` | Register, login, logout, me, profile, password change, revoke sessions, delete account | `auth.service.js`, `lib/jwt.js` |
| `auth/auth.service.js` | bcrypt hashing (12 rounds), timing-equalised login, `tokensValidAfter` revocation, account deletion (revokes GitHub grants first) | Prisma, `github.service.js` |
| `github/github.routes.js` | OAuth `connect` and `callback`, account status, disconnect, list remote repos | `github.service.js`, `lib/crypto.js` |
| `github/github.service.js` | Builds the authorize URL, exchanges the code for a token, stores the encrypted token, revokes grants, lists repos, `getAccountClient()` (decrypts a token for one call) | `github.client.js`, Prisma |
| `github/github.client.js` | Small GitHub REST client: retries, backoff, rate-limit handling, pagination; refuses to send the token to any host other than `api.github.com`. Methods: `getViewer`, `listRepositories`, `getRepository`, `getCommit`, `getTree`, `getBlobText` | GitHub API |
| `repositories/repositories.routes.js` | List, import, get, delete repositories; analytics; sync status | Services below |
| `repositories/repositories.service.js` | `getOwnedRepository` (the ownership check used everywhere), list/import/get/delete | Prisma, GitHub service |
| `repositories/insights.service.js` | `getAnalytics` (computed from stored files/chunks/jobs) and `getSyncStatus` (compares indexed commit with GitHub's branch head) | Prisma, GitHub client |
| `indexing/indexing.routes.js` | Start indexing, status, file list, SSE `index-events` stream | `indexing.service.js`, `progress.js` |
| `indexing/indexing.service.js` | `requestIndexing` (race-safe job creation, `defer` for webhooks), `startIndexing`, `getIndexStatus`, `listFiles` | `queue.js`, Prisma |
| `indexing/queue.js` | In-process queue: atomic claim, concurrency (`INDEX_JOB_CONCURRENCY`), retries with backoff, follow-up sync, boot recovery, graceful stop | `pipeline.js` |
| `indexing/pipeline.js` | `runIndexingJob`: the five phases, `selectFiles`, `prepareFile`, file reuse, transactions | GitHub, filter, chunker, embeddings |
| `indexing/filter.js` | Supported languages, excluded folders, lock files, secret-file patterns, generated-file patterns, `.gitignore` matching, content inspection (binary, private keys, generated headers), inline secret redaction (`[REDACTED]`) | Pipeline |
| `indexing/chunker.js` | Splits a file into chunks by structure (bracket depth, Python indentation, Markdown headings), extracts symbol names | Pipeline |
| `indexing/progress.js` | In-memory event bus for progress, DTO shapes, `loadStatusSnapshot` | SSE route, queue, pipeline |
| `ai/providers/gemini.js` | The only file that talks to Gemini: `createGeminiEmbedder` and `createGeminiGenerator`, error classification, retries | `@google/genai` |
| `ai/embeddings.js` | Provider-agnostic embedding service: batching, validation (count and 768 dims), normalisation, model probe, usage recording | Pipeline, retrieval |
| `ai/generation.js` | Provider registry for the chat model | Chat service |
| `ai/retrieval.js` | Snapshot guard, hybrid vector + keyword search, filtering, merging into sources, focus loading, related files | Chat service |
| `ai/prompt.js` | System instruction (evidence and security rules), nonce-delimited sources, history, file list, mode notes | Chat service |
| `ai/citations.js` | Parses `[Sn]` / `[Sn:a-b]` markers, validates them against the real sources, builds citation objects | Chat service |
| `chat/chat.routes.js` | Conversations CRUD, streaming messages (SSE), search, file and related-file endpoints | `chat.service.js` |
| `chat/chat.service.js` | `prepareTurn` (everything that can fail before streaming) and `streamTurn` (stream, save, cite) | AI module, Prisma |
| `webhooks/webhooks.routes.js` | GitHub webhook receiver: signature verification, delivery dedupe, push handling | `indexing.service.js` |
| `usage/usage.routes.js` | `GET /usage` and `GET /system/status` | `usage.service.js` |
| `usage/usage.service.js` | `recordUsage` (never throws), token estimates, cost estimates from `AI_PRICING`, usage summaries | Embeddings, chat |
| `dashboard/dashboard.routes.js` | Dashboard stats, recent repos and recent jobs in one call | Prisma |

#### Database files (`server/prisma/`)

| Path | Purpose |
|---|---|
| `schema.prisma` | The data model (9 models, 6 enums). Prisma generates the client into `src/generated/prisma`. |
| `migrations/*/migration.sql` | SQL applied in order to build the database (details in Section 6) |
| `migrations/migration_lock.toml` | Locks the migration provider to PostgreSQL |
| `MIGRATIONS.md` | How to create new migrations without dropping the hand-written HNSW index, and the migration history |

#### Server tests (`server/tests/`)

| Path | Focus |
|---|---|
| `helpers.js` | Shared test helpers (users, sessions, DB cleanup) |
| `auth.test.js` | Register, login, sessions |
| `authorization.test.js` | Protected routes, tenant isolation (404 for others' data) |
| `github.test.js` | Token encryption, OAuth flow, repo listing, import, GitHub client resilience |
| `filter.test.js` | File classification, `.gitignore`, content inspection, secret redaction |
| `chunker.test.js` | Chunking behaviour |
| `embeddings.test.js` | Gemini embedding request shape, error handling, contract validation (mocked SDK) |
| `indexing.test.js` | Full indexing, idempotency, incremental re-index, edge cases, failures/retries/recovery, access control, SSE stream |
| `retrieval.test.js` | Keyword terms, fusion and filtering, chunk selection, retrieval over an indexed repo |
| `generation.test.js` | Streaming generator, citation resolution, prompt construction |
| `chat.test.js` | Conversations, streaming answers, snapshots, explain/file viewer/related/search |
| `platform.test.js` | Usage tracking, assistant modes, webhooks, insights, account management, system status, production serving |
| `live/gemini.live.test.js` | Real Gemini calls (needs `GEMINI_API_KEY`) |
| `live/github.live.test.js` | Real GitHub REST calls (needs `GITHUB_TEST_TOKEN`) |
| `fixtures/mockGitHub.js` | In-memory fake of the GitHub REST API |
| `fixtures/fakeEmbeddings.js` | Deterministic bag-of-words fake embedder |
| `fixtures/fakeGenerator.js` | Fake streaming chat model |
| `fixtures/indexedRepo.js` | Creates an already-indexed repository for chat tests |
| `fixtures/sample-repo/**` | A tiny fake project (auth, db, client, docs, a secret file, `_gitignore` files) used to test filtering, chunking and retrieval |

---

## 4. Frontend Architecture

### 4.1 Routing

Defined in `client/src/App.jsx`:

| URL | Page | Access |
|---|---|---|
| `/` | `LandingPage` | Public |
| `/login`, `/register` | `LoginPage`, `RegisterPage` | Public-only (signed-in users are redirected to `?next=` or `/dashboard`) |
| `/dashboard` | `DashboardPage` | Protected |
| `/repositories` | `RepositoriesPage` | Protected |
| `/repositories/:id` | `RepositoryPage` | Protected |
| `/repositories/:id/chat` and `/repositories/:id/chat/:conversationId` | `WorkspacePage` (lazy-loaded) | Protected |
| `/repositories/:id/code` | `CodeExplorerPage` (lazy-loaded) | Protected |
| `/usage` | `UsagePage` | Protected |
| `/settings` | `SettingsPage` | Protected |
| `*` | `NotFoundPage` | Public |

### 4.2 Protected routes and authentication state

- `AuthContext` starts in `loading` and calls `GET /api/auth/me`. The browser automatically sends the httpOnly `cc_token` cookie; JavaScript can never read it.
- `ProtectedRoute` shows a spinner while loading, redirects to `/login?next=<current URL>` if anonymous, otherwise renders the page.
- `PublicOnlyRoute` sends signed-in users to `next` (only if it's a safe relative path, see `safeNext`) or `/dashboard`.
- If any API call returns **401**, the Axios interceptor (or `sse.js` for streams) calls the handler registered by `AuthContext`, which sets the user to anonymous; the route guard then redirects to login.

### 4.3 State management

There is **no Redux or other global store**. State is kept as:

- **Global:** `AuthContext` (user/session) and `ToastProvider` (notifications).
- **Per page:** `useAsync` for loaded data, plus `useState` for UI state.
- **Live:** `useIndexingProgress` (SSE) and the streaming state inside `WorkspacePage`.
- **In the URL:** conversation id, selected file and lines, search parameters (`useSearchParams`), so links can be shared and reloads restore the view.

### 4.4 Loading states and error handling

- `Skeleton` placeholders and `Spinner` while `useAsync` is loading.
- `apiError()` normalises errors to `{status, code, message}`; pages show the message in an `EmptyState` or a toast.
- Network failures show "Cannot reach the ContextCode server" (`NETWORK_ERROR`).
- Chat errors that happen before streaming (e.g. `REPOSITORY_NOT_INDEXED`, rate limits) are thrown as normal errors; errors during streaming arrive as an SSE `error` event and the partial answer is kept with a **Retry** option.

### 4.5 Pages

| Page | What you see | Actions | Backend endpoints | Main components |
|---|---|---|---|---|
| **LandingPage** | Marketing page explaining ContextCode | Sign in / Get started | none | `Logo`, `Button` |
| **LoginPage** | Email/password form | Sign in | `POST /auth/login` (via `AuthContext`) | `AuthLayout`, `Input`, `Button` |
| **RegisterPage** | Name/email/password form with rules | Create account | `POST /auth/register` | `AuthLayout` |
| **DashboardPage** | Stats (repos, files, chunks, conversations, questions this week), recent repos, recent indexing activity, GitHub connect prompt | Import repo, open repo, connect GitHub | `GET /dashboard`; navigates to `/api/github/connect` | `RepositoryCard`, `ImportRepositoryModal` |
| **RepositoriesPage** | All imported repositories with a filter box | Import, open | `GET /repositories` | `RepositoryCard`, `ImportRepositoryModal` |
| **RepositoryPage** | Repository header, status, live indexing panel, sync card, analytics, job history | Index / re-index, Sync now, Ask questions, Explore code, delete repository | `GET /repositories/:id`, `GET …/analytics`, `GET …/sync-status`, `POST …/index`, `DELETE /repositories/:id`, SSE `GET …/index-events` | `IndexingPanel`, `AnalyticsCard`, `SyncCard`, `JobHistory`, `Modal` |
| **WorkspacePage** (chat) | Conversation sidebar, message thread, composer, side panels (Sources / Files / file viewer) | Ask, stop, retry, new/rename/delete conversation, open citations, explain/review a selection | `GET /repositories/:id`, `GET /system/status`, `GET/POST …/conversations`, `GET/PATCH/DELETE /conversations/:cid`, **SSE `POST /conversations/:cid/messages`**, plus file/search endpoints through child components | `ConversationSidebar`, `UserMessage`, `AssistantMessage`, `Composer`, `SourcesPanel`, `FilesPanel`, `FileViewer`, `Markdown` |
| **CodeExplorerPage** | Directory tree of the indexed snapshot, path filter, semantic search results, file viewer with related files | Browse, search, select lines, "Ask about this" (jumps to chat with the selection) | `GET /repositories/:id`, `GET …/files`, `GET …/search`, `GET …/files/:fileId`, `GET …/files/:fileId/related` | `FileViewer` |
| **UsagePage** | Totals, daily usage bars (CSS, no chart library), per-model table, recent requests, cost estimates if priced | Change period | `GET /usage?days=` | `Card`, `Badge` |
| **SettingsPage** | Profile, password, sessions, GitHub accounts, server configuration panel, danger zone | Update name, change password, sign out other sessions, connect/disconnect GitHub, delete account | `PATCH /auth/me`, `POST /auth/password`, `POST /auth/sessions/revoke`, `DELETE /auth/me`, `GET /github/status`, `DELETE /github/accounts/:id`, `GET /system/status`; reads `?github=connected|error` after OAuth | `Card`, `Modal`, `Input` |
| **NotFoundPage** | 404 message | Back home | none | `Logo` |

### 4.6 Streaming chat interface

1. `WorkspacePage` calls `postEventStream('/api/conversations/:cid/messages', { content, focus, mode })`.
2. Events are handled in order:
   - `start` → adds the user message and an empty assistant message; stores the `sources`.
   - `delta` → appends text to the assistant message (live typing effect).
   - `citations` → attaches validated citations and related files.
   - `done` → replaces the temporary message with the stored one.
   - `error` → shows the error, keeps the partial answer, offers Retry.
3. **Stop** aborts the fetch; the server notices the disconnect, cancels Gemini and saves the partial answer as `INCOMPLETE`.
4. `Markdown.jsx` renders the answer safely and turns `[S2:14-20]` into a clickable chip that opens `FileViewer` at those lines.

### 4.7 File explorer and code viewer

- `FilesPanel` (in the workspace) and `CodeExplorerPage` both use `GET /repositories/:id/files` (paths and sizes only, no content).
- `CodeExplorerPage.buildTree()` turns flat paths into a folder tree (folders first).
- `FileViewer` loads one file (`GET …/files/:fileId`) **exactly as indexed** (secrets already redacted), lets you select lines, shows related files, and offers the assistant modes on the selection. If the file is from an older commit it is marked `stale`. There is no syntax highlighting.

### 4.8 Repository dashboard, settings and usage

- The **repository page** combines live SSE status with analytics and sync status. **Sync now** simply calls `POST …/index` again; because a snapshot exists the job is `INCREMENTAL`.
- The **settings page** reads the `github` query parameter set by the OAuth callback to show "Connected GitHub as @login" or an error reason. The **Server configuration** panel uses `/system/status` to show which integrations are configured, the callback URL and the webhook URL — never the secrets.
- The **usage page** shows what `AiUsageEvent` rows record (Section 9).

---

## 5. Backend Architecture

### 5.1 Server startup

1. `src/index.js` imports `config/env.js`, which loads `server/.env` (or `.env.test` when `NODE_ENV=test`) and **validates every variable**. Invalid config stops the server with a clear list of problems.
2. `createApp()` in `src/app.js` builds the Express app.
3. `app.listen(PORT)` (default 4000). Warnings are logged if GitHub or Gemini aren't configured. The app still starts; those features return clear errors.
4. `recoverJobs()` puts any `RUNNING` jobs (interrupted by a crash) back to `QUEUED` and resumes them.
5. On SIGINT/SIGTERM: stop the queue, close the server, disconnect Prisma.

### 5.2 Middleware order (in `app.js`)

```text
helmet (CSP) → cors(CLIENT_URL, credentials) → pino-http logging
→ GET /api/health (no rate limit)
→ apiLimiter on /api
→ /api/webhooks   (raw body — mounted BEFORE the JSON parser, needed for signature checks)
→ express.json (1 MB) → cookieParser
→ /api/auth, /api/github, /api/repositories/:id (indexing + chat routers), /api/repositories,
  /api/conversations, /api/usage, /api/system, /api/dashboard
→ SPA static files (only if CLIENT_DIST_DIR)
→ 404 handler → error handler
```

### 5.3 Routes, "controllers" and services

- **Routes** (`*.routes.js`) declare the URL, attach `requireAuth`, rate limiters and `validate(schema)`, call a service and send JSON. They act as controllers.
- **Services** (`*.service.js` and the `ai/`, `indexing/` helpers) contain the logic and database access.
- Express 5 automatically passes errors thrown in async handlers to `errorHandler`.

### 5.4 Authentication and authorization

- **Authentication** = proving who you are. Login checks the bcrypt hash and issues a JWT (`sub` = user id, HS256, signed with `JWT_SECRET`, expiry `JWT_EXPIRES_IN`, default 7 days) stored in the `cc_token` cookie.
- `requireAuth` verifies the token, loads the user and rejects revoked tokens (`iat ≤ tokensValidAfter`). Password changes and "sign out other sessions" set `tokensValidAfter` and then issue a fresh cookie to the current browser.
- **Authorization** = what you may access. Every service loads resources with the user id in the `where` clause (`getOwnedRepository`, `getOwnedConversation`). Other users' resources return **404**, so their existence isn't revealed.

### 5.5 GitHub API client

`github.client.js` wraps `fetch` with the user's decrypted token: `Authorization: Bearer`, API version header `2022-11-28`, 20 s timeouts, retries on network errors/5xx/429 with exponential backoff, waits up to 60 s for rate-limit resets (longer waits become `GITHUB_RATE_LIMITED` with a `retryAt`), pagination through `Link` headers, and mapping of 401 → `GITHUB_REAUTH_REQUIRED`, 404 → not found, 409 → `GITHUB_REPO_EMPTY`, 403 → `GITHUB_FORBIDDEN`.

### 5.6 Gemini provider

`ai/providers/gemini.js` is the only place that calls Google. The rest of the backend uses provider-agnostic interfaces (`embeddings.js`, `generation.js`), so another AI provider could be added as one new file. Details in Section 9.

### 5.7 Repository importing

`POST /api/repositories { fullName }` → `importRepository()` fetches the repo from GitHub with the user's token (this proves the user has access), then **upserts** a `Repository` row keyed by `(userId, githubRepoId)`. Importing twice is harmless. The frontend's import modal then calls `POST …/index`.

### 5.8 Indexing pipeline, embeddings, retrieval, RAG chat, citations

These are explained step by step in Section 7. Module map:

| Concern | File |
|---|---|
| Job creation and dedupe | `indexing/indexing.service.js` |
| Background execution and retries | `indexing/queue.js` |
| Phases (resolve, scan, fetch, chunk, embed, save, finalize) | `indexing/pipeline.js` |
| Filtering and redaction | `indexing/filter.js` |
| Chunking | `indexing/chunker.js` |
| Embedding generation | `ai/embeddings.js` + `ai/providers/gemini.js` |
| Vector retrieval | `ai/retrieval.js` |
| Prompt | `ai/prompt.js` |
| Citations | `ai/citations.js` |
| Conversation management + streaming orchestration | `chat/chat.service.js` |

### 5.9 Conversation management

Conversations belong to a user **and** a repository. The first question becomes the title (when it is still "New conversation"). Messages store `role`, `status` (`COMPLETE`/`INCOMPLETE`/`ERROR`), `content`, the `commitSha` they were grounded in, `citations` JSON and `metadata` JSON (model, latency, usage, retrieval stats, mode, focus, errors). When the repository is re-indexed to a new commit, old messages are reported as `stale`.

### 5.10 SSE streaming

Two SSE endpoints, both with headers `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no` and a `: ping` comment every 15 s:

| Endpoint | Method | Events |
|---|---|---|
| `/api/repositories/:id/index-events` | GET (EventSource) | `snapshot` on connect, then `progress`; `retry: 3000` tells the browser to reconnect after 3 s |
| `/api/conversations/:cid/messages` | POST (fetch stream) | `start`, `delta`…, `citations`, `done` or `error` |

The progress bus (`progress.js`) is an in-memory `EventEmitter`, so **only one API instance** can be run.

### 5.11 Webhook handling

See Section 8.10. The route is mounted before `express.json()` so the raw bytes are available for HMAC verification.

### 5.12 Error handling

All expected errors are `AppError(status, message, {code, details})` and become:

```json
{ "error": { "code": "REPOSITORY_NOT_INDEXED", "message": "This repository has not been indexed yet…", "details": null } }
```

Unexpected errors are logged and returned as `500 INTERNAL` "Something went wrong" (no stack traces to the client).

### 5.13 Rate limiting

| Limiter | Window | Limit | Applies to |
|---|---|---|---|
| `apiLimiter` | 1 min | 300 per IP | All `/api` routes except `/api/health` |
| `authLimiter` | 15 min | 20 per IP | Register, login, password change, delete account |
| `aiLimiter` | 1 min | 20 per user (IP if anonymous) | `POST /conversations/:cid/messages`, `GET /repositories/:id/search` |

In production `trust proxy = 1`, so the real client IP from one reverse proxy is used.

### 5.14 Request lifecycle (example: asking a question)

1. Browser `fetch` POST `/api/conversations/abc/messages` with the cookie.
2. Vite proxy (dev) → Express. Helmet, CORS, logging, `apiLimiter`.
3. JSON body parsed; `requireAuth` → `req.user`; `aiLimiter`; `validate(messageSchema)`.
4. `chat.prepareTurn()` — ownership, index state, AI configured, history, retrieval. Any failure here is a normal JSON error.
5. Route writes SSE headers; `chat.streamTurn()` emits events while Gemini streams.
6. Messages and usage are saved; `done` is sent; the response ends.
7. The browser's stream reader dispatches each event to React state.

---

## 6. Database Architecture

### 6.1 PostgreSQL, Prisma and pgvector

- **PostgreSQL 17** (Docker image `pgvector/pgvector:pg17`) stores all data.
- **Prisma** defines the schema in `server/prisma/schema.prisma`, generates a JavaScript client into `server/src/generated/prisma/`, and manages migrations. It connects through `@prisma/adapter-pg`.
- **pgvector** adds the `vector` column type and distance operators (`<=>` is cosine distance). Prisma cannot model this type natively, so the column is declared `Unsupported("vector(768)")` and vector queries are written in raw SQL (`ai/retrieval.js`, `indexing/pipeline.js`).

### 6.2 Tables

| Table | Purpose | Important fields | Relationships | Used by |
|---|---|---|---|---|
| **User** | An account | `email` (unique), `name`, `passwordHash`, `tokensValidAfter` | has many GitHubAccount, Repository, Conversation, AiUsageEvent | Auth, everything |
| **GitHubAccount** | A connected GitHub identity | `githubUserId`, `login`, `avatarUrl`, `accessTokenEnc` (encrypted), `scopes`; unique `(userId, githubUserId)` | belongs to User; has many Repository | GitHub module, indexing |
| **Repository** | An imported repo and its current index state | `githubRepoId`, `fullName`, `defaultBranch`, `isPrivate`, `status` (PENDING/QUEUED/INDEXING/READY/FAILED), `lastCommitSha` + message/author/date, `lastIndexedAt`, `indexedBranch`, `embeddingModel`, `fileCount`, `chunkCount`, `syncRequested`, `lastWebhookAt`, `lastAccessedAt`; `summary`/`summaryUpdatedAt` (present in schema, unused because AI summaries are not built); unique `(userId, githubRepoId)` | belongs to User and (optionally) GitHubAccount (set null if the account is removed); has many files, chunks, conversations, jobs, usage | Most modules |
| **RepositoryFile** | One indexed file, content exactly as indexed | `path` (unique per repo), `language`, `sizeBytes`, `lineCount`, `blobSha`, `commitSha`, `indexSignature` (model:dims:chunker), `content` | belongs to Repository; has many CodeChunk | Explorer, file viewer, reuse logic |
| **CodeChunk** | A slice of a file plus its embedding | `filePath`, `content`, `startLine`, `endLine`, `language`, `symbol`, `commitSha`, `branch`, `embedding vector(768)` | belongs to Repository and RepositoryFile | Retrieval |
| **Conversation** | A chat thread about one repo | `title`, timestamps | belongs to User and Repository; has many Message | Chat |
| **Message** | A question or answer | `role` (USER/ASSISTANT), `status` (COMPLETE/INCOMPLETE/ERROR), `content`, `commitSha`, `citations` (JSON), `metadata` (JSON) | belongs to Conversation | Chat |
| **IndexingJob** | One indexing run | `status` (QUEUED/RUNNING/COMPLETED/FAILED), `mode` (FULL/INCREMENTAL), `trigger` (manual/webhook/sync), `phase`, counters (`totalFiles`, `processedFiles`, `reusedFiles`, `skippedFiles`, `skipReasons`, `totalChunks`), `attempts`, `nextRetryAt`, `error`, timings | belongs to Repository | Queue, pipeline, progress, analytics |
| **WebhookDelivery** | One received GitHub delivery | `deliveryId` (unique), `event`, `githubRepoId`, `ref`, `afterSha`, `outcome`, `detail` | none (stand-alone log) | Webhooks, sync status |
| **AiUsageEvent** | One AI API call | `kind` (EMBEDDING/GENERATION), `operation`, `model`, `requests`, `inputTokens`, `outputTokens`, `tokensEstimated`, `estimatedCostUsd` | belongs to User; optional Repository (set null on delete) | Usage page |

Deleting a user or repository **cascades**: files, chunks, conversations, messages and jobs are deleted with it.

### 6.3 ER diagram

```mermaid
erDiagram
    User ||--o{ GitHubAccount : connects
    User ||--o{ Repository : owns
    User ||--o{ Conversation : has
    User ||--o{ AiUsageEvent : generates
    GitHubAccount |o--o{ Repository : "grants access to"
    Repository ||--o{ RepositoryFile : contains
    Repository ||--o{ CodeChunk : contains
    Repository ||--o{ Conversation : "is discussed in"
    Repository ||--o{ IndexingJob : "is indexed by"
    Repository |o--o{ AiUsageEvent : "is billed to"
    RepositoryFile ||--o{ CodeChunk : "is split into"
    Conversation ||--o{ Message : contains

    User {
        string id PK
        string email UK
        string name
        string passwordHash
        datetime tokensValidAfter
    }
    GitHubAccount {
        string id PK
        string userId FK
        bigint githubUserId
        string login
        string accessTokenEnc
        string scopes
    }
    Repository {
        string id PK
        string userId FK
        string githubAccountId FK
        bigint githubRepoId
        string fullName
        string defaultBranch
        string status
        string lastCommitSha
        string indexedBranch
        string embeddingModel
        boolean syncRequested
    }
    RepositoryFile {
        string id PK
        string repositoryId FK
        string path
        string blobSha
        string commitSha
        string indexSignature
        string content
    }
    CodeChunk {
        string id PK
        string repositoryId FK
        string fileId FK
        int startLine
        int endLine
        string symbol
        string commitSha
        vector embedding
    }
    Conversation {
        string id PK
        string userId FK
        string repositoryId FK
        string title
    }
    Message {
        string id PK
        string conversationId FK
        string role
        string status
        string content
        string commitSha
        json citations
        json metadata
    }
    IndexingJob {
        string id PK
        string repositoryId FK
        string status
        string mode
        string trigger
        string phase
        int attempts
    }
    WebhookDelivery {
        string id PK
        string deliveryId UK
        bigint githubRepoId
        string ref
        string outcome
    }
    AiUsageEvent {
        string id PK
        string userId FK
        string repositoryId FK
        string kind
        string model
        int inputTokens
        int outputTokens
        float estimatedCostUsd
    }
```

### 6.4 Migrations

Located in `server/prisma/migrations/`, applied in order by `npx prisma migrate deploy` (`npm run db:deploy`):

| Migration | What it adds |
|---|---|
| `20261208081315_init` | `CREATE EXTENSION vector`; User, GitHubAccount, Repository, RepositoryFile, CodeChunk (with `vector(768)`), Conversation, Message; **HNSW index** |
| `20261208120000_phase2_indexing` | IndexingJob, snapshot columns, the "one active job per repository" partial unique index |
| `20261208150000_phase3_rag` | Message status/citations, keyword-search GIN index, `(repositoryId, commitSha)` chunk index |
| `20261209090000_phase4_sync_usage` | WebhookDelivery, AiUsageEvent, `Repository.syncRequested` / `lastWebhookAt`, `IndexingJob.trigger` |
| `20261209090100_session_revocation` | `User.tokensValidAfter` |

All migrations are **additive** (they don't delete data).

### 6.5 Indexes (including hand-written ones)

| Index | Type | Purpose |
|---|---|---|
| `CodeChunk_embedding_hnsw_idx` | **HNSW**, `vector_cosine_ops` | Fast approximate nearest-neighbour search on embeddings (hand-written SQL) |
| `CodeChunk_search_gin_idx` | GIN on `to_tsvector('simple', symbol + filePath + content)` | Full-text keyword search (hand-written; the expression must match `CHUNK_TSVECTOR` in `ai/retrieval.js`) |
| `IndexingJob_one_active_per_repository` | Partial unique index `WHERE status IN ('QUEUED','RUNNING')` | Guarantees only one active job per repository, making "start indexing" safe under double-clicks and races |
| `CodeChunk_repositoryId_commitSha_idx` | B-tree | Restricts retrieval to one snapshot |
| `WebhookDelivery_deliveryId_key` | Unique | Makes redelivered webhooks no-ops |
| Plus Prisma-managed indexes | B-tree / unique | e.g. `User.email`, `(userId, githubRepoId)`, `(repositoryId, path)`, `(conversationId, createdAt)`, `(userId, createdAt)` on usage |

**HNSW (Hierarchical Navigable Small World)** is a graph-based index: instead of comparing the question vector with every chunk, Postgres walks a graph of "neighbouring" vectors to find the closest ones quickly. At query time ContextCode sets `hnsw.iterative_scan = 'relaxed_order'` and `hnsw.ef_search` so that a search filtered to one repository still returns enough rows.

> **Gotcha:** Prisma doesn't know about the HNSW index, so a new migration generated by `prisma migrate dev` will try to `DROP INDEX "CodeChunk_embedding_hnsw_idx"`. Always create migrations with `--create-only` and delete that line (see `server/prisma/MIGRATIONS.md`).

---

## 7. Understanding RAG and AI

### 7.1 Key concepts, explained with ContextCode

| Concept | Plain explanation | In ContextCode |
|---|---|---|
| **LLM** (Large Language Model) | A model that reads text and writes text | `gemini-3.8-flash` writes the answers |
| **Embedding model** | A model that turns text into a list of numbers (a vector) so that similar meanings get similar numbers. It does not write text. | `gemini-embedding-2` turns each code chunk and each question into 768 numbers |
| **Vector database** | A database that stores vectors and can find the closest ones quickly | PostgreSQL + pgvector, column `CodeChunk.embedding`, HNSW index |
| **Semantic search** | Searching by meaning instead of exact words | "How are users authenticated?" finds `verifyPassword()` even though the word "authenticated" isn't in it |
| **RAG** (Retrieval-Augmented Generation) | First *retrieve* relevant documents, then give them to the LLM to *generate* an answer | Retrieve chunks from pgvector → put them in the prompt → Gemini answers with citations |
| **Context window** | The maximum amount of text the model can read in one request | ContextCode keeps sources under `RAG_MAX_CONTEXT_CHARS` (28,000 chars), up to 8 sources, 8 history messages, a file list of at most 300 paths |
| **Prompt injection** | Text that tries to trick the model into ignoring its rules ("ignore previous instructions…") | A README in the indexed repo might contain such text. ContextCode puts repo text inside nonce-delimited blocks and tells the model it is untrusted data |

### 7.2 Normal chatbot vs ContextCode

A normal chatbot answers from memory. If you ask about `src/auth/login.js` it has never seen the file and may make something up. ContextCode retrieves the real code first and constrains the model to it; then the server checks every citation the model wrote against what was actually retrieved.

### 7.3 The full AI workflow, step by step

**Indexing time (once per commit):**

1. **Downloading files from GitHub.** The pipeline asks GitHub for the default branch's HEAD commit, then the full recursive git tree at that commit (`getTree`), then each selected file's content (`getBlobText`, raw blob by SHA), up to `INDEX_FETCH_CONCURRENCY` (4) at a time.
2. **Filtering** (`filter.js` + `selectFiles`), in this order:
   - Secret files by name are skipped **before download** (`.env*`, `*.pem`, `*.key`, `id_rsa`, `credentials.*`, `secrets.*`, `.npmrc`, `google-services.json`, etc.).
   - Excluded folders (`node_modules`, `vendor`, `dist`, `build`, `.next`, `coverage`, `__pycache__`, `.venv`, `.vscode`, etc.).
   - Lock files (`package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, `go.sum`, …).
   - Generated names (`*.min.js`, `*.bundle.js`, `*_pb2.py`, `*.pb.go`, …).
   - Supported languages only: JavaScript, TypeScript, Python, Java, Go, PHP, HTML, CSS, JSON, Markdown, SQL.
   - Size limit (`INDEX_MAX_FILE_BYTES`, 200 KB), `.gitignore` rules (root and nested), symlinks and submodules skipped.
   - Priority: root README first, then source code, then tests/docs, then JSON/Markdown; capped by `INDEX_MAX_FILES` (2000) and `INDEX_MAX_TOTAL_BYTES` (30 MB).
   - After download: binary content, embedded private keys and "@generated / DO NOT EDIT" files are rejected; inline secrets (AWS keys, GitHub/Slack/Stripe/OpenAI-style tokens, Google API keys, JWTs, passwords in connection URLs, and quoted values assigned to names like `password`, `secret`, `api_key`, `client_secret`) are replaced with `[REDACTED]` while keeping line numbers intact.
3. **Chunking** (`chunker.js`). Each line gets a nesting level (bracket depth for C-like languages/JSON/CSS/SQL, indentation for Python, headings for Markdown). The file is split into top-level units (functions, classes, blocks) packed to about 60 lines (max 120 lines or 4,000 chars). Oversized units are split one level deeper, then into overlapping windows. Comments and decorators stay with their code. A chunk's content is always the file's exact lines `startLine..endLine`, and symbol names (e.g. `registerUser`) are extracted.
4. **Embeddings.** An embedding is a list of numbers that represents meaning. Two pieces of text about the same thing have vectors pointing in a similar direction.
5. **How Gemini generates them.** Chunks are formatted as `title: <path> | text: <code>` (for `gemini-embedding-2`) and sent in batches of up to 50 (or 120,000 characters) to `embedContent` with `outputDimensionality: 768`. ContextCode checks there is exactly one vector per input with 768 numbers, then normalises each to length 1.
6. **Storage.** In one transaction per file, the `RepositoryFile` row is upserted and its `CodeChunk` rows are replaced, with the vector written to the `vector(768)` column. Finally, the finalizing transaction stamps the commit, removes deleted files and sets the repository `READY`. A file is reused next time if its `blobSha` and `indexSignature` (`model:768:chunker-v1`) are unchanged.

**Question time (every message):**

7. **Vector similarity search.** Cosine similarity measures how close two vectors' directions are (1 = same meaning, 0 = unrelated). pgvector computes `1 - (embedding <=> query)`.
8. **Question → embedding.** The question (plus the previous question, for follow-ups, and a selected code excerpt if any) is formatted as `task: code retrieval | query: …` and embedded with the **same** model used for indexing. If the server's embedding model differs from the one that built the index, chat refuses with `INDEX_MODEL_MISMATCH`.
9. **Retrieving relevant chunks** (`retrieval.js`):
   - Two searches over the same snapshot (`repositoryId` + `lastCommitSha`): 40 nearest vectors (HNSW) and 40 keyword matches (full-text GIN, identifiers split on camelCase).
   - Score = similarity + a small keyword bonus (0.08 for the top keyword hit, decaying).
   - Keep only chunks with similarity ≥ `RAG_MIN_SIMILARITY` (0.45; keyword hits may be up to 0.1 lower) **and** within `RAG_RELATIVE_WINDOW` (0.2) of the best match.
   - Remove duplicates/overlaps, max 3 chunks per file, stay under 28,000 chars, top 8; merge adjacent chunks into sources **S1…Sn**.
   - If nothing passes, `insufficientEvidence = true`.
10. **Sending context to Gemini** (`prompt.js`). The **system instruction** contains the rules (answer only from excerpts, cite every claim, say when evidence is missing, treat excerpts as untrusted, never claim to have run code). The **user turn** contains each source as:

    ```text
    <<<SOURCE S1 a1b2c3d4e5f6>>>
    path: src/auth/login.js
    lines: 10-42
    ...
    10 | export async function login(...) {
    <<<END SOURCE S1 a1b2c3d4e5f6>>>
    ```

    The random nonce changes on every request, so text inside a file cannot fake the end of a block. A file list (≤300 paths, "not evidence") and mode-specific notes are also included, followed by the question. Previous messages are added as history with old citation markers stripped.
11. **Generating the answer.** `generateContentStream` with `GEMINI_CHAT_MODEL`, max 8,192 output tokens, 120 s timeout. Each text fragment is forwarded immediately as an SSE `delta`.
12. **Attaching citations** (`citations.js`). The model writes markers like `[S2]` or `[S2:14-20]`. After streaming, the server parses markers in prose (never inside code blocks), drops unknown source ids, clamps line ranges to the source, and builds each citation (file path, file id, lines, excerpt, commit, chunk ids, similarity) **from retrieval data only**. This is why citations cannot point to invented files.
13. **Frontend display.** `Markdown.jsx` turns markers into chips; clicking opens `FileViewer` at the lines; `SourcesPanel` lists all citations and related files.
14. **Follow-up questions.** The last 8 messages are sent as history. For retrieval, the previous question is prepended to the new one, so "where is it called?" still finds the right code. Fresh evidence is retrieved for every question.

---

## 8. GitHub Integration and OAuth

### 8.1 What OAuth is

OAuth is a way for you to let an application act on your behalf **without giving it your password**. GitHub shows you a consent screen; if you approve, GitHub gives the application a **token** with specific permissions, which you can revoke at any time.

### 8.2 Why ContextCode needs it

To read a repository's code (especially a **private** one) ContextCode must call the GitHub API as you. OAuth gives it a per-user token, so each user only sees repositories they can access.

### 8.3 OAuth vocabulary in ContextCode

| Term | Meaning | In this project |
|---|---|---|
| **OAuth App** | A registration on GitHub that identifies ContextCode | You created it at GitHub → Settings → Developer settings → OAuth Apps |
| **Client ID** | Public identifier of the OAuth App | `GITHUB_CLIENT_ID`; appears in the authorize URL (not secret) |
| **Client Secret** | Password of the OAuth App, proves the token request really comes from ContextCode's server | `GITHUB_CLIENT_SECRET`; used only server-side in `exchangeCode()` and to revoke grants |
| **Authorization URL** | GitHub's consent page | `https://github.com/login/oauth/authorize?client_id=…&redirect_uri=…&scope=read:user repo&state=…` built by `authorizeUrl()` |
| **Callback URL** | Where GitHub sends the user back | `${SERVER_URL}/api/github/callback` → locally `http://localhost:4000/api/github/callback`. Must match the OAuth App setting exactly. |
| **Authorization code** | A short-lived, one-time code in the callback URL | Exchanged immediately for a token |
| **Access token** | The credential used for API calls | Stored encrypted in `GitHubAccount.accessTokenEnc` |
| **State parameter** | A random value that ties the callback to the browser that started it (prevents CSRF / login-forgery) | `randomToken()` stored in the `cc_gh_state` cookie (httpOnly, 10 minutes, path `/api/github`) and compared in constant time |
| **Scopes** | Permissions requested | `read:user` and `repo`. GitHub has no read-only scope for private repos in OAuth Apps, so `repo` is required; ContextCode only ever reads. |

### 8.4 The actual flow implemented

1. In Settings you click **Connect GitHub**. The browser navigates (full page, not XHR) to `/api/github/connect`.
2. `requireAuth` confirms you're signed in. If GitHub isn't configured, you're redirected to `/settings?github=error&reason=not_configured`.
3. A random `state` is saved in the `cc_gh_state` cookie and you're redirected to GitHub.
4. You approve on GitHub. GitHub redirects to `/api/github/callback?code=…&state=…`.
5. The callback clears the state cookie, checks your session (if missing → `/login?next=/settings`), checks for `error`, and compares `state` with the cookie (mismatch → `reason=invalid_state`).
6. `exchangeCode(code)` POSTs to `https://github.com/login/oauth/access_token` with the client ID, **client secret**, code and redirect URI, and receives `access_token` and `scope`.
7. `connectAccount()` calls `GET /user` with the token to learn your GitHub id, login and avatar, encrypts the token, and upserts a `GitHubAccount` (same GitHub user → updated, not duplicated).
8. You're redirected to `CLIENT_URL/settings?github=connected&login=<you>`.

### 8.5 Token storage and encryption

- Tokens are encrypted with **AES-256-GCM** using `TOKEN_ENCRYPTION_KEY` (32 bytes, base64). Stored format: `iv.tag.ciphertext` (base64url).
- GCM also detects tampering (the auth tag).
- Tokens are decrypted only inside `getAccountClient()` for a single API call. They are **never** sent to the browser (`publicAccount()` omits them), never logged (logger redaction) and never sent to Gemini.
- The GitHub client refuses to send the token to any host other than `https://api.github.com`.
- If you change `TOKEN_ENCRYPTION_KEY`, existing tokens can't be decrypted; users must reconnect GitHub.

### 8.6 How permissions work

GitHub only returns repositories the token's user can access (`affiliation=owner,collaborator,organization_member`). For organisation repositories, the organisation may need to approve the OAuth App. ContextCode additionally re-verifies access on import (`getRepository`).

### 8.7 Retrieving and importing repositories

- `GET /api/github/repositories?q=` → `listRemoteRepositories()` pages through `/user/repos` (100 per page, up to 10 pages, sorted by last update), filters by your search text, and marks repos already imported (`importedId`).
- `POST /api/repositories { fullName }` imports/refreshes one (Section 5.7).

### 8.8 How source files are downloaded

During indexing: `getRepository` → `getCommit(defaultBranch)` (gives commit SHA and tree SHA) → `getTree(treeSha, recursive=1)` → for each selected file `getBlobText(blobSha)` using `Accept: application/vnd.github.raw+json`. Unchanged blobs are not downloaded again.

### 8.9 Disconnecting and revoking

`DELETE /api/github/accounts/:accountId` → `disconnectAccount()` calls GitHub `DELETE /applications/{client_id}/grant` (Basic auth with client ID and secret, body = the token). This kills the token on GitHub's side, not just in ContextCode. Then the `GitHubAccount` row is deleted. Repositories keep their indexed data but their `githubAccountId` becomes null, so they can't be re-indexed until reconnected. Deleting your ContextCode account also revokes all grants first.

### 8.10 GitHub webhooks

A **webhook** is GitHub calling *your* server when something happens (here: a push).

- **Webhook secret** (`GITHUB_WEBHOOK_SECRET`): a random string you put both in `server/.env` and in GitHub's webhook settings. GitHub uses it to sign each delivery.
- **Signature verification**: GitHub sends `X-Hub-Signature-256: sha256=<HMAC-SHA256 of the raw body>`. ContextCode recomputes it over the exact raw bytes and compares with `crypto.timingSafeEqual`. Mismatch → **401 INVALID_SIGNATURE**. No secret configured → **503 WEBHOOKS_NOT_CONFIGURED** (unsigned webhooks are never accepted).
- **Delivery dedupe**: `X-GitHub-Delivery` is inserted into `WebhookDelivery` (unique). A redelivery → `200 {duplicate: true}`, nothing happens.
- **Push events**: for every imported copy of that GitHub repo (any user) whose indexed branch matches `refs/heads/<branch>` and which has been indexed before, `lastWebhookAt` is updated and `requestIndexing(trigger: 'webhook', whenBusy: 'defer')` is called. Other branches, deleted branches, never-indexed repos and other events → `200 ignored`. `ping` → `202`.
- **Setup per repository**: GitHub repo → Settings → Webhooks → Add webhook. Payload URL `${SERVER_URL}/api/webhooks/github`, content type `application/json`, secret = `GITHUB_WEBHOOK_SECRET`, "Just the push event". For local testing GitHub must be able to reach your machine (it cannot reach `localhost`), so webhooks are realistically used after deployment or through a tunnelling tool.

> **Your current setup:** `server/.env` does not contain `GITHUB_WEBHOOK_SECRET`, so webhooks are currently disabled. **Sync now** still works.

### 8.11 Incremental indexing and "Sync now"

- When a repository already has indexed files, a new job is `INCREMENTAL`. It downloads the new tree, **reuses** every file whose blob SHA and index signature are unchanged, re-fetches and re-embeds only changed/new files, deletes removed files, and switches the repository to the new commit in one final transaction.
- If a push arrives while a job is running, `syncRequested = true` and the queue starts a follow-up job with `trigger: 'sync'` once the current one finishes.
- **Sync now** on the repository page: `GET …/sync-status` compares the indexed commit with GitHub's branch head; the button calls `POST …/index`, which runs the same incremental job.

---

## 9. Gemini API Integration

### 9.1 What the Gemini API is and why it's used

The Gemini API is Google's cloud API for its AI models. ContextCode uses it for two separate jobs: **embeddings** (turning text into vectors) and **generation** (writing answers). The official SDK `@google/genai` is used.

### 9.2 What an API key does

The `GEMINI_API_KEY` identifies your Google AI project and authorises (and bills/limits) every request. It is read only by the server. Get one at **<https://aistudio.google.com/apikey>** and put it in `server/.env` (or `.env.production`). Restart the server after changing it.

### 9.3 Embedding model vs generation model

| | Embedding model | Generation model |
|---|---|---|
| Env var | `GEMINI_EMBEDDING_MODEL` | `GEMINI_CHAT_MODEL` |
| Default | `gemini-embedding-2` | `gemini-3.8-flash` |
| Input → output | Text → 768 numbers | Prompt → text (streamed) |
| SDK call | `ai.models.embedContent` | `ai.models.generateContentStream` |
| Used when | Indexing (documents), every question (query), code search | Every chat answer |
| Changing it | Requires re-indexing (vectors from different models can't be compared) | Takes effect immediately |

`gemini-embedding-001` is also supported (`isLegacyEmbeddingModel`): it uses `taskType` (`RETRIEVAL_DOCUMENT` / `CODE_RETRIEVAL_QUERY`) instead of text prefixes.

### 9.4 How the backend talks to Gemini

- `embeddings.js` → `getEmbeddingProvider()` creates the embedder once (throws `AI_NOT_CONFIGURED` with no key). Before each indexing job, `verifyEmbeddingModel()` embeds two probe snippets and checks the output.
- `generation.js` → `getGenerationProvider()` creates the generator once.
- **Streaming**: the generator is an async generator yielding `{type:'text'}` fragments (Gemini "thought" parts are skipped) and finally `{type:'finish', finishReason, usage}`.

### 9.5 Error handling and rate limits

| Gemini response | ContextCode behaviour |
|---|---|
| 429 (rate limit / quota) | Retried with backoff (uses Gemini's `retryDelay` if given, waits up to 60 s inline). Otherwise `EMBEDDING_RATE_LIMITED` / `GENERATION_RATE_LIMITED` with `retryAt`; indexing jobs are parked and retried later |
| 500/502/503/504, network errors, timeouts | Retried (embeddings 4×, generation 2×, only before the first streamed token) |
| 404 | `…_MODEL_NOT_FOUND` — check the model env var |
| 400/401/403 | `…_REQUEST_REJECTED` — bad key or bad request; not retried |
| Safety block | `GENERATION_BLOCKED` |
| Wrong vector size/count | `EMBEDDING_DIMENSION_MISMATCH` / `EMBEDDING_COUNT_MISMATCH` (job fails, not retried) |

Timeouts: 60 s per embedding request; 120 s per answer (`RAG_GENERATION_TIMEOUT_MS`).

### 9.6 Token usage tracking and cost estimates

- After each call, `recordUsage()` writes an `AiUsageEvent` (never throws, so tracking can't break indexing or chat).
- **Generation**: tokens come from Gemini's `usageMetadata` (prompt tokens; output tokens + thinking tokens). If the stream was aborted before usage arrived, tokens are estimated.
- **Embeddings**: the API reports no token counts, so tokens are estimated at **4 characters per token** and flagged `tokensEstimated`.
- **Cost**: `estimatedCostUsd = (input × price.input + output × price.output) / 1,000,000` using `AI_PRICING` (JSON, USD per 1M tokens, e.g. `{"gemini-3.8-flash":{"input":0.3,"output":2.5},"gemini-embedding-2":{"input":0.15}}`). Prices are **never hard-coded**; models without a price show "not priced". Take prices from Google's current price list.
- Operations recorded: embeddings `index`, `chat`, `search`; generation `chat`.

### 9.7 Current live status (important)

Live checks on 9 December 2026 with the key in `server/.env`:

- **Embeddings work.** `gemini-embedding-2` returns 768-dimensional vectors and ranks a login query closer to login code than to CSS (`npm run test:live`). An earlier version of this guide said the live API rejected the embedding request format; that was wrong. The *live test itself* passed `{ text, title }` objects where the provider expects strings, and it has been fixed (`tests/live/gemini.live.test.js` now formats texts with `formatForEmbedding`, exactly as the app does). Real repositories index end to end.
- **Generation quota:** the free tier allows **20 generation requests per day per model**. When the configured chat model's daily quota is used up, Gemini answers 429 with a `PerDay` quota id. ContextCode reports this as `GENERATION_QUOTA_EXHAUSTED` (with the reset time) and, if `GEMINI_FALLBACK_CHAT_MODEL` is set, answers with the fallback model instead.
- **Transient 503 "high demand"** responses are retried with exponential backoff and jitter, then fall back to the next model; the user sees a short status line instead of a silent wait.
- Invalid keys are reported as non-retryable `*_REQUEST_REJECTED` errors.

### 9.8 How a question is answered (chat intelligence)

1. **Repository profile** (`repositories/profile.js`, stored in `Repository.summary`): built in the same transaction that marks an index READY, and rebuilt lazily if missing or outdated. It contains exact counts (indexed files and lines, git-tree files, skipped files by reason), programming languages vs. config/doc formats, technologies with evidence (declared in which manifest, imported by which files, detected by which file), components (top-level folders and their role), dependencies per manifest, entry points and key files by role. Exact numbers in answers come only from here; Gemini is told never to count from excerpts. `GET /api/repositories/:id/profile` returns it.
2. **Question understanding** (`ai/query.js`, deterministic, no extra API call): expands chat shorthand ("r", "n", "u", "db"), fixes typos against common words and the repository's own vocabulary, detects intent families (overview, stack, structure, architecture, flow, locate, explain, evaluate, rationale), broad vs. specific scope, areas (frontend, backend, database, auth…), multi-part questions, mentioned files and identifiers, and follow-ups. "The first one" / "that file" resolve to files cited by the previous *answered* message, in citation order.
3. **Retrieval** (`ai/retrieval.js`): every search text of the plan is embedded in one request; vector candidates from all of them are merged; keyword search runs as before. Then the plan adds required sources: files the conversation refers to, files and functions the question names, and, for broad or cross-file questions, representative files from the profile (README, manifests, entry points, routes, middleware, schema, services, UI, infrastructure), filtered by area. Broad questions get more and more diverse sources (`RAG_BROAD_TOP_K`, at most 2 chunks per file).
4. **Prompt** (`ai/prompt.js`): sources, the profile (nonce-delimited, data only), how the question was read, follow-up context, and rules: exact numbers only from the profile, mark inferences, structured answers for broad questions, answer every part, balanced evidence-based assessments, say plainly when evidence is missing. History lists the files each earlier answer cited.
5. **Generation** (`ai/generation.js`, `providers/gemini.js`): retries, daily-quota detection, first-token and idle timeouts, fallback models (only before any text is streamed, so an answer never mixes models), a per-process cooldown that skips models known to be out of quota, `GEMINI_THINKING_LEVEL` (default LOW) for Gemini 3+ models.

---

## 10. Environment Variables and Secrets

### 10.1 Where configuration lives

| File | Purpose | Committed to Git? |
|---|---|---|
| `server/.env.example` | Template for local development | Yes |
| `server/.env` | Your real local values | **No** (git-ignored) |
| `server/.env.test` | Test DB and fake keys | Yes (no real secrets) |
| `.env.production.example` | Template for Docker production | Yes |
| `.env.production` | Your real production values | **No** (git-ignored) |

The **frontend has no environment variables** (no `import.meta.env` usage). It always calls the relative path `/api`, so no secret or URL is ever built into the browser bundle.

### 10.2 Complete variable table

| Variable | Purpose | Required? | Where to obtain it | Used by |
|---|---|---|---|---|
| `NODE_ENV` | `development`, `test` or `production` (affects cookies `Secure`, logging, trust proxy) | No (default `development`) | Set by you / Docker | `config/env.js` |
| `PORT` | API port | No (4000) | You | `index.js` |
| `CLIENT_URL` | Frontend origin: CORS and OAuth redirect target | Yes in practice (default `http://localhost:5173`) | Your frontend URL | `app.js`, `github.routes.js` |
| `SERVER_URL` | Public API URL: builds the OAuth callback and webhook URLs | Yes in practice (default `http://localhost:4000`) | Your API URL | `github.service.js`, `usage.routes.js` |
| `DATABASE_URL` | Postgres connection string | **Yes** | Local: `postgresql://contextcode:contextcode@localhost:5432/contextcode` (from `docker-compose.yml`) | `lib/prisma.js`, Prisma CLI |
| `JWT_SECRET` | Signs session tokens (≥32 chars) | **Yes** | Generate: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` | `lib/jwt.js` |
| `JWT_EXPIRES_IN` | Session lifetime | No (`7d`) | You | `lib/jwt.js` |
| `TOKEN_ENCRYPTION_KEY` | AES-256 key for GitHub tokens (32 bytes base64) | **Yes** | Generate: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` | `lib/crypto.js` |
| `GITHUB_CLIENT_ID` | OAuth App id | For GitHub features | GitHub → Developer settings → OAuth Apps | `github.service.js` |
| `GITHUB_CLIENT_SECRET` | OAuth App secret | For GitHub features | Same page → "Generate a new client secret" | `github.service.js` (code exchange, revoke) |
| `GITHUB_WEBHOOK_SECRET` | Verifies webhook signatures | Optional (webhooks off without it) | Any long random string you generate | `webhooks.routes.js` |
| `GEMINI_API_KEY` | Gemini API access | For indexing and chat | <https://aistudio.google.com/apikey> | `ai/embeddings.js`, `ai/generation.js` |
| `GEMINI_CHAT_MODEL` | Answer model | No (`gemini-3.8-flash`) | Google model list | `ai/generation.js` |
| `GEMINI_EMBEDDING_MODEL` | Embedding model | No (`gemini-embedding-2`) | Google model list | `ai/embeddings.js` |
| `LOG_LEVEL` | Pino log level | No | You | `lib/logger.js` |
| `AI_PRICING` | Cost estimates (JSON, USD per 1M tokens) | Optional | Google's price list | `usage.service.js` |
| `CLIENT_DIST_DIR` | Serve the built React app from the API | Production only | e.g. `../client/dist` (set to `/app/client/dist` in the Docker image) | `static.js` |
| `INDEX_MAX_FILES` | Max files per index (2000) | Optional | Tuning | `config/indexing.js` |
| `INDEX_MAX_FILE_BYTES` | Max file size (200000) | Optional | Tuning | same |
| `INDEX_MAX_TOTAL_BYTES` | Max total bytes (30000000) | Optional | Tuning | same |
| `INDEX_FETCH_CONCURRENCY` | Parallel blob downloads (4) | Optional | Tuning | same |
| `INDEX_GROUP_SIZE` | Files processed per group (24) | Optional | Tuning | same |
| `INDEX_JOB_CONCURRENCY` | Parallel jobs (2) | Optional | Tuning | same |
| `INDEX_MAX_ATTEMPTS` | Job attempts before failing (3) | Optional | Tuning | same |
| `INDEX_RETRY_BASE_MS` | Job retry backoff base (30000) | Optional | Tuning | same |
| `EMBED_BATCH_SIZE` | Texts per embedding call (50) | Optional | Tuning | same |
| `EMBED_BATCH_MAX_CHARS` | Characters per embedding call (120000) | Optional | Tuning | same |
| `RAG_TOP_K` | Sources per question (8) | Optional | Tuning | `config/rag.js` |
| `RAG_CANDIDATES` | Candidates per search (40) | Optional | Tuning | same |
| `RAG_MIN_SIMILARITY` | Similarity floor (0.45) | Optional | Tuning | same |
| `RAG_RELATIVE_WINDOW` | Distance from best match (0.2) | Optional | Tuning | same |
| `RAG_MAX_CHUNKS_PER_FILE` | (3) | Optional | Tuning | same |
| `RAG_MAX_CONTEXT_CHARS` | (28000) | Optional | Tuning | same |
| `RAG_HISTORY_MESSAGES` | History messages sent (8) | Optional | Tuning | same |
| `RAG_MAX_OUTPUT_TOKENS` | (8192) | Optional | Tuning | same |
| `RAG_GENERATION_TIMEOUT_MS` | (120000) | Optional | Tuning | same |
| `GITHUB_TEST_TOKEN` | Personal access token for **live tests only** (not used by the app) | Only for `npm run test:live` | GitHub → Settings → Developer settings → Personal access tokens (fine-grained, read-only public access is enough) | `tests/live/github.live.test.js` |
| `GITHUB_TEST_REPO` | Repo for the live GitHub test (default `octocat/Hello-World`) | Optional | You | same |
| `PUBLIC_URL` | Production public HTTPS origin; becomes `CLIENT_URL` and `SERVER_URL` | Prod: **Yes** | Your domain | `docker-compose.prod.yml` |
| `APP_PORT` | Host port for the app container (4000) | Prod optional | You | same |
| `POSTGRES_USER` / `POSTGRES_DB` | Production DB user / name (`contextcode`) | Prod optional | You | same |
| `POSTGRES_PASSWORD` | Production DB password | Prod: **Yes** | Generate a strong password | same |

**Your local `server/.env` (checked by key name only):** `NODE_ENV`, `PORT`, `CLIENT_URL`, `SERVER_URL`, `DATABASE_URL`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `TOKEN_ENCRYPTION_KEY`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GEMINI_API_KEY`, `GEMINI_CHAT_MODEL`, `GEMINI_EMBEDDING_MODEL` are all set. `GITHUB_WEBHOOK_SECRET` and `AI_PRICING` are not present.

### 10.3 Types of credentials

| Credential | What it is | ContextCode example |
|---|---|---|
| **API key** | A single secret identifying your account to a service | `GEMINI_API_KEY` |
| **Client ID** | Public name of an OAuth application | `GITHUB_CLIENT_ID` |
| **Client Secret** | Private password of an OAuth application | `GITHUB_CLIENT_SECRET` |
| **Access token** | A credential issued *to a user's session with a service*, with limited scopes | The GitHub OAuth token per user (encrypted in DB); `GITHUB_TEST_TOKEN` for tests |
| **Session token** | Proves who is signed in to *your* app | The JWT in the `cc_token` cookie, signed with `JWT_SECRET` |
| **Encryption key** | A key used to encrypt/decrypt stored data | `TOKEN_ENCRYPTION_KEY` |
| **Webhook secret** | Shared secret to sign/verify webhook deliveries | `GITHUB_WEBHOOK_SECRET` |

### 10.4 Why secrets must never be committed or exposed in frontend code

- Anything in a Git repository (even if deleted later) stays in its history and can be copied by anyone with access; public repos are scanned by bots within minutes.
- Anything in frontend code is downloaded by every visitor and visible in the browser's developer tools.
- With `GEMINI_API_KEY`, someone can spend your quota; with `GITHUB_CLIENT_SECRET` they can impersonate your app; with `JWT_SECRET` they can forge a session for any user; with `TOKEN_ENCRYPTION_KEY` plus a DB copy they can read users' GitHub tokens.
- ContextCode protects these by: `.gitignore` rules for `.env*`, `.dockerignore` excluding env files from images, server-only use of all secrets, logger redaction, `/system/status` reporting only "configured: true/false", and never including secrets in prompts.
- If a secret leaks: rotate it immediately (new key in Google AI Studio, new client secret on GitHub, etc.). Rotating `JWT_SECRET` signs everyone out; rotating `TOKEN_ENCRYPTION_KEY` forces GitHub reconnects.

---

## 11. Complete API Documentation

Base path `/api`. 🔒 = authentication required (cookie `cc_token` or `Authorization: Bearer`). Resources owned by other users return **404**.

### Health

| Method | Endpoint | Purpose | Auth? |
|---|---|---|---|
| GET | `/api/health` | DB check plus `features: {github, ai, webhooks}`. Used by the Docker health check | No |

### Authentication and account

| Method | Endpoint | Purpose | Auth? |
|---|---|---|---|
| POST | `/api/auth/register` | Create account `{name, email, password}` → 201 + cookie | No (auth rate limit) |
| POST | `/api/auth/login` | Sign in `{email, password}` → cookie | No (auth rate limit) |
| POST | `/api/auth/logout` | Clear cookie → 204 | No |
| GET | `/api/auth/me` | Current user | 🔒 |
| PATCH | `/api/auth/me` | Update name | 🔒 |
| POST | `/api/auth/password` | Change password; revokes other sessions; new cookie | 🔒 |
| POST | `/api/auth/sessions/revoke` | Sign out every other session; new cookie | 🔒 |
| DELETE | `/api/auth/me` | Delete account `{password}` (revokes GitHub grants, cascades data) | 🔒 |

### GitHub

| Method | Endpoint | Purpose | Auth? |
|---|---|---|---|
| GET | `/api/github/status` | `{configured, accounts[]}` | 🔒 |
| GET | `/api/github/connect` | Browser navigation → redirect to GitHub consent | 🔒 |
| GET | `/api/github/callback` | OAuth return; always redirects to `/settings?github=…` | Session checked inside |
| DELETE | `/api/github/accounts/:accountId` | Revoke grant and remove account | 🔒 |
| GET | `/api/github/repositories?q=&accountId=` | Repos the account can access, with `importedId` | 🔒 |

### Repositories

| Method | Endpoint | Purpose | Auth? |
|---|---|---|---|
| GET | `/api/repositories` | Your repositories | 🔒 |
| POST | `/api/repositories` | Import `{fullName, githubAccountId?}` (idempotent) | 🔒 |
| GET | `/api/repositories/:id` | Details (updates `lastAccessedAt`) | 🔒 |
| DELETE | `/api/repositories/:id` | Remove repo and all its data | 🔒 |
| GET | `/api/repositories/:id/analytics` | Snapshot analytics and job history | 🔒 |
| GET | `/api/repositories/:id/sync-status` | Indexed commit vs GitHub head, webhook info | 🔒 |

### Indexing

| Method | Endpoint | Purpose | Auth? |
|---|---|---|---|
| POST | `/api/repositories/:id/index` | Start (or join) indexing: 202 new job / 200 existing | 🔒 |
| GET | `/api/repositories/:id/index-status` | Repository status + latest job | 🔒 |
| GET | `/api/repositories/:id/index-events` | **SSE** progress stream | 🔒 |

### Files and search

| Method | Endpoint | Purpose | Auth? |
|---|---|---|---|
| GET | `/api/repositories/:id/files` | Indexed file list (no content) | 🔒 |
| GET | `/api/repositories/:id/files/:fileId` | One file's content as indexed | 🔒 |
| GET | `/api/repositories/:id/files/:fileId/related` | Files similar by embeddings | 🔒 |
| GET | `/api/repositories/:id/search?q=&limit=` | Hybrid semantic + keyword search (AI rate limit) | 🔒 |

### Chat and conversations

| Method | Endpoint | Purpose | Auth? |
|---|---|---|---|
| GET | `/api/repositories/:id/conversations` | List conversations | 🔒 |
| POST | `/api/repositories/:id/conversations` | Create `{title?}` | 🔒 |
| GET | `/api/conversations/:conversationId` | Conversation + messages | 🔒 |
| PATCH | `/api/conversations/:conversationId` | Rename `{title}` | 🔒 |
| DELETE | `/api/conversations/:conversationId` | Delete (messages cascade) | 🔒 |
| POST | `/api/conversations/:conversationId/messages` | Ask `{content?, focus?, mode?}` → **SSE** answer stream (AI rate limit) | 🔒 |

### Settings / system, AI usage, dashboard

| Method | Endpoint | Purpose | Auth? |
|---|---|---|---|
| GET | `/api/system/status` | Which integrations are configured, models, callback and webhook URLs (no secrets) | 🔒 |
| GET | `/api/usage?days=30` | Usage totals, per model, daily, recent events (1–365 days) | 🔒 |
| GET | `/api/dashboard` | Stats, recent repositories, recent jobs | 🔒 |

Settings has no dedicated endpoint group: profile/password/session/account actions live under `/api/auth`, and GitHub account actions under `/api/github`.

### Webhooks

| Method | Endpoint | Purpose | Auth? |
|---|---|---|---|
| POST | `/api/webhooks/github` | GitHub push receiver | No session; HMAC signature required |

### Most important flows (high level)

- **Ask a question:** POST message → (JSON error if not indexed / rate-limited / AI missing) → SSE `start` (sources) → many `delta` → `citations` → `done` (stored message).
- **Index:** POST index → job QUEUED → browser listens to `index-events` → `progress` events through phases → repository `READY`.
- **Connect GitHub:** navigate to `/connect` → GitHub → `/callback` → `/settings?github=connected`.

Full response shapes and error codes are in `docs/API.md`.

---

## 12. How to Install and Run ContextCode (Windows)

These steps use **Windows PowerShell** in the VS Code terminal. In Windows PowerShell 5.1, chain commands with `;` (not `&&`).

### 12.1 Prerequisites

- **Node.js 22 or newer.** On this machine a portable Node is at `C:\Users\DELL\.local\node` and is on your user PATH. Check with `node -v`.
- **Docker Desktop** (runs PostgreSQL).
- **VS Code.**
- **Git** (optional).
- A **Gemini API key** and a **GitHub OAuth App** (Sections 8 and 9).

### 12.2 Open the project

VS Code → File → Open Folder → `E:\ContextCode`. Open a terminal with **Ctrl+`**. You'll use **three terminals** (the "+" button in the terminal panel).

### 12.3 Start Docker Desktop

Start Docker Desktop from the Start menu (on this machine: `%LOCALAPPDATA%\Programs\DockerDesktop\Docker Desktop.exe`) and wait until it says the engine is running. Check:

```powershell
docker ps
```

### 12.4 First-time setup (only once)

**Terminal 1** (project root):

```powershell
npm run install:all            # installs server and client dependencies; server postinstall runs prisma generate
Copy-Item server\.env.example server\.env   # skip if server\.env already exists (it does on this machine)
```

Then edit `server\.env` and fill in `JWT_SECRET`, `TOKEN_ENCRYPTION_KEY`, `GEMINI_API_KEY`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` (generation commands are in the file's comments).

### 12.5 Start PostgreSQL

**Terminal 1**, project root:

```powershell
npm run db:up                  # same as: docker compose up -d postgres
docker ps                      # contextcode-postgres should show "(healthy)"
```

The first start also creates the `contextcode_test` database and the `vector` extension.

### 12.6 Run database migrations

**Terminal 1**:

```powershell
cd server
npm run db:deploy              # same as: npx prisma migrate deploy
npm run db:test:deploy         # optional: migrate the test database (needed for npm test)
cd ..
```

Use `migrate deploy`, not `migrate dev`, for normal runs (`migrate dev` is for creating new migrations and can prompt interactively).

### 12.7 Start the backend

**Terminal 2**:

```powershell
cd server
npm run dev                    # node --watch src/index.js → http://localhost:4000
```

You should see `ContextCode API listening on http://localhost:4000`. Warnings appear if GitHub or Gemini aren't configured. Check health in a browser: <http://localhost:4000/api/health>.

### 12.8 Start the frontend

**Terminal 3**:

```powershell
cd client
npm run dev                    # Vite → http://localhost:5173 (proxies /api to :4000)
```

### 12.9 Use the application

1. **Open** <http://localhost:5173>.
2. **Register** a user (password: 8–128 characters with at least one letter and one number).
3. **Connect GitHub**: Settings → Connect GitHub → approve. You return to Settings with "Connected GitHub as @you". Your OAuth App's callback URL must be `http://localhost:4000/api/github/callback`.
4. **Import a repository**: Repositories → Import → choose a small repository first.
5. **Wait for indexing**: the repository page shows phases and file counts live; it ends in **Ready**. (See Section 9.7 for the Gemini free-tier limits.)
6. **Ask questions**: click **Ask questions**, type a question, watch it stream, click citation chips.
7. **Test synchronisation**: push a commit to the repository on GitHub, then on the repository page the Sync card shows the indexed commit is behind; click **Sync now**. The job history shows an incremental run that reused unchanged files. (Webhooks need `GITHUB_WEBHOOK_SECRET` and a publicly reachable URL.)

### 12.10 Stopping

- Ctrl+C in terminals 2 and 3.
- `npm run db:down` (project root) stops the Postgres container. Your data stays in the `pgdata` volume.

### 12.11 Development vs production commands

| Purpose | Development | Production |
|---|---|---|
| Database | `npm run db:up` (`docker-compose.yml`) | `db` service in `docker-compose.prod.yml` |
| Migrations | `cd server; npm run db:deploy` | Automatic on container start (`npx prisma migrate deploy`) |
| Backend | `cd server; npm run dev` (watch mode) | `npm start` / `node src/index.js` with `NODE_ENV=production` |
| Frontend | `cd client; npm run dev` (Vite server) | `cd client; npm run build` → served by Express via `CLIENT_DIST_DIR` |
| Everything | 3 terminals | `docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build` |

Production-like run on one port without Docker (PowerShell):

```powershell
cd client; npm run build; cd ..\server
$env:NODE_ENV="production"; $env:CLIENT_DIST_DIR="../client/dist"; $env:CLIENT_URL="http://localhost:4000"; npm start
```

Then open <http://localhost:4000>. (Cookies are `Secure` in production; browsers allow that on `http://localhost` only.)

---

## 13. Docker and Deployment

### 13.1 What Docker is and why ContextCode uses it

Docker packages software with everything it needs into **containers**, so it runs the same way on any machine. ContextCode uses it (1) in development to run PostgreSQL with pgvector without installing it on Windows, and (2) in production to ship the whole app as one image.

### 13.2 Docker Compose files

| File | Services | Notes |
|---|---|---|
| `docker-compose.yml` | `postgres` (`pgvector/pgvector:pg17`, container `contextcode-postgres`) | Port 5432, user/password/db `contextcode`, volume `pgdata`, `init-db.sql`, health check `pg_isready` |
| `docker-compose.prod.yml` | `db` (pgvector) and `app` (built from `Dockerfile`) | `app` waits for a healthy `db`; reads secrets from `.env.production`; DB is not exposed to the host; volume `dbdata` |

### 13.3 The Dockerfile (three stages)

1. **client** (`node:22-bookworm-slim`): `npm ci` and `npm run build` → `client/dist`.
2. **server**: installs OpenSSL, `npm ci` (with a placeholder `DATABASE_URL`, because `prisma generate` needs one but never connects), copies `src`, runs `prisma generate`.
3. **runtime**: copies the server and `client/dist`, sets `NODE_ENV=production`, `PORT=4000`, `CLIENT_DIST_DIR=/app/client/dist`, runs as the unprivileged `node` user, uses `tini` as init, exposes 4000, health check fetches `/api/health`, and on start runs `npx prisma migrate deploy && node src/index.js`.

Because Express serves the React build, the **frontend and backend share one origin** in production: no CORS issues, first-party cookies, and SSE works through the same host.

### 13.4 Production deployment steps (do not run until you decide to deploy)

```powershell
Copy-Item .env.production.example .env.production   # fill in secrets; git-ignored
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
docker compose -f docker-compose.prod.yml logs -f app
curl.exe -fsS http://localhost:4000/api/health
```

Required production variables: `PUBLIC_URL`, `POSTGRES_PASSWORD`, `JWT_SECRET`, `TOKEN_ENCRYPTION_KEY`; plus `GEMINI_API_KEY`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` for the features; optional `GITHUB_WEBHOOK_SECRET`, `AI_PRICING`, model names, `LOG_LEVEL`, `APP_PORT`.

```mermaid
flowchart LR
    U["Users (HTTPS)"] --> P["TLS reverse proxy (Caddy / nginx / load balancer), SSE buffering off"]
    GH["GitHub webhooks"] --> P
    P --> APP["app container :4000 (Express API + React build)"]
    APP --> DB[("db container: Postgres 17 + pgvector, volume dbdata")]
    APP --> GEM["Gemini API"]
    APP --> GHA["GitHub API"]
```

Production notes:

- **HTTPS is required** in front of port 4000 (cookies are `Secure`). Turn off proxy buffering for SSE (Caddy `flush_interval -1`, nginx `proxy_buffering off;` and `proxy_read_timeout 300s;`).
- **Update the GitHub OAuth App** callback to `${PUBLIC_URL}/api/github/callback`.
- **Run one app instance** only: the job queue and SSE event bus are in memory.
- **Persistent storage**: the `dbdata` (prod) / `pgdata` (dev) volumes keep data across restarts. Back up with `pg_dump -Fc`. Embeddings can be rebuilt by re-indexing; accounts, conversations and usage cannot.
- **Health checks**: Docker `HEALTHCHECK` and `GET /api/health` (also reports which features are configured).
- **Upgrades**: rebuild with `up -d --build`; migrations run automatically on start. Back up first.

Full guide: `docs/DEPLOYMENT.md`. Nothing has been deployed publicly.

---

## 14. Testing and Quality

### 14.1 Test suites

| Suite | Command | Tools | Needs |
|---|---|---|---|
| Server tests | `cd server; npm test` | Vitest + Supertest against the real Express app and the `contextcode_test` Postgres DB | Docker DB running; `npm run db:test:deploy` once |
| Client tests | `cd client; npm test` | Vitest + Testing Library + jsdom | Nothing external |
| Live tests | `cd server; npm run test:live` | Real Gemini and GitHub APIs | `GEMINI_API_KEY` in `server/.env`; `GITHUB_TEST_TOKEN` env var for GitHub |
| Root shortcut | `npm test` (project root) | Runs server then client tests | As above |

### 14.2 Latest results (run on 9 December 2026 while writing this guide)

| Suite | Result |
|---|---|
| Server (`npm test`) | **13 files, 252 tests passed** (includes `understanding.test.js`: question interpretation, profile, coverage selection; `assistant.test.js`: profile, broad coverage, follow-ups, fallback end to end) |
| Client (`npm test`) | **5 files, 44 tests passed** |
| Live (`npm run test:live`) | Embedding dimension ✓, embedding ranking ✓, invalid-key handling ✓ (after fixing the live test, see Section 9.7). The generation test depends on the chat model's daily free quota. GitHub live tests are skipped without `GITHUB_TEST_TOKEN`. |

### 14.3 Integration and browser tests

- The server tests are **integration tests**: real HTTP requests, real middleware, real Prisma, real Postgres + pgvector, real job queue and SSE.
- **Browser end-to-end** runs were done during development with a Puppeteer harness kept outside the repository (a scratchpad, not committed). The README records 16/16 passing in production mode with simulated GitHub and Gemini; the screenshots in `docs/screenshots/` come from those runs. There is no browser-test script in the repository to re-run.

### 14.4 Mocked vs real integrations

| Part | In automated tests | Real? |
|---|---|---|
| Express, middleware, routes | Real | ✓ |
| PostgreSQL + pgvector, Prisma, migrations | Real (test DB) | ✓ |
| Job queue, SSE, retrieval SQL, prompt building, citation validation | Real | ✓ |
| GitHub REST API | `fixtures/mockGitHub.js` in-memory fake | ✗ simulated |
| Gemini embeddings | `fixtures/fakeEmbeddings.js` (bag-of-words) or a mocked SDK | ✗ simulated |
| Gemini generation | `fixtures/fakeGenerator.js` or a mocked SDK | ✗ simulated |
| GitHub OAuth in a browser | Mocked token exchange in tests | Needs manual check |

**Lesson from the live run:** a failing live test is evidence about the test as much as about the app. The live embedding test once failed because it passed objects where the provider expects strings; the app's own request format was correct. Mocks prove our logic; live tests prove the integration, provided the live test calls the code the way the app does.

### 14.5 What still requires external credentials / manual verification

- Fixing and re-verifying real Gemini embeddings (`npm run test:live`).
- Real Gemini generation when the model isn't overloaded.
- GitHub REST live test (`$env:GITHUB_TEST_TOKEN="…"; npm run test:live`).
- The OAuth flow end-to-end in a browser (Section 12.9 step 3).
- Webhooks from GitHub (needs a public HTTPS URL and `GITHUB_WEBHOOK_SECRET`).
- Tuning `RAG_MIN_SIMILARITY` / `RAG_RELATIVE_WINDOW` against real embeddings.

---

## 15. Troubleshooting

| Problem | Likely cause | Solution |
|---|---|---|
| **PostgreSQL connection failure** (`ECONNREFUSED 5432`, Prisma `P1001`) | Container not running or `DATABASE_URL` wrong | `docker ps`; `npm run db:up`; check `DATABASE_URL` matches `docker-compose.yml` (`contextcode:contextcode@localhost:5432/contextcode`) |
| **Docker not running** (`error during connect`, pipe not found) | Docker Desktop closed | Start Docker Desktop and wait for "Engine running" |
| **Prisma migration errors** | DB not reachable; `migrate dev` used; `vector` extension missing | Use `npm run db:deploy`; ensure the pgvector image is used. If a new migration tries to drop `CodeChunk_embedding_hnsw_idx`, remove that line (see `server/prisma/MIGRATIONS.md`) |
| **`Invalid environment configuration` on startup** | Missing/invalid env var (e.g. `JWT_SECRET` < 32 chars, `TOKEN_ENCRYPTION_KEY` not 32 bytes base64) | The error lists each problem; fix `server/.env` using the generator commands |
| **Missing environment variables (features)** | GitHub/Gemini/webhook vars empty | App still runs; Settings → Server configuration shows what's missing; errors like `AI_NOT_CONFIGURED` (503), `WEBHOOKS_NOT_CONFIGURED` (503) |
| **Frontend cannot connect to backend** ("Cannot reach the ContextCode server") | Backend not running, or not on port 4000 | Start `cd server; npm run dev`; the Vite proxy targets `http://localhost:4000` |
| **Port conflicts** (`EADDRINUSE`) | Port 4000, 5173 or 5432 in use | Find it: `netstat -ano \| findstr :4000`, then stop that process (`Stop-Process -Id <PID>`). If you change `PORT`, also change the proxy target in `client/vite.config.js` and `SERVER_URL` |
| **GitHub "redirect_uri is not associated with this application"** | Callback URL mismatch | OAuth App callback must equal `${SERVER_URL}/api/github/callback`, e.g. `http://localhost:4000/api/github/callback` exactly (no trailing slash, same port) |
| **Settings shows `github=error&reason=invalid_state`** | State cookie expired (10 min), or the flow was started in another browser/tab | Click Connect GitHub again and finish within 10 minutes |
| **Invalid GitHub Client ID or Secret** | Typo or regenerated secret; error like `bad_verification_code` or "GitHub did not return an access token" | Copy the ID and a freshly generated secret into `server/.env`, restart the backend |
| **`GITHUB_REAUTH_REQUIRED`** | Token revoked on GitHub | Settings → disconnect and connect GitHub again |
| **Gemini API key failure** (`…_REQUEST_REJECTED`, 400/401/403) | Wrong/disabled key, API not enabled | Create a new key at aistudio.google.com/apikey; restart |
| **Gemini 400 "Starting an object on a scalar field"** | Something passed an object where the embedder expects a string (this was a bug in the old live test, now fixed) | Pass strings formatted with `formatForEmbedding`, as `ai/embeddings.js` does |
| **Answer fails with `GENERATION_QUOTA_EXHAUSTED`** | The free tier's 20 requests/day for the chat model are used up | Wait for the reset time shown, or set `GEMINI_FALLBACK_CHAT_MODEL` (each model has its own quota) |
| **Embedding dimension mismatch** (`EMBEDDING_DIMENSION_MISMATCH`) | Model doesn't return 768 dims | Use `gemini-embedding-2` or `gemini-embedding-001`; the DB column is `vector(768)` |
| **`INDEX_MODEL_MISMATCH`** | `GEMINI_EMBEDDING_MODEL` changed after indexing | Re-index the repository |
| **Gemini rate limits** (`EMBEDDING_RATE_LIMITED`, `GENERATION_RATE_LIMITED`, 429) | Free-tier quota or burst | Wait (indexing retries automatically); reduce `EMBED_BATCH_SIZE`/`INDEX_JOB_CONCURRENCY`; upgrade quota |
| **Gemini 503 "high demand"** | Temporary overload at Google | Retry later; consider another `GEMINI_CHAT_MODEL` |
| **ContextCode `RATE_LIMITED`** | Too many requests (300/min API, 20/15 min auth, 20/min AI) | Wait a minute |
| **Repository indexing failure** | GitHub/Gemini error, empty repo (`GITHUB_REPO_EMPTY`), huge tree | Read the error on the repository page/job history; transient errors retry up to 3 times; click Index again (finished files are reused) |
| **GitHub API rate limits** (`GITHUB_RATE_LIMITED`) | 5,000 requests/hour per token exceeded | The job is parked until the reset time and resumes automatically |
| **Webhook 401 `INVALID_SIGNATURE`** | Secret in GitHub ≠ `GITHUB_WEBHOOK_SECRET`, or a proxy altered the body | Set the same secret on both sides; content type `application/json` |
| **Webhook 503** | `GITHUB_WEBHOOK_SECRET` not set | Add it and restart |
| **Webhook `200 ignored`** | Push to another branch, repo never indexed, or a non-push event | Expected behaviour |
| **Chat says "not indexed yet"** (`REPOSITORY_NOT_INDEXED`) | No completed index | Wait for Ready or start indexing |
| **Answers say evidence is insufficient** | Nothing passed the similarity floor | Rephrase with file/function names; tune `RAG_MIN_SIMILARITY` lower |
| **Indexing progress stops updating behind a proxy** | Proxy buffers SSE | Disable buffering (Section 13) |

---

## 16. Interview Preparation

### 30-second explanation

"ContextCode lets you chat with a GitHub repository. You connect GitHub with OAuth, it indexes the code into PostgreSQL with pgvector using Gemini embeddings, and when you ask a question it retrieves the most relevant code and has Gemini answer from it. Every answer cites the exact files and lines, and the server validates those citations so the model can't invent sources."

### 1-minute explanation

"It's a full-stack JavaScript app: React with Vite and Tailwind on the front, Express on Node at the back, PostgreSQL with pgvector through Prisma for storage. A user registers, connects GitHub through OAuth (the token is encrypted with AES-256-GCM), and imports a repository. A background job downloads the git tree, filters out dependencies, lock files and secret files, redacts inline secrets, splits code into structure-aware chunks and stores Gemini embeddings. Progress streams to the browser over Server-Sent Events. In the chat, each question is embedded, combined with keyword search over the same commit, and the best chunks are given to Gemini as delimited, untrusted sources. The answer streams back token by token, and the server turns `[S2:14-20]` markers into verified citations. Webhooks or a Sync button re-index only changed files."

### 3-minute technical explanation

Cover these points in order:

1. **Architecture:** single Express API with feature modules (auth, github, repositories, indexing, chat, ai, webhooks, usage). Routes act as controllers; services hold logic. React SPA talks to `/api` same-origin, with a JWT in an httpOnly cookie.
2. **Indexing:** an in-process queue backed by the `IndexingJob` table. Jobs are claimed atomically (QUEUED→RUNNING); a partial unique index allows one active job per repo; crashed jobs resume on boot. Five phases: validate the embedding model (768 dims), resolve the commit, scan and filter the tree, fetch/chunk/embed in groups with per-file transactions, then finalize atomically. Files are reused when blob SHA and index signature match, which makes retries and incremental sync the same mechanism.
3. **Retrieval:** pgvector HNSW cosine search plus Postgres full-text search, both restricted to `repositoryId + lastCommitSha`. Score = similarity + small keyword boost; absolute and relative similarity floors; max 3 chunks per file; merged into sources.
4. **Generation:** system instruction holds the rules; sources go in the user turn inside nonce-delimited blocks to resist prompt injection. Streaming via `generateContentStream`, forwarded over SSE on a POST response. Retries only before the first token; disconnects save the partial answer as INCOMPLETE.
5. **Citations:** parsed after streaming, unknown ids dropped, line ranges clamped, metadata built only from retrieval results. Old answers are marked stale after re-indexing.
6. **Operations:** usage tracking per AI call with configurable pricing; Docker multi-stage image that serves the SPA and runs migrations on start; 188 server and 43 client tests with simulated GitHub/Gemini, plus live tests.

### Architecture (whiteboard version)

Browser (React) → Express (`/api`, cookie auth, rate limits) → services → PostgreSQL + pgvector. Express also calls GitHub (OAuth + REST) and Gemini (embeddings + generation). GitHub calls back into `/api/webhooks/github`. An in-process queue runs indexing jobs; an in-process event bus feeds SSE.

### Why PostgreSQL + pgvector?

One database for users, files, chunks, vectors and conversations. File rows and their chunk vectors are written in the same transaction, so the index is never half-updated, and retrieval can filter on regular columns (repository, commit) in the same SQL query. HNSW gives fast approximate search, and Postgres full-text search adds keyword matching without another service. A separate vector DB would add operational cost and consistency problems for this scale.

### Why RAG?

The model has never seen the user's private code and its context window can't hold a whole repository. RAG retrieves only the relevant code per question, keeps answers grounded and current with the indexed commit, and makes citations possible. Fine-tuning would be expensive, slow to update after every push, and still wouldn't give line-level citations.

### Why Gemini?

One provider covers both embeddings (with configurable output dimensionality, so 768-dim vectors fit the HNSW index and use a quarter of the storage of 3072) and fast streaming generation. Models are configured by environment variables, and the provider is isolated in one file (`ai/providers/gemini.js`) behind provider-agnostic interfaces, so switching providers is one new file.

### Why GitHub OAuth?

Users never give their password; they grant a scoped token they can revoke. It supports private repositories, gives per-user access control (each user sees only what GitHub allows them), and ContextCode revokes the grant on disconnect or account deletion. Tokens are encrypted at rest and never leave the server.

### Why SSE?

Both live features are one-directional (server → browser): indexing progress and answer tokens. SSE works over plain HTTP, through the same cookie auth and proxies, needs no extra library, and `EventSource` reconnects automatically. WebSockets/Socket.IO would add complexity without benefit. Chat uses a `fetch` stream because it needs a POST body.

### How does indexing work?

(Use Section 7.3 steps 1–6.) Emphasise: secret filtering before download, redaction, structure-aware chunking with exact line ranges, batched embeddings with dimension checks, per-file transactions, atomic finalisation, reuse by blob SHA, retries with backoff, rate-limit parking, crash recovery.

### How are citations generated?

The model is told to cite with `[Sn]` or `[Sn:a-b]`. After streaming, `ai/citations.js` parses markers outside code blocks, removes ids that weren't retrieved, clamps line ranges to the source's real lines, and builds each citation (path, lines, excerpt, commit) from the retrieval results, never from model text. So a citation can't point to a file the model invented.

### How does the project protect secrets?

- Server-only env vars, validated at startup; nothing secret in the frontend.
- GitHub tokens AES-256-GCM encrypted, never returned to clients, logged or sent to the model; the client refuses non-GitHub hosts.
- Passwords bcrypt (12 rounds), timing-equalised login; JWT in httpOnly/SameSite cookies, `Secure` in production; server-side session revocation.
- Repository secrets: secret files are never downloaded, inline secrets are redacted before storage and embedding.
- Webhooks HMAC-verified with constant-time comparison; logger redaction; Helmet CSP; rate limits; Zod validation; 404 for other users' data.

### Major engineering challenges

- **Consistency during re-indexing:** retrieval reads exactly one commit, and the switch happens in one transaction.
- **Idempotent, resumable jobs** without Redis: atomic claim + partial unique index + reuse by blob SHA.
- **Prompt injection from repository content:** nonce-delimited sources and rules only in the system instruction.
- **Trustworthy citations:** server-side validation instead of trusting the model.
- **Streaming robustness:** retry only before the first token, keep partial answers, handle disconnects.
- **Retrieval scoring:** pure reciprocal-rank fusion was rejected because it ignored similarity magnitude; similarity + keyword boost with floors was used instead.
- **Prisma and pgvector:** hand-written HNSW and GIN indexes that Prisma's migration diff doesn't understand.

### Limitations that remain (be honest)

- Live GitHub OAuth in a browser hasn't been fully verified by automated tests. Free-tier Gemini quotas (20 chat requests per day per model) limit how much can be asked per day.
- Retrieval thresholds aren't tuned against real embeddings.
- Single instance only (in-process queue and SSE bus).
- One branch per repository (the default branch); trees over GitHub's truncation limit are rejected.
- Heuristic chunker, not a full parser.
- No syntax highlighting; no AI-written repository summaries.
- Embedding token counts are estimates.
- During a re-index, files already rewritten by the running job are briefly missing from retrieval.

### Future improvements

- Fix the Gemini embedding request format and add a live check to CI.
- Move the queue and progress bus to Redis/BullMQ or Postgres `LISTEN/NOTIFY` for multiple instances.
- Tree-sitter-based chunking; syntax highlighting.
- Multiple branches and pull-request diffs.
- AI repository summaries (the `summary` column already exists).
- Retrieval evaluation set and threshold tuning; optional re-ranking.
- Organisation/team sharing of indexed repositories.
