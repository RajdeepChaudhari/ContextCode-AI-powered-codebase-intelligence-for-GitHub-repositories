import { Link } from 'react-router';
import { Button, Logo } from '../components/ui/index.js';

export default function NotFoundPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 px-6 text-center">
      <Logo />
      <div>
        <p className="font-mono text-sm text-accent">404</p>
        <h1 className="mt-2 text-xl font-semibold">This page doesn't exist</h1>
        <p className="mt-1 text-sm text-fg-muted">The link may be broken, or the page may have moved.</p>
      </div>
      <Button as={Link} to="/dashboard">
        Go to dashboard
      </Button>
    </div>
  );
}
