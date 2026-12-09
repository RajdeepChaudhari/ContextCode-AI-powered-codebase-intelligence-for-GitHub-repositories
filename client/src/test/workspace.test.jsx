import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router';
import { renderApp, USER } from './utils.jsx';
import WorkspacePage from '../pages/WorkspacePage.jsx';
import { linkCitations } from '../components/chat/Markdown.jsx';
import { authApi, chatApi, indexingApi, repositoriesApi, workspaceApi } from '../api/endpoints.js';

vi.mock('../api/endpoints.js', () => ({
  authApi: { me: vi.fn() },
  repositoriesApi: { get: vi.fn() },
  indexingApi: { files: vi.fn() },
  chatApi: {
    conversations: vi.fn(),
    create: vi.fn(),
    get: vi.fn(),
    remove: vi.fn(),
    messagesUrl: (id) => `/api/conversations/${id}/messages`,
  },
  workspaceApi: { file: vi.fn(), related: vi.fn(), search: vi.fn() },
}));

const SHA = 'abc1234def5678abc1234def5678abc1234def56';
const repo = (over = {}) => ({
  id: 'r1', name: 'store', fullName: 'octo/store', status: 'READY', defaultBranch: 'main', indexedBranch: 'main',
  fileCount: 12, lastIndexedAt: '2026-12-08T10:00:00Z', lastCommit: { sha: SHA, message: 'm', author: 'a', date: '2026-12-08T10:00:00Z' }, ...over,
});
const FILE_CONTENT = 'import x from "y";\nexport async function login(email, password) {\n  const user = await find(email);\n  return check(user, password);\n}\n';
const citation = {
  key: 'S1:2-4', sourceId: 'S1', repository: 'octo/store', filePath: 'src/auth/login.js', fileId: 'f1', language: 'javascript',
  startLine: 2, endLine: 4, excerpt: FILE_CONTENT.split('\n').slice(1, 4).join('\n'), excerptTruncated: false, commitSha: SHA, chunkIds: ['c1'], symbols: ['login'], similarity: 0.8,
};
const assistant = (over = {}) => ({
  id: 'm2', role: 'ASSISTANT', status: 'COMPLETE', content: 'Login is handled by `login` [S1:2-4].', createdAt: '2026-12-08T10:00:00Z',
  commitSha: SHA, stale: false, citations: [citation], relatedFiles: [], focus: null, model: 'gemini-3.8-flash', insufficientEvidence: false, truncated: false, error: null, ...over,
});
const userMsg = (content, over = {}) => ({ id: 'm1', role: 'USER', status: 'COMPLETE', content, focus: null, citations: [], ...over });

/** A fetch Response streaming the given SSE events. `hold` keeps it open; abort errors it. */
function sse(events, { hold = false, status = 200, json } = {}) {
  if (json) return () => Promise.resolve(new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } }));
  return (_url, init) => {
    const enc = new TextEncoder();
    const body = new ReadableStream({
      start(c) {
        for (const [event, data] of events) c.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        if (!hold) c.close();
        init?.signal?.addEventListener('abort', () => c.error(new DOMException('The operation was aborted.', 'AbortError')));
      },
    });
    return Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
  };
}

const routes = [
  <Route key="a" path="/repositories/:id/chat" element={<WorkspacePage />} />,
  <Route key="b" path="/repositories/:id/chat/:conversationId" element={<WorkspacePage />} />,
];

