import { describe, expect, it, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router';
import { renderApp, USER } from './utils.jsx';
import RepositoriesPage from '../pages/RepositoriesPage.jsx';
import { authApi, githubApi, indexingApi, repositoriesApi } from '../api/endpoints.js';

vi.mock('../api/endpoints.js', () => ({
  authApi: { me: vi.fn() },
  githubApi: { repositories: vi.fn(), connectUrl: '/api/github/connect' },
  repositoriesApi: { list: vi.fn(), import: vi.fn() },
  indexingApi: { start: vi.fn() },
}));

const repo = (over) => ({
  id: 'r1', owner: 'octo', name: 'alpha', fullName: 'octo/alpha', description: 'Alpha service', language: 'JavaScript',
  isPrivate: false, status: 'READY', chunkCount: 120, conversationCount: 2, createdAt: '2026-11-01T00:00:00Z', lastIndexedAt: '2026-11-02T00:00:00Z',
  ...over,
});
const ghRepo = (over) => ({
  githubRepoId: '1', fullName: 'octo/alpha', name: 'alpha', description: 'Alpha service', language: 'JavaScript',
  isPrivate: false, stars: 0, updatedAt: '2026-11-01T00:00:00Z', importedId: null, ...over,
});

const routes = [
  <Route key="list" path="/repositories" element={<RepositoriesPage />} />,
  <Route key="one" path="/repositories/:id" element={<h1>Workspace</h1>} />,
];

beforeEach(() => {
  vi.clearAllMocks();
  authApi.me.mockResolvedValue({ user: USER });
});

describe('repositories page', () => {
  it('lists repositories and filters them by name', async () => {
    repositoriesApi.list.mockResolvedValue({
      repositories: [repo(), repo({ id: 'r2', name: 'beta', fullName: 'octo/beta', status: 'PENDING', description: 'Beta app' })],
    });
    renderApp(routes, { path: '/repositories' });

    expect(await screen.findByText('alpha')).toBeInTheDocument();
    expect(screen.getByText('Ready')).toBeInTheDocument();
    expect(screen.getByText('Not indexed')).toBeInTheDocument();

    await userEvent.setup().type(screen.getByLabelText('Filter repositories'), 'bet');
    expect(screen.queryByText('alpha')).not.toBeInTheDocument();
    expect(screen.getByText('beta')).toBeInTheDocument();
  });

  it('shows an empty state with a call to action', async () => {
    repositoriesApi.list.mockResolvedValue({ repositories: [] });
    renderApp(routes, { path: '/repositories' });
    expect(await screen.findByText('No repositories yet')).toBeInTheDocument();
  });

  it('selecting a repository opens its page', async () => {
    repositoriesApi.list.mockResolvedValue({ repositories: [repo()] });
    renderApp(routes, { path: '/repositories' });
    await userEvent.setup().click(await screen.findByText('alpha'));
    expect(await screen.findByRole('heading', { name: 'Workspace' })).toBeInTheDocument();
  });
});

describe('import from GitHub', () => {
  it('searches GitHub repositories and imports the selected one', async () => {
    repositoriesApi.list.mockResolvedValue({ repositories: [] });
    githubApi.repositories.mockResolvedValue({
      account: { id: 'acc1', login: 'octo' },
      repositories: [ghRepo(), ghRepo({ githubRepoId: '2', fullName: 'octo/gamma', name: 'gamma', description: 'Gamma lib' })],
    });
    repositoriesApi.import.mockResolvedValue({ repository: repo({ id: 'new-id', fullName: 'octo/gamma' }) });
    indexingApi.start.mockResolvedValue({ job: { id: 'j1' }, created: true });

    renderApp(routes, { path: '/repositories' });
    const user = userEvent.setup();
    await user.click((await screen.findAllByRole('button', { name: /Add repository/ }))[0]);

    const dialog = await screen.findByRole('dialog', { name: 'Add a repository' });
    expect(await within(dialog).findByText('octo/alpha')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Search repositories'), 'gam');
    expect(within(dialog).queryByText('octo/alpha')).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Add' }));
    expect(repositoriesApi.import).toHaveBeenCalledWith({ fullName: 'octo/gamma', githubAccountId: 'acc1' });
    expect(indexingApi.start).toHaveBeenCalledWith('new-id'); // indexing starts automatically
    expect(await screen.findByTestId('location')).toHaveTextContent('/repositories/new-id');
  });

  it('closes on Escape', async () => {
    repositoriesApi.list.mockResolvedValue({ repositories: [] });
    githubApi.repositories.mockResolvedValue({ account: { id: 'a', login: 'octo' }, repositories: [] });
    renderApp(routes, { path: '/repositories' });
    const user = userEvent.setup();
    await user.click((await screen.findAllByRole('button', { name: /Add repository/ }))[0]);
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
