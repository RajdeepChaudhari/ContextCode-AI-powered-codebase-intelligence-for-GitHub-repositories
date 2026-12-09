# Migrations and pgvector

Prisma has no native pgvector type or HNSW index support. The `init` migration
adds `CREATE EXTENSION vector` and the HNSW index (`CodeChunk_embedding_hnsw_idx`) by hand.

Because Prisma does not know about that index, **every new migration must be created with
`--create-only`**, then edited to remove the generated line:

```sql
DROP INDEX "CodeChunk_embedding_hnsw_idx";
```

```bash
npx prisma migrate dev --name <change> --create-only
# edit prisma/migrations/<timestamp>_<change>/migration.sql
npx prisma migrate dev
```

## Other raw-SQL objects

| Object | Migration | Purpose |
|---|---|---|
| `CodeChunk_embedding_hnsw_idx` | `init` | HNSW cosine index for vector search. Prisma's diff tries to drop it, so remove that line. |
| `IndexingJob_one_active_per_repository` | `phase2_indexing` | Partial unique index: at most one `QUEUED`/`RUNNING` job per repository. Makes "start indexing" race-safe. Prisma's diff ignores it. |
| `CodeChunk_search_gin_idx` | `phase3_rag` | GIN expression index for keyword search (`to_tsvector('simple', …)`). The expression must match `CHUNK_TSVECTOR` in `src/modules/ai/retrieval.js`. Prisma's diff ignores expression indexes. |

Applying migrations in this environment: `npx prisma migrate deploy` (non-interactive). Generate SQL for a
schema change with `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`.

## Migration history

All migrations are additive (new tables, nullable columns or columns with defaults), so existing data is kept
and they can be applied to a live database with `npx prisma migrate deploy`.

| Migration | Change |
|---|---|
| `20261208081315_init` | Users, GitHub accounts, repositories, files, chunks (`vector(768)` + HNSW), conversations, messages |
| `20261208120000_phase2_indexing` | Indexing jobs, snapshot columns, one-active-job partial unique index |
| `20261208150000_phase3_rag` | Message status/citations, keyword-search GIN index |
| `20261209090000_phase4_sync_usage` | `WebhookDelivery` (unique delivery id), `AiUsageEvent`, `Repository.syncRequested` / `lastWebhookAt`, `IndexingJob.trigger`, `CodeChunk(repositoryId, commitSha)` index |
| `20261209090100_session_revocation` | `User.tokensValidAfter` (password change / sign out everywhere) |

In production the Docker image runs `prisma migrate deploy` before starting the API (see docs/DEPLOYMENT.md).
Back up the database before upgrading: `pg_dump -Fc "$DATABASE_URL" > backup.dump`.
