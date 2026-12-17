import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { api, isTransientServerWakeError, warmUpBackend } from '../services/api';
import { AuthResponse } from '../types';

interface AuthContextValue {
  auth: AuthResponse | null;
  loading: boolean;
  serverWaking: boolean;
  login: (email: string, password: string) => Promise<AuthResponse>;
  register: (payload: Record<string, unknown>) => Promise<AuthResponse>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function readStoredAuth(): AuthResponse | null {
  try {
    const raw = localStorage.getItem('carebridge_auth');
    return raw ? (JSON.parse(raw) as AuthResponse) : null;
  } catch {
    localStorage.removeItem('carebridge_auth');
    return null;
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [auth, setAuth] = useState<AuthResponse | null>(readStoredAuth);
  const [loading, setLoading] = useState(true);
  const [serverWaking, setServerWaking] = useState(false);
  const activeWarmOpsRef = useRef(0);

  const runWithWarmIndicator = async <T,>(fn: () => Promise<T>): Promise<T> => {
    activeWarmOpsRef.current += 1;
    const timer = window.setTimeout(() => {
      if (activeWarmOpsRef.current > 0) {
        setServerWaking(true);
      }
    }, 1200);
    try {
      return await fn();
    } finally {
      window.clearTimeout(timer);
      activeWarmOpsRef.current = Math.max(0, activeWarmOpsRef.current - 1);
      if (activeWarmOpsRef.current === 0) {
        setServerWaking(false);
      }
    }
  };

  useEffect(() => {
    let active = true;
    const token = localStorage.getItem('carebridge_token');
    if (!token) {
      setLoading(false);
      runWithWarmIndicator(() => warmUpBackend(2)).catch(() => false);
      return () => {
        active = false;
      };
    }
    api
      .get<AuthResponse>('/api/auth/me')
      .then((res) => {
        if (!active) return;
        setAuth(res.data);
        localStorage.setItem('carebridge_auth', JSON.stringify(res.data));
      })
      .catch(async (err) => {
        if (!active) return;
        if (isTransientServerWakeError(err)) {
          const woke = await runWithWarmIndicator(() => warmUpBackend(1, true));
          if (woke && active) {
            try {
              const retryRes = await api.get<AuthResponse>('/api/auth/me');
              if (!active) return;
              setAuth(retryRes.data);
              localStorage.setItem('carebridge_auth', JSON.stringify(retryRes.data));
              return;
            } catch (retryErr) {
              if (isTransientServerWakeError(retryErr)) {
                return;
              }
            }
          } else {
            return;
          }
        }
        localStorage.removeItem('carebridge_token');
        localStorage.removeItem('carebridge_auth');
        setAuth(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const login = async (email: string, password: string) => {
    return runWithWarmIndicator(async () => {
      await warmUpBackend(2);
      try {
        const res = await api.post<AuthResponse>('/api/auth/login', { email, password });
        localStorage.setItem('carebridge_token', res.data.access_token);
        localStorage.setItem('carebridge_auth', JSON.stringify(res.data));
        setAuth(res.data);
        return res.data;
      } catch (err) {
        if (isTransientServerWakeError(err)) {
          const woke = await warmUpBackend(1, true);
          if (woke) {
            const retryRes = await api.post<AuthResponse>('/api/auth/login', { email, password });
            localStorage.setItem('carebridge_token', retryRes.data.access_token);
            localStorage.setItem('carebridge_auth', JSON.stringify(retryRes.data));
            setAuth(retryRes.data);
            return retryRes.data;
          }
        }
        throw err;
      }
    });
  };

  const register = async (payload: Record<string, unknown>) => {
    return runWithWarmIndicator(async () => {
      await warmUpBackend(2);
      try {
        const res = await api.post<AuthResponse>('/api/auth/register', payload);
        localStorage.setItem('carebridge_token', res.data.access_token);
        localStorage.setItem('carebridge_auth', JSON.stringify(res.data));
        setAuth(res.data);
        return res.data;
      } catch (err) {
        if (isTransientServerWakeError(err)) {
          // Reset warm marker so subsequent submit re-checks health cleanly without duplicating POST
          warmUpBackend(0, true).catch(() => false);
        }
        throw err;
      }
    });
  };

  const logout = () => {
    localStorage.removeItem('carebridge_token');
    localStorage.removeItem('carebridge_auth');
    setAuth(null);
  };

  return (
    <AuthContext.Provider value={{ auth, loading, serverWaking, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
