import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { PublicUser, SeasonView } from '@bracket/shared';
import { api, errorMessage } from './api';

// ---------------------------------------------------------------- auth

interface AuthState {
  /** undefined while loading, null when signed out. */
  user: PublicUser | null | undefined;
  setUser: (u: PublicUser | null) => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState>(null!);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null | undefined>(undefined);

  useEffect(() => {
    api<{ user: PublicUser }>('/auth/me')
      .then((r) => setUser(r.user))
      .catch(() => setUser(null));
  }, []);

  const logout = useCallback(async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    setUser(null);
  }, []);

  return <AuthContext.Provider value={{ user, setUser, logout }}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);

/** For components rendered only when signed in. */
export function useUser(): PublicUser {
  const { user } = useAuth();
  if (!user) throw new Error('useUser called while signed out');
  return user;
}

// ---------------------------------------------------------------- season

interface SeasonState {
  season: SeasonView | null | undefined;
  reload: () => void;
}

const SeasonContext = createContext<SeasonState>(null!);

export function SeasonProvider({ children }: { children: ReactNode }) {
  const { data, reload } = useLoad(() => api<{ season: SeasonView | null }>('/season'), []);
  return <SeasonContext.Provider value={{ season: data?.season, reload }}>{children}</SeasonContext.Provider>;
}

export const useSeason = () => useContext(SeasonContext);

// ---------------------------------------------------------------- data loading

export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    fn()
      .then((d) => !cancelled && setData(d))
      .catch((e) => !cancelled && setError(errorMessage(e)));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  return { data, error, loading: data === undefined && !error, reload: () => setTick((t) => t + 1), setData };
}

// ---------------------------------------------------------------- formatting

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** ISO -> value for <input type="datetime-local"> in the browser's timezone. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(v: string): string | null {
  return v ? new Date(v).toISOString() : null;
}
