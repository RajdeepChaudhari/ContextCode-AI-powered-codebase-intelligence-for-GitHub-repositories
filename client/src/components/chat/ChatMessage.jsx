import { AlertTriangle, FileCode2, History, RotateCcw, SearchX, Sparkles, Square } from 'lucide-react';
import clsx from 'clsx';
import { Badge, Button } from '../ui/index.js';
import { Markdown } from './Markdown.jsx';

const short = (sha) => sha?.slice(0, 7);

function FocusChip({ focus }) {
  return (
    <span className="mb-1.5 inline-flex items-center gap-1.5 rounded-md border border-line-strong bg-ink-900 px-2 py-0.5 font-mono text-[11px] text-fg-muted">
      <FileCode2 className="size-3" />
      {focus.filePath}:{focus.startLine}-{focus.endLine}
    </span>
  );
}

export function UserMessage({ message }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] text-right">
        {message.focus && <FocusChip focus={message.focus} />}
        <div className="whitespace-pre-wrap rounded-2xl rounded-tr-sm bg-ink-800 px-4 py-2.5 text-left text-sm text-fg">{message.content}</div>
      </div>
    </div>
  );
}

/**
 * An assistant answer. `message.status` is COMPLETE | INCOMPLETE | ERROR, or STREAMING for the
 * in-progress draft (only real streamed text is shown; no fake progress).
 */
export function AssistantMessage({ message, onCite, onSelect, selected, onRetry }) {
  const streaming = message.status === 'STREAMING';
  const citations = message.citations ?? [];
  return (
    <div className="group flex gap-3" data-testid="assistant-message">
      <div className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg border border-accent/30 bg-accent-soft">
        <Sparkles className="size-3.5 text-accent-strong" />
      </div>
      <div className="min-w-0 flex-1">
        {message.stale && (
          <div className="mb-2 flex items-center gap-1.5 text-[11px] text-warn">
            <History className="size-3.5" /> Based on an older snapshot ({short(message.commitSha)}); the repository has been re-indexed since.
          </div>
        )}
        {message.insufficientEvidence && !streaming && (
          <div className="mb-2 flex items-center gap-1.5 text-[11px] text-fg-muted">
            <SearchX className="size-3.5" /> No sufficiently relevant code was found for this question.
          </div>
        )}

        {message.content ? (
          <Markdown text={message.content} citations={citations} onCite={onCite} />
        ) : streaming ? (
          <p className="text-sm text-fg-muted" role="status">
            {message.notice ?? 'Searching the repository and waiting for the model…'}
          </p>
        ) : null}
        {streaming && message.content && <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-accent align-text-bottom" aria-label="Streaming" />}

        {message.status === 'INCOMPLETE' && (
          <div className="mt-2 flex items-center gap-1.5 text-[11px] text-fg-muted">
            <Square className="size-3" /> Stopped before the answer finished.
          </div>
        )}
        {message.status === 'ERROR' && (
          <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
            <AlertTriangle className="size-3.5 shrink-0" />
            <span className="flex-1">{message.error?.message ?? 'The answer could not be generated.'}</span>
            {onRetry && (
              <Button size="sm" variant="ghost" onClick={onRetry} className="h-6 px-2 text-danger hover:text-danger">
                <RotateCcw className="size-3" /> Retry
              </Button>
            )}
          </div>
        )}
        {message.truncated && <p className="mt-2 text-[11px] text-warn">The answer hit the output length limit and may be cut off.</p>}

        {!streaming && citations.length > 0 && (
          <button
            type="button"
            onClick={() => onSelect?.(message)}
            className={clsx(
              'mt-3 inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition-colors',
              selected ? 'border-accent/40 bg-accent-soft text-accent-strong' : 'border-line text-fg-muted hover:border-line-strong hover:text-fg',
            )}
          >
            <FileCode2 className="size-3" />
            {citations.length} source{citations.length === 1 ? '' : 's'} cited
            {message.commitSha && <Badge className="ml-1 font-mono">{short(message.commitSha)}</Badge>}
          </button>
        )}
      </div>
    </div>
  );
}
