import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { AlertTriangle, ArrowLeft, Database, FileSearch, Files, GitCommitHorizontal, List, MessagesSquare, PanelRightClose, PanelRightOpen, RefreshCw, X } from 'lucide-react';
import clsx from 'clsx';
import { Badge, Button, EmptyState, Modal, Skeleton, StatusBadge, useToast } from '../components/ui/index.js';
import { ConversationSidebar } from '../components/chat/ConversationSidebar.jsx';
import { AssistantMessage, UserMessage } from '../components/chat/ChatMessage.jsx';
import { Composer } from '../components/chat/Composer.jsx';
import { SourcesPanel } from '../components/chat/SourcesPanel.jsx';
import { FilesPanel } from '../components/chat/FilesPanel.jsx';
import { FileViewer } from '../components/chat/FileViewer.jsx';
import { chatApi, repositoriesApi, systemApi } from '../api/endpoints.js';
import { apiError } from '../api/client.js';
import { postEventStream } from '../api/sse.js';
import { useAsync } from '../hooks/useAsync.js';

export const SUGGESTED_QUESTIONS = [
  'Explain the overall architecture of this project.',
  'How does authentication work?',
  'Where is the database configured?',
  'Walk me through the user registration flow.',
  'Which files define the API routes?',
  'How does the frontend communicate with the backend?',
  'How are errors handled?',
  'Are there any potential bugs or risky patterns?',
];

const MODE_VERBS = { review: 'Review for potential bugs:', document: 'Write documentation for', improve: 'Suggest improvements for' };
/** Mirrors the server's default question for a focus-only request (shown until the server echoes it). */
export function focusQuestion(focus, mode) {
  const range = focus.startLine ? ` lines ${focus.startLine}-${focus.endLine ?? focus.startLine}` : '';
  return `${MODE_VERBS[mode] ?? 'Explain'} \`${focus.filePath}\`${range}.`;
}

const DRAFT = 'draft';
const PENDING_USER = 'pending-user';

const RETRY_REASONS = { overloaded: 'is overloaded', rate_limited: 'is rate-limiting requests', network: 'could not be reached' };

/** Text for a server `status` event (retry or fallback) shown in the pending answer. */
export function statusNotice(data) {
  if (data?.state === 'fallback') return `"${data.from}" is unavailable right now; answering with "${data.model}" instead…`;
  if (data?.state === 'retrying') {
    const secs = Math.max(1, Math.round((data.waitMs ?? 0) / 1000));
    return `Gemini ${RETRY_REASONS[data.reason] ?? 'did not respond'}; retrying in ${secs}s (attempt ${data.attempt})…`;
  }
  return null;
}

