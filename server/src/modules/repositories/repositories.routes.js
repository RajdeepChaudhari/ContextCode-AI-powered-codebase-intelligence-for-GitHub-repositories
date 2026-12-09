import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import * as repos from './repositories.service.js';
import { getAnalytics, getSyncStatus } from './insights.service.js';
import { getRepositoryProfile } from './profile.js';

const importSchema = z.object({
  githubAccountId: z.string().max(64).optional(),
  fullName: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, 'fullName must look like "owner/repo"')
    .max(200),
});

export const repositoriesRouter = Router();
repositoriesRouter.use(requireAuth);

repositoriesRouter.get('/', async (req, res) => {
  res.json({ repositories: await repos.listRepositories(req.user.id) });
});

repositoriesRouter.post('/', validate(importSchema), async (req, res) => {
  res.status(201).json({ repository: await repos.importRepository(req.user.id, req.body) });
});

repositoriesRouter.get('/:id', async (req, res) => {
  res.json({ repository: await repos.getRepository(req.user.id, req.params.id) });
});

repositoriesRouter.get('/:id/analytics', async (req, res) => {
  res.json(await getAnalytics(req.user.id, req.params.id));
});

// Deterministic repository profile of the indexed snapshot (counts, languages, stack, structure).
repositoriesRouter.get('/:id/profile', async (req, res) => {
  const repo = await repos.getOwnedRepository(req.user.id, req.params.id);
  if (!repo.lastCommitSha) return res.json({ profile: null });
  res.json({ profile: await getRepositoryProfile(repo) });
});

repositoriesRouter.get('/:id/sync-status', async (req, res) => {
  res.json(await getSyncStatus(req.user.id, req.params.id));
});

repositoriesRouter.delete('/:id', async (req, res) => {
  await repos.deleteRepository(req.user.id, req.params.id);
  res.status(204).end();
});
