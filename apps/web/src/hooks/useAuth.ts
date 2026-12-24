import { useCallback, useState } from 'react';
import type { PublicUser } from '@krikbuzz/shared';
import { api } from '../services/api';

const STORAGE_KEY = 'krikbuzz_auth_v1';

interface StoredAuth {
  token: string;
  user: PublicUser;
}

function readStoredAuth(): StoredAuth | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredAuth;
    if (!parsed?.token || !parsed?.user?.id) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function useAuth() {
  const [auth, setAuth] = useState<StoredAuth | null>(() => readStoredAuth());

  const persist = useCallback((next: StoredAuth | null) => {
    setAuth(next);
    try {
      if (next) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } else {
        localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      const payload = await api.login({ email, password });
      persist(payload);
      return payload.user;
    },
    [persist]
  );

  const signup = useCallback(
    async (name: string, email: string, password: string) => {
      const payload = await api.signup({ name, email, password });
      persist(payload);
      return payload.user;
    },
    [persist]
  );

  const logout = useCallback(() => {
    persist(null);
  }, [persist]);

  return {
    token: auth?.token ?? null,
    user: auth?.user ?? null,
    login,
    signup,
    logout,
  };
}
