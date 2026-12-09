import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { authApi } from '../api/endpoints.js';
import { setUnauthorizedHandler } from '../api/client.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState('loading'); // loading | authenticated | anonymous

  const setSession = useCallback((u) => {
    setUser(u);
    setStatus(u ? 'authenticated' : 'anonymous');
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => setSession(null));
    authApi
      .me()
      .then(({ user: u }) => setSession(u))
      .catch(() => setSession(null));
  }, [setSession]);

  const value = useMemo(
    () => ({
      user,
      status,
      login: async (body) => setSession((await authApi.login(body)).user),
      register: async (body) => setSession((await authApi.register(body)).user),
      /** Replaces the cached user after a profile change. */
      updateUser: (u) => setUser(u),
      logout: async () => {
        await authApi.logout().catch(() => {});
        setSession(null);
      },
    }),
    [user, status, setSession],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
