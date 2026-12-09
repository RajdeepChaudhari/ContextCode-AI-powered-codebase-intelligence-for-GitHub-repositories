-- Phase 2: repository indexing.
-- NOTE: the auto-generated `DROP INDEX "CodeChunk_embedding_hnsw_idx"` was removed on purpose
-- (see prisma/MIGRATIONS.md).

-- Snapshot metadata. NOT NULL columns get a temporary default so existing rows migrate cleanly.
ALTER TABLE "CodeChunk" ADD COLUMN "branch" TEXT NOT NULL DEFAULT '';
ALTER TABLE "CodeChunk" ALTER COLUMN "branch" DROP DEFAULT;

ALTER TABLE "RepositoryFile" ADD COLUMN "indexSignature" TEXT NOT NULL DEFAULT '';
ALTER TABLE "RepositoryFile" ALTER COLUMN "indexSignature" DROP DEFAULT;

ALTER TABLE "Repository" ADD COLUMN "embeddingModel" TEXT,
ADD COLUMN "indexedBranch" TEXT;

ALTER TABLE "IndexingJob" ADD COLUMN "branch" TEXT,
ADD COLUMN "nextRetryAt" TIMESTAMP(3),
ADD COLUMN "reusedFiles" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "skipReasons" JSONB;

-- At most one active (queued or running) indexing job per repository.
-- Makes "start indexing" race-safe even with concurrent requests. Prisma cannot express
-- partial indexes, so it is maintained here in raw SQL (see prisma/MIGRATIONS.md).
CREATE UNIQUE INDEX "IndexingJob_one_active_per_repository"
  ON "IndexingJob" ("repositoryId")
  WHERE "status" IN ('QUEUED', 'RUNNING');
