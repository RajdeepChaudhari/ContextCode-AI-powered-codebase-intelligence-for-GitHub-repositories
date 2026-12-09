import { AppError, notFound } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';

const API = 'https://api.github.com';
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_RATE_LIMIT_WAIT_MS = 60_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const reauthRequired = () =>
  new AppError(409, 'GitHub access was revoked or expired. Please reconnect your GitHub account.', {
    code: 'GITHUB_REAUTH_REQUIRED',
  });

function rateLimitWaitMs(res) {
  const retryAfter = Number(res.headers.get('retry-after'));
  if (retryAfter > 0) return retryAfter * 1000;
  if (res.headers.get('x-ratelimit-remaining') === '0') {
    const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000;
    if (reset) return Math.max(reset - Date.now(), 1000);
  }
  return null;
}

function nextPageUrl(linkHeader) {
  const match = linkHeader?.split(',').find((p) => p.includes('rel="next"'));
  return match ? match.slice(match.indexOf('<') + 1, match.indexOf('>')) : null;
}

/**
 * Minimal GitHub REST client bound to one OAuth token.
 * Retries network errors, 5xx and rate limits with exponential backoff.
 */
export function createGitHubClient(token, { retries = 3, retryBaseMs = 500 } = {}) {
  async function request(pathOrUrl, { query, accept = 'application/vnd.github+json', raw = false } = {}) {
    const url = new URL(pathOrUrl, API);
    if (!url.href.startsWith(API)) throw new Error('Refusing to send GitHub token to a non-GitHub host');
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));

    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await globalThis.fetch(url, {
          headers: {
            Accept: accept,
            Authorization: `Bearer ${token}`,
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'ContextCode',
          },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch (err) {
        if (attempt >= retries) throw new AppError(502, 'Could not reach GitHub', { code: 'GITHUB_UNREACHABLE', details: { retryable: true } });
        await sleep(retryBaseMs * 2 ** attempt);
        continue;
      }

      if (res.ok) return raw ? res : res.json().then((data) => ({ data, res }));

      if (res.status === 401) throw reauthRequired();
      if (res.status === 404) throw notFound('Not found on GitHub, or your account no longer has access');
      // GitHub answers 409 "Git Repository is empty" for commits/trees of an empty repository.
      if (res.status === 409) throw new AppError(409, 'The repository is empty', { code: 'GITHUB_REPO_EMPTY' });

      const waitMs = rateLimitWaitMs(res);
      const retryable = res.status >= 500 || res.status === 429 || waitMs !== null;
      if (retryable && attempt < retries) {
        if (waitMs !== null && waitMs > MAX_RATE_LIMIT_WAIT_MS) {
          throw new AppError(429, `GitHub rate limit reached. Try again in ${Math.ceil(waitMs / 60000)} min.`, {
            code: 'GITHUB_RATE_LIMITED',
            details: { retryable: true, retryAt: new Date(Date.now() + waitMs).toISOString() },
          });
        }
        const delay = waitMs ?? retryBaseMs * 2 ** attempt + Math.random() * (retryBaseMs / 2);
        logger.warn({ status: res.status, delay, url: url.pathname }, 'GitHub request retry');
        await sleep(delay);
        continue;
      }
      if (res.status === 403) throw new AppError(403, 'GitHub denied access to this resource', { code: 'GITHUB_FORBIDDEN' });
      throw new AppError(502, `GitHub request failed (${res.status})`, {
        code: 'GITHUB_ERROR',
        details: { retryable: res.status >= 500 || res.status === 429 },
      });
    }
  }

  async function paginate(path, query, { maxPages = 10 } = {}) {
    const items = [];
    let next = path;
    let q = { per_page: 100, ...query };
    for (let page = 0; next && page < maxPages; page++) {
      const { data, res } = await request(next, { query: q });
      items.push(...data);
      next = nextPageUrl(res.headers.get('link'));
      q = undefined; // next URL already carries the query
    }
    return items;
  }

  return {
    request,
    paginate,
    getViewer: () => request('/user').then((r) => r.data),
    listRepositories: () =>
      paginate('/user/repos', { sort: 'updated', affiliation: 'owner,collaborator,organization_member' }),
    getRepository: (fullName) => request(`/repos/${fullName}`).then((r) => r.data),
    getCommit: (fullName, ref) => request(`/repos/${fullName}/commits/${encodeURIComponent(ref)}`).then((r) => r.data),
    getTree: (fullName, sha) =>
      request(`/repos/${fullName}/git/trees/${sha}`, { query: { recursive: 1 } }).then((r) => r.data),
    getBlobText: async (fullName, sha) => {
      const res = await request(`/repos/${fullName}/git/blobs/${sha}`, { accept: 'application/vnd.github.raw+json', raw: true });
      return res.text();
    },
  };
}
