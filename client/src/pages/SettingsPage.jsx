import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Activity, CheckCircle2, CircleAlert, KeyRound, LogOut, ShieldCheck, Trash2, Unplug } from 'lucide-react';
import { PageHeader } from '../components/layout/AppShell.jsx';
import { Badge, Button, Card, CardHeader, GitHubIcon, Input, Modal, Skeleton, useToast } from '../components/ui/index.js';
import { authApi, githubApi, systemApi } from '../api/endpoints.js';
import { apiError } from '../api/client.js';
import { useAsync } from '../hooks/useAsync.js';
import { useAuth } from '../context/AuthContext.jsx';
import { timeAgo } from '../lib/format.js';

const OAUTH_ERRORS = {
  invalid_state: 'The GitHub sign-in could not be verified. Please try again.',
  access_denied: 'GitHub access was not granted.',
  not_configured: 'GitHub OAuth is not configured on the server yet. See the note below.',
};

function ProfileCard() {
  const { user, updateUser } = useAuth();
  const toast = useToast();
  const [name, setName] = useState(user.name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await authApi.updateProfile({ name });
      updateUser(res.user);
      setName(res.user.name);
      toast('Profile updated', 'success');
    } catch (err) {
      setError(apiError(err).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader title="Profile" />
      <form onSubmit={save} className="grid gap-4 p-5 sm:grid-cols-3">
        <Input label="Name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} error={error} />
        <div>
          <p className="mb-1.5 text-xs font-medium text-fg-muted">Email</p>
          <p className="flex h-10 items-center text-sm">{user.email}</p>
        </div>
        <div>
          <p className="mb-1.5 text-xs font-medium text-fg-muted">Member since</p>
          <p className="flex h-10 items-center text-sm">{new Date(user.createdAt).toLocaleDateString()}</p>
        </div>
        <div className="sm:col-span-3">
          <Button type="submit" size="sm" variant="primary" loading={saving} disabled={!name.trim() || name.trim() === user.name}>
            Save profile
          </Button>
        </div>
      </form>
    </Card>
  );
}

function SecurityCard() {
  const toast = useToast();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '' });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [revoking, setRevoking] = useState(false);

  async function changePassword(e) {
    e.preventDefault();
    setSaving(true);
    setErrors({});
    try {
      await authApi.changePassword(form);
      setForm({ currentPassword: '', newPassword: '' });
      toast('Password changed. Other sessions were signed out.', 'success');
    } catch (err) {
      const { message, details, code } = apiError(err);
      if (details?.length) setErrors(Object.fromEntries(details.map((d) => [d.field, d.message])));
      else setErrors(code === 'INVALID_PASSWORD' ? { currentPassword: message } : { form: message });
    } finally {
      setSaving(false);
    }
  }

  async function revoke() {
    setRevoking(true);
    try {
      await authApi.revokeSessions();
      toast('Signed out of every other session', 'success');
    } catch (err) {
      toast(apiError(err).message, 'error');
    } finally {
      setRevoking(false);
    }
  }

  return (
    <Card>
      <CardHeader title="Security" description="Changing your password signs out every other browser." />
      <form onSubmit={changePassword} className="grid gap-4 p-5 sm:grid-cols-2">
        <Input
          label="Current password"
          type="password"
          autoComplete="current-password"
          value={form.currentPassword}
          onChange={(e) => setForm((f) => ({ ...f, currentPassword: e.target.value }))}
          error={errors.currentPassword}
        />
        <Input
          label="New password"
          type="password"
          autoComplete="new-password"
          value={form.newPassword}
          onChange={(e) => setForm((f) => ({ ...f, newPassword: e.target.value }))}
          error={errors.newPassword}
          hint="At least 8 characters with a letter and a number"
        />
        {errors.form && <p className="text-xs text-danger sm:col-span-2">{errors.form}</p>}
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <Button type="submit" size="sm" variant="primary" loading={saving} disabled={!form.currentPassword || !form.newPassword}>
            <KeyRound className="size-3.5" /> Change password
          </Button>
          <Button type="button" size="sm" onClick={revoke} loading={revoking}>
            <LogOut className="size-3.5" /> Sign out other sessions
          </Button>
        </div>
      </form>
    </Card>
  );
}

