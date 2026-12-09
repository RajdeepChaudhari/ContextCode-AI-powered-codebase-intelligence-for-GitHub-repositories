import clsx from 'clsx';
import { LoaderCircle } from 'lucide-react';

export const Spinner = ({ className }) => <LoaderCircle className={clsx('animate-spin text-fg-faint', className ?? 'size-5')} aria-label="Loading" />;

export const Skeleton = ({ className }) => <div className={clsx('animate-pulse rounded-md bg-ink-800', className)} aria-hidden />;

export function FullPageSpinner() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-ink-950">
      <Spinner className="size-6" />
    </div>
  );
}
