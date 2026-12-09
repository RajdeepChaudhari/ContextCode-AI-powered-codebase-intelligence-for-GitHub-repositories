-- Phase 3: RAG chat.

-- CreateEnum
CREATE TYPE "MessageStatus" AS ENUM ('COMPLETE', 'INCOMPLETE', 'ERROR');

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "commitSha" TEXT,
ADD COLUMN     "status" "MessageStatus" NOT NULL DEFAULT 'COMPLETE';

-- Keyword (full-text) search over chunks, combined with vector search at query time.
-- Hand-written: Prisma cannot express expression indexes, and its diff will try to drop
-- this index (see MIGRATIONS.md). The expression MUST stay identical to CHUNK_TSVECTOR_SQL
-- in src/modules/ai/retrieval.js, or the planner will not use the index.
-- Punctuation is turned into spaces so "bcrypt.hash" and "src/auth/login.js" index as words.
CREATE INDEX "CodeChunk_search_gin_idx" ON "CodeChunk" USING GIN (
  to_tsvector('simple'::regconfig,
    regexp_replace(coalesce("symbol", '') || ' ' || "filePath" || ' ' || "content", '[^[:alnum:]_]+', ' ', 'g'))
);

-- Retrieval always filters by repository + indexed commit (declared in schema.prisma as well).
CREATE INDEX "CodeChunk_repositoryId_commitSha_idx" ON "CodeChunk" ("repositoryId", "commitSha");
