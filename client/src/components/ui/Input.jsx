import { forwardRef, useId } from 'react';
import clsx from 'clsx';

export const Input = forwardRef(function Input({ label, error, hint, icon: Icon, className, id, ...props }, ref) {
  const autoId = useId();
  const inputId = id ?? autoId;
  return (
    <div className={className}>
      {label && (
        <label htmlFor={inputId} className="mb-1.5 block text-xs font-medium text-fg-muted">
          {label}
        </label>
      )}
      <div className="relative">
        {Icon && <Icon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-faint" aria-hidden />}
        <input
          ref={ref}
          id={inputId}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={error ? `${inputId}-error` : undefined}
          className={clsx(
            'h-10 w-full rounded-lg border bg-ink-950 px-3 text-sm text-fg placeholder:text-fg-faint transition-colors',
            'focus:outline-none focus:border-accent/70 focus:ring-2 focus:ring-accent/20',
            error ? 'border-danger/60' : 'border-line-strong',
            Icon && 'pl-9',
          )}
          {...props}
        />
      </div>
      {error ? (
        <p id={`${inputId}-error`} className="mt-1.5 text-xs text-danger">
          {error}
        </p>
      ) : (
        hint && <p className="mt-1.5 text-xs text-fg-faint">{hint}</p>
      )}
    </div>
  );
});
