import { useState } from 'react';
import { Link } from 'react-router';
import { Lock, Mail } from 'lucide-react';
import { AuthLayout } from '../components/auth/AuthLayout.jsx';
import { Button, Input } from '../components/ui/index.js';
import { useAuth } from '../context/AuthContext.jsx';
import { apiError } from '../api/client.js';

export default function LoginPage() {
  const { login } = useAuth();
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      // PublicOnlyRoute redirects to ?next= as soon as the session is set.
      await login(form);
    } catch (err) {
      setError(apiError(err).message);
      setSubmitting(false);
    }
  }

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Sign in to continue to your repositories."
      footer={
        <>
          New to ContextCode?{' '}
          <Link to="/register" className="font-medium text-accent hover:text-accent-strong">
            Create an account
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        {error && (
          <div role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
            {error}
          </div>
        )}
        <Input label="Email" type="email" icon={Mail} autoComplete="email" required value={form.email} onChange={set('email')} placeholder="you@company.com" />
        <Input label="Password" type="password" icon={Lock} autoComplete="current-password" required value={form.password} onChange={set('password')} placeholder="••••••••" />
        <Button type="submit" variant="primary" size="lg" className="w-full justify-center" loading={submitting}>
          Sign in
        </Button>
      </form>
    </AuthLayout>
  );
}
