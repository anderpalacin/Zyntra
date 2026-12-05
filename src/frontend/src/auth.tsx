import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError, SESSION_EXPIRED } from './api';
import type { AuthResponse, User } from './types';

const TOKEN_KEY = 'zyntra_token';

function readToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function writeToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* almacenamiento no disponible: la sesión dura lo que la pestaña */
  }
}

interface AuthState {
  user: User | null;
  token: string | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string) => Promise<void>;
  logout: () => void;
  updateName: (name: string) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  logoutAll: () => Promise<void>;
  deleteAccount: (password: string) => Promise<void>;
  /** Mensaje para la página de login cuando la sesión se cerró sola. */
  notice: string | null;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(readToken);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(() => readToken() !== null);

  const [notice, setNotice] = useState<string | null>(null);

  const logout = useCallback(() => {
    writeToken(null);
    setToken(null);
    setUser(null);
  }, []);

  // Cualquier petición con token que reciba 401 cierra la sesión (ver api.ts).
  useEffect(() => {
    const onExpired = () => {
      if (!readToken()) return;
      logout();
      setNotice('Your session has ended. Please log in again.');
    };
    window.addEventListener(SESSION_EXPIRED, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED, onExpired);
  }, [logout]);

  // Otra pestaña cerró o abrió sesión: esta la sigue.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== TOKEN_KEY) return;
      setToken(e.newValue);
      setUser(null);
      if (!e.newValue) setLoading(false);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Al recargar, recupera el usuario a partir del token guardado.
  useEffect(() => {
    if (!token || user) return;
    let cancelled = false;
    setLoading(true);
    api
      .me(token)
      .then((u) => !cancelled && setUser(u))
      .catch((err) => {
        if (!cancelled && err instanceof ApiError && err.status === 401) logout();
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [token, user, logout]);

  const accept = useCallback((res: AuthResponse) => {
    writeToken(res.token);
    setToken(res.token);
    setUser(res.user);
    setNotice(null);
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      user,
      token,
      loading,
      login: async (email, password) => accept(await api.login(email, password)),
      register: async (name, email, password) => accept(await api.register(name, email, password)),
      logout,
      notice,
      updateName: async (name) => accept(await api.updateName(token!, name)),
      changePassword: async (current, next) => accept(await api.changePassword(token!, current, next)),
      logoutAll: async () => {
        await api.logoutAll(token!);
        logout();
      },
      deleteAccount: async (password) => {
        await api.deleteAccount(token!, password);
        logout();
      },
    }),
    [user, token, loading, notice, accept, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
