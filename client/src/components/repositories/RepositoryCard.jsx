import { Link } from 'react-router';
import { Globe, Lock, MessageSquare } from 'lucide-react';
import { StatusBadge } from '../ui/index.js';
import { LANGUAGE_COLORS, formatNumber, timeAgo } from '../../lib/format.js';

export function LanguageDot({ language }) {
  if (!language) return null;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-fg-muted">
      <span className="size-2 rounded-full" style={{ background: LANGUAGE_COLORS[language] ?? '#8b93a7' }} />
      {language}
    </span>
  );
}

export function RepositoryCard({ repo }) {
  const Visibility = repo.isPrivate ? Lock : Globe;
  return (
    <Link
      to={`/repositories/${repo.id}`}
      className="panel group flex flex-col gap-3 p-4 transition-colors hover:border-line-strong hover:bg-ink-850"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-xs text-fg-faint">{repo.owner}</p>
          <p className="truncate font-semibold text-fg group-hover:text-accent-strong">{repo.name}</p>
        </div>
        <StatusBadge status={repo.status} />
      </div>
      <p className="line-clamp-2 min-h-10 text-sm text-fg-muted">{repo.description || 'No description'}</p>
      <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-faint">
        <LanguageDot language={repo.language} />
        <span className="inline-flex items-center gap-1">
          <Visibility className="size-3" />
          {repo.isPrivate ? 'Private' : 'Public'}
        </span>
        {repo.status === 'READY' && <span>{formatNumber(repo.chunkCount)} chunks</span>}
        {repo.conversationCount > 0 && (
          <span className="inline-flex items-center gap-1">
            <MessageSquare className="size-3" />
            {repo.conversationCount}
          </span>
        )}
        <span className="ml-auto">{repo.lastIndexedAt ? `Indexed ${timeAgo(repo.lastIndexedAt)}` : `Added ${timeAgo(repo.createdAt)}`}</span>
      </div>
    </Link>
  );
}
