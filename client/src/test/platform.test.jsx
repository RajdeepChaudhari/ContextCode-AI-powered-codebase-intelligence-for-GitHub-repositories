import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router';
import { apiErr, renderApp, USER } from './utils.jsx';
import LandingPage from '../pages/LandingPage.jsx';
import UsagePage from '../pages/UsagePage.jsx';
import SettingsPage from '../pages/SettingsPage.jsx';
import CodeExplorerPage, { buildTree } from '../pages/CodeExplorerPage.jsx';
import WorkspacePage, { focusQuestion } from '../pages/WorkspacePage.jsx';
import { AnalyticsCard, SyncCard } from '../components/repositories/RepositoryInsights.jsx';
import { authApi, chatApi, githubApi, indexingApi, repositoriesApi, systemApi, usageApi, workspaceApi } from '../api/endpoints.js';
import { MemoryRouter } from 'react-router';
import { ProtectedRoute } from '../components/layout/RouteGuards.jsx';
import { render } from '@testing-library/react';

vi.mock('../api/endpoints.js', () => ({
  authApi: { me: vi.fn(), logout: vi.fn(), updateProfile: vi.fn(), changePassword: vi.fn(), revokeSessions: vi.fn(), deleteAccount: vi.fn() },
  githubApi: { status: vi.fn(), connectUrl: '/api/github/connect', disconnect: vi.fn() },
  repositoriesApi: { get: vi.fn(), analytics: vi.fn(), syncStatus: vi.fn() },
  indexingApi: { files: vi.fn() },
  usageApi: { get: vi.fn() },
  systemApi: { status: vi.fn() },
  chatApi: { conversations: vi.fn(), create: vi.fn(), get: vi.fn(), rename: vi.fn(), remove: vi.fn(), messagesUrl: (id) => `/api/conversations/${id}/messages` },
  workspaceApi: { file: vi.fn(), related: vi.fn(), search: vi.fn() },
}));

const SHA = 'abc1234def5678abc1234def5678abc1234def56';
const REPO = {
  id: 'r1', name: 'store', fullName: 'octo/store', status: 'READY', defaultBranch: 'main', indexedBranch: 'main', fileCount: 3,
  lastIndexedAt: '2026-12-08T10:00:00Z', lastCommit: { sha: SHA, message: 'm', author: 'a', date: '2026-12-08T10:00:00Z' },
};
const FILES = [
  { id: 'f1', path: 'src/auth/login.js', lineCount: 5, language: 'JavaScript' },
  { id: 'f2', path: 'src/server.js', lineCount: 40, language: 'JavaScript' },
  { id: 'f3', path: 'README.md', lineCount: 10, language: 'Markdown' },
];
const STATUS = (over = {}) => ({
  ai: { configured: true, chatModel: 'gemini-3.8-flash', embeddingModel: 'gemini-embedding-2' },
  github: { configured: true, callbackUrl: 'http://localhost:4000/api/github/callback' },
  webhooks: { configured: false, url: 'http://localhost:4000/api/webhooks/github' },
  pricing: { configured: false, models: [] },
  ...over,
});

function sse(events) {
  return () => {
    const enc = new TextEncoder();
    const body = new ReadableStream({
      start(c) {
        for (const [event, data] of events) c.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        c.close();
      },
    });
    return Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
  };
}

