import { useMemo, useState } from 'react';
import { FileCode2, Search, Sparkles } from 'lucide-react';
import clsx from 'clsx';
import { Button, EmptyState, Skeleton } from '../ui/index.js';
import { indexingApi, workspaceApi } from '../../api/endpoints.js';
import { apiError } from '../../api/client.js';
import { useAsync } from '../../hooks/useAsync.js';

/**
 * Indexed files of the repository. Type to filter by path, or press "Search code" for a
 * semantic search over the indexed snapshot (the same retrieval the chat uses).
 */
export function FilesPanel({ repositoryId, onOpen }) {
  const files = useAsync(() => indexingApi.files(repositoryId), [repositoryId]);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState(null); // { loading, error, data, q }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = files.data?.files ?? [];
    return q ? list.filter((f) => f.path.toLowerCase().includes(q)) : list;
  }, [files.data, query]);

  async function runSearch(e) {
    e.preventDefault();
    const q = query.trim();
    if (q.length < 2) return;
    setSearch({ loading: true, q });
    try {
      setSearch({ loading: false, q, data: await workspaceApi.search(repositoryId, q) });
    } catch (err) {
      setSearch({ loading: false, q, error: apiError(err) });
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <form onSubmit={runSearch} className="flex gap-2 border-b border-line p-3">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-faint" />
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSearch(null);
            }}
            placeholder="Filter files or describe code…"
            aria-label="Filter files or search code"
            className="h-8 w-full rounded-lg border border-line-strong bg-ink-850 pl-8 pr-2 text-xs text-fg placeholder:text-fg-faint focus:border-accent focus:outline-none"
          />
        </div>
        <Button size="sm" type="submit" disabled={query.trim().length < 2} loading={search?.loading}>
          <Sparkles className="size-3.5" /> Search code
        </Button>
      </form>

      <div className="min-h-0 flex-1 overflow-auto">
        {search && !search.loading ? (
          search.error ? (
            <EmptyState title="Search failed" description={search.error.message} />
          ) : search.data.results.length === 0 ? (
            <EmptyState title="No matching code" description={`Nothing in the indexed snapshot is relevant to “${search.q}”.`} />
          ) : (
            <ul className="p-2">
              <li className="label px-2 pb-1">Semantic matches</li>
              {search.data.results.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => onOpen(r)}
                    className="w-full rounded-md px-2 py-1.5 text-left hover:bg-ink-850"
                  >
                    <div className="flex items-center gap-2">
                      <FileCode2 className="size-3.5 shrink-0 text-fg-faint" />
                      <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg">{r.filePath}</span>
                      <span className="font-mono text-[10.5px] text-accent-strong">
                        L{r.startLine}–{r.endLine}
                      </span>
                    </div>
                    {r.symbols?.length > 0 && <div className="ml-5.5 truncate font-mono text-[10.5px] text-fg-faint">{r.symbols.join(', ')}</div>}
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : files.loading ? (
          <div className="space-y-2 p-3">
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} className="h-4" />
            ))}
          </div>
        ) : files.error ? (
          <EmptyState title="Could not load files" description={files.error.message} />
        ) : filtered.length === 0 ? (
          <EmptyState title="No files" description={query ? 'No indexed file path matches this filter.' : 'Nothing has been indexed yet.'} />
        ) : (
          <ul className="p-2">
            {filtered.map((f) => (
              <li key={f.id}>
                <button
                  type="button"
                  onClick={() => onOpen({ fileId: f.id, filePath: f.path })}
                  className={clsx('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-ink-850')}
                >
                  <FileCode2 className="size-3.5 shrink-0 text-fg-faint" />
                  <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg-muted">{f.path}</span>
                  <span className="text-[10.5px] text-fg-faint">{f.lineCount} lines</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
