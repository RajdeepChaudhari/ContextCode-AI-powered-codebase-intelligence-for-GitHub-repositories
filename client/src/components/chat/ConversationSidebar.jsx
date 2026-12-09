import { useState } from 'react';
import { Link } from 'react-router';
import { Check, MessageSquare, Pencil, Plus, Trash2, X } from 'lucide-react';
import clsx from 'clsx';
import { Button, Skeleton } from '../ui/index.js';
import { timeAgo } from '../../lib/format.js';

function RenameForm({ conversation, onSave, onCancel }) {
  const [title, setTitle] = useState(conversation.title);
  const submit = (e) => {
    e.preventDefault();
    const t = title.trim();
    if (t && t !== conversation.title) onSave(conversation, t);
    onCancel();
  };
  return (
    <form onSubmit={submit} className="flex items-center gap-1 rounded-lg bg-ink-800 px-1.5 py-1">
      <input
        autoFocus
        value={title}
        maxLength={120}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onCancel()}
        aria-label="Conversation title"
        className="h-7 min-w-0 flex-1 rounded border border-line-strong bg-ink-950 px-2 text-xs text-fg focus:border-accent focus:outline-none"
      />
      <button type="submit" className="rounded p-1 text-fg-muted hover:text-ok" aria-label="Save title">
        <Check className="size-3.5" />
      </button>
      <button type="button" onClick={onCancel} className="rounded p-1 text-fg-muted hover:text-fg" aria-label="Cancel rename">
        <X className="size-3.5" />
      </button>
    </form>
  );
}

export function ConversationSidebar({ repositoryId, conversations, loading, error, activeId, onNew, onDelete, onRename, onNavigate, disabled }) {
  const [editing, setEditing] = useState(null);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="p-3">
        <Button className="w-full justify-center" onClick={onNew} disabled={disabled}>
          <Plus className="size-4" /> New conversation
        </Button>
      </div>
      <div className="label px-4 pb-1">Conversations</div>
      <nav className="min-h-0 flex-1 overflow-auto px-2 pb-3" aria-label="Conversations">
        {loading ? (
          <div className="space-y-2 p-2">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-9" />
            ))}
          </div>
        ) : error ? (
          <p className="px-2 py-3 text-xs text-danger">{error.message}</p>
        ) : conversations.length === 0 ? (
          <p className="px-2 py-3 text-xs text-fg-faint">No conversations yet. Ask a question to start one.</p>
        ) : (
          <ul className="space-y-0.5">
            {conversations.map((c) =>
              editing === c.id ? (
                <li key={c.id}>
                  <RenameForm conversation={c} onSave={onRename} onCancel={() => setEditing(null)} />
                </li>
              ) : (
                <li key={c.id} className="group relative">
                  <Link
                    to={`/repositories/${repositoryId}/chat/${c.id}`}
                    onClick={onNavigate}
                    aria-current={c.id === activeId ? 'page' : undefined}
                    className={clsx(
                      'flex items-start gap-2 rounded-lg px-2.5 py-2 pr-14 text-left',
                      c.id === activeId ? 'bg-ink-800 text-fg' : 'text-fg-muted hover:bg-ink-850 hover:text-fg',
                    )}
                  >
                    <MessageSquare className="mt-0.5 size-3.5 shrink-0 text-fg-faint" />
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-medium">{c.title}</span>
                      <span className="block text-[10.5px] text-fg-faint">{timeAgo(c.updatedAt)}</span>
                    </span>
                  </Link>
                  <div className="absolute right-1.5 top-2 flex opacity-0 focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
                    {onRename && (
                      <button
                        type="button"
                        onClick={() => setEditing(c.id)}
                        aria-label={`Rename conversation ${c.title}`}
                        className="rounded p-1 text-fg-faint hover:bg-ink-700 hover:text-fg"
                      >
                        <Pencil className="size-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDelete(c)}
                      aria-label={`Delete conversation ${c.title}`}
                      className="rounded p-1 text-fg-faint hover:bg-ink-700 hover:text-danger"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </li>
              ),
            )}
          </ul>
        )}
      </nav>
    </div>
  );
}
