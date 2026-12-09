import { forwardRef } from 'react';
import clsx from 'clsx';
import { LoaderCircle } from 'lucide-react';

const variants = {
  primary: 'bg-accent text-ink-950 hover:bg-accent-strong font-semibold shadow-[0_0_0_1px_rgb(123_147_255/0.4),0_8px_24px_-12px_rgb(123_147_255/0.6)]',
  secondary: 'bg-ink-800 text-fg border border-line-strong hover:bg-ink-700',
  ghost: 'text-fg-muted hover:text-fg hover:bg-ink-800',
  danger: 'bg-danger/10 text-danger border border-danger/30 hover:bg-danger/20',
};
const sizes = {
  sm: 'h-8 px-3 text-xs gap-1.5',
  md: 'h-9 px-4 text-sm gap-2',
  lg: 'h-11 px-5 text-sm gap-2',
  icon: 'h-8 w-8 justify-center',
};

export const Button = forwardRef(function Button(
  { variant = 'secondary', size = 'md', loading = false, className, children, disabled, as: Comp = 'button', ...props },
  ref,
) {
  return (
    <Comp
      ref={ref}
      className={clsx(
        'inline-flex items-center rounded-lg transition-colors duration-150 disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap',
        variants[variant],
        sizes[size],
        className,
      )}
      disabled={Comp === 'button' ? disabled || loading : undefined}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
      {children}
    </Comp>
  );
});
