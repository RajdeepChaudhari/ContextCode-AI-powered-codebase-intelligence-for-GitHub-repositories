import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SAMPLE_REPO_DIR = path.join(here, 'sample-repo');

/** Reads a fixture directory. `_gitignore` files are served as `.gitignore`. */
export function loadFixture(dir = SAMPLE_REPO_DIR) {
  const files = {};
  const walk = (abs, rel) => {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const childAbs = path.join(abs, entry.name);
      const name = entry.name === '_gitignore' ? '.gitignore' : entry.name;
      const childRel = rel ? `${rel}/${name}` : name;
      if (entry.isDirectory()) walk(childAbs, childRel);
      else files[childRel] = fs.readFileSync(childAbs, 'utf8');
    }
  };
  walk(dir, '');
  return files;
}

const gitBlobSha = (buf) => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
const toBuf = (c) => (Buffer.isBuffer(c) ? c : Buffer.from(c, 'utf8'));
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } });

/**
 * In-memory GitHub REST API for one repository: repo metadata, commits, recursive trees and
 * raw blobs, with call tracking, latency, concurrency measurement and failure injection.
 */
export function createMockGitHub({ owner = 'octo', name = 'sample', branch = 'main', files = {}, extraEntries = [], latencyMs = 0 } = {}) {
  const state = {
    files: new Map(Object.entries(files).map(([p, c]) => [p, toBuf(c)])),
    extraEntries,
    empty: false,
    repoStatus: 200,
    commitCounter: 1,
    commitSha: null,
  };
  const calls = { repo: 0, commits: 0, trees: 0, blobs: new Map() };
  let inflight = 0;
  const stats = { maxInflightBlobs: 0 };
  const failures = []; // { match(path) → bool, status, times, headers }
  const blocks = new Map(); // path → { promise, release }

  const blobIndex = () => {
    const idx = new Map();
    for (const [p, buf] of state.files) idx.set(gitBlobSha(buf), { path: p, buf });
    return idx;
  };
  const recomputeCommit = () => {
    const h = crypto.createHash('sha1');
    for (const [p, buf] of [...state.files].sort()) h.update(`${p}:${gitBlobSha(buf)}\n`);
    state.commitSha = h.update(String(state.commitCounter)).digest('hex');
    return state.commitSha;
  };
  recomputeCommit();

  async function handle(url) {
    const u = new URL(url);
    if (u.hostname !== 'api.github.com') throw new Error(`Unexpected fetch to ${u.hostname}`);
    const base = `/repos/${owner}/${name}`;
    const p = decodeURIComponent(u.pathname);
    if (latencyMs) await new Promise((r) => setTimeout(r, latencyMs));

    if (p === base) {
      calls.repo++;
      if (state.repoStatus !== 200) return json({ message: 'Not Found' }, state.repoStatus);
      return json({
        id: 777, name, full_name: `${owner}/${name}`, owner: { login: owner }, description: 'Fixture repository',
        language: 'JavaScript', private: false, default_branch: branch, size: 42, html_url: `https://github.com/${owner}/${name}`,
      });
    }
    if (p.startsWith(`${base}/commits/`)) {
      calls.commits++;
      if (state.empty) return json({ message: 'Git Repository is empty.' }, 409);
      return json({
        sha: state.commitSha,
        commit: { tree: { sha: `tree-${state.commitSha}` }, message: `Commit ${state.commitCounter}\n\nbody`, author: { name: 'Octo Cat', date: '2026-12-01T10:00:00Z' } },
      });
    }
    if (p.startsWith(`${base}/git/trees/`)) {
      calls.trees++;
      const tree = [...state.files].map(([path, buf]) => ({ path, mode: '100644', type: 'blob', sha: gitBlobSha(buf), size: buf.length }));
      return json({ sha: p.split('/').pop(), truncated: false, tree: [...tree, ...state.extraEntries] });
    }
    if (p.startsWith(`${base}/git/blobs/`)) {
      const sha = p.split('/').pop();
      const blob = blobIndex().get(sha);
      if (!blob) return json({ message: 'Not Found' }, 404);
      calls.blobs.set(blob.path, (calls.blobs.get(blob.path) ?? 0) + 1);
      inflight++;
      stats.maxInflightBlobs = Math.max(stats.maxInflightBlobs, inflight);
      try {
        const block = blocks.get(blob.path);
        if (block) await block.promise;
        if (!latencyMs) await new Promise((r) => setTimeout(r, 2)); // let concurrency show up
        const failure = failures.find((f) => f.match(blob.path) && f.times !== 0);
        if (failure) {
          if (failure.times > 0) failure.times--;
          return json({ message: 'injected failure' }, failure.status, failure.headers);
        }
        return new Response(blob.buf, { status: 200, headers: { 'content-type': 'application/vnd.github.raw' } });
      } finally {
        inflight--;
      }
    }
    return json({ message: `Unhandled mock route ${p}` }, 500);
  }

  return {
    owner,
    name,
    fullName: `${owner}/${name}`,
    branch,
    calls,
    stats,
    get commitSha() {
      return state.commitSha;
    },
    fetch: (input) => handle(String(input)),
    /** Total blob fetches, excluding .gitignore files (which are read on every run). */
    sourceBlobFetches: () => [...calls.blobs].filter(([p]) => !p.endsWith('.gitignore')).reduce((a, [, n]) => a + n, 0),
    setFile(p, content) {
      state.files.set(p, toBuf(content));
    },
    deleteFile(p) {
      state.files.delete(p);
    },
    commit() {
      state.commitCounter++;
      return recomputeCommit();
    },
    setEmpty(v = true) {
      state.empty = v;
    },
    setRepoStatus(status) {
      state.repoStatus = status;
    },
    /** Fail blob fetches for matching paths `times` times (-1 = always). */
    failBlob(match, { status = 500, times = -1, headers = {} } = {}) {
      const f = { match: typeof match === 'function' ? match : (x) => x === match, status, times, headers };
      failures.push(f);
      return f;
    },
    clearFailures() {
      failures.length = 0;
    },
    /** Make a blob fetch hang until release() is called. */
    block(p) {
      let release;
      const promise = new Promise((r) => (release = r));
      blocks.set(p, { promise, release });
      return () => {
        blocks.delete(p);
        release();
      };
    },
  };
}
