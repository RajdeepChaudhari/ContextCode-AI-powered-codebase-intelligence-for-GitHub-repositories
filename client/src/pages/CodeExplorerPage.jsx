import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { ArrowLeft, ChevronDown, ChevronRight, Code2, Database, FileCode2, Folder, FolderOpen, MessagesSquare, Search, Sparkles, X } from 'lucide-react';
import clsx from 'clsx';
import { Button, EmptyState, Skeleton } from '../components/ui/index.js';
import { FileViewer } from '../components/chat/FileViewer.jsx';
import { indexingApi, repositoriesApi, workspaceApi } from '../api/endpoints.js';
import { apiError } from '../api/client.js';
import { useAsync } from '../hooks/useAsync.js';
import { formatNumber } from '../lib/format.js';

/** Builds a sorted directory tree (directories first) from flat indexed paths. */
export function buildTree(files) {
  const root = { name: '', path: '', dirs: new Map(), files: [] };
  for (const f of files) {
    const parts = f.path.split('/');
    let node = root;
    parts.slice(0, -1).forEach((part, i) => {
      if (!node.dirs.has(part)) node.dirs.set(part, { name: part, path: parts.slice(0, i + 1).join('/'), dirs: new Map(), files: [] });
      node = node.dirs.get(part);
    });
    node.files.push({ ...f, name: parts.at(-1) });
  }
  return root;
}

