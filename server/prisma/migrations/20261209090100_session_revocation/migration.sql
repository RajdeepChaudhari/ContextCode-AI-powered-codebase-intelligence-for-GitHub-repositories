-- Session revocation: tokens issued before this instant are rejected.
ALTER TABLE "User" ADD COLUMN "tokensValidAfter" TIMESTAMP(3);