let fetchMock;
beforeEach(() => {
  vi.clearAllMocks();
  authApi.me.mockResolvedValue({ user: USER });
  authApi.logout.mockResolvedValue({});
  githubApi.status.mockResolvedValue({ configured: true, accounts: [] });
  systemApi.status.mockResolvedValue(STATUS());
  repositoriesApi.get.mockResolvedValue({ repository: REPO });
  indexingApi.files.mockResolvedValue({ files: FILES });
  chatApi.conversations.mockResolvedValue({ conversations: [] });
  workspaceApi.file.mockResolvedValue({ file: { id: 'f1', path: 'src/auth/login.js', content: 'a\nb\nc\nd\ne\n', commitSha: SHA, stale: false } });
  workspaceApi.related.mockResolvedValue({ related: [] });
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('landing page', () => {
  it('invites anonymous visitors to sign up and signed-in users to the dashboard', async () => {
    authApi.me.mockRejectedValue(apiErr(401, 'no'));
    const { unmount } = renderApp([<Route key="l" path="/" element={<LandingPage />} />]);
    expect(await screen.findByRole('link', { name: /Create an account/ })).toHaveAttribute('href', '/register');
    expect(screen.getAllByRole('link', { name: 'Sign in' })[0]).toHaveAttribute('href', '/login');
    expect(screen.getByText('Example')).toBeInTheDocument(); // the preview is labelled as an illustration
    unmount();

    authApi.me.mockResolvedValue({ user: USER });
    renderApp([<Route key="l" path="/" element={<LandingPage />} />]);
    expect((await screen.findAllByRole('link', { name: /Open dashboard/ }))[0]).toHaveAttribute('href', '/dashboard');
  });
});

describe('usage page', () => {
  const usage = {
    days: 30, pricingConfigured: true,
    totals: { embeddingRequests: 12, generationRequests: 3, inputTokens: 5000, outputTokens: 900, estimatedCostUsd: 0.0123, costIncomplete: true },
    models: [
      { kind: 'GENERATION', model: 'gemini-3.8-flash', operation: 'chat', requests: 3, inputTokens: 4000, outputTokens: 900, estimatedCostUsd: 0.0123 },
      { kind: 'EMBEDDING', model: 'gemini-embedding-2', operation: 'index', requests: 12, inputTokens: 1000, outputTokens: 0, estimatedCostUsd: null },
    ],
    daily: [{ day: new Date().toISOString().slice(0, 10), kind: 'GENERATION', requests: 3, tokens: 4900 }],
    recent: [{ id: 'e1', kind: 'GENERATION', operation: 'chat', model: 'gemini-3.8-flash', requests: 1, inputTokens: 100, outputTokens: 50, tokensEstimated: false, estimatedCostUsd: 0.001, repository: { id: 'r1', fullName: 'octo/store' }, createdAt: new Date().toISOString() }],
  };

  it('shows totals, the per-model table and changes the range', async () => {
    usageApi.get.mockResolvedValue(usage);
    const user = userEvent.setup();
    renderApp([<Route key="u" path="/usage" element={<UsagePage />} />], { path: '/usage' });
    expect((await screen.findAllByText('$0.0123')).length).toBe(2); // total and the generation row
    expect(screen.getByText('Some models have no configured price')).toBeInTheDocument();
    const table = screen.getByRole('table');
    expect(within(table).getByText('gemini-embedding-2')).toBeInTheDocument();
    expect(within(table).getByText('Indexing')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Tokens per day/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '7 days' }));
    await waitFor(() => expect(usageApi.get).toHaveBeenLastCalledWith(7));
  });

  it('explains how to enable cost estimates and shows an empty state', async () => {
    usageApi.get.mockResolvedValue({ ...usage, pricingConfigured: false, totals: { ...usage.totals, estimatedCostUsd: null }, models: [], daily: [], recent: [] });
    renderApp([<Route key="u" path="/usage" element={<UsagePage />} />], { path: '/usage' });
    expect(await screen.findByText('Not priced')).toBeInTheDocument();
    expect(screen.getByText('No AI requests yet')).toBeInTheDocument();
    expect(screen.getAllByText('AI_PRICING').length).toBeGreaterThan(0);
  });
});

describe('settings', () => {
  const renderSettings = () =>
    renderApp(
      [
        <Route key="p" element={<ProtectedRoute />}>
          <Route path="/settings" element={<SettingsPage />} />
        </Route>,
        <Route key="h" path="/" element={<p>home</p>} />,
        <Route key="l" path="/login" element={<p>login</p>} />,
      ],
      { path: '/settings' },
    );

  it('updates the profile name', async () => {
    authApi.updateProfile.mockResolvedValue({ user: { ...USER, name: 'Ada King' } });
    const user = userEvent.setup();
    renderSettings();
    const name = await screen.findByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'Ada King');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(authApi.updateProfile).toHaveBeenCalledWith({ name: 'Ada King' });
    expect(await screen.findByText('Profile updated')).toBeInTheDocument();
  });

  it('changes the password and maps a wrong current password to its field', async () => {
    authApi.changePassword.mockRejectedValueOnce(apiErr(400, 'Current password is incorrect', { code: 'INVALID_PASSWORD' })).mockResolvedValueOnce({ user: USER });
    const user = userEvent.setup();
    renderSettings();
    await user.type(await screen.findByLabelText('Current password'), 'wrong');
    await user.type(screen.getByLabelText('New password'), 'NewPassw0rd');
    await user.click(screen.getByRole('button', { name: /Change password/ }));
    expect(await screen.findByText('Current password is incorrect')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Change password/ }));
    expect(await screen.findByText('Password changed. Other sessions were signed out.')).toBeInTheDocument();
    expect(authApi.changePassword).toHaveBeenLastCalledWith({ currentPassword: 'wrong', newPassword: 'NewPassw0rd' });
  });

  it('shows which server features are configured, with setup help for the rest', async () => {
    systemApi.status.mockResolvedValue(STATUS({ ai: { configured: false, chatModel: 'gemini-3.8-flash', embeddingModel: 'gemini-embedding-2' } }));
    renderSettings();
    expect(await screen.findByText('GEMINI_API_KEY')).toBeInTheDocument();
    expect(screen.getByText('http://localhost:4000/api/github/callback')).toBeInTheDocument();
    expect(screen.getByText('GITHUB_WEBHOOK_SECRET')).toBeInTheDocument();
  });

  it('deletes the account after password confirmation', async () => {
    authApi.deleteAccount.mockResolvedValue({});
    const user = userEvent.setup();
    renderSettings();
    await user.click(await screen.findByRole('button', { name: /Delete account/ }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Password'), 'Passw0rd!');
    await user.click(within(dialog).getByRole('button', { name: 'Delete permanently' }));
    await waitFor(() => expect(authApi.deleteAccount).toHaveBeenCalledWith('Passw0rd!'));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/login/));
    expect(screen.getByText('Your account and all its data were deleted')).toBeInTheDocument();
  });
});

