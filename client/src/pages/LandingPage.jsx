import { Link } from 'react-router';
import { ArrowRight, FileSearch, GitPullRequestArrow, Layers, Lock, MessagesSquare, Quote, RefreshCw, ShieldCheck } from 'lucide-react';
import { Button, GitHubIcon, Logo } from '../components/ui/index.js';
import { useAuth } from '../context/AuthContext.jsx';

const FEATURES = [
  {
    icon: Layers,
    title: 'Indexes the code you choose',
    body: 'Import a GitHub repository and ContextCode splits it along functions and classes, embeds each chunk with Gemini and stores it in Postgres with pgvector.',
  },
  {
    icon: Quote,
    title: 'Answers with line-level citations',
    body: 'Every claim links to the exact file and lines it relies on, from the commit that was indexed. Citations are validated on the server, so none are invented.',
  },
  {
    icon: FileSearch,
    title: 'Explore, search, explain',
    body: 'Browse the indexed tree, search code by meaning, see related files, and ask the assistant to explain, review, document or improve any selection.',
  },
  {
    icon: RefreshCw,
    title: 'Stays in sync incrementally',
    body: 'A push webhook or one click re-indexes only the files whose content changed. Answers switch to the new commit when the run completes, never half way.',
  },
  {
    icon: ShieldCheck,
    title: 'Repository content is data',
    body: 'Code and READMEs are quoted to the model as untrusted sources. The assistant never runs your code and says so when the evidence is insufficient.',
  },
  {
    icon: Lock,
    title: 'Credentials stay on the server',
    body: 'GitHub tokens are encrypted at rest and never reach the browser or the model. Sessions are httpOnly cookies you can revoke.',
  },
];

const STEPS = [
  ['Connect GitHub', 'Authorise read access with OAuth.'],
  ['Import and index', 'Pick a repository and branch. Progress streams live.'],
  ['Ask and verify', 'Chat with the codebase and open every cited line.'],
];

