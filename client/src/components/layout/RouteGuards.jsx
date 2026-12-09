import { Navigate, Outlet, useLocation, useSearchParams } from 'react-router';
import { useAuth } from '../../context/AuthContext.jsx';
import { FullPageSpinner } from '../ui/index.js';

export function ProtectedRoute() {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <FullPageSpinner />;
  if (status === 'anonymous') {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  return <Outlet />;
}

/** Login/register: once a session exists, continue to `?next=` (or the dashboard). */
export function PublicOnlyRoute() {
  const { status } = useAuth();
  const [params] = useSearchParams();
  if (status === 'loading') return <FullPageSpinner />;
  if (status === 'authenticated') return <Navigate to={safeNext(params.get('next'))} replace />;
  return <Outlet />;
}

/** Only allow same-site relative redirects after login (prevents open redirects). */
export function safeNext(next) {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard';
}
