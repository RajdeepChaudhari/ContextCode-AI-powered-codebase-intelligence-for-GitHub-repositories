import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Check, Globe, Lock, Search, Star } from 'lucide-react';
import { Button, EmptyState, Input, Modal, Skeleton, useToast } from '../ui/index.js';
import { LanguageDot } from './RepositoryCard.jsx';
import { githubApi, indexingApi, repositoriesApi } from '../../api/endpoints.js';
import { apiError } from '../../api/client.js';
import { useAsync } from '../../hooks/useAsync.js';
import { timeAgo } from '../../lib/format.js';

function RepoList({ onImported }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(null);
  const { data, error, loading, setData } = useAsync(() => githubApi.repositories(), []);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = data?.repositories ?? [];
    return q ? list.filter((r) => r.fullName.toLowerCase().includes(q) || r.description?.toLowerCase().includes(q)) : list;
  }, [data, query]);

  async function importRepo(repo) {
    setBusy(repo.githubRepoId);
    try {
      const { repository } = await repositoriesApi.import({ fullName: repo.fullName, githubAccountId: data.account.id });
      setData((d) => ({
        ...d,
        repositories: d.repositories.map((r) => (r.githubRepoId === repo.githubRepoId ? { ...r, importedId: repository.id } : r)),
      }));
      // Start indexing right away; the repository page shows live progress.
      try {
        await indexingApi.start(repository.id);
        toast(`${repo.fullName} added, indexing started`, 'success');
      } catch (err) {
        toast(`${repo.fullName} added. Indexing could not start: ${apiError(err).message}`, 'info');
      }
      onImported?.(repository);
      navigate(`/repositories/${repository.id}`);
    } catch (err) {
      toast(apiError(err).message, 'error');
    } finally {
      setBusy(null);
    }
  }

  if (error) {
    return <EmptyState title="Couldn't load your GitHub repositories" description={error.message} />;
  }

  return (
    <>
      <div className="border-b border-line p-4">
        <Input icon={Search} placeholder="Search repositories…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search repositories" autoFocus />
        {data && (
          <p className="mt-2 text-xs text-fg-faint">
            {visible.length} of {data.repositories.length} repositories · @{data.account.login}
          </p>
        )}
      </div>
      <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto" aria-label="GitHub repositories">
        {loading &&
          [0, 1, 2, 3, 4].map((i) => (
            <li key={i} className="px-5 py-4">
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="mt-2 h-3 w-2/3" />
            </li>
          ))}
        {!loading && !visible.length && (
          <li>
            <EmptyState icon={Search} title="No matching repositories" description="Try a different search term." className="py-10" />
          </li>
        )}
        {visible.map((repo) => {
          const Visibility = repo.isPrivate ? Lock : Globe;
          return (
            <li key={repo.githubRepoId} className="flex items-center gap-4 px-5 py-3.5 hover:bg-ink-850">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{repo.fullName}</p>
                {repo.description && <p className="mt-0.5 truncate text-xs text-fg-muted">{repo.description}</p>}
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-faint">
                  <LanguageDot language={repo.language} />
                  <span className="inline-flex items-center gap-1">
                    <Visibility className="size-3" /> {repo.isPrivate ? 'Private' : 'Public'}
                  </span>
                  {repo.stars > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <Star className="size-3" /> {repo.stars}
                    </span>
                  )}
                  <span>Updated {timeAgo(repo.updatedAt)}</span>
                </div>
              </div>
              {repo.importedId ? (
                <Button size="sm" variant="ghost" onClick={() => navigate(`/repositories/${repo.importedId}`)}>
                  <Check className="size-3.5 text-ok" /> Added
                </Button>
              ) : (
                <Button size="sm" onClick={() => importRepo(repo)} loading={busy === repo.githubRepoId} disabled={Boolean(busy)}>
                  Add
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function ImportRepositoryModal({ open, onClose, onImported }) {
  return (
    <Modal open={open} onClose={onClose} title="Add a repository" description="Choose a repository your GitHub account can access.">
      {open && <RepoList onImported={onImported} />}
    </Modal>
  );
}
