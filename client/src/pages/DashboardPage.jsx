import { useState } from 'react';
import { Link } from 'react-router';
import { Activity, ArrowRight, Boxes, FileCode, FolderGit2, MessageSquare, Plus, RefreshCw } from 'lucide-react';
import { PageHeader } from '../components/layout/AppShell.jsx';
import { Button, Card, CardHeader, EmptyState, GitHubIcon, Skeleton, StatusBadge } from '../components/ui/index.js';
import { RepositoryCard } from '../components/repositories/RepositoryCard.jsx';
import { ImportRepositoryModal } from '../components/repositories/ImportRepositoryModal.jsx';
import { dashboardApi, githubApi } from '../api/endpoints.js';
import { useAsync } from '../hooks/useAsync.js';
import { useAuth } from '../context/AuthContext.jsx';
import { formatNumber, timeAgo } from '../lib/format.js';

function Stat({ icon: Icon, label, value, sub }) {
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between">
        <p className="label">{label}</p>
        <Icon className="size-4 text-fg-faint" aria-hidden />
      </div>
      <p className="mt-3 text-2xl font-semibold tabular-nums tracking-tight">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-fg-faint">{sub}</p>}
    </Card>
  );
}

function ConnectGitHubBanner() {
  return (
    <Card className="relative overflow-hidden p-6">
      <div className="grid-bg absolute inset-0 opacity-30" />
      <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-4">
          <div className="grid size-11 shrink-0 place-items-center rounded-xl border border-line-strong bg-ink-850">
            <GitHubIcon className="size-5" />
          </div>
          <div>
            <h2 className="font-semibold">Connect your GitHub account</h2>
            <p className="mt-1 max-w-lg text-sm text-fg-muted">
              ContextCode reads your repositories through GitHub OAuth. Your token is encrypted on the server and never sent to the browser or the AI model.
            </p>
          </div>
        </div>
        <Button as="a" href={githubApi.connectUrl} variant="primary">
          <GitHubIcon className="size-4" /> Connect GitHub
        </Button>
      </div>
    </Card>
  );
}

function ActivityFeed({ activity }) {
  if (!activity.length) {
    return <EmptyState icon={Activity} title="No indexing activity yet" description="Indexing jobs appear here with their progress and outcome." className="py-10" />;
  }
  return (
    <ul className="divide-y divide-line">
      {activity.map((job) => (
        <li key={job.id} className="flex items-center gap-3 px-5 py-3">
          <div className="min-w-0 flex-1">
            <Link to={`/repositories/${job.repository.id}`} className="block truncate text-sm font-medium hover:text-accent-strong">
              {job.repository.fullName}
            </Link>
            <p className="truncate text-xs text-fg-faint">
              {job.mode === 'INCREMENTAL' ? 'Incremental' : 'Full'} index · {job.processedFiles}/{job.totalFiles} files · {timeAgo(job.createdAt)}
              {job.error && <span className="text-danger"> · {job.error}</span>}
            </p>
          </div>
          <StatusBadge status={job.status} />
        </li>
      ))}
    </ul>
  );
}

export default function DashboardPage() {
  const { user } = useAuth();
  const [importing, setImporting] = useState(false);
  const { data, error, loading, reload } = useAsync(() => dashboardApi.get(), []);
  const s = data?.stats;

  return (
    <>
      <PageHeader
        title={`Good to see you, ${user.name.split(' ')[0]}`}
        description="Your repositories, indexing activity and usage at a glance."
        actions={
          <>
            <Button variant="ghost" size="icon" onClick={() => reload()} aria-label="Refresh dashboard">
              <RefreshCw className="size-4" />
            </Button>
            <Button variant="primary" onClick={() => setImporting(true)} disabled={!s?.githubAccounts}>
              <Plus className="size-4" /> Add repository
            </Button>
          </>
        }
      />

      <div className="space-y-6 px-6 py-6 lg:px-8">
        {error && (
          <Card className="flex items-center justify-between p-4 text-sm text-danger">
            {error.message}
            <Button size="sm" onClick={() => reload()}>
              Retry
            </Button>
          </Card>
        )}

        {!loading && s && !s.githubAccounts && <ConnectGitHubBanner />}

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {loading && !data
            ? [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[104px] rounded-xl" />)
            : s && (
                <>
                  <Stat icon={FolderGit2} label="Repositories" value={s.repositories} sub={`${s.readyRepositories} ready to chat`} />
                  <Stat icon={FileCode} label="Files indexed" value={formatNumber(s.filesIndexed)} />
                  <Stat icon={Boxes} label="Code chunks" value={formatNumber(s.chunksIndexed)} sub="embedded in pgvector" />
                  <Stat icon={MessageSquare} label="Questions" value={formatNumber(s.questionsThisWeek)} sub={`this week · ${s.conversations} conversations`} />
                </>
              )}
        </div>

        <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
          <section aria-labelledby="recent-heading">
            <div className="mb-3 flex items-center justify-between">
              <h2 id="recent-heading" className="text-sm font-semibold">
                Recently accessed
              </h2>
              <Link to="/repositories" className="inline-flex items-center gap-1 text-xs text-fg-muted hover:text-fg">
                All repositories <ArrowRight className="size-3" />
              </Link>
            </div>
            {loading && !data ? (
              <div className="grid gap-3 md:grid-cols-2">
                {[0, 1].map((i) => (
                  <Skeleton key={i} className="h-36 rounded-xl" />
                ))}
              </div>
            ) : data?.recentRepositories.length ? (
              <div className="grid gap-3 md:grid-cols-2">
                {data.recentRepositories.map((r) => (
                  <RepositoryCard key={r.id} repo={r} />
                ))}
              </div>
            ) : (
              <Card>
                <EmptyState
                  icon={FolderGit2}
                  title="No repositories yet"
                  description={s?.githubAccounts ? 'Add a repository from GitHub to index it and start asking questions.' : 'Connect GitHub first, then add a repository.'}
                  action={
                    s?.githubAccounts ? (
                      <Button variant="primary" onClick={() => setImporting(true)}>
                        <Plus className="size-4" /> Add repository
                      </Button>
                    ) : null
                  }
                />
              </Card>
            )}
          </section>

          <Card>
            <CardHeader title="Indexing activity" description="Latest jobs across your repositories" />
            {data ? <ActivityFeed activity={data.activity} /> : <Skeleton className="m-5 h-24" />}
          </Card>
        </div>
      </div>

      <ImportRepositoryModal open={importing} onClose={() => setImporting(false)} onImported={() => reload({ silent: true })} />
    </>
  );
}
