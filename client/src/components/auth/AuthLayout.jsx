import { Logo } from '../ui/index.js';

/** Decorative product preview on the right; it is static marketing copy, not app data. */
function Preview() {
  return (
    <div className="relative w-full max-w-md">
      <div className="panel overflow-hidden shadow-2xl">
        <div className="flex items-center gap-1.5 border-b border-line px-4 py-2.5">
          {[0, 1, 2].map((i) => (
            <span key={i} className="size-2.5 rounded-full bg-ink-700" />
          ))}
          <span className="ml-2 font-mono text-[11px] text-fg-faint">acme/storefront · main</span>
        </div>
        <div className="space-y-4 p-5 text-sm">
          <div className="ml-auto w-fit max-w-[85%] rounded-xl rounded-br-sm bg-ink-800 px-3.5 py-2 text-fg">
            Where is the login flow implemented?
          </div>
          <div className="space-y-2.5 text-fg-muted">
            <p>
              Login starts in <code className="rounded bg-ink-800 px-1 font-mono text-[12px] text-accent-strong">LoginForm</code>, which posts
              to <code className="rounded bg-ink-800 px-1 font-mono text-[12px] text-accent-strong">/api/auth/login</code>. The handler verifies the
              password hash and issues a session cookie.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {['src/pages/Login.jsx (Lines 12-48)', 'server/routes/auth.js (Lines 20-45)'].map((c) => (
                <span key={c} className="rounded-md border border-accent/25 bg-accent-soft px-2 py-0.5 font-mono text-[11px] text-accent-strong">
                  {c}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="pointer-events-none absolute -inset-10 -z-10 rounded-full bg-accent/10 blur-3xl" />
    </div>
  );
}

export function AuthLayout({ title, subtitle, children, footer }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="flex flex-col px-6 py-8 sm:px-12">
        <Logo />
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-12">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1.5 text-sm text-fg-muted">{subtitle}</p>
          <div className="mt-8">{children}</div>
          <div className="mt-6 text-sm text-fg-muted">{footer}</div>
        </div>
      </div>
      <div className="relative hidden items-center justify-center overflow-hidden border-l border-line bg-ink-900 p-12 lg:flex">
        <div className="grid-bg absolute inset-0 opacity-40" />
        <div className="relative space-y-10">
          <div className="max-w-md">
            <p className="label">Codebase intelligence</p>
            <h2 className="mt-3 text-3xl font-semibold leading-tight tracking-tight">
              Ask your repository.
              <br />
              <span className="text-fg-muted">Get answers with receipts.</span>
            </h2>
            <p className="mt-3 text-sm text-fg-muted">
              Every answer cites the exact files and line ranges it came from, so you can verify instead of trust.
            </p>
          </div>
          <Preview />
        </div>
      </div>
    </div>
  );
}