function StatusRow({ ok, title, children }) {
  return (
    <li className="flex gap-3 py-3 first:pt-0 last:pb-0">
      {ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" /> : <CircleAlert className="mt-0.5 size-4 shrink-0 text-warn" />}
      <div className="min-w-0 text-sm">
        <p className="font-medium">
          {title} <Badge tone={ok ? 'ok' : 'warn'}>{ok ? 'Configured' : 'Not configured'}</Badge>
        </p>
        <div className="mt-1 text-xs text-fg-muted">{children}</div>
      </div>
    </li>
  );
}

/** Server configuration as reported by /api/system/status: which features are on, never the secrets. */
function SystemCard() {
  const { data, loading, error } = useAsync(() => systemApi.status(), []);
  const code = (t) => <code className="font-mono text-fg">{t}</code>;
  return (
    <Card>
      <CardHeader
        title="Server configuration"
        description="Set in server/.env. Credentials stay on the server."
        action={
          <Button as={Link} to="/usage" size="sm" variant="ghost">
            <Activity className="size-3.5" /> AI usage
          </Button>
        }
      />
      <div className="p-5">
        {loading ? (
          <Skeleton className="h-24" />
        ) : error ? (
          <p className="text-sm text-danger">{error.message}</p>
        ) : (
          <ul className="divide-y divide-line/60">
            <StatusRow ok={data.ai.configured} title="Gemini AI">
              {data.ai.configured ? (
                <>
                  Chat model {code(data.ai.chatModel)}, embedding model {code(data.ai.embeddingModel)}.
                </>
              ) : (
                <>Indexing and chat need {code('GEMINI_API_KEY')}. Create a key in Google AI Studio, add it to server/.env and restart the API.</>
              )}
            </StatusRow>
            <StatusRow ok={data.github.configured} title="GitHub OAuth">
              {data.github.configured ? (
                <>Callback URL {code(data.github.callbackUrl)}.</>
              ) : (
                <>
                  Create a GitHub OAuth App with callback URL {code(data.github.callbackUrl)}, then set {code('GITHUB_CLIENT_ID')} and {code('GITHUB_CLIENT_SECRET')}.
                </>
              )}
            </StatusRow>
            <StatusRow ok={data.webhooks.configured} title="Push webhooks">
              {data.webhooks.configured ? (
                <>Receiving at {code(data.webhooks.url)}.</>
              ) : (
                <>Optional. Set {code('GITHUB_WEBHOOK_SECRET')} to re-index automatically on push. Manual sync works without it.</>
              )}
            </StatusRow>
            <StatusRow ok={data.pricing.configured} title="Cost estimates">
              {data.pricing.configured ? (
                <>Prices set for {data.pricing.models.map((m, i) => <span key={m}>{i > 0 && ', '}{code(m)}</span>)}.</>
              ) : (
                <>Optional. Set {code('AI_PRICING')} (USD per million tokens) to estimate costs on the usage page.</>
              )}
            </StatusRow>
          </ul>
        )}
      </div>
    </Card>
  );
}

function DangerZone() {
  const { logout } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [deleting, setDeleting] = useState(false);

  async function remove(e) {
    e.preventDefault();
    setDeleting(true);
    setError(null);
    try {
      await authApi.deleteAccount(password);
      toast('Your account and all its data were deleted', 'success');
      await logout(); // the protected route then returns to the sign-in page
    } catch (err) {
      setError(apiError(err).message);
      setDeleting(false);
    }
  }

  return (
    <Card className="border-danger/30">
      <CardHeader
        title="Delete account"
        description="Removes your account, imported repositories, indexes, conversations and usage history. GitHub grants are revoked. This cannot be undone."
        action={
          <Button size="sm" variant="danger" onClick={() => setOpen(true)}>
            <Trash2 className="size-3.5" /> Delete account
          </Button>
        }
      />
      <Modal open={open} onClose={() => setOpen(false)} title="Delete your account?" description="Enter your password to confirm. Nothing on GitHub is changed except revoking ContextCode's access.">
        <form onSubmit={remove} className="space-y-4 p-5">
          <Input label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={error} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={deleting} disabled={!password}>
              Delete permanently
            </Button>
          </div>
        </form>
      </Modal>
    </Card>
  );
}

export default function SettingsPage() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [removing, setRemoving] = useState(null);
  const { data, loading, error, reload } = useAsync(() => githubApi.status(), []);

  // Result of the OAuth round-trip arrives as query params.
  useEffect(() => {
    const result = params.get('github');
    if (!result) return;
    if (result === 'connected') toast(`Connected GitHub as @${params.get('login')}`, 'success');
    else toast(OAUTH_ERRORS[params.get('reason')] ?? 'Connecting GitHub failed. Please try again.', 'error');
    setParams({}, { replace: true });
  }, [params, setParams, toast]);

  async function disconnect(account) {
    setRemoving(account.id);
    try {
      await githubApi.disconnect(account.id);
      toast(`Disconnected @${account.login}`, 'success');
      await reload({ silent: true });
    } catch (err) {
      toast(apiError(err).message, 'error');
    } finally {
      setRemoving(null);
    }
  }

  return (
    <>
      <PageHeader title="Settings" description="Your account and connected services." />
      <div className="max-w-3xl space-y-6 px-6 py-6 lg:px-8">
        <ProfileCard />

        <Card>
          <CardHeader
            title="GitHub"
            description="Repositories are read with your GitHub OAuth token."
            action={
              data?.configured && (
                <Button as="a" href={githubApi.connectUrl} size="sm" variant={data.accounts.length ? 'secondary' : 'primary'}>
                  <GitHubIcon className="size-3.5" /> {data.accounts.length ? 'Reconnect' : 'Connect GitHub'}
                </Button>
              )
            }
          />
          <div className="p-5">
            {loading && <Skeleton className="h-12" />}
            {error && <p className="text-sm text-danger">{error.message}</p>}
            {data && !data.configured && (
              <div className="rounded-lg border border-warn/30 bg-warn/10 p-4 text-sm text-warn">
                GitHub OAuth is not configured on the server. Set <code className="font-mono">GITHUB_CLIENT_ID</code> and{' '}
                <code className="font-mono">GITHUB_CLIENT_SECRET</code> in <code className="font-mono">server/.env</code> and restart the API.
              </div>
            )}
            {data?.configured && !data.accounts.length && <p className="text-sm text-fg-muted">No GitHub account connected yet.</p>}
            <ul className="space-y-3">
              {data?.accounts.map((a) => (
                <li key={a.id} className="flex items-center gap-3 rounded-lg border border-line bg-ink-850 p-3">
                  {a.avatarUrl ? (
                    <img src={a.avatarUrl} alt="" className="size-9 rounded-full" />
                  ) : (
                    <div className="grid size-9 place-items-center rounded-full bg-ink-800">
                      <GitHubIcon className="size-4" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">@{a.login}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      {a.scopes.map((s) => (
                        <Badge key={s}>{s}</Badge>
                      ))}
                      <span className="text-xs text-fg-faint">connected {timeAgo(a.createdAt)}</span>
                    </div>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => disconnect(a)} loading={removing === a.id}>
                    <Unplug className="size-3.5" /> Disconnect
                  </Button>
                </li>
              ))}
            </ul>
            <p className="mt-4 flex items-start gap-2 text-xs text-fg-faint">
              <ShieldCheck className="mt-px size-3.5 shrink-0 text-ok" />
              Tokens are encrypted with AES-256-GCM on the server and are never sent to your browser or to the AI model. Disconnecting also revokes the grant on GitHub.
            </p>
          </div>
        </Card>
        <SecurityCard />
        <SystemCard />
        <DangerZone />
      </div>
    </>
  );
}
