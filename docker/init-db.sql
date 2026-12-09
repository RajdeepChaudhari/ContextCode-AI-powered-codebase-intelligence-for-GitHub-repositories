-- Runs once, on first container start.
CREATE EXTENSION IF NOT EXISTS vector;
-- Separate database for automated tests.
CREATE DATABASE contextcode_test;
\c contextcode_test
CREATE EXTENSION IF NOT EXISTS vector;