export default function WorkspacePage() {
  const { id, conversationId } = useParams();
  const navigate = useNavigate();
  const toast = useToast();

  const repo = useAsync(() => repositoriesApi.get(id), [id]);
  const conversations = useAsync(() => chatApi.conversations(id), [id]);
  const system = useAsync(() => systemApi.status(), []);
  const repository = repo.data?.repository;
  const [params, setParams] = useSearchParams();
  const [listOpen, setListOpen] = useState(false); // conversation list overlay on small screens

  const [messages, setMessages] = useState([]);
  const [thread, setThread] = useState({ loading: false, error: null });
  const [busy, setBusy] = useState(false);
  // Side panel starts open on wide screens; on small screens it is an overlay opened on demand.
  const [panelOpen, setPanelOpen] = useState(() => typeof window === 'undefined' || window.innerWidth >= 1024);
  const [tab, setTab] = useState('sources');
  const [viewer, setViewer] = useState(null); // { fileId, filePath, startLine, endLine, commitSha }
  const [selectedId, setSelectedId] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const stream = useRef(null); // { conversationId, controller }
  // A conversation created by send() already has its messages in state: do not reload it.
  const created = useRef(null);
  const scroller = useRef(null);
  const pinToBottom = useRef(false); // next render scrolls to the newest message regardless of position

  // Load the selected conversation (unless it is the one currently streaming into state).
  useEffect(() => {
    if (created.current && created.current === conversationId) {
      created.current = null;
      return;
    }
    if (stream.current?.conversationId === conversationId) return;
    setViewer(null);
    setSelectedId(null);
    if (!conversationId) {
      setMessages([]);
      setThread({ loading: false, error: null });
      return;
    }
    let cancelled = false;
    setThread({ loading: true, error: null });
    chatApi
      .get(conversationId)
      .then((res) => {
        if (cancelled) return;
        pinToBottom.current = true;
        setMessages(res.messages);
        setSelectedId([...res.messages].reverse().find((m) => m.role === 'ASSISTANT' && m.citations.length)?.id ?? null);
        setThread({ loading: false, error: null });
      })
      .catch((err) => !cancelled && setThread({ loading: false, error: apiError(err) }));
    return () => {
      cancelled = true;
    };
  }, [conversationId]);

  // Stop any in-flight answer when leaving the page.
  useEffect(() => () => stream.current?.controller?.abort(), []);

  // Keep the newest content in view while the user is near the bottom.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return; // still showing the loading skeleton: keep the pin for when the thread mounts
    if (pinToBottom.current || el.scrollHeight - el.scrollTop - el.clientHeight < 160) el.scrollTop = el.scrollHeight;
    pinToBottom.current = false;
  }, [messages, repository, thread.loading]);

  const patchDraft = (fn) => setMessages((list) => list.map((m) => (m.id === DRAFT ? fn(m) : m)));

  const send = useCallback(
    async ({ content, focus, mode }) => {
      if (stream.current) return false;
      let cid = conversationId;
      try {
        if (!cid) {
          const { conversation } = await chatApi.create(id);
          cid = conversation.id;
          created.current = cid;
          stream.current = { conversationId: cid };
          conversations.setData((d) => ({ conversations: [conversation, ...(d?.conversations ?? [])] }));
          navigate(`/repositories/${id}/chat/${cid}`);
        }
      } catch (err) {
        toast(apiError(err).message, 'error');
        return false;
      }

      const controller = new AbortController();
      stream.current = { conversationId: cid, controller };
      setBusy(true);
      pinToBottom.current = true;
      setMessages((list) => [
        ...list,
        { id: PENDING_USER, role: 'USER', status: 'COMPLETE', content: content ?? focusQuestion(focus, mode), focus: focus ?? null, mode },
        { id: DRAFT, role: 'ASSISTANT', status: 'STREAMING', content: '', citations: [] },
      ]);

      let accepted = true;
      try {
        const body = { content, focus: focus && { fileId: focus.fileId, startLine: focus.startLine, endLine: focus.endLine }, mode: mode && mode !== 'explain' ? mode : undefined };
        await postEventStream(chatApi.messagesUrl(cid), body, {
          signal: controller.signal,
          onEvent(event, data) {
            if (event === 'start') {
              setMessages((list) => list.map((m) => (m.id === PENDING_USER ? data.userMessage : m)));
              patchDraft((m) => ({ ...m, commitSha: data.commitSha, insufficientEvidence: data.insufficientEvidence }));
            } else if (event === 'status') {
              // Real server-side state (a retry or a switch to the fallback model), not fake progress.
              patchDraft((m) => ({ ...m, notice: statusNotice(data) }));
            } else if (event === 'delta') {
              patchDraft((m) => ({ ...m, content: m.content + data.text, notice: null }));
            } else if (event === 'citations') {
              patchDraft((m) => ({ ...m, citations: data.citations, relatedFiles: data.relatedFiles }));
            } else if (event === 'done') {
              setMessages((list) => list.map((m) => (m.id === DRAFT ? data.message : m)));
              if (data.message.citations.length) setSelectedId(data.message.id);
            } else if (event === 'error') {
              setMessages((list) =>
                list.map((m) => (m.id === DRAFT ? (data.assistantMessage ?? { ...m, status: 'ERROR', error: { code: data.code, message: data.message } }) : m)),
              );
            }
          },
        });
        // Connection closed without a final event (network drop): keep what arrived.
        patchDraft((m) => ({ ...m, id: `local-${Date.now()}`, status: 'INCOMPLETE' }));
      } catch (err) {
        if (err.name === 'AbortError') {
          patchDraft((m) => ({ ...m, id: `local-${Date.now()}`, status: 'INCOMPLETE' }));
        } else {
          // Rejected before streaming (not indexed, rate limited, …): nothing was stored.
          accepted = false;
          setMessages((list) => list.filter((m) => m.id !== DRAFT && m.id !== PENDING_USER));
          toast(err.message, 'error');
        }
      } finally {
        stream.current = null;
        setBusy(false);
        conversations.reload({ silent: true });
      }
      return accepted;
    },
    [conversationId, id, navigate, toast, conversations],
  );

  const stop = () => stream.current?.controller?.abort();

  // Deep link from the code explorer: /chat?file=<id>&path=…&start=&end=&mode= asks once, then clears the params.
  const deepLinked = useRef(false);
  const indexedReady = Boolean(repository?.lastIndexedAt && repository?.lastCommit);
  useEffect(() => {
    const fileId = params.get('file');
    if (!fileId || deepLinked.current || !indexedReady || conversationId) return;
    deepLinked.current = true;
    const num = (k) => (params.get(k) ? Number(params.get(k)) : undefined);
    const focus = { fileId, filePath: params.get('path') ?? 'file', startLine: num('start'), endLine: num('end') };
    const mode = params.get('mode') ?? 'explain';
    setParams({}, { replace: true });
    send({ focus, mode });
  }, [params, setParams, indexedReady, conversationId, send]);

  async function rename(c, title) {
    try {
      const { conversation } = await chatApi.rename(c.id, title);
      conversations.setData((d) => ({ conversations: d.conversations.map((x) => (x.id === c.id ? { ...x, ...conversation } : x)) }));
    } catch (err) {
      toast(apiError(err).message, 'error');
    }
  }

  function openCitation(target, commitSha) {
    setViewer({ ...target, commitSha });
    setPanelOpen(true);
  }

  async function confirmDelete() {
    const c = deleting;
    try {
      await chatApi.remove(c.id);
      conversations.setData((d) => ({ conversations: d.conversations.filter((x) => x.id !== c.id) }));
      toast('Conversation deleted', 'success');
      if (c.id === conversationId) navigate(`/repositories/${id}/chat`, { replace: true });
    } catch (err) {
      toast(apiError(err).message, 'error');
    } finally {
      setDeleting(null);
    }
  }

  function retry(index) {
    const question = [...messages.slice(0, index)].reverse().find((m) => m.role === 'USER');
    if (question) send(question.focus ? { content: question.content, focus: question.focus, mode: question.mode } : { content: question.content });
  }

  if (repo.error) {
    return (
      <EmptyState
        className="py-24"
        title={repo.error.status === 404 ? 'Repository not found' : 'Could not load repository'}
        description={repo.error.status === 404 ? 'It may have been removed, or it belongs to another account.' : repo.error.message}
        action={
          <Button as={Link} to="/repositories">
            Back to repositories
          </Button>
        }
      />
    );
  }
  if (repo.loading || !repository) return <Skeleton className="m-6 h-[60vh] rounded-xl" />;

  const indexed = Boolean(repository.lastIndexedAt && repository.lastCommit);
  if (!indexed) {
    return (
      <EmptyState
        className="py-24"
        icon={Database}
        title="Index this repository first"
        description={
          repository.status === 'QUEUED' || repository.status === 'INDEXING'
            ? 'Indexing is in progress. Questions can be asked as soon as the first index completes.'
            : 'ContextCode answers only from indexed code. Start indexing on the repository page.'
        }
        action={
          <Button as={Link} to={`/repositories/${id}`} variant="primary">
            Go to repository
          </Button>
        }
      />
    );
  }

  const selected = messages.find((m) => m.id === selectedId) ?? null;
  const conversation = conversations.data?.conversations.find((c) => c.id === conversationId);
  const reindexing = repository.status === 'QUEUED' || repository.status === 'INDEXING';
  const aiMissing = system.data && !system.data.ai.configured;
  const sidebar = (
    <ConversationSidebar
      repositoryId={id}
      conversations={conversations.data?.conversations ?? []}
      loading={conversations.loading}
      error={conversations.error}
      activeId={conversationId}
      disabled={busy}
      onNew={() => {
        setListOpen(false);
        navigate(`/repositories/${id}/chat`);
      }}
      onNavigate={() => setListOpen(false)}
      onDelete={setDeleting}
      onRename={rename}
    />
  );

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] lg:h-dvh">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-line bg-ink-900 md:flex">
        <div className="border-b border-line px-4 py-3">
          <Link to={`/repositories/${id}`} className="inline-flex items-center gap-1.5 text-[11px] text-fg-muted hover:text-fg">
            <ArrowLeft className="size-3" /> Repository
          </Link>
          <h1 className="mt-1 truncate text-sm font-semibold" title={repository.fullName}>
            {repository.fullName}
          </h1>
        </div>
        {sidebar}
      </aside>

      {listOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setListOpen(false)} />
          <aside className="relative flex h-full w-72 flex-col border-r border-line bg-ink-900 animate-fade-in" aria-label="Conversation list">
            <div className="flex items-center gap-2 border-b border-line px-4 py-3">
              <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{repository.fullName}</h2>
              <button onClick={() => setListOpen(false)} className="rounded p-1 text-fg-faint hover:text-fg" aria-label="Close conversation list">
                <X className="size-4" />
              </button>
            </div>
            {sidebar}
          </aside>
        </div>
      )}

      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-4">
          <Button variant="ghost" size="icon" className="md:hidden" onClick={() => setListOpen(true)} aria-label="Show conversations">
            <List className="size-4" />
          </Button>
          <MessagesSquare className="hidden size-4 text-fg-faint md:block" />
          <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{conversation?.title ?? 'New conversation'}</h2>
          <span className="hidden items-center gap-1.5 text-[11px] text-fg-muted sm:inline-flex" title="Answers are grounded in this indexed snapshot">
            <GitCommitHorizontal className="size-3.5 text-fg-faint" />
            <code className="font-mono text-accent-strong">{repository.lastCommit.sha.slice(0, 7)}</code>
            {repository.indexedBranch && <span>on {repository.indexedBranch}</span>}
          </span>
          {reindexing && <StatusBadge status={repository.status} />}
          <Button variant="ghost" size="icon" onClick={() => setPanelOpen((v) => !v)} aria-label={panelOpen ? 'Hide side panel' : 'Show side panel'}>
            {panelOpen ? <PanelRightClose className="size-4" /> : <PanelRightOpen className="size-4" />}
          </Button>
        </header>

        {aiMissing && (
          <p role="alert" className="flex items-center gap-2 border-b border-warn/20 bg-warn/10 px-4 py-1.5 text-[11px] text-warn">
            <AlertTriangle className="size-3.5 shrink-0" /> The AI provider is not configured on the server (GEMINI_API_KEY), so questions cannot be answered. History stays readable.
          </p>
        )}

        {reindexing && (
          <p className="flex items-center gap-2 border-b border-line bg-accent-soft px-4 py-1.5 text-[11px] text-accent-strong">
            <RefreshCw className="size-3.5" /> Re-indexing in progress. Answers use the last completed snapshot ({repository.lastCommit.sha.slice(0, 7)}) until it finishes.
          </p>
        )}

        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl space-y-6 px-4 py-6">
            {thread.loading ? (
              <div className="space-y-4">
                <Skeleton className="ml-auto h-10 w-2/3" />
                <Skeleton className="h-28" />
              </div>
            ) : thread.error ? (
              <EmptyState
                title={thread.error.status === 404 ? 'Conversation not found' : 'Could not load conversation'}
                description={thread.error.message}
                action={
                  <Button as={Link} to={`/repositories/${id}/chat`}>
                    Start a new conversation
                  </Button>
                }
              />
            ) : messages.length === 0 ? (
              <div className="pt-10 text-center">
                <div className="mx-auto grid size-11 place-items-center rounded-xl border border-accent/30 bg-accent-soft">
                  <FileSearch className="size-5 text-accent-strong" />
                </div>
                <h3 className="mt-4 text-base font-semibold">Ask about {repository.name}</h3>
                <p className="mx-auto mt-1 max-w-md text-sm text-fg-muted">
                  Answers are generated from {repository.fileCount} indexed files and cite the exact lines they rely on.
                </p>
                <div className="mt-6 grid gap-2 text-left sm:grid-cols-2">
                  {SUGGESTED_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      disabled={busy}
                      onClick={() => send({ content: q })}
                      className="rounded-lg border border-line bg-ink-900 px-3 py-2.5 text-xs text-fg-muted transition-colors hover:border-line-strong hover:text-fg disabled:opacity-50"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m, i) =>
                m.role === 'USER' ? (
                  <UserMessage key={m.id} message={m} />
                ) : (
                  <AssistantMessage
                    key={m.id}
                    message={m}
                    selected={m.id === selectedId}
                    onSelect={(msg) => {
                      setSelectedId(msg.id);
                      setViewer(null);
                      setTab('sources');
                      setPanelOpen(true);
                    }}
                    onCite={(c) => {
                      setSelectedId(m.id);
                      openCitation(c, m.commitSha);
                    }}
                    onRetry={m.status === 'ERROR' && !busy && i === messages.length - 1 ? () => retry(i) : undefined}
                  />
                ),
              )
            )}
          </div>
        </div>

        <div className="shrink-0 px-4 pb-4">
          <div className="mx-auto max-w-3xl">
            <Composer onSend={send} onStop={stop} busy={busy} disabled={thread.loading || Boolean(thread.error)} placeholder={`Ask about ${repository.fullName}…`} />
            <p className="mt-1.5 text-center text-[10.5px] text-fg-faint">Answers come from the indexed code only and can still be wrong. Check the cited lines.</p>
          </div>
        </div>
      </section>

      {panelOpen && (
        <aside className="fixed inset-0 z-40 flex flex-col bg-ink-950 lg:static lg:z-auto lg:w-[440px] lg:shrink-0 lg:border-l lg:border-line lg:bg-ink-900">
          {viewer ? (
            <FileViewer
              repositoryId={id}
              target={viewer}
              commitSha={viewer.commitSha}
              busy={busy}
              onClose={() => setViewer(null)}
              onOpen={(t) => setViewer({ ...t, commitSha: null })}
              onExplain={(focus, mode) => send({ focus, mode })}
            />
          ) : (
            <>
              <div className="flex items-center gap-1 border-b border-line px-2 py-1.5" role="tablist">
                {[
                  ['sources', 'Sources', FileSearch],
                  ['files', 'Files', Files],
                ].map(([key, label, Icon]) => (
                  <button
                    key={key}
                    role="tab"
                    aria-selected={tab === key}
                    onClick={() => setTab(key)}
                    className={clsx(
                      'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs',
                      tab === key ? 'bg-ink-800 text-fg' : 'text-fg-muted hover:text-fg',
                    )}
                  >
                    <Icon className="size-3.5" /> {label}
                    {key === 'sources' && selected?.citations?.length > 0 && <Badge tone="accent">{selected.citations.length}</Badge>}
                  </button>
                ))}
                <Button variant="ghost" size="icon" className="ml-auto lg:hidden" onClick={() => setPanelOpen(false)} aria-label="Close panel">
                  <PanelRightClose className="size-4" />
                </Button>
              </div>
              <div className="min-h-0 flex-1 overflow-auto">
                {tab === 'sources' ? (
                  <SourcesPanel message={selected} onOpen={(c) => openCitation(c, selected?.commitSha)} />
                ) : (
                  <FilesPanel repositoryId={id} onOpen={(t) => setViewer({ ...t, commitSha: null })} />
                )}
              </div>
            </>
          )}
        </aside>
      )}

      <Modal open={Boolean(deleting)} onClose={() => setDeleting(null)} title="Delete conversation?" description={deleting ? `“${deleting.title}” and its messages will be removed.` : ''}>
        <div className="flex justify-end gap-2 p-4">
          <Button variant="ghost" onClick={() => setDeleting(null)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={confirmDelete}>
            Delete
          </Button>
        </div>
      </Modal>
    </div>
  );
}
