import { CircleAlert, CircleCheck, Clock, FileCode, Layers, RefreshCw, ShieldCheck } from 'lucide-react';
import clsx from 'clsx';
import { Badge, Button, Card, CardHeader } from '../ui/index.js';
import { formatNumber, timeAgo } from '../../lib/format.js';

export const PHASE_LABELS = {
  queued: 'Queued',
  starting: 'Starting',
  requeued_after_restart: 'Resuming after a server restart',
  validating_model: 'Checking the embedding model',
  resolving: 'Resolving the latest commit',
  scanning: 'Scanning the file tree',
  indexing: 'Chunking and embedding files',
  finalizing: 'Finalizing the snapshot',
  waiting_retry: 'Waiting to retry',
  completed: 'Completed',
  failed: 'Failed',
};

export const SKIP_LABELS = {
  secret: 'Secrets & credentials',
  excluded_dir: 'Dependency / build folders',
  gitignored: 'Ignored by .gitignore',
  lockfile: 'Lock files',
  generated: 'Generated or minified',
  binary: 'Binary',
  unsupported: 'Unsupported file types',
  too_large: 'Too large',
  limit: 'Over the size limit',
  symlink: 'Symlinks',
  submodule: 'Submodules',
  unprocessable: 'Could not be processed',
};

const ACTIVE = new Set(['QUEUED', 'RUNNING']);

function ProgressBar({ value, max, indeterminate }) {
  const pct = max ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div
      className="h-1.5 overflow-hidden rounded-full bg-ink-800"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={max || 100}
      aria-valuenow={indeterminate ? undefined : value}
      aria-label="Indexing progress"
    >
      <div
        className={clsx('h-full rounded-full bg-accent transition-[width] duration-300', indeterminate && 'w-1/3 animate-pulse')}
        style={indeterminate ? undefined : { width: `${pct}%` }}
      />
    </div>
  );
}

function SkipBreakdown({ reasons }) {
  const entries = Object.entries(reasons ?? {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  if (!entries.length) return null;
  return (
    <div>
      <p className="label mb-2">Excluded from the index</p>
      <ul className="flex flex-wrap gap-1.5">
        {entries.map(([reason, n]) => (
          <li key={reason}>
            <Badge tone={reason === 'secret' ? 'warn' : 'neutral'}>
              {SKIP_LABELS[reason] ?? reason} · {n}
            </Badge>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Index controls + live progress. `live` comes from useIndexingProgress().
 */
export function IndexingPanel({ repository, live, onStart, starting }) {
  const job = live.job;
  const status = live.repository?.status ?? repository.status;
  const active = job && ACTIVE.has(job.status);
  const total = job?.totalFiles ?? 0;
  const done = job?.processedFiles ?? 0;
  const counting = active && (job.phase !== 'indexing' || !total);
  const message = live.repository?.statusMessage ?? repository.statusMessage;

  let action = null;
  if (!active) {
    const label = status === 'READY' ? 'Re-index' : status === 'FAILED' ? 'Retry indexing' : 'Index repository';
    action = (
      <Button size="sm" variant={status === 'READY' ? 'secondary' : 'primary'} onClick={onStart} loading={starting}>
        <RefreshCw className="size-3.5" /> {label}
      </Button>
    );
  }

  return (
    <Card>
      <CardHeader
        title="Index"
        description={
          status === 'READY' && !active
            ? `Snapshot of ${live.repository?.indexedBranch ?? repository.indexedBranch ?? repository.defaultBranch} · indexed ${timeAgo(live.repository?.lastIndexedAt ?? repository.lastIndexedAt)}`
            : 'Code is chunked, embedded and stored in pgvector for retrieval.'
        }
        action={action}
      />
      <div className="space-y-5 p-5">
        {active && (
          <div className="space-y-2" aria-live="polite">
            <div className="flex items-center justify-between text-sm">
              <span className="inline-flex items-center gap-2 text-fg">
                {job.phase === 'waiting_retry' ? <Clock className="size-4 text-warn" /> : <Layers className="size-4 animate-pulse text-accent" />}
                {PHASE_LABELS[job.phase] ?? job.phase}
              </span>
              {!counting && (
                <span className="font-mono text-xs tabular-nums text-fg-muted">
                  {formatNumber(done)} / {formatNumber(total)} files
                </span>
              )}
            </div>
            <ProgressBar value={done} max={total} indeterminate={counting} />
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-faint">
              <span>{formatNumber(job.totalChunks)} chunks</span>
              {job.reusedFiles > 0 && <span>{formatNumber(job.reusedFiles)} unchanged files reused</span>}
              {job.attempts > 1 && <span>attempt {job.attempts}</span>}
              {job.commitSha && <span className="font-mono">@{job.commitSha.slice(0, 7)}</span>}
            </div>
            {job.phase === 'waiting_retry' && job.error && (
              <p className="text-xs text-warn">
                {job.error}
                {job.nextRetryAt && ` Next attempt ${timeAgo(job.nextRetryAt)}.`}
              </p>
            )}
          </div>
        )}

        {!active && status === 'FAILED' && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 p-3 text-sm text-danger">
            <CircleAlert className="mt-0.5 size-4 shrink-0" />
            <div>
              <p className="font-medium">Indexing failed</p>
              <p className="mt-0.5 text-danger/90">{message ?? job?.error}</p>
              <p className="mt-1 text-xs text-fg-muted">Files that finished are kept; retrying continues where it stopped.</p>
            </div>
          </div>
        )}

        {!active && status === 'READY' && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
            <span className="inline-flex items-center gap-1.5 text-ok">
              <CircleCheck className="size-4" /> Ready
            </span>
            <span className="inline-flex items-center gap-1.5 text-fg-muted">
              <FileCode className="size-4 text-fg-faint" /> {formatNumber(live.repository?.fileCount ?? repository.fileCount)} files
            </span>
            <span className="inline-flex items-center gap-1.5 text-fg-muted">
              <Layers className="size-4 text-fg-faint" /> {formatNumber(live.repository?.chunkCount ?? repository.chunkCount)} chunks
            </span>
            {message && <p className="w-full text-xs text-fg-faint">{message}</p>}
          </div>
        )}

        {!active && status === 'PENDING' && (
          <p className="text-sm text-fg-muted">This repository hasn't been indexed yet. Indexing usually takes under a minute for small projects.</p>
        )}

        {job && <SkipBreakdown reasons={job.skipReasons} />}

        <p className="flex items-start gap-2 text-xs text-fg-faint">
          <ShieldCheck className="mt-px size-3.5 shrink-0 text-ok" />
          Dependencies, build output, lock files, binaries and anything in .gitignore are skipped. Secret files are never downloaded, and inline credentials
          are redacted before storage or embedding.
        </p>
      </div>
    </Card>
  );
}