/** A static illustration of the chat (not live data). */
function Preview() {
  return (
    <div className="panel overflow-hidden shadow-[0_40px_120px_-40px_rgb(123_147_255/0.35)]" aria-label="Example of an answer with citations">
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5 text-[11px] text-fg-faint">
        <span className="size-2.5 rounded-full bg-ink-700" />
        <span className="size-2.5 rounded-full bg-ink-700" />
        <span className="size-2.5 rounded-full bg-ink-700" />
        <span className="ml-2 font-mono">acme/storefront · 4f2c9e1</span>
        <span className="ml-auto rounded border border-line px-1.5 py-0.5">Example</span>
      </div>
      <div className="grid md:grid-cols-[1fr_260px]">
        <div className="space-y-4 p-5 text-[13px] leading-6">
          <p className="ml-auto w-fit max-w-[85%] rounded-xl bg-ink-800 px-3.5 py-2 text-fg">How does login work?</p>
          <div className="text-fg-muted">
            <p>
              <code className="rounded bg-ink-800 px-1 font-mono text-[12px] text-fg">login()</code> looks the user up by email and compares the bcrypt hash before issuing a
              session cookie{' '}
              <span className="rounded bg-accent-soft px-1 font-mono text-[11px] text-accent-strong">src/auth/login.js:12-27</span>.
            </p>
            <p className="mt-2">
              The cookie is verified on each request by the auth middleware{' '}
              <span className="rounded bg-accent-soft px-1 font-mono text-[11px] text-accent-strong">src/middleware/auth.js:8-21</span>.
            </p>
          </div>
        </div>
        <div className="hidden border-l border-line bg-ink-950/60 p-3 font-mono text-[11px] leading-5 md:block">
          <p className="label mb-2 font-sans">Sources</p>
          {['src/auth/login.js', 'src/middleware/auth.js', 'src/routes/auth.js'].map((f, i) => (
            <div key={f} className="mb-1.5 rounded-md border border-line bg-ink-900 px-2 py-1.5">
              <span className="text-accent-strong">S{i + 1}</span> <span className="text-fg-muted">{f}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function LandingPage() {
  const { status } = useAuth();
  const signedIn = status === 'authenticated';

  return (
    <div className="min-h-dvh overflow-x-hidden">
      <header className="sticky top-0 z-30 border-b border-line/70 bg-ink-950/80 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-5">
          <Logo />
          <nav className="ml-auto flex items-center gap-2">
            {signedIn ? (
              <Button as={Link} to="/dashboard" variant="primary" size="sm">
                Open dashboard <ArrowRight className="size-3.5" />
              </Button>
            ) : (
              <>
                <Button as={Link} to="/login" variant="ghost" size="sm">
                  Sign in
                </Button>
                <Button as={Link} to="/register" variant="primary" size="sm">
                  Get started
                </Button>
              </>
            )}
          </nav>
        </div>
      </header>

      <main>
        <section className="relative">
          <div className="grid-bg pointer-events-none absolute inset-0 opacity-50" aria-hidden />
          <div className="relative mx-auto max-w-6xl px-5 pb-16 pt-16 sm:pt-24">
            <p className="inline-flex items-center gap-2 rounded-full border border-line-strong bg-ink-900 px-3 py-1 text-xs text-fg-muted">
              <GitHubIcon className="size-3.5" /> For GitHub repositories
            </p>
            <h1 className="mt-5 max-w-3xl text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
              Ask your codebase. <span className="text-accent">Get answers you can check.</span>
            </h1>
            <p className="mt-5 max-w-2xl text-base text-fg-muted sm:text-lg">
              ContextCode indexes a repository and answers questions about its architecture, flows and bugs, citing the files and lines behind every statement.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button as={Link} to={signedIn ? '/dashboard' : '/register'} variant="primary" size="lg">
                {signedIn ? 'Open dashboard' : 'Create an account'} <ArrowRight className="size-4" />
              </Button>
              {!signedIn && (
                <Button as={Link} to="/login" size="lg">
                  Sign in
                </Button>
              )}
            </div>
            <div className="mt-14">
              <Preview />
            </div>
          </div>
        </section>

        <section className="border-t border-line bg-ink-900/40">
          <div className="mx-auto max-w-6xl px-5 py-16">
            <h2 className="text-2xl font-semibold tracking-tight">Built for understanding unfamiliar code</h2>
            <div className="mt-8 grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map(({ icon: Icon, title, body }) => (
                <div key={title} className="bg-ink-950 p-6">
                  <Icon className="size-5 text-accent" aria-hidden />
                  <h3 className="mt-4 text-sm font-semibold">{title}</h3>
                  <p className="mt-1.5 text-sm leading-6 text-fg-muted">{body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="border-t border-line">
          <div className="mx-auto grid max-w-6xl gap-10 px-5 py-16 lg:grid-cols-[1fr_1.2fr]">
            <div>
              <h2 className="text-2xl font-semibold tracking-tight">From repository to answers in three steps</h2>
              <p className="mt-3 text-sm text-fg-muted">Indexing runs in the background with live progress. Questions use the last completed snapshot, so re-indexing never interrupts you.</p>
            </div>
            <ol className="space-y-3">
              {STEPS.map(([title, body], i) => (
                <li key={title} className="panel flex items-start gap-4 p-4">
                  <span className="grid size-7 shrink-0 place-items-center rounded-lg border border-accent/30 bg-accent-soft font-mono text-xs text-accent-strong">{i + 1}</span>
                  <div>
                    <p className="text-sm font-medium">{title}</p>
                    <p className="text-sm text-fg-muted">{body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="border-t border-line bg-ink-900/40">
          <div className="mx-auto flex max-w-6xl flex-col items-start gap-5 px-5 py-14 sm:flex-row sm:items-center">
            <div className="flex-1">
              <h2 className="text-xl font-semibold tracking-tight">Start with one repository</h2>
              <p className="mt-1 text-sm text-fg-muted">Connect GitHub, index it, and ask your first question.</p>
            </div>
            <div className="flex gap-2">
              <Button as={Link} to={signedIn ? '/repositories' : '/register'} variant="primary">
                <GitPullRequestArrow className="size-4" /> {signedIn ? 'Import a repository' : 'Get started'}
              </Button>
              <Button as={Link} to={signedIn ? '/dashboard' : '/login'}>
                <MessagesSquare className="size-4" /> {signedIn ? 'Dashboard' : 'Sign in'}
              </Button>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-5 py-6 text-xs text-fg-faint">
          <Logo />
          <span className="ml-auto">Answers come from indexed code and can still be wrong. Check the cited lines.</span>
        </div>
      </footer>
    </div>
  );
}
