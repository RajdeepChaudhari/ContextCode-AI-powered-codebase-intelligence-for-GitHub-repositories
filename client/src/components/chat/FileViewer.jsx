import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, BookText, Bug, FileCode2, History, Lightbulb, Link2, MessageSquareCode, X } from 'lucide-react';
import clsx from 'clsx';
import { Button, EmptyState, Skeleton } from '../ui/index.js';
import { workspaceApi } from '../../api/endpoints.js';
import { useAsync } from '../../hooks/useAsync.js';

const pct = (v) => `${Math.round(v * 100)}%`;

/** Secondary assistant actions on a file or selection (the server adds mode-specific instructions). */
export const FILE_ACTIONS = [
  { mode: 'review', label: 'Find bugs', icon: Bug },
  { mode: 'document', label: 'Document', icon: BookText },
  { mode: 'improve', label: 'Suggest improvements', icon: Lightbulb },
];

/**
 * Shows a file exactly as indexed, with the cited range highlighted and scrolled into view.
 * Click a line number to select it, shift-click to extend; the selection can be explained,
 * reviewed, documented or improved (`onExplain(focus, mode)`).
 */
export function FileViewer({ repositoryId, target, onClose, onExplain, onOpen, busy, commitSha }) {
  const { fileId, startLine, endLine } = target;
  const file = useAsync(() => workspaceApi.file(repositoryId, fileId), [repositoryId, fileId]);
  const related = useAsync(() => workspaceApi.related(repositoryId, fileId), [repositoryId, fileId]);
  const [selection, setSelection] = useState(null);
  const anchor = useRef(null);
  const highlightRef = useRef(null);

  useEffect(() => {
    setSelection(null);
    anchor.current = null;
  }, [fileId, startLine, endLine]);

  useEffect(() => {
    highlightRef.current?.scrollIntoView?.({ block: 'center' });
  }, [file.data, startLine]);

  function pick(line, extend) {
    if (extend && anchor.current) {
      setSelection({ start: Math.min(anchor.current, line), end: Math.max(anchor.current, line) });
    } else {
      anchor.current = line;
      setSelection({ start: line, end: line });
    }
  }

  const f = file.data?.file;
  const lines = f ? f.content.replace(/\n$/, '').split('\n') : [];
  const inCited = (n) => startLine && n >= startLine && n <= (endLine ?? startLine);
  const inSelection = (n) => selection && n >= selection.start && n <= selection.end;
  const fileChangedSinceCitation = f && commitSha && f.commitSha !== commitSha;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close file">
          <ArrowLeft className="size-4" />
        </Button>
        <FileCode2 className="size-4 shrink-0 text-fg-faint" />
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg" title={target.filePath ?? f?.path}>
          {f?.path ?? target.filePath}
        </span>
        {startLine && (
          <span className="shrink-0 font-mono text-[11px] text-accent-strong">
            L{startLine}
            {endLine && endLine !== startLine && `–${endLine}`}
          </span>
        )}
      </div>

      {(fileChangedSinceCitation || f?.stale) && (
        <p className="flex items-center gap-1.5 border-b border-warn/20 bg-warn/10 px-3 py-1.5 text-[11px] text-warn">
          <History className="size-3.5" /> This file has changed since the cited snapshot; highlighted lines may not match.
        </p>
      )}

      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <span className="flex-1 text-[11px] text-fg-faint">
          {selection ? `Selected lines ${selection.start}–${selection.end}` : 'Click line numbers to select (shift-click to extend)'}
        </span>
        {selection && (
          <Button size="sm" variant="ghost" onClick={() => setSelection(null)} aria-label="Clear selection">
            <X className="size-3.5" />
          </Button>
        )}
        {FILE_ACTIONS.map(({ mode, label, icon: Icon }) => (
          <Button
            key={mode}
            size="icon"
            variant="ghost"
            disabled={!f || busy}
            onClick={() => onExplain({ fileId, filePath: f.path, startLine: selection?.start, endLine: selection?.end }, mode)}
            aria-label={`${label} (${selection ? 'selection' : 'file'})`}
            title={`${label} (${selection ? 'selected lines' : 'whole file'})`}
          >
            <Icon className="size-3.5" />
          </Button>
        ))}
        <Button
          size="sm"
          variant={selection ? 'primary' : 'secondary'}
          disabled={!f || busy}
          onClick={() => onExplain({ fileId, filePath: f.path, startLine: selection?.start, endLine: selection?.end }, 'explain')}
        >
          <MessageSquareCode className="size-3.5" />
          {selection ? 'Explain selection' : 'Explain file'}
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {file.loading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 12 }, (_, i) => (
              <Skeleton key={i} className="h-3.5" />
            ))}
          </div>
        ) : file.error ? (
          <EmptyState title="Could not open file" description={file.error.message} />
        ) : (
          <pre className="py-2 font-mono text-[12px] leading-5" data-testid="file-content">
            {lines.map((line, i) => {
              const n = i + 1;
              return (
                <div
                  key={n}
                  ref={n === startLine ? highlightRef : undefined}
                  data-line={n}
                  data-highlighted={inCited(n) || undefined}
                  className={clsx('flex', inSelection(n) ? 'bg-accent/20' : inCited(n) && 'bg-accent-soft')}
                >
                  <button
                    type="button"
                    onClick={(e) => pick(n, e.shiftKey)}
                    className={clsx(
                      'w-12 shrink-0 select-none pr-3 text-right hover:text-fg',
                      inCited(n) ? 'border-l-2 border-accent text-accent-strong' : 'border-l-2 border-transparent text-fg-faint',
                    )}
                    aria-label={`Select line ${n}`}
                  >
                    {n}
                  </button>
                  <span className="whitespace-pre pr-4 text-fg-muted">{line || ' '}</span>
                </div>
              );
            })}
          </pre>
        )}
      </div>

      {related.data?.related?.length > 0 && (
        <div className="max-h-44 overflow-auto border-t border-line px-3 py-2">
          <h4 className="label mb-1 flex items-center gap-1.5">
            <Link2 className="size-3" /> Related by retrieval
          </h4>
          <ul>
            {related.data.related.map((r) => (
              <li key={r.fileId}>
                <button
                  type="button"
                  onClick={() => onOpen({ fileId: r.fileId, filePath: r.filePath, startLine: r.evidence.startLine, endLine: r.evidence.endLine })}
                  className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-ink-850"
                  title={`Closest match: lines ${r.evidence.startLine}-${r.evidence.endLine}${r.evidence.symbol ? ` (${r.evidence.symbol})` : ''}`}
                >
                  <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-fg-muted">{r.filePath}</span>
                  <span className="text-[10.5px] text-fg-faint">{pct(r.similarity)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
