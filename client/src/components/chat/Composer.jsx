import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Square } from 'lucide-react';
import { Button } from '../ui/index.js';

/** Enter sends, Shift+Enter adds a line. While an answer streams, the button stops it. */
export function Composer({ onSend, onStop, busy, disabled, placeholder }) {
  const [text, setText] = useState('');
  const ref = useRef(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);

  async function submit(e) {
    e?.preventDefault();
    const content = text.trim();
    if (!content || busy || disabled) return;
    setText('');
    const ok = await onSend({ content });
    if (ok === false) setText(content); // not accepted (e.g. rate limited): keep the question
  }

  return (
    <form onSubmit={submit} className="relative rounded-xl border border-line-strong bg-ink-900 focus-within:border-accent/60">
      <textarea
        ref={ref}
        rows={1}
        value={text}
        maxLength={8000}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
        }}
        disabled={disabled}
        placeholder={placeholder}
        aria-label="Ask a question about this repository"
        className="block max-h-[200px] w-full resize-none bg-transparent px-4 py-3 pr-14 text-sm text-fg placeholder:text-fg-faint focus:outline-none disabled:opacity-50"
      />
      <div className="absolute bottom-2 right-2">
        {busy ? (
          <Button type="button" size="icon" variant="secondary" onClick={onStop} aria-label="Stop generating">
            <Square className="size-3.5" />
          </Button>
        ) : (
          <Button type="submit" size="icon" variant="primary" disabled={!text.trim() || disabled} aria-label="Send">
            <ArrowUp className="size-4" />
          </Button>
        )}
      </div>
    </form>
  );
}
