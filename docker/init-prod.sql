-- Runs once, on first start of the production database volume.
-- (The initial migration also runs CREATE EXTENSION IF NOT EXISTS vector.)
CREATE EXTENSION IF NOT EXISTS vector;
