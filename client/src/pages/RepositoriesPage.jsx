import { useMemo, useState } from 'react';
import { FolderGit2, Plus, Search } from 'lucide-react';
import { PageHeader } from '../components/layout/AppShell.jsx';
import { Button, Card, EmptyState, Input, Skeleton } from '../components/ui/index.js';
import { RepositoryCard } from '../components/repositories/RepositoryCard.jsx';
import { ImportRepositoryModal } from '../components/repositories/ImportRepositoryModal.jsx';
import { repositoriesApi } from '../api/endpoints.js';
import { useAsync } from '../hooks/useAsync.js';

export default function RepositoriesPage() {
  const [query, setQuery] = useState('');
  const [importing, setImporting] = useState(false);
  const { data, error, loading, reload } = useAsync(() => repositoriesApi.list(), []);

  const repos = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = data?.repositories ?? [];
    return q ? list.filter((r) => r.fullName.toLowerCase().includes(q)) : list;
  }, [data, query]);

  return (
    <>
      <PageHeader
        title="Repositories"
        description="Repositories you have added to ContextCode."
        actions={
          <Button variant="primary" onClick={() => setImporting(true)}>
            <Plus className="size-4" /> Add repository
          </Button>
        }
      />
      <div className="space-y-4 px-6 py-6 lg:px-8">
        {data?.repositories.length > 0 && (
          <Input icon={Search} placeholder="Filter repositories…" value={query} onChange={(e) => setQuery(e.target.value)} className="max-w-sm" aria-label="Filter repositories" />
        )}
        {error && <Card className="p-4 text-sm text-danger">{error.message}</Card>}
        {loading ? (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-36 rounded-xl" />
            ))}
          </div>
        ) : repos.length ? (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {repos.map((r) => (
              <RepositoryCard key={r.id} repo={r} />
            ))}
          </div>
        ) : (
          <Card>
            <EmptyState
              icon={query ? Search : FolderGit2}
              title={query ? 'No repositories match' : 'No repositories yet'}
              description={query ? 'Try another search term.' : 'Add one of your GitHub repositories to index it.'}
              action={
                !query && (
                  <Button variant="primary" onClick={() => setImporting(true)}>
                    <Plus className="size-4" /> Add repository
                  </Button>
                )
              }
            />
          </Card>
        )}
      </div>
      <ImportRepositoryModal open={importing} onClose={() => setImporting(false)} onImported={() => reload({ silent: true })} />
    </>
  );
}
