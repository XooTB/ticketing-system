import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, clearToken, getToken, setToken, type User } from './api';

type AuthState = {
  user: User | null;
  token: string | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<User>;
  register: (name: string, email: string, password: string) => Promise<User>;
  logout: () => void;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setTokenState] = useState<string | null>(getToken());
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(!!getToken());

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    api<User>('GET', '/auth/me')
      .then((u) => !cancelled && setUser(u))
      .catch(() => {
        if (cancelled) return;
        clearToken();
        setTokenState(null);
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
    // Only on first load; login/register set the user directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function accept(result: { token: string; user: User }) {
    setToken(result.token);
    setTokenState(result.token);
    setUser(result.user);
    return result.user;
  }

  const value: AuthState = {
    user,
    token,
    loading,
    login: async (email, password) => accept(await api('POST', '/auth/login', { email, password })),
    register: async (name, email, password) => accept(await api('POST', '/auth/register', { name, email, password })),
    logout: () => {
      clearToken();
      setTokenState(null);
      setUser(null);
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
