import { describe, expect, it } from 'vitest';
import { createGitHubClient } from '../../src/modules/github/github.client.js';

/**
 * LIVE: real requests to api.github.com through the same client the indexer uses.
 * Needs GITHUB_TEST_TOKEN in the environment (a fine-grained token with read-only access to
 * public repositories is enough). The OAuth flow itself needs a browser and is verified manually
 * (see docs/DEPLOYMENT.md → "Verifying the integrations").
 */
const token = process.env.GITHUB_TEST_TOKEN;
const live = token ? describe : describe.skip;
const REPO = process.env.GITHUB_TEST_REPO ?? 'octocat/Hello-World';

live(`GitHub REST API (${REPO})`, () => {
  const client = createGitHubClient(token);

  it('reads repository metadata, the branch head, the tree and a blob', async () => {
    const repo = await client.getRepository(REPO);
    expect(repo.full_name.toLowerCase()).toBe(REPO.toLowerCase());
    const commit = await client.getCommit(REPO, repo.default_branch);
    expect(commit.sha).toMatch(/^[0-9a-f]{40}$/);
    const tree = await client.getTree(REPO, commit.commit.tree.sha);
    const blob = (tree.tree ?? tree).find((e) => e.type === 'blob');
    expect(blob).toBeTruthy();
    const text = await client.getBlobText(REPO, blob.sha);
    expect(typeof text).toBe('string');
  });

  it('reports a missing repository as not found', async () => {
    await expect(client.getRepository('octocat/this-repository-does-not-exist-cc')).rejects.toMatchObject({ status: 404 });
  });
});
