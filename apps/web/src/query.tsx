// Server state (R0 LLD §12): TanStack Query. Keys are `[scope, resource, params]` where scope is the tenant id (or
// `platform` for the operator console); the whole cache is cleared whenever the session or tenant changes so a
// previous tenant's data can never be shown to the next one.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';

import { getToken, subscribe } from './api/client.js';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false, // the API is the authority: a 4xx/429 is shown to the user, not retried silently
      staleTime: 0, // admin data: always revalidate on mount
      refetchOnMount: 'always',
      refetchOnWindowFocus: false,
      gcTime: 60_000,
    },
    mutations: { retry: false },
  },
});

const ScopeContext = createContext<string>('anonymous');
export const useScope = (): string => useContext(ScopeContext);

/** Provides the cache scope and clears the cache on every scope change (login, logout, tenant switch). */
export function QueryScope({ scope, children }: { scope: string; children: ReactNode }) {
  const previous = useRef(scope);
  useEffect(() => {
    if (previous.current !== scope) {
      queryClient.clear();
      previous.current = scope;
    }
  }, [scope]);
  // A new platform token, or any token being dropped (sign-out, failed refresh), also invalidates the cache. A routine
  // tenant token refresh keeps the same user and must not.
  useEffect(() => {
    let platform = getToken('platform');
    let tenantUp = getToken('tenant') !== null;
    return subscribe(() => {
      const p = getToken('platform');
      const t = getToken('tenant') !== null;
      if (p !== platform || (tenantUp && !t)) queryClient.clear();
      platform = p;
      tenantUp = t;
    });
  }, []);
  return <ScopeContext.Provider value={scope}>{children}</ScopeContext.Provider>;
}

export function QueryProvider({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
