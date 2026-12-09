# Deploying ContextCode

ContextCode ships as one Docker image: the Express API also serves the built React app, so the browser
talks to a single origin (first-party cookies, one CORS origin). PostgreSQL with the pgvector extension
is the only other service.

> Nothing has been deployed publicly. These steps are for whoever operates the instance.

## 1. Requirements

- Docker with Compose v2 (or any container platform), **or** Node.js 22+ on the host.
- PostgreSQL 15+ with pgvector ≥ 0.5 (the `pgvector/pgvector:pg17` image works).
- An HTTPS endpoint in front of the app. In production the session cookie is `Secure`, so browsers only
  send it over HTTPS (`http://localhost` is the one exception).
- A Gemini API key, and a GitHub OAuth App for the public URL.

## 2. Configuration

```bash
cp .env.production.example .env.production   # git-ignored; never commit it
```

| Variable | Required | Notes |
|---|---|---|
| `PUBLIC_URL` | yes | e.g. `https://contextcode.example.com`. Used as `CLIENT_URL` and `SERVER_URL` |
| `POSTGRES_PASSWORD` | yes | Database password for the bundled Postgres |
| `JWT_SECRET` | yes | ≥32 chars: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `TOKEN_ENCRYPTION_KEY` | yes | 32 bytes base64: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. Losing it makes stored GitHub tokens unreadable (users reconnect) |
| `GEMINI_API_KEY` | for indexing/chat | <https://aistudio.google.com/apikey> |
| `GEMINI_CHAT_MODEL` / `GEMINI_EMBEDDING_MODEL` | no | Defaults `gemini-3.8-flash` / `gemini-embedding-2` |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | for GitHub | OAuth App with callback `${PUBLIC_URL}/api/github/callback` |
| `GITHUB_WEBHOOK_SECRET` | no | Enables `POST ${PUBLIC_URL}/api/webhooks/github` |
| `AI_PRICING` | no | JSON, USD per 1M tokens, e.g. `{"gemini-3.8-flash":{"input":0.3,"output":2.5}}`. Take prices from your current Google AI price list |
| `LOG_LEVEL` | no | `info` by default; logs are JSON on stdout |

Missing optional integrations are reported in **Settings → Server configuration** and the related
features are disabled with a clear message; the app still starts.

## 3. Run with Docker Compose

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
docker compose -f docker-compose.prod.yml logs -f app
curl -fsS http://localhost:4000/api/health    # {"status":"ok","features":{...}}
```

The app container:

1. runs `npx prisma migrate deploy` (applies pending migrations; all are additive),
2. starts the API on port 4000 as the unprivileged `node` user, serving `client/dist`,
3. reports health via `GET /api/health` (Docker `HEALTHCHECK`).

Then point your TLS proxy at port 4000. Example Caddyfile:

```
contextcode.example.com {
  reverse_proxy localhost:4000 {
    flush_interval -1   # don't buffer Server-Sent Events (indexing progress, chat streaming)
  }
}
```

With nginx, set `proxy_buffering off;` and `proxy_read_timeout 300s;` for `/api/`. The API trusts one proxy
hop (`trust proxy = 1`) for client IPs in rate limiting.

### Using an existing database

Skip the `db` service and set `DATABASE_URL` for the `app` container. The database user needs permission
to `CREATE EXTENSION vector` once (or create it beforehand as a superuser).

## 4. Run without Docker

```bash
# build the client
cd client && npm ci && npm run build
# install and migrate the server
cd ../server && npm ci
NODE_ENV=production DATABASE_URL=... npx prisma migrate deploy
# start (serves ../client/dist from the same origin)
NODE_ENV=production CLIENT_DIST_DIR=../client/dist CLIENT_URL=https://… SERVER_URL=https://… \
  JWT_SECRET=… TOKEN_ENCRYPTION_KEY=… GEMINI_API_KEY=… node src/index.js
```

Use a process manager (systemd, pm2) for restarts. `SIGTERM` stops the queue cleanly; interrupted jobs
resume on the next start and reuse finished files.

## 5. GitHub setup

1. **OAuth App** (GitHub → Settings → Developer settings → OAuth Apps): homepage `PUBLIC_URL`, callback
   `${PUBLIC_URL}/api/github/callback`. Copy the client ID and secret.
2. **Webhook (optional, per repository)**: repository → Settings → Webhooks → Add webhook:
   payload URL `${PUBLIC_URL}/api/webhooks/github`, content type `application/json`, secret =
   `GITHUB_WEBHOOK_SECRET`, events: *Just the push event*. GitHub's "Recent deliveries" tab shows each
   response (`202 processed`, `200 ignored`, `401` = secret mismatch).

## 6. Verifying the integrations

Automated live checks (real API calls, credentials read from `server/.env`):

```bash
cd server
npm run test:live          # Gemini: embedding dimensions, ranking sanity, streaming + usage, invalid-key handling
GITHUB_TEST_TOKEN=… npm run test:live   # also GitHub REST: repo, commit, tree, blob, 404 mapping
```

Tests whose credential is missing are reported as **skipped**, not passed.

Manual checks in the browser after deployment:

1. Register, then **Settings → Connect GitHub**: you return with "Connected GitHub as @you".
2. **Repositories → Import**, pick a small repository: indexing progress streams and ends in *Ready*.
3. **Ask questions**: the answer streams and its citations open the cited lines.
4. Push a commit (with the webhook configured): the repository page's history shows a *Webhook* run that
   re-indexed only the changed files; without a webhook, **Sync now** does the same.
5. **AI usage** lists the embedding and generation requests from steps 2–4.

## 7. Operations

- **Scaling:** the job queue and SSE progress are in-process. Run **one** app instance.
- **Backups:** `pg_dump -Fc` the database. Re-indexing can rebuild chunks and embeddings, but conversations,
  usage and accounts live only in the database.
- **Upgrades:** pull, `docker compose … up -d --build`; migrations run on start. Back up first.
- **Rotating secrets:** a new `JWT_SECRET` signs everyone out. A new `TOKEN_ENCRYPTION_KEY` invalidates stored
  GitHub tokens (users reconnect GitHub). A new `GITHUB_WEBHOOK_SECRET` must also be set in each GitHub webhook.
- **Logs:** JSON lines on stdout; request logs never include cookies, authorization headers or tokens.
