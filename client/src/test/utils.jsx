import { render } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { AuthProvider } from '../context/AuthContext.jsx';
import { ToastProvider } from '../components/ui/Toast.jsx';

export function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="location">{loc.pathname + loc.search}</div>;
}

/** Renders `routes` (an array of <Route>) inside the real providers at `path`. */
export function renderApp(routes, { path = '/' } = {}) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ToastProvider>
        <AuthProvider>
          <Routes>{routes}</Routes>
          <LocationProbe />
        </AuthProvider>
      </ToastProvider>
    </MemoryRouter>,
  );
}

export const apiErr = (status, message, extra = {}) =>
  Object.assign(new Error(message), { response: { status, data: { error: { code: 'X', message, ...extra } } } });

export const USER = { id: 'u1', name: 'Ada Lovelace', email: 'ada@example.com', createdAt: '2026-01-01T00:00:00Z' };
