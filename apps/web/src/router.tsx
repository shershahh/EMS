// Routing (R0 LLD §12): History API paths, no router dependency (the route table is small and static).
//   tenant admin   /admin, /admin/users, /admin/roles, /admin/org/entities, ...
//   platform ops   /console/tenants, /console/approvals, ...
//   OIDC callback  `/` (the redirect URI registered with the API and the dev IdP) and `/login/callback`.
// Legacy `#/t/<page>` and `#/p/<page>` links are rewritten once on load.
import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from 'react';

export type Area = 't' | 'p';

export const TENANT_PATHS = {
  home: '/admin',
  users: '/admin/users',
  roles: '/admin/roles',
  org: '/admin/org/units',
  orgstructure: '/admin/org/entities',
  orgunits: '/admin/org/unit-actions',
  config: '/admin/config',
  workflows: '/admin/workflows',
  designer: '/admin/workflows/designer',
  templates: '/admin/notifications/templates',
  tpledit: '/admin/notifications/overrides',
  notiflog: '/admin/notifications/log',
  uploads: '/admin/files',
  identity: '/admin/identity',
  audit: '/admin/audit',
} as const;

export const PLATFORM_PATHS = {
  tenants: '/console/tenants',
  approvals: '/console/approvals',
  flags: '/console/flags',
  storage: '/console/storage',
  audit: '/console/audit',
  kms: '/console/kms',
  dlq: '/console/dlq',
} as const;

export interface Route {
  area: Area;
  page: string;
  /** false for paths that match no route (including `/` and the OIDC callback). */
  known: boolean;
}

const norm = (p: string): string => (p.length > 1 ? p.replace(/\/+$/, '') : p);

export function pathFor(area: Area, page: string): string {
  const table: Record<string, string> = area === 'p' ? PLATFORM_PATHS : TENANT_PATHS;
  return table[page] ?? (area === 'p' ? PLATFORM_PATHS.tenants : TENANT_PATHS.home);
}

export function parsePath(pathname: string): Route {
  const p = norm(pathname);
  for (const [page, path] of Object.entries(PLATFORM_PATHS))
    if (p === path) return { area: 'p', page, known: true };
  for (const [page, path] of Object.entries(TENANT_PATHS))
    if (p === path) return { area: 't', page, known: true };
  return { area: p.startsWith('/console') ? 'p' : 't', page: '', known: false };
}

/** `#/t/users` -> `/admin/users`, `#/p/flags` -> `/console/flags`; anything else is left alone. */
export function legacyHashTarget(hash: string): string | undefined {
  const m = /^#\/(t|p)\/([a-z]+)$/.exec(hash);
  if (!m) return undefined;
  const area = m[1] as Area;
  const table: Record<string, string> = area === 'p' ? PLATFORM_PATHS : TENANT_PATHS;
  return table[m[2]!];
}

const listeners = new Set<() => void>();
const notify = (): void => listeners.forEach((l) => l());
if (typeof window !== 'undefined') window.addEventListener('popstate', notify);

export function navigate(to: string, replace = false): void {
  if (window.location.pathname + window.location.search === to) return;
  if (replace) window.history.replaceState(null, '', to);
  else window.history.pushState(null, '', to);
  notify();
}

const subscribe = (cb: () => void): (() => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

export function useRoute(): Route {
  const pathname = useSyncExternalStore(subscribe, () => window.location.pathname);
  return parsePath(pathname);
}

export function Link({
  area,
  page,
  onClick,
  ...rest
}: { area: Area; page: string } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
  const href = pathFor(area, page);
  return (
    <a
      {...rest}
      href={href}
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(e);
        if (
          e.defaultPrevented ||
          e.button !== 0 ||
          e.metaKey ||
          e.ctrlKey ||
          e.shiftKey ||
          e.altKey
        )
          return;
        e.preventDefault();
        navigate(href);
      }}
    />
  );
}
