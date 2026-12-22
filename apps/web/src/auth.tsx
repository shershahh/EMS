// OIDC Authorization Code + PKCE (API-001). The authorization endpoint and client id are deployment settings
// (VITE_OIDC_AUTHORIZE_URL, VITE_OIDC_CLIENT_ID, optional VITE_OIDC_SCOPE); the LLD does not define them.
// Access token is held in memory; session continuity comes from API-002 refresh (HttpOnly cookie + CSRF header).
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

import { auth, refreshSession, setToken, type MeDto, request } from './api/client.js';
import { currentLocale, translate } from './i18n/index.js';
import { errText } from './ui.js';

const VERIFIER_KEY = 'ems.pkce.verifier';
const STATE_KEY = 'ems.pkce.state';

const b64url = (buf: ArrayBuffer | Uint8Array): string => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const rand = (n: number): string => b64url(crypto.getRandomValues(new Uint8Array(n)));

const redirectUri = (): string => `${window.location.origin}/`;

export async function startLogin(): Promise<void> {
  const authorize = import.meta.env['VITE_OIDC_AUTHORIZE_URL'] as string | undefined;
  const clientId = import.meta.env['VITE_OIDC_CLIENT_ID'] as string | undefined;
  if (!authorize || !clientId)
    throw new Error('VITE_OIDC_AUTHORIZE_URL and VITE_OIDC_CLIENT_ID are not configured');
  const verifier = rand(48);
  const state = rand(16);
  sessionStorage.setItem(VERIFIER_KEY, verifier);
  sessionStorage.setItem(STATE_KEY, state);
  const challenge = b64url(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
  );
  const u = new URL(authorize);
  u.search = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri(),
    scope: (import.meta.env['VITE_OIDC_SCOPE'] as string | undefined) ?? 'openid profile email',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  }).toString();
  window.location.assign(u.toString());
}

interface AuthState {
  me: MeDto | null;
  ready: boolean;
  error: string | undefined;
  logout: () => Promise<void>;
  can: (permission: string) => boolean;
}
const Ctx = createContext<AuthState>({
  me: null,
  ready: false,
  error: undefined,
  logout: async () => undefined,
  can: () => false,
});
export const useAuth = (): AuthState => useContext(Ctx);

let bootstrap: Promise<MeDto | null> | undefined;

async function bootstrapSession(): Promise<MeDto | null> {
  const q = new URLSearchParams(window.location.search);
  const code = q.get('code');
  if (code) {
    const verifier = sessionStorage.getItem(VERIFIER_KEY);
    const state = sessionStorage.getItem(STATE_KEY);
    sessionStorage.removeItem(VERIFIER_KEY);
    sessionStorage.removeItem(STATE_KEY);
    window.history.replaceState(null, '', window.location.pathname + window.location.hash);
    if (!verifier || q.get('state') !== state)
      throw new Error(translate(currentLocale(), 'auth.stateMismatch'));
    const r = await auth.createSession({
      code,
      codeVerifier: verifier,
      redirectUri: redirectUri(),
    });
    setToken('tenant', r.data.accessToken);
    return r.data.user;
  }
  if (await refreshSession()) return (await request<MeDto>('/api/v1/me')).data;
  return null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<MeDto | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    let live = true;
    // One bootstrap per page load: StrictMode runs effects twice in development and the one-time
    // authorization code must be exchanged exactly once, so both runs share the same promise.
    (bootstrap ??= bootstrapSession()).then(
      (user) => {
        if (!live) return;
        setMe(user);
        setReady(true);
      },
      (e: unknown) => {
        if (!live) return;
        setError(errText(e));
        setReady(true);
      },
    );
    return () => {
      live = false;
    };
  }, []);

  const value: AuthState = {
    me,
    ready,
    error,
    logout: async () => {
      try {
        await auth.logout();
      } finally {
        setToken('tenant', null);
        setMe(null);
      }
    },
    // Display hint only; the server enforces every permission.
    can: (p) => me?.permissions.includes(p) ?? false,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
