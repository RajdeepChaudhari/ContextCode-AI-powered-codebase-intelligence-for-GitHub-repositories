import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import clsx from 'clsx';
import { Activity, FolderGit2, LayoutDashboard, LogOut, Menu, Settings, X } from 'lucide-react';
import { Logo, GitHubIcon } from '../ui/index.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { githubApi } from '../../api/endpoints.js';

const NAV = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/repositories', label: 'Repositories', icon: FolderGit2 },
  { to: '/usage', label: 'AI usage', icon: Activity },
  { to: '/settings', label: 'Settings', icon: Settings },
];

function Sidebar({ onNavigate }) {
  const { user, logout } = useAuth();
  const [github, setGithub] = useState(null);

  useEffect(() => {
    githubApi.status().then(setGithub).catch(() => setGithub({ accounts: [] }));
  }, []);
  const account = github?.accounts?.[0];

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center px-4">
        <Link to="/dashboard" onClick={onNavigate} aria-label="ContextCode home">
          <Logo />
        </Link>
      </div>

      <nav className="mt-2 flex-1 space-y-0.5 px-2" aria-label="Primary">
        {NAV.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            onClick={onNavigate}
            className={({ isActive }) =>
              clsx(
                'group flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition-colors',
                isActive ? 'bg-ink-800 text-fg' : 'text-fg-muted hover:bg-ink-850 hover:text-fg',
              )
            }
          >
            {({ isActive }) => (
              <>
                <Icon className={clsx('size-4', isActive ? 'text-accent' : 'text-fg-faint group-hover:text-fg-muted')} />
                {label}
              </>
            )}
          </NavLink>
        ))}
      </nav>

      <div className="space-y-2 border-t border-line p-3">
        <Link
          to="/settings"
          onClick={onNavigate}
          className="flex items-center gap-2.5 rounded-lg border border-line bg-ink-850 px-2.5 py-2 text-xs hover:border-line-strong"
        >
          {account ? (
            <>
              {account.avatarUrl ? <img src={account.avatarUrl} alt="" className="size-5 rounded-full" /> : <GitHubIcon className="size-4 text-fg-muted" />}
              <span className="min-w-0 flex-1 truncate text-fg">{account.login}</span>
              <span className="size-1.5 rounded-full bg-ok" title="Connected" />
            </>
          ) : (
            <>
              <GitHubIcon className="size-4 text-fg-muted" />
              <span className="flex-1 text-fg-muted">{github ? 'Connect GitHub' : 'GitHub'}</span>
            </>
          )}
        </Link>
        <div className="flex items-center gap-2.5 px-1">
          <div className="grid size-7 place-items-center rounded-full bg-accent-soft text-xs font-semibold text-accent-strong">
            {user?.name?.[0]?.toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium text-fg">{user?.name}</p>
            <p className="truncate text-[11px] text-fg-faint">{user?.email}</p>
          </div>
          <button onClick={logout} className="rounded-md p-1.5 text-fg-faint hover:bg-ink-800 hover:text-fg" aria-label="Log out" title="Log out">
            <LogOut className="size-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

export function AppShell() {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setOpen(false), [location.pathname]);

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 border-r border-line bg-ink-900 lg:block">
        <Sidebar />
      </aside>

      {/* Mobile drawer */}
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
          <aside className="relative h-full w-64 border-r border-line bg-ink-900 animate-fade-in">
            <button onClick={() => setOpen(false)} className="absolute right-3 top-4 p-1 text-fg-faint" aria-label="Close menu">
              <X className="size-4" />
            </button>
            <Sidebar onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-ink-950/80 px-4 backdrop-blur lg:hidden">
          <button onClick={() => setOpen(true)} className="rounded-md p-1.5 text-fg-muted hover:bg-ink-800" aria-label="Open menu">
            <Menu className="size-5" />
          </button>
          <Logo />
        </header>
        <main className="flex-1">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

export function PageHeader({ title, description, actions }) {
  return (
    <div className="flex flex-col gap-4 border-b border-line px-6 py-6 sm:flex-row sm:items-end sm:justify-between lg:px-8">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-fg">{title}</h1>
        {description && <p className="mt-1 text-sm text-fg-muted">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}
