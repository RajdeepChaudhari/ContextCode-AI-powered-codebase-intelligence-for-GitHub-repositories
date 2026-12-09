import { FileCode2, Files, History } from 'lucide-react';
import { Badge, EmptyState } from '../ui/index.js';

const pct = (v) => (Number.isFinite(v) ? `${Math.round(v * 100)}%` : null);

/** The evidence behind one answer: its validated citations and the files retrieval surfaced. */
export function SourcesPanel({ message, onOpen }) {
  if (!message) {
    return (
      <EmptyState
        icon={Files}
        title="No answer selected"
        description="Ask a question, then select an answer's sources (or click a citation) to inspect the exact code it relied on."
      />
    );
  }
  const citations = message.citations ?? [];
  const related = (message.relatedFiles ?? []).filter((f) => !f.cited);

  return (
    <div className="space-y-5 p-4">
      {message.stale && (
        <p className="flex items-start gap-1.5 rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-xs text-warn">
          <History className="mt-0.5 size-3.5 shrink-0" />
          These citations come from commit {message.commitSha?.slice(0, 7)}. The repository has been re-indexed, so the current files may differ.
        </p>
      )}
      <section>
        <h3 className="label mb-2">Cited sources</h3>
        {citations.length === 0 ? (
          <p className="text-xs text-fg-muted">This answer cites no repository code.</p>
        ) : (
          <ol className="space-y-3">
            {citations.map((c) => (
              <li key={c.key} className="overflow-hidden rounded-lg border border-line bg-ink-900">
                <button
                  type="button"
                  onClick={() => onOpen(c)}
                  className="flex w-full items-center gap-2 border-b border-line px-3 py-2 text-left hover:bg-ink-850"
                  title="Open in file viewer"
                >
                  <FileCode2 className="size-3.5 shrink-0 text-fg-faint" />
                  <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg">{c.filePath}</span>
                  <span className="shrink-0 font-mono text-[11px] text-accent-strong">
                    L{c.startLine}
                    {c.endLine !== c.startLine && `–${c.endLine}`}
                  </span>
                </button>
                <pre className="max-h-48 overflow-auto px-3 py-2 font-mono text-[11.5px] leading-[1.15rem] text-fg-muted">
                  {c.excerpt.split('\n').map((line, i) => (
                    <div key={i} className="flex gap-3">
                      <span className="w-8 shrink-0 select-none text-right text-fg-faint">{c.startLine + i}</span>
                      <span className="whitespace-pre">{line}</span>
                    </div>
                  ))}
                  {c.excerptTruncated && <div className="pt-1 text-fg-faint">… open the file to see the full range</div>}
                </pre>
                <div className="flex items-center gap-2 border-t border-line px-3 py-1.5 text-[10.5px] text-fg-faint">
                  <span>{c.repository}</span>
                  <span className="font-mono">@ {c.commitSha.slice(0, 7)}</span>
                  {c.adjusted && <Badge tone="warn">range adjusted to retrieved lines</Badge>}
                  <span className="ml-auto">{c.sourceId}</span>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      {related.length > 0 && (
        <section>
          <h3 className="label mb-2">Also retrieved</h3>
          <ul className="space-y-1">
            {related.map((f) => (
              <li key={f.fileId}>
                <button
                  type="button"
                  onClick={() => onOpen({ fileId: f.fileId, filePath: f.filePath, startLine: f.ranges[0]?.startLine, endLine: f.ranges[0]?.endLine })}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-ink-850"
                >
                  <FileCode2 className="size-3.5 shrink-0 text-fg-faint" />
                  <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg-muted">{f.filePath}</span>
                  {pct(f.similarity) && <span className="text-[10.5px] text-fg-faint">{pct(f.similarity)}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
