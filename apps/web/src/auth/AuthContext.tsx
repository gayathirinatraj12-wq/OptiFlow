import type { AuthUser, Role } from '@optiflow/contracts';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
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

export function AuthProvider({
  children,
  client = api,
}: {
  children: ReactNode;
  client?: ApiClient;
}) {
  const parentQueries = useQueryClient();
  // Each login identity owns a separate cache, including mutations and late responses.
  const scope = useRef({
    key: identity(client.current?.user ?? null),
    queries: new QueryClient({ defaultOptions: parentQueries.getDefaultOptions() }),
  });
  const [queries, setQueries] = useState(scope.current.queries);
  const [user, setUser] = useState<AuthUser | null>(client.current?.user ?? null);
  const [restoring, setRestoring] = useState(!client.current);

  useEffect(() => {
    const unsubscribe = client.subscribe((s) => {
      const next = s?.user ?? null;
      const key = identity(next);
      if (key !== scope.current.key) {
        const previous = scope.current.queries;
        void previous.cancelQueries();
        previous.clear();
        const nextQueries = new QueryClient({ defaultOptions: parentQueries.getDefaultOptions() });
        scope.current = { key, queries: nextQueries };
        setQueries(nextQueries);
      }
      setUser(next);
    });
    if (!client.current) void client.refresh().finally(() => setRestoring(false));
    return unsubscribe;
  }, [client, parentQueries]);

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
  return (
    <AuthContext.Provider value={value}>
      <QueryClientProvider key={identity(user)} client={queries}>
        {children}
      </QueryClientProvider>
    </AuthContext.Provider>
  );
}

const identity = (user: AuthUser | null) =>
  user ? `${user.tenantId}:${user.id}:${user.role}` : 'anonymous';

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
