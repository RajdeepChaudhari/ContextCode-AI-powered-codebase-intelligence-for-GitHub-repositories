import { describe, expect, it, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router';
import { renderApp, apiErr, USER } from './utils.jsx';
import { ProtectedRoute, PublicOnlyRoute, safeNext } from '../components/layout/RouteGuards.jsx';
import LoginPage from '../pages/LoginPage.jsx';
import RegisterPage from '../pages/RegisterPage.jsx';
import { authApi } from '../api/endpoints.js';

vi.mock('../api/endpoints.js', () => ({
  authApi: { me: vi.fn(), login: vi.fn(), register: vi.fn(), logout: vi.fn() },
}));

const routes = [
  <Route key="pub" element={<PublicOnlyRoute />}>
    <Route path="/login" element={<LoginPage />} />
    <Route path="/register" element={<RegisterPage />} />
  </Route>,
  <Route key="priv" element={<ProtectedRoute />}>
    <Route path="/dashboard" element={<h1>Dashboard</h1>} />
    <Route path="/repositories/:id" element={<h1>Repo</h1>} />
  </Route>,
];

beforeEach(() => {
  vi.clearAllMocks();
  authApi.me.mockRejectedValue(apiErr(401, 'Authentication required'));
});

describe('route protection', () => {
  it('redirects anonymous users to login, preserving the target', async () => {
    renderApp(routes, { path: '/repositories/r1' });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/login?next=%2Frepositories%2Fr1'));
  });

  it('lets authenticated users through and bounces them away from /login', async () => {
    authApi.me.mockResolvedValue({ user: USER });
    renderApp(routes, { path: '/login' });
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
  });

  it('safeNext only allows same-site relative paths', () => {
    expect(safeNext('/repositories/1')).toBe('/repositories/1');
    expect(safeNext('//evil.com')).toBe('/dashboard');
    expect(safeNext('https://evil.com')).toBe('/dashboard');
    expect(safeNext(null)).toBe('/dashboard');
  });
});

describe('login', () => {
  it('signs in and returns to the requested page', async () => {
    authApi.login.mockResolvedValue({ user: USER });
    renderApp(routes, { path: '/login?next=/repositories/r1' });
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Email'), 'ada@example.com');
    await user.type(screen.getByLabelText('Password'), 'Passw0rd!');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(authApi.login).toHaveBeenCalledWith({ email: 'ada@example.com', password: 'Passw0rd!' });
    expect(await screen.findByRole('heading', { name: 'Repo' })).toBeInTheDocument();
  });

  it('shows the server error on bad credentials', async () => {
    authApi.login.mockRejectedValue(apiErr(401, 'Invalid email or password'));
    renderApp(routes, { path: '/login' });
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Email'), 'ada@example.com');
    await user.type(screen.getByLabelText('Password'), 'nope');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
  });
});

describe('register', () => {
  it('validates client-side before calling the API', async () => {
    renderApp(routes, { path: '/register' });
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Email'), 'bad-email');
    await user.type(screen.getByLabelText('Password'), 'short');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(screen.getByText('Name is required')).toBeInTheDocument();
    expect(screen.getByText('Enter a valid email address')).toBeInTheDocument();
    expect(screen.getByText('Password must be at least 8 characters')).toBeInTheDocument();
    expect(authApi.register).not.toHaveBeenCalled();
  });

  it('creates the account and lands on the dashboard', async () => {
    authApi.register.mockResolvedValue({ user: USER });
    renderApp(routes, { path: '/register' });
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Name'), 'Ada');
    await user.type(screen.getByLabelText('Email'), 'ada@example.com');
    await user.type(screen.getByLabelText('Password'), 'Passw0rd1');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
  });
});
