# ContextCode REST API

Base path: `/api`. All responses are JSON. Errors have the shape:

```json
{ "error": { "code": "BAD_REQUEST", "message": "Human readable", "details": [{ "field": "email", "message": "…" }] } }
```

Authentication: the `cc_token` httpOnly cookie set by login/register, or `Authorization: Bearer <token>`.
Endpoints marked 🔒 require it. Resources owned by other users return **404**.

## Health

| Method | Path | Description |
|---|---|---|
| GET | `/health` | DB check + which integrations are configured (`features.github`, `features.ai`, `features.webhooks`). Used by the Docker health check |

## Auth

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/auth/register` | `{ name, email, password }` | `201 { user, token }` + cookie. 409 if the email exists |
| POST | `/auth/login` | `{ email, password }` | `200 { user, token }` + cookie. 401 on bad credentials |
| POST | `/auth/logout` | – | `204`, clears cookie |
| GET 🔒 | `/auth/me` | – | `{ user }` |
| PATCH 🔒 | `/auth/me` | `{ name }` | `{ user }` |
| POST 🔒 | `/auth/password` | `{ currentPassword, newPassword }` | `200 { user, token }` + new cookie. Every other session is revoked. `400 INVALID_PASSWORD` if the current password is wrong |
| POST 🔒 | `/auth/sessions/revoke` | – | `200 { user, token }` + new cookie. Signs out every other session |
| DELETE 🔒 | `/auth/me` | `{ password }` | `204`, clears cookie. Deletes the user and everything it owns (cascade) after best-effort revocation of its GitHub grants |

Session revocation: each user has `tokensValidAfter`; tokens issued at or before it are rejected (401).

Password rules: 8–128 characters, at least one letter and one number. Rate limit: 20 requests per 15 minutes.

## GitHub

| Method | Path | Description |
|---|---|---|
| GET 🔒 | `/github/status` | `{ configured, accounts: [{ id, login, avatarUrl, scopes, createdAt }] }` |
| GET 🔒 | `/github/connect` | **Browser navigation.** Redirects to GitHub's consent screen |
| GET | `/github/callback` | OAuth redirect target. Redirects to `/settings?github=connected\|error` |
| DELETE 🔒 | `/github/accounts/:accountId` | Revokes the grant on GitHub and removes the account |
| GET 🔒 | `/github/repositories?q=&accountId=` | Repositories the account can access, with `importedId` for ones already added |

Error codes: `GITHUB_NOT_CONNECTED` (409), `GITHUB_REAUTH_REQUIRED` (409, token revoked),
`GITHUB_RATE_LIMITED` (429), `GITHUB_UNREACHABLE` (502).

## Repositories

| Method | Path | Description |
|---|---|---|
| GET 🔒 | `/repositories` | The user's repositories, most recently accessed first |
| POST 🔒 | `/repositories` | `{ fullName: "owner/repo", githubAccountId? }`. Verifies access on GitHub, then creates or refreshes the repository. Idempotent |
| GET 🔒 | `/repositories/:id` | Repository details; updates `lastAccessedAt` |
| DELETE 🔒 | `/repositories/:id` | Removes the repository and cascades to files, chunks, conversations and jobs |

## Dashboard

| Method | Path | Description |
|---|---|---|
| GET 🔒 | `/dashboard` | `{ stats, recentRepositories, activity }` |

## Indexing

| Method | Path | Description |
|---|---|---|
| GET 🔒 | `/repositories/:id/analytics` | Computed from the stored snapshot: `{ snapshot: { commitSha, branch, indexedAt, embeddingModel }, totals: { files, chunks, lines, bytes, repositorySizeKb }, languages: [{ language, files, lines, bytes, chunks }], directories: [{ name, files, lines }], largestFiles, lastIndexing: Job & { durationMs }, jobs: [Job & { trigger, durationMs }] }` |
| GET 🔒 | `/repositories/:id/profile` | Deterministic profile of the indexed snapshot, computed from the stored files, manifests and imports (never by the model): `{ profile: { version, commitSha, branch, totals: { indexedFiles, indexedLines, indexedBytes, indexedDirectories, chunks, treeFiles, treeDirectories, notIndexed, skipReasons }, languages: [{ language, files, lines, kind: code\|format }], technologies: [{ name, category, declaredIn, importedBy, importCount, files, components }], components, dependencies, otherDependencies, undeclaredImports, entryPoints, roleCounts, keyFiles, directories, rootFiles } \| null }`. The chat uses it for counts, stack and structure questions. |
| GET 🔒 | `/repositories/:id/sync-status` | Indexed commit vs. branch head on GitHub (one live API call): `{ branch, indexedCommitSha, remote: { sha, message, author, date } \| null, remoteError, upToDate, activeJob, syncRequested, webhook: { configured, url, lastReceivedAt, lastDelivery } }` |
| POST 🔒 | `/repositories/:id/index` | Starts indexing. `202 { job, created: true }`, or `200 { job, created: false }` if a job is already queued/running (idempotent, race-safe) |
| GET 🔒 | `/repositories/:id/index-status` | `{ repository: { status, statusMessage, fileCount, chunkCount, lastIndexedAt, indexedBranch, embeddingModel, lastCommit }, job }` |
| GET 🔒 | `/repositories/:id/index-events` | **Server-Sent Events.** `snapshot` on connect, then `progress` events with the same shape as `index-status` |
| GET 🔒 | `/repositories/:id/files` | Indexed files: `{ id, path, language, sizeBytes, lineCount, commitSha, chunkCount }` (no content) |

Job fields: `status` (`QUEUED`/`RUNNING`/`COMPLETED`/`FAILED`), `phase` (`validating_model`, `resolving`,
`scanning`, `indexing`, `finalizing`, `waiting_retry`, `completed`, `failed`), `totalFiles`, `processedFiles`,
`reusedFiles`, `skippedFiles`, `skipReasons` (`secret`, `excluded_dir`, `gitignored`, `lockfile`, `generated`,
`binary`, `unsupported`, `too_large`, `limit`, `symlink`, `submodule`, `unprocessable`), `totalChunks`,
`attempts`, `error`, `nextRetryAt`, `commitSha`, `branch`.

Error codes: `AI_NOT_CONFIGURED` (503), `GITHUB_NOT_CONNECTED` (409).

## Chat, retrieval and workspace

Every endpoint checks that the signed-in user owns the repository (and, for `/conversations/*`, the
conversation **and** its repository). Others' resources return `404`, never `403`.

| Method | Path | Description |
|---|---|---|
| GET 🔒 | `/repositories/:id/conversations` | `{ conversations: [{ id, title, createdAt, updatedAt, messageCount }] }`, newest first |
| POST 🔒 | `/repositories/:id/conversations` | `{ title? }` → `201 { conversation }` |
| GET 🔒 | `/conversations/:cid` | `{ conversation, messages: [Message] }` |
| PATCH 🔒 | `/conversations/:cid` | `{ title }` (1–120 chars) |
| DELETE 🔒 | `/conversations/:cid` | `204`; messages cascade |
| POST 🔒⏱ | `/conversations/:cid/messages` | `{ content?, focus?: { fileId, startLine?, endLine? }, mode? }`. **Answers with an SSE stream** (see below). `focus` = "about this code". `mode` = `ask` (default) \| `explain` \| `review` (find bugs) \| `document` \| `improve`; it adds mode-specific instructions and, without `content`, a default question such as ``Review for potential bugs: `src/a.js` lines 3-12.`` |
| GET 🔒⏱ | `/repositories/:id/search?q=&limit=` | Hybrid semantic + keyword search over the indexed snapshot: `{ commitSha, branch, insufficientEvidence, stats, results: [{ id, fileId, filePath, startLine, endLine, content, symbols, similarity, keywordMatch }] }` |
| GET 🔒 | `/repositories/:id/files/:fileId` | File exactly as indexed: `{ file: { id, path, language, lineCount, sizeBytes, commitSha, stale, content } }` |
| GET 🔒 | `/repositories/:id/files/:fileId/related` | Files whose chunks are closest to this file's centroid in the same snapshot: `{ file, commitSha, related: [{ fileId, filePath, similarity, evidence: { startLine, endLine, symbol } }] }` |

⏱ = AI rate limit (20 requests/minute per user).

### Streaming a message

Checks that can fail cheaply run **before** the stream starts and return normal JSON errors, with nothing
stored: `400` validation, `404` ownership, `409 REPOSITORY_NOT_INDEXED` / `INDEX_MODEL_MISMATCH` /
`FILE_SNAPSHOT_CHANGED`, `429` (rate limit, `EMBEDDING_RATE_LIMITED`), `503 AI_NOT_CONFIGURED`.

Then the response is `text/event-stream`:

| Event | Data |
|---|---|
| `start` | `{ conversationId, userMessage, model, commitSha, branch, sources: [{ id: "S1", fileId, filePath, startLine, endLine, similarity, keywordMatch, focus? }], insufficientEvidence }` |
| `status` | Optional, before any text: `{ state: "retrying", model, attempt, waitMs, reason: overloaded\|rate_limited\|network }` or `{ state: "fallback", from, model, reason }` (the configured chat model could not answer and `GEMINI_FALLBACK_CHAT_MODEL` takes over) |
| `delta` | `{ text }`: one fragment of model output, forwarded as it arrives |
| `citations` | `{ citations: [Citation], relatedFiles: [{ fileId, filePath, similarity, cited, ranges }] }` |
| `done` | `{ message }`: the stored assistant message (`status: COMPLETE`) |
| `error` | `{ code, message, retryAt?, assistantMessage }`: Gemini failed; any partial answer is stored with `status: ERROR`. Codes: `GENERATION_QUOTA_EXHAUSTED` (daily quota; `retryAt` = reset), `GENERATION_RATE_LIMITED`, `GENERATION_OVERLOADED` (503), `GENERATION_TIMEOUT` (no first token / stalled), `GENERATION_FAILED`, `GENERATION_BLOCKED`, `GENERATION_EMPTY`. Messages are plain sentences, never raw API JSON. |

If the client disconnects, generation is cancelled and the partial answer is stored as `INCOMPLETE`.
Comment frames (`: ping`) are sent every 15 s.

**Message**: `{ id, role: USER|ASSISTANT, status: COMPLETE|INCOMPLETE|ERROR, content, createdAt, commitSha,
stale, citations, relatedFiles, focus, model, insufficientEvidence, truncated, error }`. `stale` is true when
the message's `commitSha` is no longer the repository's indexed commit.

**Citation**, built on the server from retrieved chunks only (the model writes `[S2]` or `[S2:14-20]`;
unknown ids are removed and line ranges are clamped to the source):
`{ key, sourceId, repository, filePath, fileId, language, startLine, endLine, excerpt, excerptTruncated,
commitSha, chunkIds, symbols, similarity, adjusted? }`.

Generation error codes: `GENERATION_RATE_LIMITED`, `GENERATION_MODEL_NOT_FOUND`, `GENERATION_REQUEST_REJECTED`,
`GENERATION_BLOCKED`, `GENERATION_TIMEOUT`, `GENERATION_EMPTY`, `GENERATION_FAILED`.

## Webhooks

| Method | Path | Description |
|---|---|---|
| POST | `/webhooks/github` | GitHub webhook receiver (no session; authenticated by signature) |

- Requires `GITHUB_WEBHOOK_SECRET`; without it every request gets `503 WEBHOOKS_NOT_CONFIGURED`.
- `X-Hub-Signature-256` must be the HMAC-SHA256 of the raw body (compared in constant time), else `401 INVALID_SIGNATURE`.
- `X-GitHub-Delivery` is stored with a unique constraint: a redelivery returns `200 { duplicate: true }` and does nothing.
- `push` to the branch an indexed repository tracks → incremental re-index for every user who imported it
  (`202 { outcome: "processed" }`). If a job is already running, the push is **deferred**: `syncRequested` is set
  and a follow-up `sync` job runs when the current one finishes. Pushes to other branches, deleted branches,
  repositories never indexed and other events → `200 { outcome: "ignored" }`. `ping` → `202`.

Job `trigger` values: `manual`, `webhook`, `sync` (follow-up after a deferred push).

## AI usage and system status

| Method | Path | Description |
|---|---|---|
| GET 🔒 | `/usage?days=30` | `{ days, since, pricingConfigured, totals: { embeddingRequests, generationRequests, inputTokens, outputTokens, estimatedCostUsd, costIncomplete }, models: [{ kind, model, operation, requests, inputTokens, outputTokens, estimatedCostUsd }], daily: [{ day, kind, requests, tokens }], recent: [Event] }`. `days` 1–365 |
| GET 🔒 | `/system/status` | `{ ai: { configured, chatModel, embeddingModel }, github: { configured, callbackUrl }, webhooks: { configured, url }, pricing: { configured, models } }`. Never includes credentials |

Usage events are recorded per provider call: `EMBEDDING` (operations `index`, `chat`, `search`) and `GENERATION`
(`chat`). Generation tokens come from the provider's usage metadata (thinking tokens count as output); embedding
tokens are estimated at 4 characters per token (`tokensEstimated: true`). `estimatedCostUsd` is `null` for models
without a price in `AI_PRICING`.
