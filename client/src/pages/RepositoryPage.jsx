import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ArrowLeft, Code2, ExternalLink, GitBranch, GitCommitHorizontal, MessagesSquare, Trash2 } from 'lucide-react';
import { Button, Card, CardHeader, EmptyState, Modal, Skeleton, StatusBadge, useToast } from '../components/ui/index.js';
import { LanguageDot } from '../components/repositories/RepositoryCard.jsx';
import { IndexingPanel } from '../components/repositories/IndexingPanel.jsx';
import { AnalyticsCard, JobHistory, SyncCard } from '../components/repositories/RepositoryInsights.jsx';
import { indexingApi, repositoriesApi } from '../api/endpoints.js';
import { useIndexingProgress } from '../hooks/useIndexingProgress.js';
import { apiError } from '../api/client.js';
import { useAsync } from '../hooks/useAsync.js';
import { formatNumber, formatSize, timeAgo } from '../lib/format.js';

function Meta({ label, children }) {
  return (
    <div>
      <dt className="label">{label}</dt>
      <dd className="mt-1 text-sm text-fg">{children}</dd>
    </div>
  );
}

export default function RepositoryPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [starting, setStarting] = useState(false);
  const { data, error, loading, reload } = useAsync(() => repositoriesApi.get(id), [id]);
  const repo = data?.repository;
  const live = useIndexingProgress(id);
  const analytics = useAsync(() => repositoriesApi.analytics(id), [id]);
  const sync = useAsync(() => repositoriesApi.syncStatus(id), [id]);
  const { reload: reloadAnalytics } = analytics;
  const { reload: reloadSync } = sync;

  // When a job finishes, refresh metadata (commit, counts) from the API.
  const lastJobStatus = useRef(null);
  useEffect(() => {
    const status = live.job?.status;
    if (lastJobStatus.current && lastJobStatus.current !== status && (status === 'COMPLETED' || status === 'FAILED')) {
      reload({ silent: true });
      reloadAnalytics({ silent: true });
      reloadSync({ silent: true });
    }
    lastJobStatus.current = status ?? null;
  }, [live.job?.status, reload, reloadAnalytics, reloadSync]);

  async function startIndexing() {
    setStarting(true);
    try {
      const { created } = await indexingApi.start(id);
      if (!created) toast('Indexing is already in progress', 'info');
      sync.reload({ silent: true });
    } catch (err) {
      toast(apiError(err).message, 'error');
    } finally {
      setStarting(false);
    }
  }

  async function remove() {
    setDeleting(true);
    try {
      await repositoriesApi.remove(id);
      toast(`${repo.fullName} removed`, 'success');
      navigate('/repositories', { replace: true });
    } catch (err) {
      toast(apiError(err).message, 'error');
      setDeleting(false);
    }
  }

  if (error) {
    return (
      <EmptyState
        className="py-24"
        title={error.status === 404 ? 'Repository not found' : 'Could not load repository'}
        description={error.status === 404 ? 'It may have been removed, or it belongs to another account.' : error.message}
        action={
          <Button as={Link} to="/repositories">
            Back to repositories
          </Button>
        }
      />
    );
  }

  return (
    <div className="px-6 py-6 lg:px-8">
      <Link to="/repositories" className="inline-flex items-center gap-1.5 text-xs text-fg-muted hover:text-fg">
        <ArrowLeft className="size-3.5" /> Repositories
      </Link>

      {loading || !repo ? (
        <Skeleton className="mt-4 h-40 rounded-xl" />
      ) : (
        <>
          <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <div className="flex items-center gap-3">
                <h1 className="text-xl font-semibold tracking-tight">{repo.fullName}</h1>
                <StatusBadge status={live.repository?.status ?? repo.status} />
              </div>
              <p className="mt-1 max-w-2xl text-sm text-fg-muted">{repo.description || 'No description'}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {repo.lastIndexedAt && repo.lastCommit && (
                <>
                  <Button as={Link} to={`/repositories/${repo.id}/code`} size="sm">
                    <Code2 className="size-3.5" /> Browse code
                  </Button>
                  <Button as={Link} to={`/repositories/${repo.id}/chat`} variant="primary" size="sm">
                    <MessagesSquare className="size-3.5" /> Ask questions
                  </Button>
                </>
              )}
              <Button as="a" href={repo.htmlUrl} target="_blank" rel="noreferrer" size="sm">
                <ExternalLink className="size-3.5" /> GitHub
              </Button>
              <Button variant="danger" size="sm" onClick={() => setConfirming(true)}>
                <Trash2 className="size-3.5" /> Remove
              </Button>
            </div>
          </div>

          <div className="mt-6">
            <IndexingPanel repository={repo} live={live} onStart={startIndexing} starting={starting} />
          </div>

          {repo.lastIndexedAt && (
            <div className="mt-6 space-y-6">
              <SyncCard sync={sync} onSync={startIndexing} syncing={starting} busy={live.job?.status === 'RUNNING' || live.job?.status === 'QUEUED'} />
              <AnalyticsCard repositoryId={repo.id} analytics={analytics} />
              <JobHistory analytics={analytics} />
            </div>
          )}

          <Card className="mt-6">
            <CardHeader title="Repository metadata" description="From GitHub; refreshed on every index run" />
            <dl className="grid grid-cols-2 gap-6 p-5 md:grid-cols-4">
              <Meta label="Language">{repo.language ? <LanguageDot language={repo.language} /> : '—'}</Meta>
              <Meta label="Default branch">
                <span className="inline-flex items-center gap-1.5 font-mono text-xs">
                  <GitBranch className="size-3.5 text-fg-faint" />
                  {repo.defaultBranch}
                </span>
              </Meta>
              <Meta label="Visibility">{repo.isPrivate ? 'Private' : 'Public'}</Meta>
              <Meta label="Embedding model">
                <span className="font-mono text-xs">{repo.embeddingModel ?? '—'}</span>
              </Meta>
              <Meta label="Size">{formatSize(repo.sizeKb)}</Meta>
              <Meta label="Files indexed">{formatNumber(live.repository?.fileCount ?? repo.fileCount)}</Meta>
              <Meta label="Code chunks">{formatNumber(live.repository?.chunkCount ?? repo.chunkCount)}</Meta>
              <Meta label="Last indexed">{repo.lastIndexedAt ? timeAgo(repo.lastIndexedAt) : 'Never'}</Meta>
              <Meta label="Conversations">{repo.conversationCount ?? 0}</Meta>
            </dl>
            {repo.lastCommit && (
              <div className="flex items-center gap-2 border-t border-line px-5 py-3 text-xs text-fg-muted">
                <GitCommitHorizontal className="size-3.5 text-fg-faint" />
                <code className="font-mono text-accent-strong">{repo.lastCommit.sha.slice(0, 7)}</code>
                <span className="truncate">{repo.lastCommit.message}</span>
                <span className="ml-auto shrink-0 text-fg-faint">
                  {repo.lastCommit.author} · {timeAgo(repo.lastCommit.date)}
                </span>
              </div>
            )}
          </Card>
        </>
      )}

      <Modal open={confirming} onClose={() => setConfirming(false)} title="Remove repository?" description="This deletes its index, conversations and messages from ContextCode. Nothing on GitHub is changed.">
        <div className="flex justify-end gap-2 p-4">
          <Button variant="ghost" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={remove} loading={deleting}>
            Remove repository
          </Button>
        </div>
      </Modal>
    </div>
  );
}
