import { prisma } from '../../lib/prisma.js';
import { decrypt, encrypt } from '../../lib/crypto.js';
import { AppError, badRequest, notFound } from '../../lib/errors.js';
import { env, features } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import { createGitHubClient } from './github.client.js';

// `repo` is required to read private repositories; GitHub has no read-only variant for OAuth apps.
export const OAUTH_SCOPES = ['read:user', 'repo'];
export const callbackUrl = () => `${env.SERVER_URL}/api/github/callback`;

export function authorizeUrl(state) {
  const url = new URL('https://github.com/login/oauth/authorize');
  url.searchParams.set('client_id', env.GITHUB_CLIENT_ID);
  url.searchParams.set('redirect_uri', callbackUrl());
  url.searchParams.set('scope', OAUTH_SCOPES.join(' '));
  url.searchParams.set('state', state);
  return url.toString();
}

export async function exchangeCode(code) {
  const res = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      code,
      redirect_uri: callbackUrl(),
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    throw badRequest(body.error_description || 'GitHub did not return an access token');
  }
  return { accessToken: body.access_token, scopes: body.scope ?? '' };
}

export const publicAccount = (a) => ({
  id: a.id,
  login: a.login,
  avatarUrl: a.avatarUrl,
  scopes: a.scopes ? a.scopes.split(',') : [],
  createdAt: a.createdAt,
});

export async function connectAccount(userId, { accessToken, scopes }) {
  const viewer = await createGitHubClient(accessToken).getViewer();
  const data = {
    login: viewer.login,
    avatarUrl: viewer.avatar_url,
    accessTokenEnc: encrypt(accessToken),
    scopes,
  };
  const account = await prisma.gitHubAccount.upsert({
    where: { userId_githubUserId: { userId, githubUserId: BigInt(viewer.id) } },
    create: { userId, githubUserId: BigInt(viewer.id), ...data },
    update: data,
  });
  return publicAccount(account);
}

export async function listAccounts(userId) {
  const accounts = await prisma.gitHubAccount.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });
  return accounts.map(publicAccount);
}

/** Returns the account (with decrypted client) only if it belongs to `userId`. */
export async function getAccountClient(userId, accountId, clientOptions) {
  const account = accountId
    ? await prisma.gitHubAccount.findFirst({ where: { id: accountId, userId } })
    : await prisma.gitHubAccount.findFirst({ where: { userId }, orderBy: { createdAt: 'asc' } });
  if (!account) {
    throw accountId ? notFound('GitHub account not found') : new AppError(409, 'Connect a GitHub account first', { code: 'GITHUB_NOT_CONNECTED' });
  }
  return { account, client: createGitHubClient(decrypt(account.accessTokenEnc), clientOptions) };
}

export async function disconnectAccount(userId, accountId) {
  const { account } = await getAccountClient(userId, accountId);
  // Best effort: revoke the grant on GitHub so the token is dead, not just forgotten.
  if (features.github) {
    try {
      const basic = Buffer.from(`${env.GITHUB_CLIENT_ID}:${env.GITHUB_CLIENT_SECRET}`).toString('base64');
      await fetch(`https://api.github.com/applications/${env.GITHUB_CLIENT_ID}/grant`, {
        method: 'DELETE',
        headers: { Authorization: `Basic ${basic}`, Accept: 'application/vnd.github+json', 'User-Agent': 'ContextCode' },
        body: JSON.stringify({ access_token: decrypt(account.accessTokenEnc) }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      logger.warn({ err: err.message }, 'GitHub grant revocation failed');
    }
  }
  await prisma.gitHubAccount.delete({ where: { id: account.id } });
}

export const toGitHubRepo = (r) => ({
  githubRepoId: String(r.id),
  fullName: r.full_name,
  owner: r.owner?.login,
  name: r.name,
  description: r.description,
  language: r.language,
  isPrivate: r.private,
  defaultBranch: r.default_branch,
  sizeKb: r.size,
  stars: r.stargazers_count,
  updatedAt: r.pushed_at ?? r.updated_at,
  htmlUrl: r.html_url,
  archived: r.archived,
});

export async function listRemoteRepositories(userId, { accountId, q } = {}) {
  const { account, client } = await getAccountClient(userId, accountId);
  const [remote, imported] = await Promise.all([
    client.listRepositories(),
    prisma.repository.findMany({ where: { userId }, select: { id: true, githubRepoId: true } }),
  ]);
  const importedById = new Map(imported.map((r) => [String(r.githubRepoId), r.id]));
  const needle = q?.toLowerCase();
  return {
    account: publicAccount(account),
    repositories: remote
      .map(toGitHubRepo)
      .filter((r) => !needle || r.fullName.toLowerCase().includes(needle) || r.description?.toLowerCase().includes(needle))
      .map((r) => ({ ...r, importedId: importedById.get(r.githubRepoId) ?? null })),
  };
}