let fetchMock;
beforeEach(() => {
  vi.clearAllMocks();
  authApi.me.mockResolvedValue({ user: USER });
  repositoriesApi.get.mockResolvedValue({ repository: repo() });
  chatApi.conversations.mockResolvedValue({ conversations: [] });
  chatApi.create.mockResolvedValue({ conversation: { id: 'c1', title: 'New conversation', updatedAt: '2026-12-08T10:00:00Z' } });
  indexingApi.files.mockResolvedValue({ files: [{ id: 'f1', path: 'src/auth/login.js', lineCount: 5 }] });
  workspaceApi.file.mockResolvedValue({ file: { id: 'f1', path: 'src/auth/login.js', content: FILE_CONTENT, commitSha: SHA, stale: false } });
  workspaceApi.related.mockResolvedValue({ related: [] });
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('chat workspace', () => {
  it('asks the user to index first when there is no snapshot', async () => {
    repositoriesApi.get.mockResolvedValue({ repository: repo({ lastIndexedAt: null, lastCommit: null, status: 'PENDING' }) });
    renderApp(routes, { path: '/repositories/r1/chat' });
    expect(await screen.findByText('Index this repository first')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('streams an answer from a suggested question, then shows validated citations', async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(
      sse([
        ['start', { conversationId: 'c1', userMessage: userMsg('How does authentication work?'), commitSha: SHA, sources: [], insufficientEvidence: false }],
        ['delta', { text: 'Login is handled ' }],
        ['delta', { text: 'by `login` [S1:2-4].' }],
        ['citations', { citations: [citation], relatedFiles: [] }],
        ['done', { message: assistant() }],
      ]),
    );
    renderApp(routes, { path: '/repositories/r1/chat' });
    await user.click(await screen.findByRole('button', { name: 'How does authentication work?' }));

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/repositories/r1/chat/c1'));
    expect(chatApi.create).toHaveBeenCalledWith('r1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/conversations/c1/messages');
    expect(JSON.parse(init.body)).toEqual({ content: 'How does authentication work?' });

    const answer = await screen.findByTestId('assistant-message');
    const chip = await within(answer).findByRole('button', { name: 'login.js:2-4' });
    expect(within(answer).getByText('1 source cited')).toBeInTheDocument();
    // Sources panel shows the exact excerpt and the commit.
    const panel = screen.getByRole('tab', { name: /Sources/ });
    expect(panel).toHaveAttribute('aria-selected', 'true');
    const footer = screen.getByText('@ abc1234').parentElement;
    expect(footer).toHaveTextContent('octo/store');
    expect(footer).toHaveTextContent('S1');

    // Clicking the citation opens the file with the cited lines highlighted.
    await user.click(chip);
    const content = await screen.findByTestId('file-content');
    const highlighted = [...content.querySelectorAll('[data-highlighted]')].map((el) => Number(el.dataset.line));
    expect(highlighted).toEqual([2, 3, 4]);
    expect(workspaceApi.file).toHaveBeenCalledWith('r1', 'f1');
  });

  it('renders model Markdown without raw HTML, scripts, unsafe links or remote images', async () => {
    chatApi.get.mockResolvedValue({
      conversation: { id: 'c1' },
      messages: [
        userMsg('q'),
        assistant({
          content: 'Hi <script>window.__pwned = 1</script><img src=x onerror="window.__pwned=2"> [click](javascript:alert(1)) ![t](https://tracker.example/p.png) [docs](https://example.com)',
          citations: [],
        }),
      ],
    });
    renderApp(routes, { path: '/repositories/r1/chat/c1' });
    const answer = await screen.findByTestId('assistant-message');
    expect(answer.querySelector('script')).toBeNull();
    expect(answer.querySelector('img')).toBeNull();
    expect(window.__pwned).toBeUndefined();
    const click = within(answer).getByText('click').closest('a');
    expect(click?.getAttribute('href') ?? '').not.toMatch(/javascript/i);
    expect(within(answer).getByRole('link', { name: 'docs' })).toHaveAttribute('rel', 'noopener noreferrer nofollow');
  });

  it('keeps the question and shows the reason when the server rejects it before streaming', async () => {
    const user = userEvent.setup();
    chatApi.get.mockResolvedValue({ conversation: { id: 'c1' }, messages: [] });
    fetchMock.mockImplementation(sse([], { status: 429, json: { error: { code: 'EMBEDDING_RATE_LIMITED', message: 'Gemini rate limit reached.' } } }));
    renderApp(routes, { path: '/repositories/r1/chat/c1' });
    const box = await screen.findByRole('textbox', { name: /Ask a question/ });
    await user.type(box, 'Where is the DB configured?{Enter}');
    expect(await screen.findByText('Gemini rate limit reached.')).toBeInTheDocument();
    expect(box).toHaveValue('Where is the DB configured?');
    expect(screen.queryByTestId('assistant-message')).not.toBeInTheDocument();
  });

  it('shows Gemini failures inline with a retry', async () => {
    const user = userEvent.setup();
    chatApi.get.mockResolvedValue({ conversation: { id: 'c1' }, messages: [] });
    fetchMock.mockImplementationOnce(
      sse([
        ['start', { conversationId: 'c1', userMessage: userMsg('Explain errors'), commitSha: SHA, sources: [], insufficientEvidence: false }],
        ['citations', { citations: [], relatedFiles: [] }],
        ['error', { code: 'GENERATION_FAILED', message: 'The AI request failed. Please try again.', assistantMessage: assistant({ id: 'e1', status: 'ERROR', content: '', citations: [], error: { code: 'GENERATION_FAILED', message: 'The AI request failed. Please try again.' } }) }],
      ]),
    );
    renderApp(routes, { path: '/repositories/r1/chat/c1' });
    await user.type(await screen.findByRole('textbox', { name: /Ask a question/ }), 'Explain errors{Enter}');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The AI request failed. Please try again.');

    fetchMock.mockImplementationOnce(sse([['start', { conversationId: 'c1', userMessage: userMsg('Explain errors', { id: 'm3' }), commitSha: SHA, sources: [] }], ['done', { message: assistant({ id: 'm4' }) }]]));
    await user.click(within(alert).getByRole('button', { name: /Retry/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ content: 'Explain errors' });
  });

  it('shows server retries and model fallbacks while waiting, then the answer', async () => {
    const user = userEvent.setup();
    chatApi.get.mockResolvedValue({ conversation: { id: 'c1' }, messages: [] });
    fetchMock.mockImplementationOnce(
      sse(
        [
          ['start', { conversationId: 'c1', userMessage: userMsg('Explain auth'), commitSha: SHA, sources: [], insufficientEvidence: false }],
          ['status', { type: 'status', state: 'fallback', from: 'gemini-3.8-flash', model: 'gemini-3.5-flash-lite', reason: 'GENERATION_QUOTA_EXHAUSTED' }],
        ],
        { hold: true },
      ),
    );
    renderApp(routes, { path: '/repositories/r1/chat/c1' });
    await user.type(await screen.findByRole('textbox', { name: /Ask a question/ }), 'Explain auth{Enter}');
    const answer = await screen.findByTestId('assistant-message');
    expect(await within(answer).findByRole('status')).toHaveTextContent('"gemini-3.8-flash" is unavailable right now; answering with "gemini-3.5-flash-lite" instead…');
  });

  it('stops a streaming answer and keeps the partial text', async () => {
    const user = userEvent.setup();
    chatApi.get.mockResolvedValue({ conversation: { id: 'c1' }, messages: [] });
    fetchMock.mockImplementation(sse([['start', { conversationId: 'c1', userMessage: userMsg('Long one'), commitSha: SHA, sources: [] }], ['delta', { text: 'Partial answer' }]], { hold: true }));
    renderApp(routes, { path: '/repositories/r1/chat/c1' });
    await user.type(await screen.findByRole('textbox', { name: /Ask a question/ }), 'Long one{Enter}');
    expect(await screen.findByText('Partial answer')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Stop generating' }));
    expect(await screen.findByText('Stopped before the answer finished.')).toBeInTheDocument();
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
  });

  it('explains a line selection from the file viewer', async () => {
    const user = userEvent.setup();
    chatApi.get.mockResolvedValue({ conversation: { id: 'c1' }, messages: [] });
    fetchMock.mockImplementation(sse([['start', { conversationId: 'c1', userMessage: userMsg('Explain', { focus: { fileId: 'f1', filePath: 'src/auth/login.js', startLine: 2, endLine: 4 } }), commitSha: SHA, sources: [] }], ['done', { message: assistant() }]]));
    renderApp(routes, { path: '/repositories/r1/chat/c1' });
    await user.click(await screen.findByRole('tab', { name: /Files/ }));
    await user.click(await screen.findByRole('button', { name: /src\/auth\/login\.js/ }));
    await user.click(await screen.findByRole('button', { name: 'Select line 2' }));
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('button', { name: 'Select line 4' }));
    await user.keyboard('{/Shift}');
    expect(screen.getByText('Selected lines 2–4')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Explain selection/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ focus: { fileId: 'f1', startLine: 2, endLine: 4 } });
  });

  it('lists conversations, flags stale answers and deletes a conversation', async () => {
    const user = userEvent.setup();
    chatApi.conversations.mockResolvedValue({ conversations: [{ id: 'c1', title: 'Auth questions', updatedAt: '2026-12-08T10:00:00Z' }] });
    chatApi.get.mockResolvedValue({ conversation: { id: 'c1' }, messages: [userMsg('q'), assistant({ stale: true })] });
    chatApi.remove.mockResolvedValue({});
    renderApp(routes, { path: '/repositories/r1/chat/c1' });
    expect(await screen.findByText(/Based on an older snapshot \(abc1234\)/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete conversation Auth questions' }));
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(chatApi.remove).toHaveBeenCalledWith('c1'));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/repositories\/r1\/chat$/));
    expect(screen.queryByText('Auth questions')).not.toBeInTheDocument();
  });
});

describe('citation linking', () => {
  it('links markers in prose only', () => {
    expect(linkCitations('See [S1] and [S2:3-9]. `a[S1]` ```\n[S1]\n```')).toBe('See [S1](#cite-S1) and [S2:3-9](#cite-S2:3-9). `a[S1]` ```\n[S1]\n```');
  });
});
