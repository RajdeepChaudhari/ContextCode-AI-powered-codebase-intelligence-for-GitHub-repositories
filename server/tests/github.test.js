import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app, createRepository, createUser, jsonResponse, resetDb } from './helpers.js';
import { prisma } from '../src/lib/prisma.js';
import { decrypt, encrypt } from '../src/lib/crypto.js';
import { createGitHubClient } from '../src/modules/github/github.client.js';

const GH_USER = { id: 4242, login: 'octo', avatar_url: 'https://avatars.example/octo.png' };
const ghRepo = (id, name, extra = {}) => ({
  id,
  name,
  full_name: `octo/${name}`,
  owner: { login: 'octo' },
  description: `${name} description`,
  language: 'JavaScript',
  private: false,
  default_branch: 'main',
  size: 120,
  stargazers_count: 3,
  pushed_at: '2026-11-01T00:00:00Z',
  html_url: `https://github.com/octo/${name}`,
  ...extra,
});

/** Routes mocked fetch calls by URL. Unknown URLs fail the test loudly. */
function mockGitHub(routes) {
  const fn = vi.fn(async (input, init) => {
    const url = String(input);
    for (const [pattern, handler] of routes) {
      if (url.includes(pattern)) return handler(url, init);
    }
    throw new Error(`Unexpected fetch: ${url}`);
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

async function connectedUser() {
  const ctx = await createUser();
  const account = await prisma.gitHubAccount.create({
    data: { userId: ctx.user.id, githubUserId: 4242n, login: 'octo', accessTokenEnc: encrypt('gho_secret_token'), scopes: 'read:user,repo' },
  });
  return { ...ctx, account };
}

beforeEach(resetDb);
afterEach(() => vi.unstubAllGlobals());
afterAll(() => prisma.$disconnect());

describe('token encryption', () => {
  it('round-trips and uses a fresh IV each time', () => {
    const a = encrypt('gho_abc');
    const b = encrypt('gho_abc');
    expect(a).not.toBe(b);
    expect(decrypt(a)).toBe('gho_abc');
  });

  it('detects tampering (GCM auth tag)', () => {
    const [iv, tag, data] = encrypt('gho_abc').split('.');
    const flipped = Buffer.from(data, 'base64url');
    flipped[0] ^= 0xff;
    expect(() => decrypt([iv, tag, flipped.toString('base64url')].join('.'))).toThrow();
  });
});

describe('OAuth flow', () => {
  it('/connect redirects to GitHub with state, scopes and a state cookie', async () => {
    const { agent } = await createUser();
    const res = await agent.get('/api/github/connect').expect(302);
    const url = new URL(res.headers.location);
    expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(url.searchParams.get('scope')).toBe('read:user repo');
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:4000/api/github/callback');
    const stateCookie = res.headers['set-cookie'].find((c) => c.startsWith('cc_gh_state='));
    expect(stateCookie).toContain(url.searchParams.get('state'));
    expect(stateCookie).toMatch(/HttpOnly/i);
  });

  it('callback rejects a mismatched state without calling GitHub', async () => {
    const fetchMock = mockGitHub([]);
    const { agent } = await createUser();
    await agent.get('/api/github/connect').expect(302);
    const res = await agent.get('/api/github/callback?code=abc&state=forged').expect(302);
    expect(res.headers.location).toContain('github=error');
    expect(res.headers.location).toContain('invalid_state');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('callback without a session redirects to login', async () => {
    const { default: request } = await import('supertest');
    const res = await request(app).get('/api/github/callback?code=abc&state=x').expect(302);
    expect(res.headers.location).toBe('http://localhost:5173/login?next=/settings');
  });

  it('callback exchanges the code and stores the token encrypted, never exposing it', async () => {
    mockGitHub([
      ['login/oauth/access_token', () => jsonResponse({ access_token: 'gho_live_token', scope: 'read:user,repo' })],
      ['api.github.com/user', (_url, init) => {
        expect(init.headers.Authorization).toBe('Bearer gho_live_token');
        return jsonResponse(GH_USER);
      }],
    ]);
    const { agent, user } = await createUser();
    const connect = await agent.get('/api/github/connect').expect(302);
    const state = new URL(connect.headers.location).searchParams.get('state');

    const res = await agent.get(`/api/github/callback?code=thecode&state=${state}`).expect(302);
    expect(res.headers.location).toBe('http://localhost:5173/settings?github=connected&login=octo');

    const account = await prisma.gitHubAccount.findFirst({ where: { userId: user.id } });
    expect(account.accessTokenEnc).not.toContain('gho_live_token');
    expect(decrypt(account.accessTokenEnc)).toBe('gho_live_token');

    const status = await agent.get('/api/github/status').expect(200);
    expect(status.body.accounts).toHaveLength(1);
    expect(JSON.stringify(status.body)).not.toMatch(/gho_|accessToken/);
  });
});

describe('GET /api/github/repositories', () => {
  it('follows pagination, marks imported repos and filters by query', async () => {
    const { agent, user } = await connectedUser();
    await createRepository(user.id, { githubRepoId: 2n, fullName: 'octo/beta' });
    mockGitHub([
      ['page=2', () => jsonResponse([ghRepo(3, 'gamma')])],
      ['api.github.com/user/repos', () =>
        jsonResponse([ghRepo(1, 'alpha'), ghRepo(2, 'beta')], {
          headers: { link: '<https://api.github.com/user/repos?per_page=100&page=2>; rel="next"' },
        })],
    ]);

    const all = await agent.get('/api/github/repositories').expect(200);
    expect(all.body.repositories.map((r) => r.name)).toEqual(['alpha', 'beta', 'gamma']);
    expect(all.body.repositories.find((r) => r.name === 'beta').importedId).toBeTruthy();

    const filtered = await agent.get('/api/github/repositories?q=GAM').expect(200);
    expect(filtered.body.repositories.map((r) => r.name)).toEqual(['gamma']);
  });

  it('asks the user to connect GitHub when no account exists', async () => {
    const { agent } = await createUser();
    const res = await agent.get('/api/github/repositories').expect(409);
    expect(res.body.error.code).toBe('GITHUB_NOT_CONNECTED');
  });

  it('maps a revoked token to GITHUB_REAUTH_REQUIRED', async () => {
    const { agent } = await connectedUser();
    mockGitHub([['api.github.com/user/repos', () => jsonResponse({ message: 'Bad credentials' }, { status: 401 })]]);
    const res = await agent.get('/api/github/repositories').expect(409);
    expect(res.body.error.code).toBe('GITHUB_REAUTH_REQUIRED');
  });
});

describe('POST /api/repositories (import)', () => {
  it('verifies access on GitHub and creates the repository', async () => {
    const { agent } = await connectedUser();
    mockGitHub([['api.github.com/repos/octo/alpha', () => jsonResponse(ghRepo(1, 'alpha', { private: true }))]]);
    const res = await agent.post('/api/repositories').send({ fullName: 'octo/alpha' }).expect(201);
    expect(res.body.repository).toMatchObject({ fullName: 'octo/alpha', isPrivate: true, status: 'PENDING', githubRepoId: '1' });

    // Importing again is idempotent.
    await agent.post('/api/repositories').send({ fullName: 'octo/alpha' }).expect(201);
    expect(await prisma.repository.count()).toBe(1);
  });

  it('returns 404 for repositories the account cannot access', async () => {
    const { agent } = await connectedUser();
    mockGitHub([['api.github.com/repos/', () => jsonResponse({ message: 'Not Found' }, { status: 404 })]]);
    await agent.post('/api/repositories').send({ fullName: 'someone/private' }).expect(404);
  });

  it('rejects path-traversal style names', async () => {
    const { agent } = await connectedUser();
    await agent.post('/api/repositories').send({ fullName: '../../user' }).expect(400);
  });

  it("cannot use another user's GitHub account", async () => {
    const alice = await connectedUser();
    const bob = await createUser();
    await bob.agent.post('/api/repositories').send({ fullName: 'octo/alpha', githubAccountId: alice.account.id }).expect(404);
  });
});

describe('GitHub client resilience', () => {
  it('retries transient 5xx errors', async () => {
    let calls = 0;
    mockGitHub([['api.github.com/user', () => (++calls < 2 ? jsonResponse({}, { status: 502 }) : jsonResponse(GH_USER))]]);
    const viewer = await createGitHubClient('t').getViewer();
    expect(viewer.login).toBe('octo');
    expect(calls).toBe(2);
  });

  it('fails fast with a clear error when the rate-limit reset is far away', async () => {
    const reset = Math.floor(Date.now() / 1000) + 3600;
    mockGitHub([['api.github.com/user', () =>
      jsonResponse({}, { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) } })]]);
    await expect(createGitHubClient('t').getViewer()).rejects.toMatchObject({ code: 'GITHUB_RATE_LIMITED', status: 429 });
  });
});
