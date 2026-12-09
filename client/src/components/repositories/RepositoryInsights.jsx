import { Link } from 'react-router';
import { AlertTriangle, CheckCircle2, CloudDownload, FileCode2, GitCommitHorizontal, RefreshCw, Webhook } from 'lucide-react';
import { Badge, Button, Card, CardHeader, Skeleton, StatusBadge } from '../ui/index.js';
import { formatBytes, formatDuration, formatNumber, formatSize, languageColor, timeAgo } from '../../lib/format.js';

const short = (sha) => sha?.slice(0, 7);

function Stat({ label, value, hint }) {
  return (
    <div className="rounded-lg border border-line bg-ink-850 px-3.5 py-3">
      <p className="label">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums tracking-tight">{value}</p>
      {hint && <p className="text-[11px] text-fg-faint">{hint}</p>}
    </div>
  );
}

/** Language and directory breakdown of the indexed snapshot (all numbers come from stored files). */
export function AnalyticsCard({ repositoryId, analytics }) {
  const { data, loading, error } = analytics;
  if (loading) return <Skeleton className="h-72 rounded-xl" />;
  if (error) {
    return (
      <Card>
        <CardHeader title="Analytics" />
        <p className="p-5 text-sm text-danger">{error.message}</p>
      </Card>
    );
  }
  const { totals, languages, directories, largestFiles, lastIndexing } = data;
  if (!totals.files) {
    return (
      <Card>
        <CardHeader title="Analytics" description="Computed from the indexed snapshot" />
        <p className="p-5 text-sm text-fg-muted">No files are indexed yet. Analytics appear after the first successful index.</p>
      </Card>
    );
  }
  const maxDir = Math.max(...directories.map((d) => d.files), 1);

  return (
    <Card>
      <CardHeader title="Analytics" description="Computed from the files and chunks stored for the indexed commit" />
      <div className="grid grid-cols-2 gap-3 p-5 md:grid-cols-5">
        <Stat label="Files" value={formatNumber(totals.files)} />
        <Stat label="Chunks" value={formatNumber(totals.chunks)} />
        <Stat label="Lines" value={formatNumber(totals.lines)} />
        <Stat label="Indexed size" value={formatBytes(totals.bytes)} hint={`Repository ${formatSize(totals.repositorySizeKb)} on GitHub`} />
        <Stat
          label="Last index took"
          value={formatDuration(lastIndexing?.durationMs)}
          hint={lastIndexing ? `${lastIndexing.mode === 'FULL' ? 'Full' : 'Incremental'} · ${timeAgo(lastIndexing.finishedAt)}` : 'No completed run'}
        />
      </div>

      <div className="grid gap-6 border-t border-line p-5 lg:grid-cols-2">
        <section aria-label="Languages">
          <h3 className="label mb-2">Languages by lines</h3>
          <div className="flex h-2 overflow-hidden rounded-full bg-ink-800" role="img" aria-label="Language distribution">
            {languages.map((l) => (
              <span key={l.language} style={{ width: `${(l.lines / Math.max(totals.lines, 1)) * 100}%`, background: languageColor(l.language) }} title={l.language} />
            ))}
          </div>
          <table className="mt-3 w-full text-xs">
            <thead className="text-left text-fg-faint">
              <tr>
                <th className="py-1 font-medium">Language</th>
                <th className="py-1 text-right font-medium">Files</th>
                <th className="py-1 text-right font-medium">Lines</th>
                <th className="py-1 text-right font-medium">Chunks</th>
                <th className="py-1 text-right font-medium">Share</th>
              </tr>
            </thead>
            <tbody>
              {languages.map((l) => (
                <tr key={l.language} className="border-t border-line/60">
                  <td className="py-1.5">
                    <span className="inline-flex items-center gap-2">
                      <span className="size-2 rounded-full" style={{ background: languageColor(l.language) }} />
                      {l.language}
                    </span>
                  </td>
                  <td className="py-1.5 text-right tabular-nums text-fg-muted">{formatNumber(l.files)}</td>
                  <td className="py-1.5 text-right tabular-nums text-fg-muted">{formatNumber(l.lines)}</td>
                  <td className="py-1.5 text-right tabular-nums text-fg-muted">{formatNumber(l.chunks)}</td>
                  <td className="py-1.5 text-right tabular-nums text-fg-muted">{Math.round((l.lines / Math.max(totals.lines, 1)) * 100)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section aria-label="Directories">
          <h3 className="label mb-2">Top-level directories</h3>
          <ul className="space-y-1.5">
            {directories.map((d) => (
              <li key={d.name} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 text-xs">
                <span className="truncate font-mono text-fg-muted">{d.name}</span>
                <span className="h-1.5 rounded-full bg-ink-800">
                  <span className="block h-full rounded-full bg-accent/70" style={{ width: `${(d.files / maxDir) * 100}%` }} />
                </span>
                <span className="tabular-nums text-fg-faint">
                  {d.files} files · {formatNumber(d.lines)} lines
                </span>
              </li>
            ))}
          </ul>

          <h3 className="label mb-2 mt-5">Largest files</h3>
          <ul className="space-y-0.5">
            {largestFiles.map((f) => (
              <li key={f.id}>
                <Link
                  to={`/repositories/${repositoryId}/code?file=${f.id}`}
                  className="flex items-center gap-2 rounded-md px-1.5 py-1 text-xs hover:bg-ink-850"
                >
                  <FileCode2 className="size-3.5 shrink-0 text-fg-faint" />
                  <span className="min-w-0 flex-1 truncate font-mono text-fg-muted">{f.path}</span>
                  <span className="tabular-nums text-fg-faint">{formatNumber(f.lineCount)} lines</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Card>
  );
}

/** Indexed commit vs. branch head on GitHub, the manual sync action and webhook state. */
export function SyncCard({ sync, onSync, syncing, busy }) {
  const { data, loading, error, reload } = sync;
  return (
    <Card>
      <CardHeader
        title="Sync with GitHub"
        description="Re-indexing is incremental: only files whose content changed are fetched and embedded again."
        action={
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => reload()} aria-label="Check GitHub for new commits" disabled={loading}>
              <RefreshCw className="size-3.5" /> Check
            </Button>
            <Button size="sm" variant={data?.upToDate === false ? 'primary' : 'secondary'} onClick={onSync} loading={syncing} disabled={busy}>
              <CloudDownload className="size-3.5" /> Sync now
            </Button>
          </div>
        }
      />
      <div className="space-y-4 p-5 text-sm">
        {loading ? (
          <Skeleton className="h-16" />
        ) : error ? (
          <p className="text-danger">{error.message}</p>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-line bg-ink-850 p-3">
                <p className="label">Indexed snapshot</p>
                <p className="mt-1 flex items-center gap-1.5 font-mono text-xs">
                  <GitCommitHorizontal className="size-3.5 text-fg-faint" />
                  {data.indexedCommitSha ? <span className="text-accent-strong">{short(data.indexedCommitSha)}</span> : <span className="text-fg-faint">none</span>}
                  <span className="text-fg-faint">on {data.branch}</span>
                </p>
              </div>
              <div className="rounded-lg border border-line bg-ink-850 p-3">
                <p className="label">GitHub head</p>
                {data.remote ? (
                  <p className="mt-1 flex min-w-0 items-center gap-1.5 text-xs">
                    <span className="font-mono text-accent-strong">{short(data.remote.sha)}</span>
                    <span className="truncate text-fg-muted" title={data.remote.message}>
                      {data.remote.message}
                    </span>
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-warn">{data.remoteError?.message ?? 'Unavailable'}</p>
                )}
              </div>
            </div>
            {data.activeJob ? (
              <p className="flex items-center gap-2 text-xs text-fg-muted">
                <StatusBadge status={data.activeJob.status} /> An index run is in progress.
                {data.syncRequested && ' A newer push is queued and will be indexed when it finishes.'}
              </p>
            ) : data.upToDate === true ? (
              <p className="flex items-center gap-2 text-xs text-ok">
                <CheckCircle2 className="size-3.5" /> The index matches the latest commit on {data.branch}.
              </p>
            ) : data.upToDate === false ? (
              <p className="flex items-center gap-2 text-xs text-warn">
                <AlertTriangle className="size-3.5" /> {data.branch} has new commits. Sync to update the index; answers use {short(data.indexedCommitSha)} until then.
              </p>
            ) : null}

            <div className="rounded-lg border border-line p-3">
              <p className="flex items-center gap-2 text-xs font-medium">
                <Webhook className="size-3.5 text-fg-faint" /> Automatic sync (GitHub webhook)
                <Badge tone={data.webhook.configured ? 'ok' : 'neutral'}>{data.webhook.configured ? 'Enabled on server' : 'Not configured'}</Badge>
              </p>
              {data.webhook.configured ? (
                <div className="mt-2 space-y-1 text-xs text-fg-muted">
                  <p>
                    In the repository's GitHub settings, add a webhook with payload URL <code className="break-all font-mono text-fg">{data.webhook.url}</code>, content type{' '}
                    <code className="font-mono">application/json</code>, the server's webhook secret, and the push event.
                  </p>
                  <p className="text-fg-faint">
                    {data.webhook.lastReceivedAt ? `Last push received ${timeAgo(data.webhook.lastReceivedAt)}.` : 'No push received for this repository yet.'}
                  </p>
                </div>
              ) : (
                <p className="mt-2 text-xs text-fg-muted">
                  Set <code className="font-mono">GITHUB_WEBHOOK_SECRET</code> on the server to re-index automatically on push. Until then, use Sync now.
                </p>
              )}
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

const TRIGGERS = { manual: 'Manual', webhook: 'Webhook', sync: 'Follow-up sync' };

export function JobHistory({ analytics }) {
  const jobs = analytics.data?.jobs ?? [];
  if (analytics.loading || analytics.error || jobs.length === 0) return null;
  return (
    <Card>
      <CardHeader title="Indexing history" description="The last 10 runs" />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-xs">
          <thead className="text-left text-fg-faint">
            <tr className="border-b border-line">
              <th className="px-5 py-2 font-medium">Status</th>
              <th className="px-2 py-2 font-medium">Trigger</th>
              <th className="px-2 py-2 font-medium">Mode</th>
              <th className="px-2 py-2 font-medium">Commit</th>
              <th className="px-2 py-2 text-right font-medium">Files</th>
              <th className="px-2 py-2 text-right font-medium">Duration</th>
              <th className="px-5 py-2 text-right font-medium">Started</th>
            </tr>
          </thead>
          <tbody>
            {jobs.map((j) => (
              <tr key={j.id} className="border-b border-line/60 last:border-0">
                <td className="px-5 py-2">
                  <StatusBadge status={j.status} />
                </td>
                <td className="px-2 py-2 text-fg-muted">{TRIGGERS[j.trigger] ?? j.trigger}</td>
                <td className="px-2 py-2 text-fg-muted">{j.mode === 'FULL' ? 'Full' : 'Incremental'}</td>
                <td className="px-2 py-2 font-mono text-accent-strong">{short(j.commitSha) ?? '—'}</td>
                <td className="px-2 py-2 text-right tabular-nums text-fg-muted" title={`${j.processedFiles} processed, ${j.reusedFiles} unchanged`}>
                  {j.totalFiles ?? '—'}
                </td>
                <td className="px-2 py-2 text-right tabular-nums text-fg-muted">{formatDuration(j.durationMs)}</td>
                <td className="px-5 py-2 text-right text-fg-faint">{timeAgo(j.startedAt ?? j.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