describe('repository insights', () => {
  const wrap = (ui) => render(<MemoryRouter>{ui}</MemoryRouter>);

  it('renders analytics from the API response', () => {
    const analytics = {
      loading: false, error: null,
      data: {
        totals: { files: 3, chunks: 9, lines: 55, bytes: 2048, repositorySizeKb: 120 },
        languages: [{ language: 'JavaScript', files: 2, lines: 45, bytes: 1500, chunks: 7 }, { language: 'Markdown', files: 1, lines: 10, bytes: 548, chunks: 2 }],
        directories: [{ name: 'src', files: 2, lines: 45 }, { name: '(root)', files: 1, lines: 10 }],
        largestFiles: [{ id: 'f2', path: 'src/server.js', lineCount: 40 }],
        lastIndexing: { mode: 'INCREMENTAL', durationMs: 4200, finishedAt: new Date().toISOString() },
        jobs: [],
      },
    };
    wrap(<AnalyticsCard repositoryId="r1" analytics={analytics} />);
    expect(screen.getByText('2.0 KB')).toBeInTheDocument();
    expect(screen.getByText('4.2 s')).toBeInTheDocument();
    expect(screen.getByText('82%')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /src\/server.js/ })).toHaveAttribute('href', '/repositories/r1/code?file=f2');
  });

  it('flags new commits on GitHub and triggers a sync', async () => {
    const onSync = vi.fn();
    const sync = {
      loading: false, error: null, reload: vi.fn(),
      data: {
        branch: 'main', indexedCommitSha: SHA, remote: { sha: 'fff0000aaaa', message: 'Fix bug' }, upToDate: false, activeJob: null, syncRequested: false,
        webhook: { configured: true, url: 'https://cc.example/api/webhooks/github', lastReceivedAt: null },
      },
    };
    wrap(<SyncCard sync={sync} onSync={onSync} />);
    expect(screen.getByText(/main has new commits/)).toBeInTheDocument();
    expect(screen.getByText('https://cc.example/api/webhooks/github')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Sync now/ }));
    expect(onSync).toHaveBeenCalled();
  });
});

