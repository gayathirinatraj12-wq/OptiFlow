import type { AuthUser, Role } from '@optiflow/contracts';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, type ApiClient } from '../api/client';

interface AuthState {
  user: AuthUser | null;
  /** True until the initial silent refresh has completed. */
  restoring: boolean;
  client: ApiClient;
  login: (tenant: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  hasRole: (...roles: Role[]) => boolean;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children, client = api }: { children: ReactNode; client?: ApiClient }) {
  const [user, setUser] = useState<AuthUser | null>(client.current?.user ?? null);
  const [restoring, setRestoring] = useState(!client.current);

  useEffect(() => {
    const unsubscribe = client.subscribe((s) => setUser(s?.user ?? null));
    if (!client.current) void client.refresh().finally(() => setRestoring(false));
    return unsubscribe;
  }, [client]);

  const value = useMemo<AuthState>(
    () => ({
      user,
      restoring,
      client,
      login: async (tenant, email, password) => {
        await client.login(tenant, email, password);
      },
      logout: () => client.logout(),
      hasRole: (...roles) => Boolean(user && roles.includes(user.role)),
    }),
    [user, restoring, client],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
