import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router';
import { renderApp, USER, apiErr } from './utils.jsx';
import RepositoryPage from '../pages/RepositoryPage.jsx';
import { authApi, indexingApi, repositoriesApi } from '../api/endpoints.js';

vi.mock('../api/endpoints.js', () => ({
  authApi: { me: vi.fn() },
  repositoriesApi: { get: vi.fn(), remove: vi.fn() },
  indexingApi: { start: vi.fn(), eventsUrl: (id) => `/api/repositories/${id}/index-events` },
}));

/** Minimal EventSource stand-in that tests can push SSE frames through. */
class MockEventSource {
  static instances = [];
  constructor(url) {
    this.url = url;
    this.listeners = {};
    this.closed = false;
    MockEventSource.instances.push(this);
  }
  addEventListener(type, fn) {
    (this.listeners[type] ??= []).push(fn);
  }
  close() {
    this.closed = true;
  }
  emit(type, payload) {
    act(() => this.listeners[type]?.forEach((fn) => fn({ data: JSON.stringify(payload) })));
  }
}

const repo = (over = {}) => ({
  id: 'r1', owner: 'octo', name: 'store', fullName: 'octo/store', description: 'Store', language: 'JavaScript',
  isPrivate: false, status: 'PENDING', defaultBranch: 'main', htmlUrl: 'https://github.com/octo/store', sizeKb: 120,
  fileCount: 0, chunkCount: 0, lastIndexedAt: null, lastCommit: null, conversationCount: 0, ...over,
});
const job = (over = {}) => ({
  id: 'j1', status: 'RUNNING', mode: 'FULL', phase: 'indexing', totalFiles: 10, processedFiles: 3, reusedFiles: 0,
  skippedFiles: 5, skipReasons: {}, totalChunks: 12, attempts: 1, commitSha: 'abcdef1234567', error: null, ...over,
});
const routes = [<Route key="r" path="/repositories/:id" element={<RepositoryPage />} />];
const stream = () => MockEventSource.instances.at(-1);

beforeEach(() => {
  vi.clearAllMocks();
  MockEventSource.instances = [];
  vi.stubGlobal('EventSource', MockEventSource);
  authApi.me.mockResolvedValue({ user: USER });
});
afterEach(() => vi.unstubAllGlobals());

describe('repository indexing UI', () => {
  it('subscribes to the repository SSE stream and closes it on unmount', async () => {
    repositoriesApi.get.mockResolvedValue({ repository: repo() });
    const view = renderApp(routes, { path: '/repositories/r1' });
    await screen.findByRole('heading', { name: 'octo/store' });
    expect(stream().url).toBe('/api/repositories/r1/index-events');
    view.unmount();
    expect(stream().closed).toBe(true);
  });

  it('starts indexing from the Index button', async () => {
    repositoriesApi.get.mockResolvedValue({ repository: repo() });
    indexingApi.start.mockResolvedValue({ job: job({ status: 'QUEUED' }), created: true });
    renderApp(routes, { path: '/repositories/r1' });
    await userEvent.setup().click(await screen.findByRole('button', { name: /Index repository/ }));
    expect(indexingApi.start).toHaveBeenCalledWith('r1');
  });

  it('shows a clear error when indexing cannot start', async () => {
    repositoriesApi.get.mockResolvedValue({ repository: repo() });
    indexingApi.start.mockRejectedValue(apiErr(503, 'Gemini is not configured. Set GEMINI_API_KEY in server/.env.'));
    renderApp(routes, { path: '/repositories/r1' });
    await userEvent.setup().click(await screen.findByRole('button', { name: /Index repository/ }));
    expect(await screen.findByText(/Gemini is not configured/)).toBeInTheDocument();
  });

  it('renders live progress from SSE and refreshes when the job completes', async () => {
    repositoriesApi.get.mockResolvedValue({ repository: repo() });
    renderApp(routes, { path: '/repositories/r1' });
    await screen.findByRole('heading', { name: 'octo/store' });

    stream().emit('snapshot', { repository: { status: 'INDEXING' }, job: job() });
    expect(screen.getByText('Chunking and embedding files')).toBeInTheDocument();
    expect(screen.getByText('3 / 10 files')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '3');
    expect(screen.queryByRole('button', { name: /Index repository/ })).not.toBeInTheDocument();

    stream().emit('progress', { repository: { status: 'INDEXING' }, job: job({ processedFiles: 9, totalChunks: 40 }) });
    expect(screen.getByText('9 / 10 files')).toBeInTheDocument();
    expect(screen.getByText('40 chunks')).toBeInTheDocument();

    repositoriesApi.get.mockResolvedValue({ repository: repo({ status: 'READY', fileCount: 10, chunkCount: 44 }) });
    stream().emit('progress', {
      repository: { status: 'READY', fileCount: 10, chunkCount: 44, indexedBranch: 'main', lastIndexedAt: new Date().toISOString() },
      job: job({ status: 'COMPLETED', phase: 'completed', processedFiles: 10, totalChunks: 44, skipReasons: { secret: 2, excluded_dir: 3 } }),
    });
    expect(screen.getAllByText('Ready')).toHaveLength(2); // header badge (live) + panel
    expect(screen.getByText('Secrets & credentials · 2')).toBeInTheDocument();
    expect(screen.getByText('Dependency / build folders · 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Re-index/ })).toBeInTheDocument();
    await waitFor(() => expect(repositoriesApi.get).toHaveBeenCalledTimes(2)); // metadata refreshed
  });

  it('shows the queued-retry state with the reason', async () => {
    repositoriesApi.get.mockResolvedValue({ repository: repo() });
    renderApp(routes, { path: '/repositories/r1' });
    await screen.findByRole('heading', { name: 'octo/store' });
    stream().emit('snapshot', {
      repository: { status: 'QUEUED' },
      job: job({ status: 'QUEUED', phase: 'waiting_retry', attempts: 1, error: 'GitHub rate limit reached. Try again in 30 min.' }),
    });
    expect(screen.getByText('Waiting to retry')).toBeInTheDocument();
    expect(screen.getByText(/GitHub rate limit reached/)).toBeInTheDocument();
  });

  it('explains failures and offers a retry', async () => {
    repositoriesApi.get.mockResolvedValue({ repository: repo({ status: 'FAILED', statusMessage: '1 file(s) could not be fetched' }) });
    indexingApi.start.mockResolvedValue({ job: job({ status: 'QUEUED' }), created: true });
    renderApp(routes, { path: '/repositories/r1' });
    expect(await screen.findByRole('alert')).toHaveTextContent('1 file(s) could not be fetched');
    await userEvent.setup().click(screen.getByRole('button', { name: /Retry indexing/ }));
    expect(indexingApi.start).toHaveBeenCalledWith('r1');
  });
});
