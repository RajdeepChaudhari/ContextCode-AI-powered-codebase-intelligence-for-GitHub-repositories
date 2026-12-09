import clsx from 'clsx';

const tones = {
  neutral: 'bg-ink-800 text-fg-muted border-line-strong',
  accent: 'bg-accent-soft text-accent-strong border-accent/25',
  ok: 'bg-ok/10 text-ok border-ok/25',
  warn: 'bg-warn/10 text-warn border-warn/25',
  danger: 'bg-danger/10 text-danger border-danger/25',
};

export function Badge({ tone = 'neutral', className, children, dot = false }) {
  return (
    <span className={clsx('inline-flex items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-[11px] font-medium leading-4', tones[tone], className)}>
      {dot && <span className="size-1.5 rounded-full bg-current" aria-hidden />}
      {children}
    </span>
  );
}

const STATUS = {
  PENDING: { tone: 'neutral', label: 'Not indexed' },
  QUEUED: { tone: 'warn', label: 'Queued' },
  INDEXING: { tone: 'accent', label: 'Indexing' },
  READY: { tone: 'ok', label: 'Ready' },
  FAILED: { tone: 'danger', label: 'Failed' },
  RUNNING: { tone: 'accent', label: 'Running' },
  COMPLETED: { tone: 'ok', label: 'Completed' },
};

export function StatusBadge({ status }) {
  const s = STATUS[status] ?? { tone: 'neutral', label: status };
  return (
    <Badge tone={s.tone} dot>
      {s.label}
    </Badge>
  );
}
