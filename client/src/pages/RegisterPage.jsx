import { useState } from 'react';
import { Link } from 'react-router';
import { Lock, Mail, User } from 'lucide-react';
import { AuthLayout } from '../components/auth/AuthLayout.jsx';
import { Button, Input } from '../components/ui/index.js';
import { useAuth } from '../context/AuthContext.jsx';
import { apiError } from '../api/client.js';

function validate({ name, email, password }) {
  const errors = {};
  if (!name.trim()) errors.name = 'Name is required';
  if (!/^\S+@\S+\.\S+$/.test(email)) errors.email = 'Enter a valid email address';
  if (password.length < 8) errors.password = 'Password must be at least 8 characters';
  else if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) errors.password = 'Use at least one letter and one number';
  return errors;
}

export default function RegisterPage() {
  const { register } = useAuth();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e) {
    e.preventDefault();
    const found = validate(form);
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length) return;
    setSubmitting(true);
    try {
      await register(form); // PublicOnlyRoute takes over the redirect
    } catch (err) {
      const { message, details } = apiError(err);
      if (details?.length) setErrors(Object.fromEntries(details.map((d) => [d.field, d.message])));
      else setFormError(message);
      setSubmitting(false);
    }
  }

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <AuthLayout
      title="Create your account"
      subtitle="Connect GitHub and start asking questions in minutes."
      footer={
        <>
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-accent hover:text-accent-strong">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        {formError && (
          <div role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
            {formError}
          </div>
        )}
        <Input label="Name" icon={User} autoComplete="name" value={form.name} onChange={set('name')} error={errors.name} placeholder="Ada Lovelace" />
        <Input label="Email" type="email" icon={Mail} autoComplete="email" value={form.email} onChange={set('email')} error={errors.email} placeholder="you@company.com" />
        <Input
          label="Password"
          type="password"
          icon={Lock}
          autoComplete="new-password"
          value={form.password}
          onChange={set('password')}
          error={errors.password}
          hint="8+ characters, with a letter and a number."
          placeholder="••••••••"
        />
        <Button type="submit" variant="primary" size="lg" className="w-full justify-center" loading={submitting}>
          Create account
        </Button>
      </form>
    </AuthLayout>
  );
}