describe('code explorer', () => {
  it('builds a directory tree from paths', () => {
    const tree = buildTree(FILES);
    expect([...tree.dirs.keys()]).toEqual(['src']);
    expect(tree.files.map((f) => f.name)).toEqual(['README.md']);
    expect(tree.dirs.get('src').dirs.get('auth').files[0].path).toBe('src/auth/login.js');
  });

  it('browses the tree, opens a file and sends an assistant action to the chat', async () => {
    const user = userEvent.setup();
    renderApp(
      [<Route key="c" path="/repositories/:id/code" element={<CodeExplorerPage />} />, <Route key="w" path="/repositories/:id/chat" element={<p>chat</p>} />],
      { path: '/repositories/r1/code' },
    );
    const tree = await screen.findByRole('tree', { name: 'Repository files' });
    await user.click(within(tree).getByRole('button', { name: 'src' }));
    await user.click(within(tree).getByRole('button', { name: 'auth' }));
    await user.click(within(tree).getByRole('button', { name: 'login.js' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/repositories/r1/code?file=f1');
    await screen.findByTestId('file-content');

    await user.click(screen.getByRole('button', { name: 'Select line 2' }));
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('button', { name: 'Select line 4' }));
    await user.keyboard('{/Shift}');
    await user.click(screen.getByRole('button', { name: 'Find bugs (selection)' }));
    const loc = screen.getByTestId('location').textContent;
    expect(loc).toMatch(/^\/repositories\/r1\/chat\?/);
    expect(Object.fromEntries(new URLSearchParams(loc.split('?')[1]))).toEqual({ file: 'f1', path: 'src/auth/login.js', mode: 'review', start: '2', end: '4' });
  });

  it('filters paths and runs a semantic search', async () => {
    workspaceApi.search.mockResolvedValue({ results: [{ id: 'S1', fileId: 'f2', filePath: 'src/server.js', startLine: 3, endLine: 9, symbols: ['start'] }] });
    const user = userEvent.setup();
    renderApp([<Route key="c" path="/repositories/:id/code" element={<CodeExplorerPage />} />], { path: '/repositories/r1/code' });
    const box = await screen.findByRole('textbox', { name: /Filter files/ });
    await user.type(box, 'readme');
    expect(within(screen.getByRole('list', { name: 'Matching files' })).getByText('README.md')).toBeInTheDocument();
    await user.clear(box);
    await user.type(box, 'http server{Enter}');
    expect(workspaceApi.search).toHaveBeenCalledWith('r1', 'http server', 15);
    const results = await screen.findByRole('list', { name: 'Search results' });
    await user.click(within(results).getByRole('button', { name: /src\/server.js/ }));
    expect(screen.getByTestId('location')).toHaveTextContent('?file=f2');
  });
});

describe('chat workspace additions', () => {
  const routes = [
    <Route key="a" path="/repositories/:id/chat" element={<WorkspacePage />} />,
    <Route key="b" path="/repositories/:id/chat/:conversationId" element={<WorkspacePage />} />,
  ];

  it('asks automatically when opened from the explorer with a focus and mode', async () => {
    chatApi.create.mockResolvedValue({ conversation: { id: 'c9', title: 'New conversation', updatedAt: new Date().toISOString() } });
    fetchMock.mockImplementation(sse([['done', { message: { id: 'm2', role: 'ASSISTANT', status: 'COMPLETE', content: 'ok', citations: [], commitSha: SHA } }]]));
    renderApp(routes, { path: '/repositories/r1/chat?file=f1&path=src%2Fauth%2Flogin.js&mode=review&start=2&end=4' });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ focus: { fileId: 'f1', startLine: 2, endLine: 4 }, mode: 'review' });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/repositories/r1/chat/c9'));
    await waitFor(() => expect(screen.getByText('ok')).toBeInTheDocument());
    expect(screen.getByText('Review for potential bugs: `src/auth/login.js` lines 2-4.')).toBeInTheDocument();
    expect(chatApi.create).toHaveBeenCalledTimes(1);
    expect(chatApi.get).not.toHaveBeenCalled(); // the new thread is kept in memory, not reloaded
  });

  it('renames a conversation and warns when the AI provider is not configured', async () => {
    systemApi.status.mockResolvedValue(STATUS({ ai: { configured: false, chatModel: 'x', embeddingModel: 'y' } }));
    chatApi.conversations.mockResolvedValue({ conversations: [{ id: 'c1', title: 'Old title', updatedAt: new Date().toISOString() }] });
    chatApi.rename.mockResolvedValue({ conversation: { id: 'c1', title: 'Auth flow', updatedAt: new Date().toISOString() } });
    const user = userEvent.setup();
    renderApp(routes, { path: '/repositories/r1/chat' });
    expect(await screen.findByText(/AI provider is not configured/)).toBeInTheDocument();
    const nav = screen.getAllByRole('navigation', { name: 'Conversations' })[0];
    await user.click(within(nav).getByRole('button', { name: 'Rename conversation Old title' }));
    const input = within(nav).getByRole('textbox', { name: 'Conversation title' });
    await user.clear(input);
    await user.type(input, 'Auth flow{Enter}');
    expect(chatApi.rename).toHaveBeenCalledWith('c1', 'Auth flow');
    expect(await within(nav).findByText('Auth flow')).toBeInTheDocument();
  });

  it('opens the conversation list on small screens', async () => {
    const user = userEvent.setup();
    renderApp(routes, { path: '/repositories/r1/chat' });
    await user.click(await screen.findByRole('button', { name: 'Show conversations' }));
    expect(screen.getByRole('complementary', { name: 'Conversation list' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close conversation list' }));
    expect(screen.queryByRole('complementary', { name: 'Conversation list' })).not.toBeInTheDocument();
  });

  it('builds the same default question as the server for each mode', () => {
    expect(focusQuestion({ filePath: 'a.js', startLine: 1, endLine: 3 }, 'review')).toBe('Review for potential bugs: `a.js` lines 1-3.');
    expect(focusQuestion({ filePath: 'a.js' }, 'explain')).toBe('Explain `a.js`.');
    expect(focusQuestion({ filePath: 'a.js' }, 'document')).toBe('Write documentation for `a.js`.');
  });
});