function TreeNode({ node, depth, expanded, toggle, selectedId, onOpen }) {
  const dirs = [...node.dirs.values()].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <ul role={depth ? 'group' : 'tree'} aria-label={depth ? undefined : 'Repository files'}>
      {dirs.map((d) => {
        const open = expanded.has(d.path);
        return (
          <li key={d.path} role="treeitem" aria-expanded={open}>
            <button
              type="button"
              onClick={() => toggle(d.path)}
              className="flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left text-xs text-fg-muted hover:bg-ink-850 hover:text-fg"
              style={{ paddingLeft: 6 + depth * 12 }}
            >
              {open ? <ChevronDown className="size-3 shrink-0 text-fg-faint" /> : <ChevronRight className="size-3 shrink-0 text-fg-faint" />}
              {open ? <FolderOpen className="size-3.5 shrink-0 text-accent/80" /> : <Folder className="size-3.5 shrink-0 text-fg-faint" />}
              <span className="truncate">{d.name}</span>
            </button>
            {open && <TreeNode node={d} depth={depth + 1} expanded={expanded} toggle={toggle} selectedId={selectedId} onOpen={onOpen} />}
          </li>
        );
      })}
      {node.files.map((f) => (
        <li key={f.id} role="treeitem" aria-selected={f.id === selectedId}>
          <button
            type="button"
            onClick={() => onOpen({ fileId: f.id, filePath: f.path })}
            className={clsx(
              'flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left text-xs',
              f.id === selectedId ? 'bg-accent-soft text-fg' : 'text-fg-muted hover:bg-ink-850 hover:text-fg',
            )}
            style={{ paddingLeft: 21 + depth * 12 }}
            title={`${f.path} · ${f.lineCount} lines`}
          >
            <FileCode2 className="size-3.5 shrink-0 text-fg-faint" />
            <span className="truncate font-mono">{f.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * Code explorer: the indexed snapshot as a tree, path filter, semantic code search, the file viewer
 * with related files, and assistant actions that open the chat focused on a file or selection.
 */
export default function CodeExplorerPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const repo = useAsync(() => repositoriesApi.get(id), [id]);
  const files = useAsync(() => indexingApi.files(id), [id]);
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState(null); // { loading, q, data?, error? }
  const [expanded, setExpanded] = useState(() => new Set());
  const [target, setTarget] = useState(null);

  const fileId = params.get('file');
  const list = files.data?.files ?? [];
  const tree = useMemo(() => buildTree(list), [list]);
  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? list.filter((f) => f.path.toLowerCase().includes(q)) : null;
  }, [list, filter]);

  // The selected file lives in the URL (?file=), so links and reloads land on it.
  const viewing = fileId ? (target?.fileId === fileId ? target : { fileId, filePath: list.find((f) => f.id === fileId)?.path }) : null;

  function open(t) {
    setTarget(t);
    setParams({ file: t.fileId }, { replace: false });
    // Reveal the file's folders in the tree.
    if (t.filePath) {
      const parts = t.filePath.split('/').slice(0, -1);
      setExpanded((s) => new Set([...s, ...parts.map((_, i) => parts.slice(0, i + 1).join('/'))]));
    }
  }

  const toggle = (p) =>
    setExpanded((s) => {
      const next = new Set(s);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });

  async function runSearch(e) {
    e.preventDefault();
    const q = filter.trim();
    if (q.length < 2) return;
    setSearch({ loading: true, q });
    try {
      setSearch({ loading: false, q, data: await workspaceApi.search(id, q, 15) });
    } catch (err) {
      setSearch({ loading: false, q, error: apiError(err) });
    }
  }

  function ask(focus, mode) {
    const qs = new URLSearchParams({ file: focus.fileId, path: focus.filePath, mode });
    if (focus.startLine) qs.set('start', String(focus.startLine));
    if (focus.endLine) qs.set('end', String(focus.endLine));
    navigate(`/repositories/${id}/chat?${qs}`);
  }

  const repository = repo.data?.repository;
  if (repo.error) {
    return (
      <EmptyState
        className="py-24"
        title={repo.error.status === 404 ? 'Repository not found' : 'Could not load repository'}
        description={repo.error.message}
        action={
          <Button as={Link} to="/repositories">
            Back to repositories
          </Button>
        }
      />
    );
  }
  if (repo.loading || !repository) return <Skeleton className="m-6 h-[60vh] rounded-xl" />;
  if (!repository.lastIndexedAt) {
    return (
      <EmptyState
        className="py-24"
        icon={Database}
        title="Nothing indexed yet"
        description="The explorer shows the indexed snapshot. Index the repository first."
        action={
          <Button as={Link} to={`/repositories/${id}`} variant="primary">
            Go to repository
          </Button>
        }
      />
    );
  }

  const sidebarVisible = !viewing; // on small screens the tree and the viewer take turns

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] lg:h-dvh">
      <aside className={clsx('w-full shrink-0 flex-col border-r border-line bg-ink-900 md:flex md:w-80', sidebarVisible ? 'flex' : 'hidden')}>
        <div className="border-b border-line px-4 py-3">
          <Link to={`/repositories/${id}`} className="inline-flex items-center gap-1.5 text-[11px] text-fg-muted hover:text-fg">
            <ArrowLeft className="size-3" /> Repository
          </Link>
          <div className="mt-1 flex items-center gap-2">
            <Code2 className="size-4 text-fg-faint" />
            <h1 className="min-w-0 flex-1 truncate text-sm font-semibold" title={repository.fullName}>
              {repository.fullName}
            </h1>
          </div>
          <p className="mt-0.5 text-[11px] text-fg-faint">
            {formatNumber(list.length)} indexed files at <code className="font-mono text-accent-strong">{repository.lastCommit?.sha.slice(0, 7)}</code>
          </p>
        </div>

        <form onSubmit={runSearch} className="flex gap-2 border-b border-line p-3">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-faint" />
            <input
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setSearch(null);
              }}
              placeholder="Filter paths or describe code…"
              aria-label="Filter files or search code"
              className="h-8 w-full rounded-lg border border-line-strong bg-ink-850 pl-8 pr-7 text-xs text-fg placeholder:text-fg-faint focus:border-accent focus:outline-none"
            />
            {filter && (
              <button
                type="button"
                onClick={() => {
                  setFilter('');
                  setSearch(null);
                }}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-fg-faint hover:text-fg"
                aria-label="Clear filter"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
          <Button size="sm" type="submit" disabled={filter.trim().length < 2} loading={search?.loading} title="Semantic search over the indexed code">
            <Sparkles className="size-3.5" /> Search
          </Button>
        </form>

        <div className="min-h-0 flex-1 overflow-auto p-2">
          {search && !search.loading ? (
            search.error ? (
              <EmptyState title="Search failed" description={search.error.message} />
            ) : search.data.results.length === 0 ? (
              <EmptyState title="No matching code" description={`Nothing in the indexed snapshot is relevant to “${search.q}”.`} />
            ) : (
              <ul aria-label="Search results">
                <li className="label px-2 pb-1">Semantic matches</li>
                {search.data.results.map((r) => (
                  <li key={r.id ?? `${r.fileId}:${r.startLine}`}>
                    <button
                      type="button"
                      onClick={() => open({ fileId: r.fileId, filePath: r.filePath, startLine: r.startLine, endLine: r.endLine })}
                      className="w-full rounded-md px-2 py-1.5 text-left hover:bg-ink-850"
                    >
                      <div className="flex items-center gap-2">
                        <FileCode2 className="size-3.5 shrink-0 text-fg-faint" />
                        <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg">{r.filePath}</span>
                        <span className="font-mono text-[10.5px] text-accent-strong">
                          L{r.startLine}–{r.endLine}
                        </span>
                      </div>
                      {r.symbols?.length > 0 && <div className="truncate pl-5.5 font-mono text-[10.5px] text-fg-faint">{r.symbols.join(', ')}</div>}
                    </button>
                  </li>
                ))}
              </ul>
            )
          ) : files.loading ? (
            <div className="space-y-2 p-2">
              {Array.from({ length: 10 }, (_, i) => (
                <Skeleton key={i} className="h-4" />
              ))}
            </div>
          ) : files.error ? (
            <EmptyState title="Could not load files" description={files.error.message} />
          ) : filtered ? (
            filtered.length === 0 ? (
              <EmptyState title="No paths match" description="Press Search to look for code by meaning instead." />
            ) : (
              <ul aria-label="Matching files">
                {filtered.map((f) => (
                  <li key={f.id}>
                    <button
                      type="button"
                      onClick={() => open({ fileId: f.id, filePath: f.path })}
                      className={clsx('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-ink-850', f.id === fileId && 'bg-accent-soft')}
                    >
                      <FileCode2 className="size-3.5 shrink-0 text-fg-faint" />
                      <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg-muted">{f.path}</span>
                      <span className="text-[10.5px] text-fg-faint">{f.lineCount} lines</span>
                    </button>
                  </li>
                ))}
              </ul>
            )
          ) : (
            <TreeNode node={tree} depth={0} expanded={expanded} toggle={toggle} selectedId={fileId} onOpen={open} />
          )}
        </div>
      </aside>

      <section className={clsx('min-w-0 flex-1 flex-col', viewing ? 'flex' : 'hidden md:flex')}>
        {viewing ? (
          <FileViewer
            repositoryId={id}
            target={viewing}
            onClose={() => setParams({}, { replace: false })}
            onOpen={open}
            onExplain={ask}
          />
        ) : (
          <EmptyState
            className="h-full"
            icon={FileCode2}
            title="Select a file"
            description="Browse the tree or search the code. From a file you can ask the assistant to explain it, find bugs, document it or suggest improvements."
            action={
              <Button as={Link} to={`/repositories/${id}/chat`} variant="secondary">
                <MessagesSquare className="size-3.5" /> Open chat
              </Button>
            }
          />
        )}
      </section>
    </div>
  );
}
