import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import clsx from 'clsx';

// Fenced blocks (possibly still open while streaming) and inline code: never rewritten.
const CODE = /(```[\s\S]*?(?:```|$)|`[^`\n]*`)/;
// Citation keys as normalised by the server: [S1] or [S1:12-20].
const MARKER = /\[(S\d{1,3}(?::\d+-\d+)?)\]/g;
const CITE_PREFIX = '#cite-';

/** Turns citation markers in prose into links that the renderer swaps for chips. */
export function linkCitations(text) {
  return String(text)
    .split(CODE)
    .map((part, i) => (i % 2 ? part : part.replace(MARKER, (_, key) => `[${key}](${CITE_PREFIX}${key})`)))
    .join('');
}

/** Only http(s)/mailto/relative URLs survive (react-markdown's default), plus our citation fragments. */
const urlTransform = (url) => (url.startsWith(CITE_PREFIX) ? url : defaultUrlTransform(url));

/**
 * Renders model output safely: no raw HTML (react-markdown escapes it; rehype-raw is NOT used),
 * unsafe URL schemes stripped, images not loaded (no remote fetches triggered by an answer),
 * external links opened with noopener/noreferrer.
 */
export function Markdown({ text, citations = [], onCite, className }) {
  const byKey = new Map(citations.map((c) => [c.key, c]));
  return (
    <div className={clsx('markdown text-sm leading-relaxed text-fg', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={urlTransform}
        components={{
          a({ href, children }) {
            if (href?.startsWith(CITE_PREFIX)) {
              const key = href.slice(CITE_PREFIX.length);
              return <CitationChip label={key} citation={byKey.get(key)} onClick={onCite} />;
            }
            return (
              <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-accent-strong underline decoration-accent/40 underline-offset-2 hover:decoration-accent">
                {children}
              </a>
            );
          },
          img({ alt }) {
            return <span className="text-fg-faint">[image{alt ? `: ${alt}` : ''}]</span>;
          },
          pre({ children }) {
            return <pre className="my-3 overflow-x-auto rounded-lg border border-line bg-ink-950 p-3 font-mono text-[12.5px] leading-5">{children}</pre>;
          },
          code({ className: cls, children }) {
            const block = /language-/.test(cls ?? '') || String(children).includes('\n');
            return block ? (
              <code className={cls}>{children}</code>
            ) : (
              <code className="rounded bg-ink-800 px-1 py-0.5 font-mono text-[12.5px] text-accent-strong">{children}</code>
            );
          },
          p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
          ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5">{children}</ul>,
          ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5">{children}</ol>,
          h1: ({ children }) => <h3 className="mb-2 mt-4 text-base font-semibold">{children}</h3>,
          h2: ({ children }) => <h3 className="mb-2 mt-4 text-[15px] font-semibold">{children}</h3>,
          h3: ({ children }) => <h4 className="mb-1.5 mt-3 text-sm font-semibold">{children}</h4>,
          blockquote: ({ children }) => <blockquote className="my-2 border-l-2 border-line-strong pl-3 text-fg-muted">{children}</blockquote>,
          table: ({ children }) => (
            <div className="my-3 overflow-x-auto">
              <table className="w-full border-collapse text-xs">{children}</table>
            </div>
          ),
          th: ({ children }) => <th className="border border-line px-2 py-1 text-left font-semibold">{children}</th>,
          td: ({ children }) => <td className="border border-line px-2 py-1 align-top">{children}</td>,
        }}
      >
        {linkCitations(text)}
      </ReactMarkdown>
    </div>
  );
}

export function CitationChip({ label, citation, onClick }) {
  if (!citation) {
    // Streaming, before the server has validated citations.
    return <span className="mx-0.5 inline-flex rounded border border-line px-1 font-mono text-[10.5px] text-fg-faint">{label}</span>;
  }
  return (
    <button
      type="button"
      onClick={() => onClick?.(citation)}
      title={`${citation.filePath}:${citation.startLine}-${citation.endLine}`}
      className="mx-0.5 inline-flex items-center rounded border border-accent/30 bg-accent-soft px-1 align-baseline font-mono text-[10.5px] leading-4 text-accent-strong hover:border-accent"
    >
      {citation.filePath.split('/').pop()}:{citation.startLine}
      {citation.endLine !== citation.startLine && `-${citation.endLine}`}
    </button>
  );
}
